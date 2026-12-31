import { recordedTexts, recordedLang } from '../menu-language.js';
import { existsSync } from 'node:fs';
import { logSession } from './session-log.js';
import type { HostProbe } from '../shared/host-probe.js';
import { FolderError, LocalizedError, type RefusedError } from '../errors.js';
import type { Message } from '../message.js';
import { SNAPSHOT_FLAG } from '../claude-cli.js';
import { claudeBin } from '../launch.js';
import type { PersonaCatalog } from '../personas.js';
import { sayHooksOff } from './hooks-check.js';
import { checkTeamAccount } from './account.js';
import { checkConnection } from './connection-check.js';
import { viewOfMember } from './lead-place.js';
import { closeMemberSession, isMemberThere } from './member-session.js';
import { openState } from './member-row.js';
import { memberHost, realPorts, type TeamPorts } from './ports.js';
import type { ResumeOptions } from './resume.js';
import { activeMembers, findMember, memberCwd, namesLead, programRefusal, refuseOlder, stoppedMessage, type RunMember, type TeamRun, stoppedRefusal } from './registry.js';
import { checkTeamProfiles, profileNames, recordHosts } from './profiles.js';
import { canRefreshPrompt, forwardedEnv, memberCommand, sessionResumeId } from './session-args.js';
import { requireCanStart } from './start-checks.js';
import { ensureWorktree, requireOwnFolder, requirePlaces, WorktreeError } from './workspace.js';
import { drawnRefusal, refused as refusal, saidIn, drawnRefused } from '../say.js';
import { type MenuTexts } from '../menu-texts.js';
import { catalogFor } from './repo-only.js';

/** How long a stopped member's Claude Code may take to leave the live sessions. */
const CLOSE_TIMEOUT_MS = 4000;
const CLOSE_POLL_MS = 50;

export interface RefreshOptions {
  /** Every active member, instead of the named ones. */
  all?: boolean;
  /** Restart members that are not idle too. */
  force?: boolean;
  /**
   * What the command's checks found for the members on another program: see `ResumeOptions.programs`. One that is not here
   * was not checked, as it was down or busy, and is not restarted.
   */
  programs?: NonNullable<ResumeOptions['programs']>;
}

/**
 * What happened to one member: told to the person, or why it was not restarted. `down`: not running,
 * so it starts with what the record says; `busy`: left running, to take it at its next restart;
 * `gone`: removed meanwhile. `startFailed`: it was stopped and the host could not start it.
 */
export type RestartOutcome =
  | { kind: 'restarted' | 'down'; done: string; elsewhere?: true }
  | { kind: 'busy' | 'gone' | 'failed'; refused: string; startFailed?: true };

/** What this file says of a team: in its language, as the refusals of its worktrees are. */
const teamTexts = (run: TeamRun) => recordedTexts(run.options);
const words = (run: TeamRun) => teamTexts(run).teamErrors;

/** The members `names` mean, checked before any session is touched. */
function namedMembers(run: TeamRun, names: string[]): RunMember[] {
  const members = names.map((name) => {
    const isLead = namesLead(run, name);
    if (isLead) {
      throw refusal((t) => t.teamErrors.leadNotRefreshed);
    }
    const member = findMember(run, name);
    if (member.removedAt) throw drawnRefused((t) => t.teamErrors.removedBringBack(member.name, run.run), (t) => t.commandErrors.removedShown(member.name, run.run));
    return member;
  });
  return [...new Map(members.map((m) => [m.name, m])).values()];
}

/** False when the member is still open after the wait: its Claude Code listed, or a process of its program running. */
function waitUntilClosed(run: TeamRun, member: RunMember, ports: TeamPorts): boolean {
  let waited = 0;
  while (openState(run, member, ports) !== undefined) {
    if (waited >= CLOSE_TIMEOUT_MS) return false;
    ports.sleep(CLOSE_POLL_MS);
    waited += CLOSE_POLL_MS;
  }
  return true;
}

/** Whether this rein runs inside the member's own conversation (its Bash tool): stopping it would end rein too. */
function isOwnSession(member: RunMember, ports: TeamPorts): boolean {
  const own = ports.env.CLAUDE_CODE_SESSION_ID;
  return Boolean(own) && ports.claude.liveSessions().some((s) => s.id === own && s.name === member.session);
}

/** Why a host did not start: what it wrote to stderr (the message of a failed command repeats it whole), else the message. */
function startFailure(err: unknown, texts: MenuTexts): string {
  const { stderr, message } = err as { stderr?: string | Buffer; message?: string };
  return String(stderr ?? '').trim() || (message === undefined ? String(err) : saidIn(err, texts));
}

/**
 * Restarts one member, holding the run's lock only for what needs it. First, without
 * the lock, against the record as it is now: the checks, the stop, the wait for Claude Code to close
 * and the conversation to resume, none of which touches the record and the last two of which take
 * seconds. Then, under the lock and against the record as it is by then: a member removed meanwhile is
 * not started, its worktree is made again if it is gone, and its session starts. A worktree made again
 * is checked with the lock free, since the check may ask, and the lock is taken again for the start.
 * Only an idle or exited member is restarted, unless `force`: any other live status, and a session still starting, may
 * be in the middle of work.
 */
function refreshMember(runId: string, name: string, force: boolean, catalog: PersonaCatalog, ports: TeamPorts, programs: ResumeOptions['programs']): RestartOutcome {
  const run = ports.runs.read(runId);
  const member = run.members.find((m) => m.name === name)!;
  const elsewhere: RestartOutcome = { kind: 'restarted', done: teamTexts(run).refresh.elsewhere, elsewhere: true };
  const not = cannotRestart(run, member, catalog, ports, programs) ?? closeForRestart(run, member, { force, checked: member.program === undefined || programs?.has(name) === true }, elsewhere, ports);
  if (not) return not;
  // One on another program keeps its own conversation, from the first message it was given.
  const resumes = member.program === undefined ? sessionResumeId(run, member, ports) !== undefined : member.program.opened === true;
  const again = ports.runs.update(runId, (latest) => makeAgain(latest, name, ports)).result;
  if (typeof again !== 'boolean') return again;
  const unchecked = again ? checkMadeAgain(runId, name, ports) : undefined;
  if (unchecked) return unchecked;
  return ports.runs.update(runId, (latest) => startAgain(latest, name, resumes, elsewhere, ports)).result;
}

/** Why the member is not to be stopped, since it could not start again. */
function cannotRestart(run: TeamRun, member: RunMember, catalog: PersonaCatalog, ports: TeamPorts, programs: ResumeOptions['programs']): RestartOutcome | undefined {
  const { name } = member;
  if (member.removedAt) return { kind: 'gone', refused: words(run).removedBringBack(member.name, run.run) };
  // Checked before the stop: the member's process could not start again.
  if (member.program !== undefined) {
    if (!programs) return { kind: 'failed', refused: programRefusal(name)(teamTexts(run)) };
    const why = programs.get(name);
    if (why !== undefined) return { kind: 'failed', refused: `${name}: ${why}` };
  }
  if (!catalog.has(member.persona)) return { kind: 'failed', refused: words(run).personaGone(name, member.persona) };
  // Before the stop too: a member that cannot start again must not be stopped. Its disk may have gone since the first member.
  try {
    requirePlaces(run, [member], ports);
    requireOwnFolder(run, member, ports);
    requireConnection(run, member, ports);
  } catch (err) {
    if (err instanceof WorktreeError) return { kind: 'failed', refused: err.message };
    if (err instanceof LocalizedError) return { kind: 'failed', refused: `${name}: ${saidIn(err, teamTexts(run))}` };
    throw err;
  }
  return undefined;
}

/** The yes a Claude member's folder needs for the connection it sends through; another program sends through its own. */
function requireConnection(run: TeamRun, member: RunMember, ports: TeamPorts): void {
  if (member.program === undefined) checkConnection(ports, memberCwd(run, member), recordedLang(run.options), run.options.network, run.options.repoOnly);
}

interface RestartHow {
  /** Restart it whatever it is doing. */
  force: boolean;
  /** The command's checks looked at what it needs to start again. */
  checked: boolean;
}

/** Stops the member's session and waits for its Claude Code to close; the outcome when it is not to be started again here. */
function closeForRestart(run: TeamRun, member: RunMember, how: RestartHow, elsewhere: RestartOutcome, ports: TeamPorts): RestartOutcome | undefined {
  const { name } = member;
  const host = memberHost(member, ports);
  const { id } = member.host;
  const probe = host.probe(id);
  const live = openState(run, member, ports);
  // A second process on the same conversation would follow a restart.
  if (probe !== 'running' && live !== undefined) {
    return { kind: 'failed', refused: words(run).openOutside(name, host.kind, id) };
  }
  if (probe === 'absent') return { kind: 'down', done: teamTexts(run).refresh.down };
  const noFolder = missingFolder(run, member, host);
  if (noFolder) return noFolder;
  const stopped = stopForRestart(run, member, { probe, live }, how, elsewhere, ports);
  if (stopped) return stopped;
  if (!waitUntilClosed(run, member, ports)) {
    return { kind: 'failed', refused: words(run).notClosedYet(name) };
  }
  return undefined;
}

/**
 * Stops the member's own session so it can be restarted, or the outcome when it must not be started again here: a
 * session that only took the member's name is left untouched and refused (a look-alike, or one whose command rein
 * cannot read - the unknown is never killed); a busy member without --force is kept; a session that stopIfExited
 * finds running again is left to wherever that is.
 */
function stopForRestart(run: TeamRun, member: RunMember, { probe, live }: { probe: HostProbe; live: string | undefined }, { force, checked }: RestartHow, elsewhere: RestartOutcome, ports: TeamPorts): RestartOutcome | undefined {
  const { name } = member;
  const host = memberHost(member, ports);
  const { id } = member.host;
  // Free by now, but nobody asked what it needs to start again.
  const unchecked: RestartOutcome | undefined = checked ? undefined : { kind: 'busy', refused: words(run).changedSinceCheck(name) };
  const lookAlike: RestartOutcome = { kind: 'failed', refused: words(run).notOwnSession(name, host.kind, id) };
  if (probe === 'exited' && host.stopIfExited) {
    // stopIfExited closes only while the session is still exited (a resume may have taken it): keep that race guard.
    if (!isMemberThere(run.run, name, id, host)) return lookAlike;
    if (unchecked) return unchecked;
    return host.stopIfExited(id) ? undefined : elsewhere;
  }
  if (probe === 'running') {
    const busy = whyBusy(run, member, live, force, ports);
    if (busy) return busy;
  }
  if (unchecked) return unchecked;
  return closeMemberSession(run.run, name, id, host) === 'other' ? lookAlike : undefined;
}

/** Before the stop: it could not start again. A worktree that is gone is made again after it; a folder missing from one that is there is not. */
function missingFolder(run: TeamRun, member: RunMember, host: ReturnType<typeof memberHost>): RestartOutcome | undefined {
  if (member.worktree && !existsSync(member.worktree.root)) return undefined;
  try {
    host.requireFolder?.(memberCwd(run, member));
  } catch (err) {
    if (!(err instanceof FolderError)) throw err;
    return { kind: 'failed', refused: words(run).notStopped(member.name, saidIn(err, teamTexts(run))) };
  }
  return undefined;
}

/** Why a running member is not to be stopped now; `force` stops it whatever it is doing, except from itself. */
function whyBusy(run: TeamRun, member: RunMember, live: string | undefined, force: boolean, ports: TeamPorts): RestartOutcome | undefined {
  const { name } = member;
  if (isOwnSession(member, ports)) return { kind: 'busy', refused: words(run).cannotRefreshSelf(name) };
  if (live === 'stuck' && !force) return { kind: 'busy', refused: words(run).stuck(name) };
  // `error` is of a member on another program: its last turn failed, and it works on nothing.
  if (live !== 'idle' && live !== 'error' && !force) return { kind: 'busy', refused: words(run).busyMember(name) };
  return undefined;
}

/** A worktree made again holds its branch's files, which have not been looked at. A question is never asked while the lock is held. */
function checkMadeAgain(runId: string, name: string, ports: TeamPorts): RestartOutcome | undefined {
  const current = ports.runs.read(runId);
  try {
    requireConnection(current, current.members.find((m) => m.name === name)!, ports);
  } catch (err) {
    if (err instanceof LocalizedError) return { kind: 'failed', refused: words(current).fixThenResume(saidIn(err, teamTexts(current))) };
    throw err;
  }
  return undefined;
}

/** The outcome when the member is not to be started: it was removed, or its team stopped, since it was looked at. */
function notStartable(run: TeamRun, member: RunMember): RestartOutcome | undefined {
  if (member.removedAt) return { kind: 'gone', refused: words(run).removedBringBack(member.name, run.run) };
  if (run.stoppedAt) return { kind: 'failed', refused: stoppedMessage(run.run)(teamTexts(run)) };
  return undefined;
}

/** Under the run's lock: makes the stopped member's worktree again where it is gone, and says whether it did. */
function makeAgain(run: TeamRun, name: string, ports: TeamPorts): boolean | RestartOutcome {
  const member = run.members.find((m) => m.name === name)!;
  const refused = notStartable(run, member);
  if (refused) return refused;
  try {
    return ensureWorktree(run, member, 'again', ports) === 'created';
  } catch (err) {
    if (err instanceof WorktreeError) return { kind: 'failed', refused: err.message };
    if (err instanceof LocalizedError) return { kind: 'failed', refused: words(run).fixThenResume(saidIn(err, teamTexts(run))) };
    throw err;
  }
}

/** The last part of `refreshMember`, under the run's lock: the member is stopped, now it starts. */
function startAgain(run: TeamRun, name: string, resumes: boolean, elsewhere: RestartOutcome, ports: TeamPorts): RestartOutcome {
  const member = run.members.find((m) => m.name === name)!;
  const refused = notStartable(run, member);
  if (refused) return refused;
  const host = memberHost(member, ports);
  const { id } = member.host;
  const spec = { cwd: memberCwd(run, member), argv: [...memberCommand(run, member, ports.env), '--refreshed'], env: forwardedEnv(ports.env), view: viewOfMember(recordedLang(run.options)) };
  try {
    if (host.start(id, spec) === 'exists') return elsewhere;
    logSession(run, member, 'restart', 'tmux', ports.env);
  } catch (err) {
    logSession(run, member, 'restart', 'tmux', ports.env, false);
    const refused = words(run).couldNotStart(name, startFailure(err, teamTexts(run)));
    return { kind: 'failed', refused, startFailed: true };
  }
  // The member's process records the same when it starts; written here too so `status` is right at once.
  if (member.program === undefined) ports.sessions.record(run.run, member.session, !resumes || canRefreshPrompt(ports));
  const texts = teamTexts(run);
  return { kind: 'restarted', done: resumes ? texts.refresh.sameConversation : texts.refresh.newConversation };
}

/**
 * Restarts `members` of run `runId` one by one, telling `report` what happened to each. A failed
 * start ends it: right after a stop that worked, it is likely the host's problem, and going on would
 * stop every member. Returns the members that were not tried then.
 */
export function restartMembers(
  runId: string,
  members: RunMember[],
  force: boolean,
  catalog: PersonaCatalog,
  report: (name: string, outcome: RestartOutcome) => void,
  ports: TeamPorts,
  programs?: ResumeOptions['programs'],
): string[] {
  // Before any member is stopped (ADR 0012, section 10).
  const run = ports.runs.read(runId);
  // A member whose disk is not there is not stopped, and neither is any other (ADR 0005, section 9.4).
  // For this command the account check asks nothing and writes nothing; first, so that a wrong account is what is told.
  checkTeamAccount(ports, { kind: 'other', cwd: run.cwd, lang: recordedLang(run.options), run });
  // A member on another program is left to `refreshMember`, which says so and goes on with the others.
  requireCanStart(run, members, ports, ['program']);
  // The profiles of these members are read again; an address that changed is asked about, and recorded before any member restarts (ADR 0018, item 8).
  recordHosts(run, checkTeamProfiles(run, profileNames(run, members), ports), ports);
  for (const [i, { name }] of members.entries()) {
    const outcome = refreshMember(runId, name, force, catalog, ports, programs);
    report(name, outcome);
    if ('startFailed' in outcome) return members.slice(i + 1).map((m) => m.name);
  }
  return [];
}

/**
 * `rein team refresh` (ADR 0003, section 4): restarts members so their system prompt is composed
 * again. Each one is checked and stopped without the run's lock and started under it, one member at a
 * time and only for the start, so a concurrent add or remove is not kept waiting. The members that cannot restart are
 * reported together, after the others restarted.
 */
export function refreshMembers(
  run: TeamRun,
  names: string[],
  opts: RefreshOptions,
  catalog: PersonaCatalog,
  ports: TeamPorts = realPorts(),
): void {
  refuseOlder(run);
  catalog = catalogFor(run, catalog);
  const supported = ports.claudeSupports(SNAPSHOT_FLAG);
  if (supported === false) throw refusal((t) => t.teamErrors.tooOldToRefresh);
  if (supported === undefined) throw refusal((t) => t.teamErrors.doesNotRun(claudeBin(ports.env)));
  const latest = ports.runs.read(run.run);
  if (latest.stoppedAt) throw stoppedRefusal(latest.run);
  const members = opts.all ? activeMembers(latest) : namedMembers(latest, names);
  if (members.length === 0) {
    ports.out.show({ title: teamTexts(run).refresh.noMembers(run.run) });
    return;
  }
  const refused: string[] = [];
  const done: Told[] = [];
  const report = (name: string, outcome: RestartOutcome): void => {
    if ('done' in outcome) done.push({ name, outcome });
    else refused.push(outcome.refused);
  };
  const t = teamTexts(latest).refresh;
  let rest: string[];
  try {
    if (members.length > 1) ports.out.info(t.restarting(opts.force === true));
    rest = restartMembers(run.run, members, opts.force === true, catalog, report, ports, opts.programs);
  } finally {
    // Also when something unexpected ends it: these were restarted.
    if (done.length) {
      ports.out.show(refreshedMessage(latest.run, done, t));
      sayHooksOff(latest, members.filter(({ name }) => done.some((told) => told.name === name)), ports);
    }
  }
  if (refused.length) throw notRestarted(latest, refused, rest);
}

/** A member that was not refused, for the message. */
export interface Told {
  name: string;
  outcome: Extract<RestartOutcome, { done: string }>;
}

/** What became of each member that was not refused, a row each. */
export function refreshedMessage(run: string, told: readonly Told[], t: MenuTexts['refresh']): Message {
  const restarted = told.filter(({ outcome }) => outcome.kind === 'restarted' && !outcome.elsewhere).length;
  return {
    ...(restarted ? { mark: 'done' as const } : {}),
    title: restarted ? t.done(restarted) : t.none,
    rows: told.map(({ name, outcome }) => ({ cells: [name, outcome.done] })),
    ...(told.some(({ outcome }) => outcome.kind === 'down') ? { next: [{ say: t.startThem, commands: [`rein team resume ${run}`] }] } : {}),
  };
}

/** The refusal that names each member that was not restarted, with its reason; `rest` were not tried. */
export function notRestarted(run: TeamRun, reasons: readonly string[], rest: readonly string[]): RefusedError {
  const all = [...reasons, ...(rest.length ? [words(run).notTried(rest.join(', '))] : [])];
  return drawnRefusal(all.join('\n'), () => ({ mark: 'failed', title: teamTexts(run).refresh.failed(reasons.length + rest.length), text: all }));
}
