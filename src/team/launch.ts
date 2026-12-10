import { fileURLToPath } from 'node:url';
import { UsageError } from '../args.js';
import { autocompactWindow, formatCommand } from '../command.js';
import { claudeBin, launch, prepare } from '../launch.js';
import { findSavedSession, liveSessionState, nextSessionName, timeAgo } from '../session-name.js';
import { reinManual } from '../manual.js';
import { DEFAULT_LANG } from '../options.js';
import { personaTuning, pickTuning, type PersonaCatalog, type Tuning } from '../personas.js';
import {
  COORDINATOR_NAME,
  DEFAULT_DYNAMIC_MAX,
  isValidName,
  memberNameFor,
  numberMembers,
  projectTeamNotice,
  validateTeam,
  type TeamDef,
} from './definition.js';
import { isDown, memberState } from './commands.js';
import {
  coordinatorLaunchOptions,
  MEMBER_ENV,
  memberLaunchOptions,
  memberPreamble,
  teamDescription,
  type ResumeNote,
  type Revival,
} from './member.js';
import {
  activeMembers,
  claimRun,
  deleteRun,
  nextRunId,
  readRun,
  sessionNameFor,
  stateDir,
  tmuxNameFor,
  updateRun,
  withRunLock,
  type LockOptions,
  type RunMember,
  type TeamRun,
} from './registry.js';
import { hubPluginArgs } from './hub.js';
import { writeSessionRecord } from './session-record.js';
import { attachCommand, hasSession, isPaneDead, killSession, newDetachedSession, requireTmux } from './tmux.js';
import { isFolderTrusted } from './trust.js';

/**
 * Set in every session of a team (coordinator and members), so `rein team add/status/...` run from
 * inside one of them act on that team even when several teams run in the same folder.
 */
export const RUN_ENV = 'REIN_TEAM_RUN';

/**
 * Variables a member must see as rein saw them. tmux sessions inherit the tmux server's
 * environment, not this shell's, so these are passed explicitly.
 */
const FORWARDED_ENV = [
  'XDG_STATE_HOME',
  'XDG_CONFIG_HOME',
  'CLAUDE_CONFIG_DIR',
  'REIN_CLAUDE_BIN',
  'REIN_LANG',
  'REIN_AUTOCOMPACT',
  'REIN_REMOTE_CONTROL',
  'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
  'PATH',
];

export function forwardedEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of FORWARDED_ENV) if (env[key]) out[key] = env[key]!;
  return out;
}

/** The command a member's tmux session runs: this same rein, in its internal member mode. */
function memberCommand(run: string, member: string, revivedFrom?: string): string[] {
  const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
  // A one-off event, passed to this process only, so a later resume does not repeat the notice.
  const revived = revivedFrom === undefined ? [] : ['--revived', revivedFrom];
  return [process.execPath, cli, 'team', 'member', run, member, ...revived];
}

/** The model and effort a persona declares for sessions in a language (see `personaTuning`). */
export type TuningOf = (persona: string, lang: string) => Tuning;

const NO_TUNING: TuningOf = () => ({});

/**
 * Persona tuning from `catalog`, with its frontmatter warnings printed once each: the variant is
 * being used to create a session, and the member's own pane is not where anyone looks.
 */
export function catalogTuning(catalog: PersonaCatalog): TuningOf {
  const warned = new Set<string>();
  return (name, lang) => {
    const persona = catalog.get(name);
    if (!persona) return {};
    const { warnings, ...tuning } = personaTuning(persona, lang);
    for (const warning of warnings) {
      if (!warned.has(warning)) console.error(`rein: ${warning}`);
      warned.add(warning);
    }
    return tuning;
  };
}

/** Recorded tuning fields: only the ones that are set. */
function tuningFields(tuning: Tuning): Tuning {
  return { ...(tuning.model ? { model: tuning.model } : {}), ...(tuning.effort ? { effort: tuning.effort } : {}) };
}

export interface CreateRunOptions {
  now?: Date;
  /** Run ids to skip, besides those in the registry (taken by a concurrent start). */
  taken?: string[];
  dir?: string;
  /** The persona's model and effort, recorded where the team leaves them unset (default: none). */
  tuningOf?: TuningOf;
}

/**
 * Turns a definition into a run record for `cwd`, picking a run id whose tmux sessions are free,
 * past the ids in the registry and in `taken`. The coordinator and each member record the model
 * and effort they run with: their own in the definition, else the team's, else their persona's.
 */
export function createRun(def: TeamDef, team: string, cwd: string, opts: CreateRunOptions = {}): TeamRun {
  const { now = new Date(), taken = [], dir = stateDir(), tuningOf = NO_TUNING } = opts;
  const lang = def.lang ?? DEFAULT_LANG;
  const teamTuning = { model: def.model, effort: def.effort };
  const tuned = (session: { persona: string; model?: string; effort?: string }): Tuning =>
    tuningFields(pickTuning({ model: session.model, effort: session.effort }, teamTuning, tuningOf(session.persona, lang)));
  const members = numberMembers(def.members);
  let id = nextRunId(cwd, team, dir, taken);
  // A leftover tmux session from an older run with the same id: move on to the next number.
  while (members.some((m) => hasSession(tmuxNameFor(id, m.name)))) {
    const n = Number(/-(\d+)$/.exec(id)?.[1] ?? '0') + 1;
    id = id.replace(/-\d+$/, `-${String(n).padStart(2, '0')}`);
  }
  const addedAt = now.toISOString();
  return {
    run: id,
    team,
    cwd,
    startedAt: addedAt,
    coordinator: { persona: def.coordinator.persona, ...tuned(def.coordinator), session: sessionNameFor(id, COORDINATOR_NAME) },
    members: members.map((m) => ({
      name: m.name,
      persona: m.persona,
      ...tuned(m),
      session: sessionNameFor(id, m.name),
      tmux: tmuxNameFor(id, m.name),
      addedAt,
    })),
    options: {
      lang,
      permission: def.permission ?? 'yolo',
      model: def.model,
      effort: def.effort,
      ...(def.dynamic ? { dynamic: { ...def.dynamic, max: def.dynamic.max ?? DEFAULT_DYNAMIC_MAX } } : {}),
      ...withAutocompact(),
    },
    stoppedAt: null,
  };
}

/**
 * Creates the run and reserves its id in the registry. When another `rein team` took that id
 * meanwhile, moves on to the next number; the id that counts is the one reserved.
 */
export function claimNewRun(def: TeamDef, team: string, cwd: string, opts: Omit<CreateRunOptions, 'taken'> = {}): TeamRun {
  const dir = opts.dir ?? stateDir();
  const taken: string[] = [];
  for (;;) {
    const run = createRun(def, team, cwd, { ...opts, dir, taken });
    if (claimRun(run, dir)) return run;
    taken.push(run.run);
  }
}

/**
 * The saved conversation a team session should resume: the one with exactly its name, changed
 * since the run started. Undefined means a new session under that name. Start, add, member and
 * resume all go through here, so a session is resumed whenever it has something to resume.
 */
export function sessionResumeId(run: TeamRun, session: string): string | undefined {
  return findSavedSession(run.cwd, session, new Date(run.startedAt))?.id;
}

export function memberArgs(
  run: TeamRun,
  member: RunMember,
  catalog: PersonaCatalog,
  resumeId: string | undefined = sessionResumeId(run, member.session),
  revival?: Revival,
): string[] {
  return prepare(catalog, memberLaunchOptions(run, member, resumeId, revival), {
    appendix: memberPreamble(run, member, catalog),
    manual: reinManual(run.cwd),
    personaTuning: false,
  });
}

/** The run's `autocompact` option: the window sessions start with now, or 'off' when rein sets none. */
function withAutocompact(env: NodeJS.ProcessEnv = process.env): { autocompact: string } {
  return { autocompact: autocompactWindow(env) ?? 'off' };
}

/** The coordinator's `claude` arguments: the only session that loads the rein hub pane. */
export function coordinatorArgs(
  run: TeamRun,
  catalog: PersonaCatalog,
  resumeId: string | undefined = sessionResumeId(run, run.coordinator.session),
  note?: ResumeNote,
): string[] {
  return prepare(catalog, { ...coordinatorLaunchOptions(run, resumeId), passthrough: hubPluginArgs() }, {
    team: teamDescription(run, catalog, note),
    manual: reinManual(run.cwd),
    personaTuning: false,
  });
}

function printMembers(run: TeamRun): void {
  const members = activeMembers(run);
  const nameWidth = Math.max(...members.map((m) => m.name.length));
  const sessionWidth = Math.max(...members.map((m) => m.session.length));
  for (const m of members) {
    console.log(`   ${m.name.padEnd(nameWidth)}   session ${m.session.padEnd(sessionWidth)}   ${attachCommand(m.tmux)}`);
  }
}

export interface StartOptions {
  printCmd?: boolean;
  cwd?: string;
  /** The definition's file when it is a project team (`.rein/teams`), which the repository chose. */
  projectFile?: string;
}

/** Starts members in the background, then turns this terminal into the coordinator. */
export function startTeam(def: TeamDef, team: string, catalog: PersonaCatalog, opts: StartOptions = {}): void {
  const cwd = opts.cwd ?? process.cwd();
  for (const warning of validateTeam(def, new Set(catalog.keys()))) console.error(`rein: ${warning}`);
  if (opts.projectFile) console.error(`rein: ${projectTeamNotice(opts.projectFile, def)}`);
  const bin = claudeBin();

  const members = def.members.length > 0;
  const tuningOf = catalogTuning(catalog);
  if (opts.printCmd) {
    const run = createRun(def, team, cwd, { tuningOf });
    for (const m of run.members) {
      console.log(`# ${m.name}: tmux session ${m.tmux}`);
      console.log(formatCommand('tmux', ['new-session', '-d', '-s', m.tmux, '-c', cwd, '--', ...memberCommand(run.run, m.name)]));
      console.log(`#   which runs: ${formatCommand(bin, memberArgs(run, m, catalog), `${m.persona} persona + team preamble`)}`);
    }
    console.log('# coordinator, in this terminal:');
    console.log(formatCommand(bin, coordinatorArgs(run, catalog)));
    return;
  }

  // A dynamic team may start with the coordinator alone; `rein team add` checks tmux and trust later.
  if (members) {
    requireTmux();
    requireTrusted(cwd);
  }

  const run = claimNewRun(def, team, cwd, { tuningOf });
  const started: string[] = [];
  try {
    for (const m of run.members) {
      if (!newDetachedSession(m.tmux, cwd, memberCommand(run.run, m.name), forwardedEnv())) {
        // Some other process took a tmux session with this name since createRun checked.
        throw new UsageError(
          `A tmux session named ${m.tmux} already exists, so team ${run.run} was not started. ` +
            `Close it (tmux kill-session -t ${m.tmux}) and run the command again.`,
        );
      }
      started.push(m.tmux);
    }
  } catch (err) {
    undoStart(run, started);
    throw err;
  }

  const mode = run.options.permission === 'yolo' ? 'yolo' : `${run.options.permission} mode`;
  const dynamic = run.options.dynamic;
  if (members) {
    console.log(`\n◇  Team ${run.run}: ${run.members.length} member${run.members.length === 1 ? '' : 's'} started in the background (${mode}):\n`);
    printMembers(run);
    console.log('\n   Open a member in another terminal with its attach command (detach: Ctrl+B then D).');
  } else {
    console.log(`\n◇  Team ${run.run}: no members yet (${mode}).\n`);
  }
  if (dynamic) console.log(`   Dynamic: the coordinator recruits and removes members, up to ${dynamic.max} active at once.`);
  console.log(`   Status: rein team status · Stop: rein team stop ${run.run}\n`);
  console.log('└  Starting the coordinator…\n');

  launchCoordinator(run, coordinatorArgs(run, catalog));
}

/**
 * Undoes a start that failed midway, so no record points at sessions that are not the members'.
 * The record goes under the run's lock: a member started a moment ago may be recording its
 * auto-compact, and must not write the record back after it is gone.
 */
function undoStart(run: TeamRun, started: string[]): void {
  for (const name of started) killSession(name);
  try {
    withRunLock(run.run, () => deleteRun(run.run));
  } catch {
    deleteRun(run.run); // The lock stayed busy; delete anyway.
  }
}

function requireTrusted(cwd: string): void {
  if (!isFolderTrusted(cwd)) {
    throw new UsageError(
      `Claude Code has not trusted ${cwd} yet, and background members cannot answer its trust prompt. ` +
        'Run "rein --plain" here once, accept the prompt, exit, and run the command again.',
    );
  }
}

/**
 * Records the auto-compact window a session starts with, for the rein hub, in the session's own
 * file (`<run>/sessions/<session>.json`): each process records its own when it starts, so members a
 * resume left running keep theirs, and no session takes the run's lock to start. Informative only:
 * a record that cannot be read or written must not keep the session from starting.
 */
export function recordSessionAutocompact(runId: string, member: string | null, opts: LockOptions = {}, env = process.env): void {
  const { autocompact } = withAutocompact(env);
  const dir = opts.dir ?? stateDir();
  try {
    const run = readRun(runId, dir);
    const target = member === null ? run.coordinator : run.members.find((m) => m.name === member);
    if (target) writeSessionRecord(run.run, target.session, { autocompact }, dir);
  } catch {
    // The hub falls back to the run record's fields.
  }
}

/** Runs the coordinator in this terminal, with the team's run id in its environment. */
function launchCoordinator(run: TeamRun, args: string[]): void {
  recordSessionAutocompact(run.run, null);
  launch(claudeBin(), args, {
    env: { [RUN_ENV]: run.run },
    onExit: () => {
      console.log(`\nrein: team ${run.run} members are still running in the background.`);
      console.log(`      See them with: rein team status ${run.run} · stop them with: rein team stop ${run.run}`);
    },
  });
}

/** Internal `rein team member <run> <member>`: what each member's tmux session runs. */
export function runMemberSession(runId: string, memberName: string, catalog: PersonaCatalog, revival?: Revival): void {
  const run = readRun(runId);
  const member = run.members.find((m) => m.name === memberName);
  if (!member) throw new UsageError(`Team ${runId} has no member "${memberName}".`);
  if (member.removedAt) throw new UsageError(`${memberName} was removed from team ${runId}.`);
  process.chdir(run.cwd);
  recordSessionAutocompact(run.run, member.name);
  launch(claudeBin(), memberArgs(run, member, catalog, undefined, revival), { env: { ...MEMBER_ENV, [RUN_ENV]: run.run } });
}

/**
 * The record of a member `rein team add` would start, or a UsageError. Its name is never one used
 * before in the run, removed members included: the name is what `findSavedSession` resumes by. In a
 * dynamic team the limits apply here, in code. The member records the model and effort it runs
 * with: the recruit's (dynamic teams), else the team's, else its persona's.
 */
export function newMember(run: TeamRun, persona: string, name?: string, now: Date = new Date(), tuningOf: TuningOf = NO_TUNING): RunMember {
  const dynamic = run.options.dynamic;
  if (dynamic) {
    if (dynamic.allow && !dynamic.allow.includes(persona)) {
      throw new UsageError(`Persona "${persona}" is not allowed in team ${run.run}. Allowed: ${dynamic.allow.join(', ')}.`);
    }
    if (activeMembers(run).length >= dynamic.max) throw limitError(run, dynamic.max);
  }
  const taken = run.members.map((m) => m.name);
  const memberName = name ? (/-\d+$/.test(name) ? name : nextSessionName(name, taken)) : memberNameFor(persona, taken);
  if (!isValidName(memberName) || /^coordinator(-\d+)?$/.test(memberName) || taken.includes(memberName)) {
    throw new UsageError(`Member name "${memberName}" is invalid or already in team ${run.run}.`);
  }
  const tuning = pickTuning(
    dynamic ? { model: dynamic.model, effort: dynamic.effort } : undefined,
    { model: run.options.model, effort: run.options.effort },
    tuningOf(persona, run.options.lang),
  );
  return {
    name: memberName,
    persona,
    session: sessionNameFor(run.run, memberName),
    tmux: tmuxNameFor(run.run, memberName),
    ...tuningFields(tuning),
    addedAt: now.toISOString(),
  };
}

/** What `rein team add <target>` means: a new member of a persona, or a removed member brought back. */
export type AddTarget = { kind: 'new'; persona: string } | { kind: 'revive'; member: RunMember };

export interface AddOptions {
  /** `--new`: a new member even when one of that persona was removed. */
  fresh?: boolean;
  /** `--name`: a new member with this name. */
  name?: string;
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
  stateOf: (member: RunMember) => string = memberState,
  now: Date = new Date(),
): AddTarget {
  const exact = run.members.find((m) => m.name === target);
  if (exact) {
    if (opts.fresh) {
      throw new UsageError(`--new starts a new member; pass a persona (rein team add ${exact.persona} --new), not the member ${target}.`);
    }
    if (opts.name) {
      throw new UsageError(`--name names a new member; pass a persona (rein team add ${exact.persona} --name ${opts.name}), not the member ${target}.`);
    }
    if (!exact.removedAt) throw new UsageError(`${target} is already in team ${run.run} (${stateOf(exact)}).`);
    return { kind: 'revive', member: exact };
  }
  if (!personas.has(target)) {
    throw new UsageError(`Unknown persona or member "${target}". Personas: ${[...personas].join(', ')}.`);
  }
  if (opts.fresh || opts.name) return { kind: 'new', persona: target };
  const removed = run.members.filter((m) => m.persona === target && m.removedAt);
  if (removed.length === 0) return { kind: 'new', persona: target };
  if (removed.length === 1) return { kind: 'revive', member: removed[0]! };
  const list = removed.map((m) => `${m.name} (removed ${timeAgo(new Date(m.removedAt!), now)})`).join(', ');
  throw new UsageError(
    `Team ${run.run} has several removed ${target} members: ${list}. ` +
      `Bring one back with rein team add <name>, or start a new one with rein team add ${target} --new.`,
  );
}

export interface AddResult {
  member: RunMember;
  /** Brought back after a removal (rather than a new member). */
  revived: boolean;
  /** When a brought-back member had been removed. */
  removedAt?: string;
  /** Whether its session resumes a saved conversation. */
  resumes: boolean;
}

function limitError(run: TeamRun, max: number): UsageError {
  return new UsageError(
    `Team ${run.run} already has ${max} active members (its limit). Remove one with rein team remove <member> first.`,
  );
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
  tuningOf: TuningOf = NO_TUNING,
): Omit<AddResult, 'resumes'> {
  const resolved = resolveAddTarget(run, target, opts, personas, memberState, now);
  if (resolved.kind === 'new') {
    const added = newMember(run, resolved.persona, opts.name, now, tuningOf);
    run.members.push(added);
    return { member: added, revived: false };
  }
  const member = resolved.member;
  if (!personas.has(member.persona)) {
    throw new UsageError(`${member.name} uses the persona "${member.persona}", which no longer exists.`);
  }
  const max = run.options.dynamic?.max;
  if (max !== undefined && activeMembers(run).length >= max) throw limitError(run, max);
  const removedAt = member.removedAt;
  delete member.removedAt;
  member.revivedAt = now.toISOString();
  return { member, revived: true, removedAt };
}

/**
 * `rein team add`: a new member, or a removed one brought back with its conversation. Resolved,
 * checked and recorded under the run's lock against the record on disk, so concurrent adds cannot
 * both pass the limit or overwrite each other; the session starts outside the lock.
 */
export function addMember(run: TeamRun, target: string, opts: AddOptions, catalog: PersonaCatalog, now: Date = new Date()): AddResult {
  requireTmux();
  requireTrusted(run.cwd);
  const tuningOf = catalogTuning(catalog);
  const { result } = updateRun(run.run, (latest) => recordAdd(latest, target, opts, new Set(catalog.keys()), now, tuningOf));
  const { member, revived, removedAt } = result;
  // A leftover of a removal whose kill failed: nothing legitimate runs there.
  if (revived && hasSession(member.tmux)) killSession(member.tmux);
  if (!newDetachedSession(member.tmux, run.cwd, memberCommand(run.run, member.name, revived ? (removedAt ?? '') : undefined), forwardedEnv())) {
    // A concurrent `rein team resume` started the member just brought back: it is up, only without
    // the notice, so keep it.
    if (revived && alreadyUp(member)) return { member, revived, removedAt, resumes: sessionResumeId(run, member.session) !== undefined };
    // Some other process owns a tmux session with this name: never record a member pointing at it.
    updateRun(run.run, (latest) => {
      if (!revived) {
        latest.members = latest.members.filter((m) => m.name !== member.name);
        return;
      }
      const back = latest.members.find((m) => m.name === member.name)!;
      back.removedAt = removedAt;
      delete back.revivedAt;
    });
    throw new UsageError(
      `A tmux session named ${member.tmux} already exists, so ${member.name} was not ${revived ? 'brought back' : 'added'}. ` +
        `Close it (tmux kill-session -t ${member.tmux}) and run the command again.`,
    );
  }
  return { member, revived, removedAt, resumes: revived && sessionResumeId(run, member.session) !== undefined };
}

/** What `rein team resume` does with a member: leave it, start it, or kill its dead pane and start it. */
export type MemberAction = 'keep' | 'start' | 'restart';

export interface ResumePlan {
  /** `alive`: the coordinator is open in another terminal, so it is not opened again. */
  coordinator: { action: 'open' | 'alive'; state?: string };
  members: { member: RunMember; state: string; action: MemberAction }[];
}

export interface SessionStates {
  member: (member: RunMember) => string;
  coordinator: (session: string) => string | undefined;
}

const LIVE_STATES: SessionStates = {
  member: (m) => memberState(m),
  coordinator: (session) => liveSessionState(session),
};

/**
 * Decides what to bring back. A member that is up, or still starting (its pane is alive), is kept so
 * that two processes never share a session; a stopped one is started; an exited one is restarted.
 */
export function planResume(run: TeamRun, states: SessionStates = LIVE_STATES): ResumePlan {
  const coordinatorState = states.coordinator(run.coordinator.session);
  return {
    coordinator: coordinatorState ? { action: 'alive', state: coordinatorState } : { action: 'open' },
    members: activeMembers(run).map((member) => {
      const state = states.member(member);
      const action: MemberAction = !isDown(state) ? 'keep' : state === 'exited' ? 'restart' : 'start';
      return { member, state, action };
    }),
  };
}

function checkPersonas(run: TeamRun, catalog: PersonaCatalog): void {
  for (const persona of [run.coordinator.persona, ...activeMembers(run).map((m) => m.persona)]) {
    if (!catalog.has(persona)) {
      throw new UsageError(`Team ${run.run} uses the persona "${persona}", which no longer exists. Available: ${[...catalog.keys()].join(', ')}.`);
    }
  }
}

export interface ResumeOptions {
  printCmd?: boolean;
  now?: Date;
  /** Whether this terminal can host the coordinator (default: stdin and stdout are TTYs). */
  interactive?: boolean;
}

/**
 * What to do with the coordinator once members are back: leave it (`alive`, open elsewhere), open
 * it here, or, without a terminal (e.g. a member running resume through its Bash tool, where
 * claude would hang the tool), say how to open it.
 */
export function coordinatorStep(alive: boolean, interactive: boolean): 'alive' | 'open' | 'tell' {
  if (alive) return 'alive';
  return interactive ? 'open' : 'tell';
}

export interface PaneProbe {
  hasSession: (name: string) => boolean;
  isPaneDead: (name: string) => boolean;
}

/**
 * Checked again right before killing an exited member's session: another `rein team resume` may
 * have restarted it since the plan was made, and its live pane must not be killed.
 */
export function stillExited(tmuxName: string, probe: PaneProbe = { hasSession, isPaneDead }): boolean {
  return !probe.hasSession(tmuxName) || probe.isPaneDead(tmuxName);
}

/** Whether a member's session is up: Claude reports it live, or its tmux pane is running. */
export function alreadyUp(
  member: RunMember,
  probe: PaneProbe & { live: (session: string) => boolean } = {
    hasSession,
    isPaneDead,
    live: (session) => liveSessionState(session) !== undefined,
  },
): boolean {
  return probe.live(member.session) || !stillExited(member.tmux, probe);
}

function revivedList(resumed: string[], fresh: string[]): string {
  const parts = [resumed.length ? `resumed: ${resumed.join(', ')}` : '', fresh.length ? `started fresh: ${fresh.join(', ')}` : ''];
  return parts.filter(Boolean).join(' · ') || 'no member needed reviving';
}

/** `rein team resume`: brings back the members that are down, then reopens the coordinator here. */
export function resumeTeam(run: TeamRun, catalog: PersonaCatalog, opts: ResumeOptions = {}): void {
  checkPersonas(run, catalog);
  const plan = planResume(run);
  const revive = plan.members.filter((p) => p.action !== 'keep');
  const resumeIds = new Map(revive.map((p) => [p.member.name, sessionResumeId(run, p.member.session)]));
  const coordinatorId = plan.coordinator.action === 'open' ? sessionResumeId(run, run.coordinator.session) : undefined;
  const bin = claudeBin();

  if (opts.printCmd) {
    for (const { member, state, action } of plan.members) {
      if (action === 'keep') {
        console.log(`# ${member.name}: keep (${state})`);
        continue;
      }
      const id = resumeIds.get(member.name);
      console.log(`# ${member.name}: ${action} (${state}), ${id ? `resuming session ${id}` : 'as a new session'}`);
      if (action === 'restart') console.log(formatCommand('tmux', ['kill-session', '-t', `=${member.tmux}`]));
      console.log(formatCommand('tmux', ['new-session', '-d', '-s', member.tmux, '-c', run.cwd, '--', ...memberCommand(run.run, member.name)]));
      console.log(`#   which runs: ${formatCommand(bin, memberArgs(run, member, catalog, id), `${member.persona} persona + team preamble`)}`);
    }
    if (plan.coordinator.action === 'alive') {
      console.log(`# coordinator: already open (${plan.coordinator.state}); not opened again`);
    } else {
      console.log(`# coordinator, in this terminal (cd ${run.cwd}):`);
      console.log(formatCommand(bin, coordinatorArgs(run, catalog, coordinatorId), `${run.coordinator.persona} persona + team`));
    }
    return;
  }

  if (revive.length) {
    requireTmux();
    requireTrusted(run.cwd);
  }
  const resumedAt = (opts.now ?? new Date()).toISOString();
  run = updateRun(run.run, (latest) => {
    latest.stoppedAt = null;
    latest.resumedAt = resumedAt;
  }).run;
  // A member removed since the plan was made stays down.
  const stillActive = new Set(activeMembers(run).map((m) => m.name));

  const kept = plan.members.filter((p) => p.action === 'keep').map((p) => p.member.name);
  const resumed: string[] = [];
  const fresh: string[] = [];
  for (const { member, action } of revive.filter((p) => stillActive.has(p.member.name))) {
    if (action === 'restart') {
      if (!stillExited(member.tmux)) {
        kept.push(member.name);
        continue;
      }
      killSession(member.tmux);
    }
    // The member process makes the same resume-or-new choice itself (sessionResumeId).
    if (!newDetachedSession(member.tmux, run.cwd, memberCommand(run.run, member.name), forwardedEnv())) {
      kept.push(member.name); // Another rein brought it up a moment ago.
      continue;
    }
    (resumeIds.get(member.name) ? resumed : fresh).push(member.name);
  }

  const summary = [
    kept.length ? `kept ${kept.join(', ')}` : '',
    resumed.length ? `resumed ${resumed.join(', ')}` : '',
    fresh.length ? `started fresh ${fresh.join(', ')}` : '',
  ].filter(Boolean);
  console.log(`\n◇  Team ${run.run}: ${summary.join(' · ') || 'no members'}\n`);
  if (activeMembers(run).length) printMembers(run);

  // Checked again right before opening: another terminal may have reopened it meanwhile.
  const coordinatorState = liveSessionState(run.coordinator.session);
  const interactive = opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const step = coordinatorStep(coordinatorState !== undefined, interactive);
  if (step === 'alive') {
    console.log(`\nCoordinator ${run.coordinator.session} is already open (${coordinatorState}); ${revivedList(resumed, fresh)}.`);
    return;
  }
  if (step === 'tell') {
    console.log(`\nThe coordinator ${run.coordinator.session} is not open, and this is not a terminal (${revivedList(resumed, fresh)}).`);
    console.log(`Open it in a terminal with: rein team resume ${run.run}`);
    return;
  }
  console.log(`\n└  ${coordinatorId ? 'Resuming' : 'Starting'} the coordinator…\n`);
  process.chdir(run.cwd);
  const note: ResumeNote = { at: new Date(resumedAt), restarted: resumed, fresh };
  launchCoordinator(run, coordinatorArgs(run, catalog, coordinatorId, note));
}
