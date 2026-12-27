import { randomBytes } from 'node:crypto';
import { RefusedError } from '../errors.js';
import { claudeBin } from '../launch.js';
import type { PersonaCatalog } from '../personas.js';
import { timeAgo } from '../session-name.js';
import { checkTeamAccount, describeTeamAccount } from './account.js';
import { viewOfMember } from './lead-place.js';
import { memberState, shownState } from './run-state.js';
import { requireProgramPersona } from './member-prompt.js';
import { canIsolate, isolationReasons, type Reason } from './opencode/isolation.js';
import { textsFor } from './opencode/texts.js';
import { requireSessionsForOtherPrograms } from './other-programs.js';
import { memberHost, realPorts, type TeamPorts } from './ports.js';
import type { ProgramChoice } from './program.js';
import { teamProfileChoice } from '../project-answers.js';
import { activeMembers, memberCwd, refuseOlder, refuseProgram, stoppedMessage, type RunGateway, type RunMember, type TeamRun } from './registry.js';
import { addMemberProfile, checkTeamProfiles, profileNames, recordHosts } from './profiles.js';
import { alreadyUp, conversationOf } from './resume.js';
import { catalogTuning, limitError, newMember, NO_TUNING, type TuningOf } from './run-factory.js';
import { describePlan, existsError, programShows, runPlan, type Plan, type Step } from './plan.js';
import { forwardedEnv, memberArgs, memberCommand, warnIfStalePrompt } from './session-args.js';
import { requireCanStart } from './start-checks.js';
import { ALL_WORKTREES, catalogWorkspace, memberWorktree, repoRootOf, requirePlaces, requireWorktreeStillThere, runWorktreesDir, undoWorktree, type WorkspaceOf } from './workspace.js';
import { saidIn, usage } from '../say.js';
import { textsFor as rosterTexts } from '../menu-texts.js';

/** What `rein team add <target>` means: a new member of a persona, or a removed member brought back. */
export type AddTarget = { kind: 'new'; persona: string } | { kind: 'revive'; member: RunMember };

export interface AddOptions {
  /** `--new`: a new member even when one of that persona was removed. */
  fresh?: boolean;
  /** `--name`: a new member with this name. */
  name?: string;
  /** `--autocompact`: this member's own window; one brought back keeps its old one without it. */
  autocompact?: string;
  /** `--profile`: the `.env` profile of a new member (ADR 0018, item 8); one brought back keeps its own. */
  profile?: string;
  /** `--program`: a new member on opencode (ADR 0021), which is never one brought back. */
  program?: ProgramChoice;
  /** The member on another program gets a folder with a repository of its own (ADR 0021, section 5). */
  ownRepository?: boolean;
}

/**
 * Resolves the target of `rein team add`: an exact member name first (member names end in -NN,
 * personas do not), then a persona. A persona with one removed member brings it back, since its
 * context is what a long-lived member is for; with several, rein lists them instead of choosing.
 */
export function resolveAddTarget(
  run: TeamRun,
  target: string,
  opts: AddOptions,
  personas: ReadonlySet<string>,
  stateOf: (member: RunMember) => string = (m) => memberState(m),
  now: Date = new Date(),
): AddTarget {
  const exact = run.members.find((m) => m.name === target);
  if (exact) {
    if (opts.program) {
      throw usage((t) => t.teamErrors.startsNew('--program', `${exact.persona} --program opencode`, target));
    }
    if (opts.fresh) {
      throw usage((t) => t.teamErrors.startsNew('--new', `${exact.persona} --new`, target));
    }
    if (opts.name) {
      const example = `${exact.persona} --name ${opts.name}`;
      throw usage((t) => t.teamErrors.namesNew(example, target));
    }
    if (!exact.removedAt) {
      const state = shownState(stateOf(exact));
      throw usage((t) => t.teamErrors.alreadyIn(target, run.run, state));
    }
    return { kind: 'revive', member: exact };
  }
  if (!personas.has(target)) {
    throw usage((t) => t.teamErrors.unknownTarget(target, [...personas].join(', ')));
  }
  if (opts.fresh || opts.name || opts.program) return { kind: 'new', persona: target };
  // One on another program comes back by its name only: a persona does not say which program is meant.
  const removed = run.members.filter((m) => m.persona === target && m.removedAt && m.program === undefined);
  if (removed.length === 0) return { kind: 'new', persona: target };
  if (removed.length === 1) return { kind: 'revive', member: removed[0]! };
  throw usage((t) => {
    const list = removed.map((m) => `${m.name} (${t.teamStatus.removed(timeAgo(new Date(m.removedAt!), now, t.ago))})`).join(', ');
    return t.teamErrors.severalRemoved(run.run, target, list);
  });
}

/** Whether `rein team add <target>` makes a new member (it is asked for a profile), and not one brought back, which keeps its own. A target that cannot be resolved is left to `addMember` to refuse. */
export function addsNewMember(run: TeamRun, target: string, opts: AddOptions, catalog: PersonaCatalog, ports: TeamPorts): boolean {
  try {
    return resolveAddTarget(run, target, opts, new Set(catalog.keys()), (m) => memberState(m, ports), ports.now()).kind === 'new';
  } catch {
    return false;
  }
}

/** What `add` decided about a new member's profile before it took the run's lock: its name (absent: the team's), and where each profile it needs goes. */
export interface AddProfile {
  gateway?: string;
  hosts?: Record<string, RunGateway>;
}

export interface AddResult {
  member: RunMember;
  /** Brought back after a removal (rather than a new member). */
  revived: boolean;
  /** When a brought-back member had been removed. */
  removedAt?: string;
  /** Whether `add` gave a brought-back member another window. */
  windowChanged?: boolean;
  /** The one it had then. */
  replacedWindow?: string;
  /** What a brought-back member had waiting at its removal (ADR 0021). */
  lastMail?: string[];
  /** Whether its session resumes a saved conversation. */
  resumes: boolean;
}

/**
 * Where a member brought back works: the worktree its record names, or a new one for a member the sweep
 * removed with its branch. It goes back to where it worked, whatever new members get now (ADR 0010): its
 * conversation is saved under that folder.
 */
function worktreeOnReturn(run: TeamRun, member: RunMember, ownRepository: boolean, ports: TeamPorts): RunMember['worktree'] {
  if (member.worktree || !run.options.worktrees || !member.workedIn) return member.worktree;
  const made = memberWorktree(runWorktreesDir(run, ports.env), run.run, member.name, run.cwd, repoRootOf(run.cwd, ports));
  // Swept away: one on another program gets the kind of folder this system asks for now.
  return member.program !== undefined && ownRepository ? { ...made, own: true } : made;
}

/** A member on another program comes back only for a command that made its checks, which also say what folder it gets. */
function requireChecked(member: RunMember, { ownRepository }: AddOptions): void {
  if (ownRepository === undefined) refuseProgram(member);
}

/** Makes a new member one on opencode: its own model and session there, and nothing that is Claude Code's (ADR 0021, section 6). */
function onOpencode(member: RunMember, choice: ProgramChoice, ownRepository: boolean): void {
  member.program = { name: 'opencode', session: `ses_${randomBytes(12).toString('hex')}` };
  member.model = choice.model;
  if (choice.effort === undefined) delete member.effort;
  else member.effort = choice.effort as RunMember['effort'];
  delete member.pinned;
  member.autocompact = 'off';
  delete member.gateway;
  // Isolated, it is not given a worktree of the project: its folder has a repository of its own.
  if (ownRepository && member.worktree) member.worktree.own = true;
}

/** What `recordAdd` reads besides the record; each has the default a test needs. */
interface RecordContext {
  tuningOf?: TuningOf;
  ports?: TeamPorts;
  workspaceOf?: WorkspaceOf;
  profile?: AddProfile;
}

/** The member `recordAdd` pushes into the run for a persona. */
function recordNew(run: TeamRun, persona: string, opts: AddOptions, now: Date, { tuningOf, ports, workspaceOf, profile }: Required<RecordContext>): RunMember {
  // Where the profile sends its key is recorded with the member that first uses it. (Another process that recorded an address for
  // the same profile between the check and this lock is overwritten: a rare race, and the next start compares with this one.)
  if (profile.hosts && Object.keys(profile.hosts).length) run.options.gateways = { ...run.options.gateways, ...profile.hosts };
  const own = opts.program !== undefined && opts.ownRepository === true;
  const repoOf = (cwd: string) => repoRootOf(cwd, ports);
  // A repository of its own takes the place of a worktree, whatever its persona works in.
  const added = newMember(run, persona, opts.name, now, tuningOf, { hostKind: ports.host.kind, env: ports.env, autocompact: opts.autocompact, workspaceOf: own ? ALL_WORKTREES : workspaceOf, repoOf, gateway: profile.gateway });
  if (opts.program) onOpencode(added, opts.program, own);
  // Worktrees may have been switched off since it was asked for: it would be recorded with no folder to start in.
  if (own && !added.worktree) throw new RefusedError(textsFor(run.options.lang).worktreesOff(persona, run.run));
  run.members.push(added);
  return added;
}

/**
 * Resolves `rein team add` against `run` and records the result in it: a new member pushed, or a
 * removed one active again. Bringing back ignores the allowed personas (it joined legitimately)
 * but not the limit, which is the cost control.
 */
export function recordAdd(
  run: TeamRun,
  target: string,
  opts: AddOptions,
  personas: ReadonlySet<string>,
  now: Date = new Date(),
  { tuningOf = NO_TUNING, ports = realPorts(), workspaceOf = ALL_WORKTREES, profile = {} }: RecordContext = {},
): Omit<AddResult, 'resumes'> {
  const resolved = resolveAddTarget(run, target, opts, personas, (m) => memberState(m, ports), now);
  if (resolved.kind === 'revive' && opts.profile !== undefined) {
    throw usage((t) => t.teamErrors.keepsProfile(resolved.member.name));
  }
  if (resolved.kind === 'new') return { member: recordNew(run, resolved.persona, opts, now, { tuningOf, ports, workspaceOf, profile }), revived: false };
  const member = resolved.member;
  requireChecked(member, opts);
  if (!personas.has(member.persona)) {
    throw usage((t) => t.teamErrors.personaGone(member.name, member.persona));
  }
  const max = run.options.dynamic?.max;
  if (max !== undefined && activeMembers(run).length >= max) throw limitError(run, max);
  // Refused before the record changes: a member in a host this rein lacks could not be started.
  memberHost(member, ports);
  const { removedAt, lastMail } = member;
  delete member.removedAt;
  delete member.lastMail;
  member.revivedAt = now.toISOString();
  const worktree = worktreeOnReturn(run, member, opts.ownRepository === true, ports);
  if (worktree) member.worktree = worktree;
  const replacedWindow = member.autocompact;
  const windowChanged = opts.autocompact !== undefined;
  if (opts.autocompact !== undefined) member.autocompact = opts.autocompact;
  return { member, revived: true, removedAt, lastMail, windowChanged, replacedWindow };
}

/**
 * The profile of the member `add` is about to create, read and checked before the run's lock is taken (a question is never asked while it is held):
 * a new member's own (`--profile`, or the user's choice for the team), else the team's; one brought back is checked for the profile it has.
 */
function addProfile(run: TeamRun, target: string, opts: AddOptions, personas: ReadonlySet<string>, ports: TeamPorts, printCmd = false): AddProfile {
  const resolved = resolveAddTarget(run, target, opts, personas, (m) => memberState(m, ports), ports.now());
  if (resolved.kind === 'revive') {
    // Before its profile is read: a refusal asks nothing and changes nothing.
    requireChecked(resolved.member, opts);
    if (opts.profile !== undefined) throw usage((t) => t.teamErrors.keepsProfile(resolved.member.name));
    // Before the profile's address is recorded: a refusal changes nothing (ADR 0005, section 9.4).
    const worktree = worktreeOnReturn(run, resolved.member, opts.ownRepository === true, ports);
    if (!printCmd && worktree) {
      const returning = { ...resolved.member, worktree };
      requirePlaces(run, [returning], ports);
      requireWorktreeStillThere(run, returning, ports);
    }
    recordHosts(run, checkTeamProfiles(run, profileNames(run, [resolved.member]), ports, printCmd), ports, printCmd);
    return {};
  }
  // A gateway profile is Claude Code's.
  if (opts.program) return {};
  const gateway = addMemberProfile(run, resolved.persona, opts.name, opts.profile, teamProfileChoice(run.cwd, run.team, ports.env));
  const hosts = checkTeamProfiles(run, gateway === undefined ? [] : [gateway], ports, printCmd);
  return { gateway, hosts };
}

/**
 * What starts the member `recordAdd` just recorded: for one brought back, first the end of a
 * leftover session (a removal whose stop failed: nothing legitimate runs there), then its session,
 * told it is back.
 */
export function planAdd(run: TeamRun, added: Omit<AddResult, 'resumes'>, catalog: PersonaCatalog, ports: TeamPorts = realPorts()): Plan {
  const { member, revived, removedAt } = added;
  const host = memberHost(member, ports);
  const hostId = member.host.id;
  const steps: Step[] = [];
  // A new member's worktree is new, a brought-back member's is made again from its own branch if it is gone.
  if (member.worktree) steps.push({ kind: 'create-worktree', run, member, mode: revived ? 'again' : 'new' });
  if (revived && host.probe(hostId) !== 'absent') {
    steps.push({ kind: 'stop-session', member, hostId, run: run.run, lang: run.options.lang, note: `${member.name}: end the leftover ${host.kind} session ${hostId}` });
  }
  const revival = revived ? { removedAt } : undefined;
  steps.push({
    kind: 'start-session',
    member,
    lang: run.options.lang,
    network: run.options.network,
    hostId,
    spec: { cwd: memberCwd(run, member), argv: memberCommand(run, member, ports.env, revived ? (removedAt ?? '') : undefined), env: forwardedEnv(ports.env), view: viewOfMember(run.options.lang) },
    note: `${member.name} (${member.persona}): ${revived ? 'brought back' : 'new member'}, ${host.kind} session ${hostId}`,
    shows: () =>
      member.program !== undefined
        ? programShows(member)
        : { bin: claudeBin(ports.env), args: memberArgs(run, member, catalog, undefined, revival, ports), label: `${member.persona} persona + team preamble` },
  });
  return { steps };
}

/**
 * Whether a new member on another program gets a folder with a repository of its own: where this system can hide the
 * user's logins (ADR 0021, section 5). Its work then comes back by its branch, so new members of the team need worktrees.
 */
export function ownRepositoryFor(run: TeamRun, persona: string, reasons: readonly Reason[]): boolean {
  if (!canIsolate(reasons)) return false;
  const { worktrees, lang } = run.options;
  if (!worktrees) throw new RefusedError(textsFor(lang).needsWorktree(persona));
  if (worktrees.newMembers === false) throw new RefusedError(textsFor(lang).worktreesOff(persona, run.run));
  return true;
}

/**
 * `rein team add --print-cmd`: what `addMember` would run, resolved against a copy of the record
 * (the name a new member gets may still change if another add runs first). Writes nothing.
 */
export function describeAdd(
  run: TeamRun,
  target: string,
  opts: AddOptions,
  catalog: PersonaCatalog,
  now?: Date,
  ports: TeamPorts = realPorts(),
  reasons: () => Reason[] = isolationReasons,
): string[] {
  const latest = structuredClone(ports.runs.read(run.run));
  // What the add refuses or settles without asking anything: the plan shown is the one it would follow.
  if (opts.program) {
    requireOpencodeMember(latest, target, ports);
    opts = { ...opts, ownRepository: ownRepositoryFor(latest, target, reasons()) };
  }
  const returning = latest.members.some((m) => m.name === target && m.removedAt && m.program !== undefined);
  // Its checks start a server and ask, so they are not made here: said, and shown as this system would start it.
  if (returning && !opts.program) opts = { ...opts, ownRepository: canIsolate(reasons()) };
  const unchecked = returning && !opts.program ? [`# ${textsFor(latest.options.lang).notChecked(target)}`] : [];
  const account = describeTeamAccount(ports, { kind: 'other', cwd: run.cwd, lang: run.options.lang, run: latest });
  const profile = addProfile(latest, target, opts, new Set(catalog.keys()), ports, true);
  const added = recordAdd(latest, target, opts, new Set(catalog.keys()), now ?? ports.now(), { tuningOf: catalogTuning(catalog, ports), ports, workspaceOf: catalogWorkspace(catalog), profile });
  const what = added.revived ? `${added.member.name} active again` : `new member ${added.member.name}`;
  return [...(account ? [`# ${account}`] : []), ...unchecked, `# record: ${what} in team run ${run.run}`, ...describePlan(planAdd(latest, added, catalog, ports), ports)];
}

/** A member's record goes back as it was when it cannot start: removed again, or not there at all. */
function unrecordMember(runId: string, result: Omit<AddResult, 'resumes'>, ports: TeamPorts): void {
  const { member, revived, removedAt } = result;
  ports.runs.update(runId, (latest) => {
    if (!revived) {
      latest.members = latest.members.filter((m) => m.name !== member.name);
      return;
    }
    const back = latest.members.find((m) => m.name === member.name)!;
    back.removedAt = removedAt;
    if (result.lastMail) back.lastMail = result.lastMail;
    delete back.revivedAt;
    if (!result.windowChanged) return;
    back.autocompact = result.replacedWindow!;
  });
}

/** Starts the session of a member just recorded and returns what it found running already. */
function startRecorded(run: TeamRun, result: Omit<AddResult, 'resumes'>, unrecord: () => void, catalog: PersonaCatalog, ports: TeamPorts): string[] {
  try {
    return runPlan(planAdd(run, result, catalog, ports), ports).existed;
  } catch (err) {
    // Whatever failed (the worktree, or the host starting the session), no member is left that never ran.
    try {
      unrecord();
    } catch (undoErr) {
      const texts = rosterTexts(run.options.lang);
      ports.out.warn(`rein: ${texts.addMember.staysRecorded(result.member.name, run.run, saidIn(undoErr, texts))}`);
    }
    throw err;
  }
}

/** What a new member on opencode needs of the team and the persona, before anything is recorded. */
export function requireOpencodeMember(run: TeamRun, persona: string, ports: TeamPorts): void {
  if (run.stoppedAt) throw usage(stoppedMessage(run.run));
  // A member's name instead of a persona is refused when it is resolved.
  requireProgramPersona(persona);
  requireSessionsForOtherPrograms(run, ports);
}

/**
 * `rein team add`: a new member, or a removed one brought back with its conversation. Resolved,
 * checked and recorded under the run's lock against the record on disk, so concurrent adds cannot
 * both pass the limit or overwrite each other; the session starts outside the lock.
 */
export function addMember(
  run: TeamRun,
  target: string,
  opts: AddOptions,
  catalog: PersonaCatalog,
  now?: Date,
  ports: TeamPorts = realPorts(),
): AddResult {
  refuseOlder(run);
  const at = now ?? ports.now();
  // Before the record changes or a session starts (ADR 0012, section 10).
  checkTeamAccount(ports, { kind: 'other', cwd: run.cwd, lang: run.options.lang, run });
  ports.host.check?.();
  const tuningOf = catalogTuning(catalog, ports);
  // Before anything changes.
  if (opts.program) requireOpencodeMember(ports.runs.read(run.run), target, ports);
  const profile = addProfile(ports.runs.read(run.run), target, opts, new Set(catalog.keys()), ports);
  const { result } = ports.runs.update(run.run, (latest) => {
    if (latest.stoppedAt) throw usage(stoppedMessage(latest.run));
    // Again, under the lock: a session may have opened or closed since.
    if (opts.program) requireSessionsForOtherPrograms(latest, ports);
    const added = recordAdd(latest, target, opts, new Set(catalog.keys()), at, { tuningOf, ports, workspaceOf: catalogWorkspace(catalog), profile });
    // Before the record is written: a member that could not start is not recorded.
    // The host was asked before the lock: nothing slow runs while it is held. One on another program is new, as
    // `--program` asks, or was checked before it came back (`requireChecked`).
    requireCanStart(latest, [added.member], ports, ['program', 'host']);
    return added;
  });
  const { member, revived, removedAt } = result;
  // One brought back resumes its conversation: with an older claude it keeps its old prompt.
  // Only a Claude session keeps the prompt it started with.
  if (revived && member.program === undefined && conversationOf(run, member, ports) !== undefined) warnIfStalePrompt(ports);
  const unrecord = () => unrecordMember(run.run, result, ports);
  const existed = startRecorded(run, result, unrecord, catalog, ports);
  if (existed.length) {
    // A concurrent `rein team resume` started the member just brought back: it is up, only without
    // the notice, so keep it.
    if (revived && alreadyUp(member, undefined, ports)) {
      return { member, revived, removedAt, resumes: conversationOf(run, member, ports) !== undefined };
    }
    // Some other process owns a session with this name: never record a member pointing at it.
    unrecord();
    if (!revived) undoWorktree(run, member, ports);
    throw existsError(memberHost(member, ports), member.host.id, (t) => t.teamErrors.notAdded(member.name, revived));
  }
  // A `rein team remove` between the record and the start ended no session (there was none yet): end it here.
  if (ports.runs.read(run.run).members.find((m) => m.name === member.name)?.removedAt) {
    memberHost(member, ports).stop(member.host.id);
    throw usage((t) => t.teamErrors.removedWhileStarting(member.name, run.run));
  }
  return { member, revived, removedAt, resumes: revived && conversationOf(run, member, ports) !== undefined };
}
