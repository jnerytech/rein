import { recordedLang } from '../menu-language.js';
import { existsSync } from 'node:fs';
import { logSession } from './session-log.js';
import { dirname } from 'node:path';
import { textsFor } from '../menu-texts.js';
import { FolderError, UsageError, type Worded } from '../errors.js';
import { formatCommand, inFolder, terminalShell, withEnv } from '../command.js';
import { plain, shellQuote } from '../fs-util.js';
import { contextRoot } from '../locations.js';
import { specsTracked } from '../project.js';
import { started } from '../start-notice.js';
import { isRepoBoardDir, isRepoRunDir, isRepoSpecsDir, prepareBoardDir, prepareRunDir, prepareSpecsDir } from '../storage.js';
import { renderBoard, templateWarning } from '../templates.js';
import type { HostSpec, SessionHost } from './host.js';
import { checkConnection, describeConnection } from './connection-check.js';
import { folderHooks, runFolder } from './account.js';
import { memoryForHub } from '../memory/progress.js';
import { hubFolders } from './hub.js';
import { memberHost, type RestartFrom, type TeamPorts } from './ports.js';
import { quotaWatcher } from './quota-watch.js';
import { bothTicks, leadSpec, type LeadStart } from './lead-session.js';
import { removeLeadEnd } from './lead-end.js';
import { closingNotice, openLead } from './lead-open.js';
import { isLeadThere, leadSessionId, stopExitedLead } from './lead-place.js';
import { leadOpensAgain, markWaiting, takeRestartRequest } from './lead-wait.js';
import { closeMemberSession } from './member-session.js';
import { modelCallsWatcher } from './model-calls.js';
import { isProjectBoard, takeBoard } from './project-board.js';
import { profileEnv, type ProfileSession } from '../profile-session.js';
import { runDir, stateDir, type RunMember, type TeamRun } from './registry.js';
import { translatorBefore } from './profiles.js';
import { RUN_ENV } from './session-args.js';
import { ensureWorktree, undoWorktree, worktreeSpec, WorktreeError, type EnsureMode } from './workspace.js';
import { saidIn, usage } from '../say.js';

/** A command shown, not run: what a member's session runs inside the host (for --print-cmd). */
export interface Shown {
  bin: string;
  args: string[];
  /** Placeholder for the long persona prompt (see `formatCommand`). */
  label?: string;
}

/** What the lead's folders need before it starts, wherever it runs. */
export interface LeadFolders {
  /** Folders made first: the one its guard lets it write in, the run's, where its session records are, and its work folder when that is somewhere else. */
  dirs: string[];
  /** The run's work folder when it is in the repository (ADR 0007), made after the checks of `prepareRunDir`; a run's other work folder is made with the others. */
  workDir?: string;
  /** The project's `.rein/specs`, made the same way (`prepareSpecsDir`); a specs folder elsewhere is made with the others. */
  specsDir?: string;
  /** Git tracks the specs, so their folder gets no `.gitignore`. */
  specsTracked?: boolean;
  /** The project's `.rein/board`, made the same way (`prepareBoardDir`). */
  boardDir?: string;
  /** The task board rein writes when the run has none yet, from `template` (ADR 0011, section 5). */
  board?: { file: string; template: string; text: string; warning?: string };
}

/** What `--print-cmd` shows of a member on another program: its command is opencode's own, not one rein builds. */
export const programShows = (member: RunMember): { bin: string; args: string[]; label: string } => ({ bin: 'opencode', args: ['--model', member.model!], label: `${member.persona} persona on opencode` });

/**
 * One thing a team use case does outside itself. `note` is the comment --print-cmd shows before
 * the step's commands.
 */
export type Step =
  /** Reserves the run id in the registry; a run that took it meanwhile fails with `ClaimTakenError`. */
  | { kind: 'claim'; run: TeamRun }
  /**
   * Starts a member's session. `ifExists` says what did not happen when the session is already there
   * (e.g. "team x was not started"): the plan then fails, undoing what it started and claimed.
   * Without it, `runPlan` reports the member in `existed` and goes on.
   */
  | { kind: 'start-session'; member: RunMember; hostId: string; spec: HostSpec; lang: string; network?: Record<string, string>; repoOnly?: boolean; ifExists?: Worded; note?: string; shows?: () => Shown }
  /**
   * Makes the member's git worktree (ADR 0005), under the run's lock, before its session starts. `new`
   * fails when the branch or the folder exists and, when the plan fails later, takes the worktree away
   * again; `again` makes it from the member's own branch when the worktree is gone, and leaves it be.
   */
  | { kind: 'create-worktree'; run: TeamRun; member: RunMember; mode: EnsureMode }
  /** Ends a member's session; with `onlyIfExited`, only when its command is not running (else the member's start is skipped too). */
  | { kind: 'stop-session'; member: RunMember; hostId: string; run: string; lang: string; onlyIfExited?: boolean; note?: string }
  /**
   * Changes the run record under its lock. Later session steps of a member the record has removed are skipped.
   * `takes`: the run whose board this update marks as used again (`takeBoard`).
   */
  | { kind: 'update-run'; run: string; describe: string; change: (run: TeamRun) => void; takes?: TeamRun }
  /** What the person running rein is told at this point; not a command, so --print-cmd leaves it out. */
  | { kind: 'say'; say: () => void }
  /** Runs the lead in this terminal, with the run id in its environment. */
  | {
      kind: 'exec-lead';
      run: string;
      session: string;
      /** The folder the lead runs in: its project's files are checked first (ADR 0012, section 6). */
      cwd: string;
      /** The team's language, for what rein says when the lead exits. */
      lang: string;
      /** The team's proxies and certificates (`options.network`), to compare the project's files with. */
      network?: Record<string, string>;
      repoOnly?: boolean;
      bin: string;
      args: string[];
      /** The lead loads the hub and gets the current prompt, so it can lead a member on another program (ADR 0021, section 1). */
      otherPrograms?: boolean;
      /** With a translator (an `openai` profile): the one function that makes the arguments from the live session; `args` is empty and the translator starts just before `claude` (ADR 0019, section 2). */
      rebuild?: (live: ProfileSession) => string[];
      /** What the lead's environment gets; an undefined value takes that variable out (the account variables, ADR 0012, section 10). */
      env: Record<string, string | undefined>;
      label?: string;
      note?: string;
      /** The lead's profile (ADR 0018): the variables that look like a profile's key are taken out of its environment, and in `token` mode its key is put there when it runs. */
      profile?: ProfileSession;
    } & LeadFolders
  /**
   * Starts the lead's session in tmux, or takes the one a resume finds running, and opens it in this terminal (ADR
   * 0027). The session's own process reads the account and the profile: nothing of them is in the step.
   */
  | ({
      kind: 'open-lead';
      run: string;
      hostId: string;
      spec: HostSpec;
      cwd: string;
      lang: string;
      network?: Record<string, string>;
      repoOnly?: boolean;
      note?: string;
      /** The `claude` command the session runs, for --print-cmd. */
      shows?: () => Shown;
    } & LeadFolders);

export interface Plan {
  steps: Step[];
  /** A run whose stop ends the plan: once it is marked stopped, no worktree is made and no session starts. */
  endedByStop?: string;
  /** A member whose folder cannot be entered or made is left out, and told in `unentered`: the others start. Without it, the plan fails. */
  goesOnWithout?: true;
  /**
   * The project's files of a member stopped its start, by a "no" or by what they hold: the sessions this plan started end,
   * no other, and the run's record is changed by this. False from it: another resume came after, and counts on them, so
   * they stay, as they do without it.
   */
  takeBack?: { run: string; lang: string; change: (latest: TeamRun) => boolean };
}

export interface PlanResult {
  /** Members whose session started. */
  started: string[];
  /** Members whose session was already there (only for steps without `ifExists`). */
  existed: string[];
  /** Members left alone: their session was not exited when a stop `onlyIfExited` came. */
  running: string[];
  /** Members not started because their folder cannot be entered or made (`goesOnWithout`), and why. */
  unentered: { name: string; why: string }[];
  /** The plan ended early: its run was stopped meanwhile (`endedByStop`). */
  stopped?: true;
  /** The record as the last `update-run` left it. */
  run?: TeamRun;
}

/** The run id a `claim` wanted was taken by another rein meanwhile: plan again with the next id. */
export class ClaimTakenError extends Error {
  constructor(readonly run: string) {
    super(`Team run ${run} was taken by another rein.`);
  }
}

/** A session is already there under the id rein wanted; tells how to end it, in the host's own terms. */
export function existsError(host: SessionHost, id: string, what: Worded): UsageError {
  const stop = host.describeStop(id).map(([bin, ...args]) => formatCommand(bin!, args)).join(' && ');
  return usage((t) => t.teamErrors.sessionExists(host.kind, id, what(t), stop));
}

/** The board a team starts with: the project's template or rein's, with the run and the date filled in. */
function newBoard(run: TeamRun): { file: string; template: string; text: string; warning?: string } | undefined {
  const file = run.options.board;
  if (file === undefined || existsSync(file)) return undefined;
  const board = renderBoard(contextRoot(run.cwd), run.options.lang, run.run, run.startedAt);
  return { file, template: board.path, text: board.text, warning: templateWarning(board, run.options.lang) };
}

/** The lead's folders, and the task board when the run has none yet. */
function leadFolders(run: TeamRun, env: NodeJS.ProcessEnv): LeadFolders {
  const { workDir: work, specs } = run.options;
  const repoSpecs = specs !== undefined && isRepoSpecsDir(specs);
  // The board the project's teams share has a folder of its own; a run's board is in the run's.
  const shared = isProjectBoard(run.options.board) ? dirname(run.options.board!) : undefined;
  const repoBoard = shared !== undefined && isRepoBoardDir(shared);
  return {
    dirs: [runDir(run.run, env), ...(!isRepoRunDir(work) && work !== runDir(run.run, env) ? [work] : []), ...(specs !== undefined && !repoSpecs ? [specs] : []), ...(shared !== undefined && !repoBoard ? [shared] : [])],
    workDir: isRepoRunDir(work) ? work : undefined,
    specsDir: repoSpecs ? specs : undefined,
    specsTracked: repoSpecs && specsTracked(contextRoot(run.cwd), env),
    boardDir: repoBoard ? shared : undefined,
    board: newBoard(run),
  };
}

/**
 * The step that turns this terminal into the lead: the run id and the folders its guard lets it
 * write in (from `env`, rein's own environment) go in its environment.
 */
export function leadExec(run: TeamRun, bin: string, args: string[], env: NodeJS.ProcessEnv, label?: string, profile?: ProfileSession, rebuild?: (live: ProfileSession) => string[]): Extract<Step, { kind: 'exec-lead' }> {
  return {
    kind: 'exec-lead',
    run: run.run,
    session: run.lead.session,
    cwd: run.cwd,
    lang: recordedLang(run.options),
    network: run.options.network,
    repoOnly: run.options.repoOnly,
    bin,
    args,
    rebuild,
    env: { ...folderHooks(env, runFolder(run, env)), [RUN_ENV]: run.run, ...hubFolders(stateDir(env), runFolder(run, env).dir), ...memoryForHub(run.cwd, run.lead.gateway, env) },
    ...leadFolders(run, env),
    label,
    profile,
  };
}

/** The step that runs the lead in tmux and opens it in this terminal. */
export function leadOpen(run: TeamRun, env: NodeJS.ProcessEnv, start: LeadStart = {}, shows?: () => Shown): Step {
  return {
    kind: 'open-lead',
    run: run.run,
    hostId: leadSessionId(run.run),
    spec: leadSpec(run, env, start),
    cwd: run.cwd,
    lang: recordedLang(run.options),
    network: run.options.network,
    repoOnly: run.options.repoOnly,
    shows,
    ...leadFolders(run, env),
  };
}

function isRemoved(member: RunMember, run: TeamRun | undefined): boolean {
  return Boolean(run?.members.find((m) => m.name === member.name)?.removedAt);
}

function prepareLeadFolders(step: LeadFolders, ports: TeamPorts): void {
  for (const dir of step.dirs) ports.mkdir(dir);
  if (step.workDir !== undefined) prepareRunDir(step.workDir);
  if (step.specsDir !== undefined) prepareSpecsDir(step.specsDir, step.specsTracked);
  if (step.boardDir !== undefined) prepareBoardDir(step.boardDir);
  if (step.board) {
    if (step.board.warning) ports.out.warn(`rein: ${step.board.warning}`);
    ports.writeNew(step.board.file, step.board.text);
  }
}

type StepOf<Kind extends Step['kind']> = Extract<Step, { kind: Kind }>;

/** What a run of a plan has done so far, for its later steps and for taking it back. */
interface Progress {
  result: PlanResult;
  startedIds: { host: SessionHost; id: string }[];
  /** The run the plan claimed. */
  claimed?: string;
  /** Members a stop left running, whose start is skipped too. */
  skip: Set<string>;
  /** The worktrees this plan made on new branches, as the run recorded them. */
  made: { run: TeamRun; member: RunMember }[];
  /** Whether the record of a lead that never ran was removed, once that was tried. */
  forgotten?: boolean;
}

function undo({ claimed, startedIds, made }: Progress, ports: TeamPorts): void {
  if (claimed !== undefined) for (const { host, id } of startedIds) host.stop(id);
  // After the sessions are gone, and by the clean check of any removal: one that holds work stays.
  for (const { run, member } of made) undoWorktree(run, member, ports);
  if (claimed !== undefined) ports.runs.remove(claimed);
}

/** For a lead that never ran; true when the record went. A team with members stays: their sessions are up. */
function removeUnstarted(claimed: string | undefined, ports: TeamPorts): boolean {
  if (claimed === undefined) return false;
  try {
    return ports.runs.remove(claimed, { keepIf: (run) => run.members.length > 0 });
  } catch {
    return false; // The failure of the start is the one to report.
  }
}

/** Removes that record once, however many ways the lead's failure is told. */
function forgetUnstarted(progress: Progress, ports: TeamPorts): boolean {
  progress.forgotten ??= removeUnstarted(progress.claimed, ports);
  return progress.forgotten;
}

function claim(step: StepOf<'claim'>, progress: Progress, ports: TeamPorts): void {
  takeBoard(step.run, ports, () => {
    if (!ports.runs.claim(step.run)) throw new ClaimTakenError(step.run.run);
  });
  progress.claimed = step.run.run;
}

function updateRun(step: StepOf<'update-run'>, { result }: Progress, ports: TeamPorts): void {
  const record = () => {
    result.run = ports.runs.update(step.run, step.change).run;
  };
  if (step.takes) takeBoard(step.takes, ports, record);
  else record();
}

function createWorktree(step: StepOf<'create-worktree'>, goesOnWithout: boolean, progress: Progress, ports: TeamPorts): void {
  if (progress.skip.has(step.member.name) || isRemoved(step.member, progress.result.run)) return;
  try {
    const { run: latest, result: created } = ports.runs.update(step.run.run, (current) => {
      const member = current.members.find((m) => m.name === step.member.name);
      return member && !member.removedAt && ensureWorktree(current, member, step.mode, ports) === 'created' ? member : undefined;
    });
    if (created && step.mode === 'new') progress.made.push({ run: latest, member: created });
  } catch (err) {
    if (goesOnWithout && err instanceof WorktreeError) {
      // Its session is not started either: it would have no folder.
      progress.skip.add(step.member.name);
      progress.result.unentered.push({ name: step.member.name, why: err.message.replace(`${step.member.name}: `, '') });
      return;
    }
    undo(progress, ports);
    throw err;
  }
}

function stopSession(step: StepOf<'stop-session'>, { result, skip }: Progress, ports: TeamPorts): void {
  if (isRemoved(step.member, result.run)) return;
  const host = memberHost(step.member, ports);
  if (step.onlyIfExited && host.probe(step.hostId) === 'running') {
    skip.add(step.member.name);
    result.running.push(step.member.name);
    return;
  }
  if (closeMemberSession(step.run, step.member.name, step.hostId, host) === 'other') {
    ports.out.warn(`rein: ${textsFor(step.lang).leadTmux.memberLeftAlone(step.member.name, step.hostId)}`);
  }
}

/** Ends what the plan started, when the project's files of a later member stopped it: with no lead, nobody would lead them. */
function takeBack({ run, lang, change }: NonNullable<Plan['takeBack']>, { result, startedIds }: Progress, ports: TeamPorts): void {
  // The record first: it says whether another resume came meanwhile.
  if (!ports.runs.update(run, change).result) return;
  for (const { host, id } of startedIds) host.stop(id);
  if (result.started.length > 0) ports.out.warn(`rein: ${textsFor(lang).launch.takenBack(result.started.join(', '))}`);
}

function startSession(step: StepOf<'start-session'>, plan: Plan, progress: Progress, ports: TeamPorts): void {
  const { result, skip, startedIds } = progress;
  if (skip.has(step.member.name) || isRemoved(step.member, result.run)) return;
  let host: SessionHost;
  let outcome: 'started' | 'exists';
  try {
    host = memberHost(step.member, ports);
    // The member's worktree exists by now: its branch's files are what its session would read. One on another program
    // reads none of Claude Code's project files, and sends through its own provider (ADR 0021).
    if (step.member.program === undefined) checkMember(step, plan, progress, ports);
    outcome = host.start(step.hostId, step.spec);
    if (outcome === 'exists' && step.ifExists !== undefined) throw existsError(host, step.hostId, step.ifExists);
  } catch (err) {
    logSession(result.run, step.member, 'start', 'tmux', ports.env, false);
    if (plan.goesOnWithout && err instanceof FolderError) {
      result.unentered.push({ name: step.member.name, why: saidIn(err, textsFor(step.lang)) });
      return;
    }
    undo(progress, ports);
    throw err;
  }
  if (outcome === 'started') {
    logSession(result.run, step.member, 'start', 'tmux', ports.env);
    startedIds.push({ host, id: step.hostId });
    result.started.push(step.member.name);
  } else {
    result.existed.push(step.member.name);
  }
}

/** The check of the project's files, right before the member's session starts. */
function checkMember(step: StepOf<'start-session'>, plan: Plan, progress: Progress, ports: TeamPorts): void {
  try {
    checkConnection(ports, step.spec.cwd, step.lang, step.network, step.repoOnly);
  } catch (err) {
    if (plan.takeBack) takeBack(plan.takeBack, progress, ports);
    throw err;
  }
}

/** Runs the lead in this terminal. */
function execLead(step: StepOf<'exec-lead'>, progress: Progress, ports: TeamPorts): void {
  try {
    prepareLeadFolders(step, ports);
    ports.sessions.record(step.run, step.session, step.otherPrograms);
    logSession(progress.result.run, undefined, 'start', 'terminal', ports.env);
    // The lead's terminal says the team goes on whether `claude` ended or the translator it needed did not start.
    const stillRunning = (): void => closingNotice(step.run, step.lang, ports);
    const translated = step.rebuild !== undefined && step.profile?.translator !== undefined;
    const notStarted = (): void => {
      waited();
      if (!forgetUnstarted(progress, ports)) stillRunning();
    };
    // This rein waits for the lead: its `/restart` ends it and leaves the request found after (ADR 0033, section 5).
    takeRestartRequest(step.run, ports.env);
    const waited = markWaiting(step.run, ports.env);
    let next: RestartFrom | undefined;
    ports.exec(step.bin, step.args, {
      // Nothing of the lead's key travels in the step: it is read from the file here, for `claude` alone.
      env: { ...step.env, ...(translated ? {} : profileEnv(step.profile, ports.env)) },
      ...(translated ? translatorBefore(step.profile, step.rebuild!, ports.env, step.lang, ports.env, notStarted) : {}),
      tick: bothTicks(quotaWatcher(step.run, 'lead', ports), modelCallsWatcher(step.run, 'lead', ports)),
      onExit: (end) => {
        waited();
        next = leadOpensAgain(step.run, end, ports);
        if (!next) stillRunning();
      },
      follow: () => {
        if (!next) return false;
        ports.restart(next);
        return true;
      },
      onNotStarted: () => {
        waited();
        forgetUnstarted(progress, ports);
      },
    });
  } catch (err) {
    forgetUnstarted(progress, ports);
    throw err;
  }
}

/** Starts the lead in tmux, or finds it there already, and opens it in this terminal. */
function openInTmux(step: StepOf<'open-lead'>, progress: Progress, ports: TeamPorts): void {
  try {
    prepareLeadFolders(step, ports);
    // What is left of a lead that ended goes, and with it what said how: that is not of the one that starts now.
    stopExitedLead(step.run, ports.host);
    if (ports.host.probe(step.hostId) === 'absent') removeLeadEnd(step.run, ports.env);
    // The session's name is the lock: of two resumes at once, the second one opens what the first started.
    if (ports.host.start(step.hostId, step.spec) === 'exists') {
      if (progress.claimed !== undefined) throw existsError(ports.host, step.hostId, (t) => t.teamErrors.notStarted(step.run));
      // A member can make a session of this name: attached to only when it runs the lead of this run.
      if (!isLeadThere(step.run, ports.host)) throw new UsageError(textsFor(step.lang).leadTmux.notOurs(step.hostId));
    } else logSession(progress.result.run, undefined, 'start', 'tmux', ports.env);
  } catch (err) {
    undo(progress, ports);
    throw err;
  }
  // What the start said counts as said from here: this terminal may stay attached for days, or be closed there.
  started();
  const code = openLead(step, ports);
  if (code !== 0) process.exitCode = code;
}

function runStep(step: Step, plan: Plan, progress: Progress, ports: TeamPorts): void {
  switch (step.kind) {
    case 'claim':
      claim(step, progress, ports);
      break;
    case 'update-run':
      updateRun(step, progress, ports);
      break;
    case 'create-worktree':
      createWorktree(step, plan.goesOnWithout === true, progress, ports);
      break;
    case 'stop-session':
      stopSession(step, progress, ports);
      break;
    case 'start-session':
      startSession(step, plan, progress, ports);
      break;
    case 'say':
      step.say();
      break;
    case 'exec-lead':
      execLead(step, progress, ports);
      break;
    case 'open-lead':
      openInTmux(step, progress, ports);
      break;
  }
}

/** Whether the plan ends before `step`: its run was stopped. */
function stoppedBefore(step: Step, plan: Plan, ports: TeamPorts): boolean {
  if (step.kind !== 'create-worktree' && step.kind !== 'start-session') return false;
  // Read before each start: a `rein team stop` that came after the plan was made has stopped the sessions up to now only.
  return plan.endedByStop !== undefined && Boolean(ports.runs.read(plan.endedByStop).stoppedAt);
}

/**
 * Runs the steps in order. When a plan with a `claim` fails at a session (already there, or the host
 * throws), it stops the sessions it started and removes the record it claimed, then rethrows. When the
 * lead of a team with no member never runs, the claimed record is removed too: nothing is left to resume.
 */
export function runPlan(plan: Plan, ports: TeamPorts): PlanResult {
  const result: PlanResult = { started: [], existed: [], running: [], unentered: [] };
  const progress: Progress = { result, startedIds: [], skip: new Set(), made: [] };
  // Before anything starts: the lead's terminal may be asked, and a start that is stopped leaves nothing behind.
  for (const step of plan.steps) if (step.kind === 'exec-lead' || step.kind === 'open-lead') checkConnection(ports, step.cwd, step.lang, step.network, step.repoOnly);
  for (const step of plan.steps) {
    if (stoppedBefore(step, plan, ports)) {
      result.stopped = true;
      break;
    }
    runStep(step, plan, progress, ports);
  }
  return result;
}

/** How the lines of a plan are shown: each command as the person's terminal takes it. */
interface Show {
  command: (bin: string, args: string[], promptLabel?: string, settingsLabel?: string) => string;
  shell: ReturnType<typeof terminalShell>;
  ports: TeamPorts;
}

function worktreeLines(step: StepOf<'create-worktree'>, { command, ports }: Show): string[] {
  const spec = worktreeSpec(step.run, step.member, ports);
  if (!spec) return [];
  const git = (args: string[]) => command('git', ['-C', spec.repo, ...args]);
  const existing = step.mode === 'again';
  const from = existing ? ' (made again if it is gone)' : ` from ${shellQuote(spec.base)}`;
  if (spec.own) return [`# ${step.member.name}: a folder with a repository of its own, on branch ${shellQuote(spec.branch)}${from}, at ${shellQuote(spec.path)}`];
  return [
    `# ${step.member.name}: its own git worktree on branch ${shellQuote(spec.branch)}${from}`,
    git(existing ? ['worktree', 'add', spec.path, spec.branch] : ['worktree', 'add', '-b', spec.branch, spec.path, spec.base]),
    git(['worktree', 'lock', '--reason', `rein team ${step.run.run}`, spec.path]),
  ];
}

function stopLines(step: StepOf<'stop-session'>, { command, ports }: Show): string[] {
  const host = memberHost(step.member, ports);
  const what = step.note ?? `${step.member.name}: stop ${host.kind} session ${step.hostId}`;
  const only = step.onlyIfExited ? ' (only if it has exited)' : '';
  return [`# ${what}${only}`, ...host.describeStop(step.hostId).map(([bin, ...args]) => command(bin!, args))];
}

/** How the host would start a session, and the `claude` it would run. */
function hostStartLines(host: SessionHost, hostId: string, spec: HostSpec, shows: (() => Shown) | undefined, { command, shell }: Show): string[] {
  const lines = host.describeStart(hostId, spec).map(({ argv: [bin, ...args], cwd }) => {
    const line = command(bin!, args);
    // What follows, the lead's command last, runs in the folder you are in, and a folder that is gone starts nothing.
    return cwd === undefined ? line : inFolder(cwd, line, shell);
  });
  const shown = shows?.();
  if (shown) lines.push(`#   which runs: ${command(shown.bin, shown.args, shown.label)}`);
  return lines;
}

function startLines(step: StepOf<'start-session'>, show: Show): string[] {
  const host = memberHost(step.member, show.ports);
  const what = step.note ?? `${step.member.name}: ${host.kind} session ${step.hostId}`;
  const check = describeConnection(show.ports, step.spec.cwd, step.network, step.repoOnly);
  return [`# ${what}`, ...(check ? [`# ${check}`] : []), ...hostStartLines(host, step.hostId, step.spec, step.shows, show)];
}

/** The folders, the board and the connection check of a lead's step, wherever it runs. */
function leadFolderLines(step: LeadFolders & { cwd: string; network?: Record<string, string>; repoOnly?: boolean }, { ports }: Show): string[] {
  const lines = [...step.dirs, step.workDir, step.specsDir, step.boardDir].flatMap((dir) => (dir === undefined ? [] : [`# make ${dir}`]));
  if (step.board) lines.push(`# write ${step.board.file}, the task board, from ${step.board.template}`);
  const check = describeConnection(ports, step.cwd, step.network, step.repoOnly);
  if (check) lines.push(`# ${check}`);
  return lines;
}

function tmuxLeadLines(step: StepOf<'open-lead'>, show: Show): string[] {
  const { host } = show.ports;
  const title = step.note ?? `lead: ${host.kind} session ${step.hostId}`;
  return [
    ...leadFolderLines(step, show),
    `# ${title}`,
    ...hostStartLines(host, step.hostId, step.spec, step.shows, show),
    '# then, in this terminal:',
    host.attachHint(step.hostId),
  ];
}

function terminalLeadLines(step: StepOf<'exec-lead'>, show: Show): string[] {
  const lines = [...leadFolderLines(step, show), `# ${step.note ?? 'lead, in this terminal:'}`];
  // The names of what the lead does not get, never a value.
  const unset = Object.entries(step.env).filter(([, value]) => value === undefined).map(([key]) => key);
  const removed = [...unset, ...(step.profile ? Object.keys(profileEnv(undefined, show.ports.env)) : [])];
  if (removed.length) lines.push(`# without ${removed.join(', ')}`);
  const env = Object.entries(step.env).flatMap(([key, value]): [string, string][] => (value === undefined ? [] : [[key, value]]));
  lines.push(withEnv(env, show.command(step.bin, step.args, step.label, 'lead settings'), show.shell));
  return lines;
}

function stepLines(step: Step, show: Show): string[] {
  switch (step.kind) {
    case 'claim':
      return [`# record team run ${step.run.run} in the team registry`];
    case 'update-run':
      return [`# record: ${step.describe}`];
    case 'create-worktree':
      return worktreeLines(step, show);
    case 'stop-session':
      return stopLines(step, show);
    case 'start-session':
      return startLines(step, show);
    case 'say':
      return [];
    case 'open-lead':
      return tmuxLeadLines(step, show);
    case 'exec-lead':
      return terminalLeadLines(step, show);
  }
}

/** What `runPlan` would do, as shell commands and `#` comments; it runs and writes nothing. */
export function describePlan(plan: Plan, ports: TeamPorts): string[] {
  const shell = terminalShell(ports.env, ports.platform ?? process.platform);
  const command: Show['command'] = (bin, args, promptLabel, settingsLabel) => formatCommand(bin, args, promptLabel, settingsLabel, shell);
  // A comment is one line, whatever its values hold: what follows a line break in it would run when the plan is pasted.
  return plan.steps.flatMap((step) => stepLines(step, { command, shell, ports })).map((line) => (line.startsWith('#') ? plain(line) : line));
}
