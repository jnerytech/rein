import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { textsFor } from '../menu-texts.js';
import { FolderError, UsageError } from '../errors.js';
import { formatCommand, inFolder, shellQuote, terminalShell, withEnv } from '../command.js';
import { contextRoot } from '../locations.js';
import { specsTracked } from '../project.js';
import { isRepoBoardDir, isRepoRunDir, isRepoSpecsDir, prepareBoardDir, prepareRunDir, prepareSpecsDir } from '../storage.js';
import { renderBoard, templateWarning } from '../templates.js';
import { isDown, memberState } from './run-state.js';
import type { HostSpec, SessionHost } from './host.js';
import { checkConnection, describeConnection } from './connection-check.js';
import { folderHooks, runFolder } from './account.js';
import { hubFolders } from './hub.js';
import { memberHost, type TeamPorts } from './ports.js';
import { quotaWatcher } from './quota-watch.js';
import { bothTicks, leadSpec, type LeadStart } from './lead-session.js';
import { readLeadEnd, removeLeadEnd } from './lead-end.js';
import { isLeadSession, leadSessionId } from './lead-place.js';
import { modelCallsWatcher } from './model-calls.js';
import { isProjectBoard, takeBoard } from './project-board.js';
import { profileEnv, type ProfileSession } from '../profile-session.js';
import { runDir, stateDir, type RunMember, type TeamRun } from './registry.js';
import { translatorBefore } from './profiles.js';
import { RUN_ENV } from './session-args.js';
import { ensureWorktree, undoWorktree, worktreeSpec, type EnsureMode } from './workspace.js';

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
  | { kind: 'start-session'; member: RunMember; hostId: string; spec: HostSpec; lang: string; network?: Record<string, string>; ifExists?: string; note?: string; shows?: () => Shown }
  /**
   * Makes the member's git worktree (ADR 0005), under the run's lock, before its session starts. `new`
   * fails when the branch or the folder exists and, when the plan fails later, takes the worktree away
   * again; `again` makes it from the member's own branch when the worktree is gone, and leaves it be.
   */
  | { kind: 'create-worktree'; run: TeamRun; member: RunMember; mode: EnsureMode }
  /** Ends a member's session; with `onlyIfExited`, only when its command is not running (else the member's start is skipped too). */
  | { kind: 'stop-session'; member: RunMember; hostId: string; onlyIfExited?: boolean; note?: string }
  /**
   * Changes the run record under its lock. Later session steps of a member the record has removed are skipped.
   * `takes`: the run whose board this update marks as used again (`takeBoard`).
   */
  | { kind: 'update-run'; run: string; describe: string; change: (run: TeamRun) => void; takes?: TeamRun }
  /** Lines for the person running rein; not a command, so --print-cmd leaves them out. */
  | { kind: 'say'; lines: string[] }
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
      bin: string;
      args: string[];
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
      note?: string;
      /** The `claude` command the session runs, for --print-cmd. */
      shows?: () => Shown;
    } & LeadFolders);

export interface Plan {
  steps: Step[];
  /** A run whose stop ends the plan: once it is marked stopped, no worktree is made and no session starts. */
  endedByStop?: string;
  /** A member whose folder cannot be entered is left out, and told in `unentered`: the others start. Without it, the plan fails. */
  goesOnWithout?: true;
}

export interface PlanResult {
  /** Members whose session started. */
  started: string[];
  /** Members whose session was already there (only for steps without `ifExists`). */
  existed: string[];
  /** Members left alone: their session was not exited when a stop `onlyIfExited` came. */
  running: string[];
  /** Members not started because their folder cannot be entered (`goesOnWithout`), and why. */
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
export function existsError(host: SessionHost, id: string, what: string): UsageError {
  const stop = host.describeStop(id).map(([bin, ...args]) => formatCommand(bin!, args)).join(' && ');
  return new UsageError(`A ${host.kind} session named ${id} already exists, so ${what}. Close it (${stop}) and run the command again.`);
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
    dirs: [runDir(run.run, env), ...(work !== undefined && !isRepoRunDir(work) && work !== runDir(run.run, env) ? [work] : []), ...(specs !== undefined && !repoSpecs ? [specs] : []), ...(shared !== undefined && !repoBoard ? [shared] : [])],
    workDir: work !== undefined && isRepoRunDir(work) ? work : undefined,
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
export function leadExec(run: TeamRun, bin: string, args: string[], env: NodeJS.ProcessEnv, label?: string, profile?: ProfileSession, rebuild?: (live: ProfileSession) => string[]): Step {
  return {
    kind: 'exec-lead',
    run: run.run,
    session: run.lead.session,
    cwd: run.cwd,
    lang: run.options.lang,
    network: run.options.network,
    bin,
    args,
    rebuild,
    env: { ...folderHooks(env, runFolder(run, env)), [RUN_ENV]: run.run, ...hubFolders(stateDir(env), runFolder(run, env).dir) },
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
    lang: run.options.lang,
    network: run.options.network,
    shows,
    ...leadFolders(run, env),
  };
}

function isRemoved(member: RunMember, run: TeamRun | undefined): boolean {
  return Boolean(run?.members.find((m) => m.name === member.name)?.removedAt);
}

/** The run's record; undefined when it cannot be read, as after a removal from another terminal. */
function recordOf(run: string, ports: TeamPorts): TeamRun | undefined {
  try {
    return ports.runs.read(run);
  } catch {
    return undefined;
  }
}

/**
 * How many of `members` run now; undefined when the host does not tell. One whose host this rein cannot ask about counts
 * as running, as in `isRunActive`.
 */
function runningCount(members: readonly RunMember[], ports: TeamPorts): number | undefined {
  try {
    return members.filter((m) => !isDown(memberState(m, ports))).length;
  } catch {
    return undefined;
  }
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

/** What the user's terminal says when the lead has closed and the team goes on. */
function closingNotice(run: string, lang: string, ports: TeamPorts): void {
  const t = textsFor(lang).launch;
  const left = recordOf(run, ports);
  const title = t.teamTitle(run);
  const comeBack = [t.comeBack, `rein team resume ${run}`] as const;
  // A stopped team runs nothing; named, it can still be resumed.
  if (left?.stoppedAt) return ports.out.notice({ title, line: t.stopped, commands: [comeBack] });
  // A dynamic team's lead may end with no member recruited, or all removed: nothing runs in the background then.
  const members = left?.members.filter((m) => !m.removedAt);
  const stop = [t.stop, `rein team stop ${run}`] as const;
  ports.out.notice({
    title,
    line: members?.length === 0 ? t.noMembers : t.stillRunning(members && runningCount(members, ports)),
    commands: members?.length === 0 ? [comeBack, stop] : [comeBack, [t.see, `rein team status ${run}`], stop],
  });
}

/**
 * Opens the lead's session in this terminal and waits; then says that the lead goes on, or how it ended: with its last
 * lines when it failed (ADR 0027, section 3). Gives the exit code rein ends with.
 */
export function openLead({ run, hostId, lang }: { run: string; hostId: string; lang: string }, ports: TeamPorts): number {
  const texts = textsFor(lang);
  // The host says whether the lead runs. One that says how it ended exits right after and is waited for; a file beside
  // a lead that keeps running is not its own (a member can write it).
  const isUp = (): boolean => {
    const runs = (): boolean => ports.host.probe(hostId) === 'running';
    if (readLeadEnd(run, ports.env) !== undefined) for (let tries = 0; tries < 20 && runs(); tries++) ports.sleep(100);
    return runs();
  };
  // A lead that has ended sends nobody back any more: there is nothing to attach to.
  const attached = isUp() ? ports.host.attach(hostId) : undefined;
  if (attached !== undefined && isUp()) {
    const t = texts.launch;
    ports.out.notice({
      title: t.teamTitle(run),
      line: attached === 0 ? texts.leadTmux.goesOn : texts.leadTmux.notOpened,
      commands: [[t.comeBack, `rein team attach lead --run ${run}`], [t.stop, `rein team stop ${run}`]],
    });
    return attached;
  }
  const record = recordOf(run, ports);
  const code = readLeadEnd(run, ports.env);
  // A stop ends the lead: nothing failed.
  const failed = !record?.stoppedAt && code !== 0;
  if (failed) {
    ports.out.warn(`rein: ${code === undefined ? texts.leadTmux.endedUnknown : texts.leadTmux.endedWith(code)}`);
    for (const line of ports.host.lastLines?.(hostId) ?? []) ports.out.warn(`  ${line}`);
  }
  ports.host.stopIfExited?.(hostId);
  // A first start in which `claude` never ran has forgotten the run: there is nothing to come back to.
  if (record) closingNotice(run, lang, ports);
  return failed ? (code ?? 1) : 0;
}

/**
 * Runs the steps in order. When a plan with a `claim` fails at a session (already there, or the host
 * throws), it stops the sessions it started and removes the record it claimed, then rethrows. When the
 * lead of a team with no member never runs, the claimed record is removed too: nothing is left to resume.
 */
export function runPlan(plan: Plan, ports: TeamPorts): PlanResult {
  const result: PlanResult = { started: [], existed: [], running: [], unentered: [] };
  const startedIds: { host: SessionHost; id: string }[] = [];
  let claimed: string | undefined;
  const skip = new Set<string>();
  // Before anything starts: the lead's terminal may be asked, and a start that is stopped leaves nothing behind.
  for (const step of plan.steps) if (step.kind === 'exec-lead' || step.kind === 'open-lead') checkConnection(ports, step.cwd, step.lang, step.network);
  /** The worktrees this plan made on new branches, as the run recorded them. */
  const made: { run: TeamRun; member: RunMember }[] = [];
  const undo = () => {
    if (claimed !== undefined) for (const { host, id } of startedIds) host.stop(id);
    // After the sessions are gone, and by the clean check of any removal: one that holds work stays.
    for (const { run, member } of made) undoWorktree(run, member, ports);
    if (claimed !== undefined) ports.runs.remove(claimed);
  };
  let forgotten: boolean | undefined;
  /** For a lead that never ran; true when the record went. A team with members stays: their sessions are up. */
  const forgetUnstarted = (): boolean =>
    (forgotten ??= (() => {
      if (claimed === undefined) return false;
      try {
        return ports.runs.remove(claimed, { keepIf: (run) => run.members.length > 0 });
      } catch {
        return false; // The failure of the start is the one to report.
      }
    })());

  for (const step of plan.steps) {
    // Read before each start: a `rein team stop` that came after the plan was made has stopped the sessions up to now only.
    if (plan.endedByStop !== undefined && (step.kind === 'create-worktree' || step.kind === 'start-session') && ports.runs.read(plan.endedByStop).stoppedAt) {
      result.stopped = true;
      break;
    }
    switch (step.kind) {
      case 'claim':
        takeBoard(step.run, ports, () => {
          if (!ports.runs.claim(step.run)) throw new ClaimTakenError(step.run.run);
        });
        claimed = step.run.run;
        break;
      case 'update-run':
        const record = () => {
          result.run = ports.runs.update(step.run, step.change).run;
        };
        if (step.takes) takeBoard(step.takes, ports, record);
        else record();
        break;
      case 'create-worktree': {
        if (skip.has(step.member.name) || isRemoved(step.member, result.run)) break;
        try {
          const { run: latest, result: created } = ports.runs.update(step.run.run, (current) => {
            const member = current.members.find((m) => m.name === step.member.name);
            return member && !member.removedAt && ensureWorktree(current, member, step.mode, ports) === 'created' ? member : undefined;
          });
          if (created && step.mode === 'new') made.push({ run: latest, member: created });
        } catch (err) {
          undo();
          throw err;
        }
        break;
      }
      case 'stop-session': {
        if (isRemoved(step.member, result.run)) break;
        const host = memberHost(step.member, ports);
        if (step.onlyIfExited && host.probe(step.hostId) === 'running') {
          skip.add(step.member.name);
          result.running.push(step.member.name);
          break;
        }
        host.stop(step.hostId);
        break;
      }
      case 'start-session': {
        if (skip.has(step.member.name) || isRemoved(step.member, result.run)) break;
        let host: SessionHost;
        let outcome: 'started' | 'exists';
        try {
          host = memberHost(step.member, ports);
          // The member's worktree exists by now: its branch's files are what its session would read.
          checkConnection(ports, step.spec.cwd, step.lang, step.network);
          outcome = host.start(step.hostId, step.spec);
          if (outcome === 'exists' && step.ifExists !== undefined) throw existsError(host, step.hostId, step.ifExists);
        } catch (err) {
          if (plan.goesOnWithout && err instanceof FolderError) {
            result.unentered.push({ name: step.member.name, why: err.message });
            break;
          }
          undo();
          throw err;
        }
        if (outcome === 'started') {
          startedIds.push({ host, id: step.hostId });
          result.started.push(step.member.name);
        } else {
          result.existed.push(step.member.name);
        }
        break;
      }
      case 'say':
        for (const line of step.lines) ports.out.info(line);
        break;
      case 'exec-lead': {
        try {
          prepareLeadFolders(step, ports);
          ports.sessions.record(step.run, step.session);
          // The lead's terminal says the team goes on whether `claude` ended or the translator it needed did not start.
          const teamStillRunning = (): void => closingNotice(step.run, step.lang, ports);
          const translated = step.rebuild !== undefined && step.profile?.translator !== undefined;
          ports.exec(step.bin, step.args, {
            // Nothing of the lead's key travels in the step: it is read from the file here, for `claude` alone.
            env: { ...step.env, ...(translated ? {} : profileEnv(step.profile, ports.env)) },
            ...(translated ? translatorBefore(step.profile, step.rebuild!, ports.env, step.lang, ports.env, () => void (forgetUnstarted() || teamStillRunning())) : {}),
            tick: bothTicks(quotaWatcher(step.run, 'lead', ports), modelCallsWatcher(step.run, 'lead', ports)),
            onExit: teamStillRunning,
            onNotStarted: () => void forgetUnstarted(),
          });
        } catch (err) {
          forgetUnstarted();
          throw err;
        }
        break;
      }
      case 'open-lead': {
        try {
          prepareLeadFolders(step, ports);
          // What is left of a lead that ended goes, and with it what said how: that is not of the one that starts now.
          ports.host.stopIfExited?.(step.hostId);
          if (ports.host.probe(step.hostId) === 'absent') removeLeadEnd(step.run, ports.env);
          // The session's name is the lock: of two resumes at once, the second one opens what the first started.
          if (ports.host.start(step.hostId, step.spec) === 'exists') {
            if (claimed !== undefined) throw existsError(ports.host, step.hostId, `team ${step.run} was not started`);
            // A member can make a session of this name: attached to only when it runs the lead of this run.
            if (!isLeadSession(step.run, ports.host.startCommands?.(step.hostId) ?? [])) throw new UsageError(textsFor(step.lang).leadTmux.notOurs(step.hostId));
          }
        } catch (err) {
          undo();
          throw err;
        }
        const code = openLead(step, ports);
        if (code !== 0) process.exitCode = code;
        break;
      }
    }
  }
  return result;
}

/** What `runPlan` would do, as shell commands and `#` comments; it runs and writes nothing. */
export function describePlan(plan: Plan, ports: TeamPorts): string[] {
  const lines: string[] = [];
  const shell = terminalShell(ports.env, ports.platform ?? process.platform);
  const show = (bin: string, args: string[], promptLabel?: string, settingsLabel?: string) => formatCommand(bin, args, promptLabel, settingsLabel, shell);
  const commands = (cmds: string[][]) => {
    for (const [bin, ...args] of cmds) lines.push(show(bin!, args));
  };
  /** How the host would start a session, and the `claude` it would run. */
  const hostStart = (host: SessionHost, hostId: string, spec: HostSpec, shows?: () => Shown) => {
    for (const { argv: [bin, ...args], cwd } of host.describeStart(hostId, spec)) {
      const line = show(bin!, args);
      // What follows, the lead's command last, runs in the folder you are in, and a folder that is gone starts nothing.
      lines.push(cwd === undefined ? line : inFolder(cwd, line, shell));
    }
    const shown = shows?.();
    if (shown) lines.push(`#   which runs: ${show(shown.bin, shown.args, shown.label)}`);
  };
  const leadFoldersShown = (step: LeadFolders & { cwd: string; network?: Record<string, string> }) => {
    for (const dir of [...step.dirs, step.workDir, step.specsDir, step.boardDir]) if (dir !== undefined) lines.push(`# make ${dir}`);
    if (step.board) lines.push(`# write ${step.board.file}, the task board, from ${step.board.template}`);
    const lead = describeConnection(ports, step.cwd, step.network);
    if (lead) lines.push(`# ${lead}`);
  };
  for (const step of plan.steps) {
    switch (step.kind) {
      case 'claim':
        lines.push(`# record team run ${step.run.run} in the team registry`);
        break;
      case 'update-run':
        lines.push(`# record: ${step.describe}`);
        break;
      case 'create-worktree': {
        const spec = worktreeSpec(step.run, step.member, ports);
        if (!spec) break;
        const git = (args: string[]) => show('git', ['-C', spec.repo, ...args]);
        const existing = step.mode === 'again';
        lines.push(`# ${step.member.name}: its own git worktree on branch ${shellQuote(spec.branch)}${existing ? ' (made again if it is gone)' : ` from ${shellQuote(spec.base)}`}`);
        lines.push(git(existing ? ['worktree', 'add', spec.path, spec.branch] : ['worktree', 'add', '-b', spec.branch, spec.path, spec.base]));
        lines.push(git(['worktree', 'lock', '--reason', `rein team ${step.run.run}`, spec.path]));
        break;
      }
      case 'stop-session': {
        const host = memberHost(step.member, ports);
        lines.push(`# ${step.note ?? `${step.member.name}: stop ${host.kind} session ${step.hostId}`}${step.onlyIfExited ? ' (only if it has exited)' : ''}`);
        commands(host.describeStop(step.hostId));
        break;
      }
      case 'start-session': {
        const host = memberHost(step.member, ports);
        lines.push(`# ${step.note ?? `${step.member.name}: ${host.kind} session ${step.hostId}`}`);
        const check = describeConnection(ports, step.spec.cwd, step.network);
        if (check) lines.push(`# ${check}`);
        hostStart(host, step.hostId, step.spec, step.shows);
        break;
      }
      case 'say':
        break;
      case 'open-lead': {
        leadFoldersShown(step);
        const title = step.note ?? `lead: ${ports.host.kind} session ${step.hostId}`;
        lines.push(`# ${title}`);
        hostStart(ports.host, step.hostId, step.spec, step.shows);
        lines.push('# then, in this terminal:', ports.host.attachHint(step.hostId));
        break;
      }
      case 'exec-lead': {
        leadFoldersShown(step);
        lines.push(`# ${step.note ?? 'lead, in this terminal:'}`);
        // The names of what the lead does not get, never a value.
        const removed = [...Object.entries(step.env).filter(([, value]) => value === undefined).map(([key]) => key), ...(step.profile ? Object.keys(profileEnv(undefined, ports.env)) : [])];
        if (removed.length) lines.push(`# without ${removed.join(', ')}`);
        const env = Object.entries(step.env).flatMap(([key, value]): [string, string][] => (value === undefined ? [] : [[key, value]]));
        lines.push(withEnv(env, show(step.bin, step.args, step.label, 'lead settings'), shell));
        break;
      }
    }
  }
  return lines;
}
