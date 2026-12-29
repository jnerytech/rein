import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fsClaudeStore, type ClaudeStore } from '../claude-store.js';
import { LocalizedError } from '../errors.js';
import { terminalAsk } from '../ask-sync.js';
import type { StartReview } from '../memory/background.js';
import { autocompactWindow } from '../command.js';
import { sleepSync } from '../fs-util.js';
import { requireClaude } from '../claude-bin.js';
import { claudeBin, launch, type LaunchHooks } from '../launch.js';
import { claudeSignedIn, claudeSupports } from '../claude-cli.js';
import { projectFiles, type Ask } from '../project-connection.js';
import { bypassWarning, type BypassWarning } from '../claude-settings.js';
import { writeNew } from '../storage.js';
import { folderAt, folderEnv } from './account.js';
import { hostForMember, type SessionHost } from './host.js';
import { realGit, type Git } from '../git-port.js';
import { fsRunStore, readRun, stateDir, type RunMember, type TeamRun } from './registry.js';
import { isContextOutOfDate, readSessionRecord, sessionContext, writeSessionRecord } from './session-record.js';
import { TmuxHost } from './tmux-host.js';
import { printErr, printOut, showMessage, terminalWidth } from '../terminal.js';
import type { Message } from '../message.js';
import { noticeText, type Notice } from './closing-notice.js';
import type { Machine } from '../place-rules.js';
import { bypassUnderRepoOnly } from './repo-only.js';

/** Read before anything changes folder. */
const TYPED_IN = process.cwd();

/** The team registry: one record per run (`registry.ts` on disk, a map in tests). */
export interface RunStore {
  /** Writes a new record only if no record has its id; says whether it did. */
  claim(run: TeamRun): boolean;
  read(id: string): TeamRun;
  /** Rereads, changes and writes the record under the run's lock (see `updateRun`). */
  update<T>(id: string, change: (run: TeamRun) => T): { run: TeamRun; result: T };
  /**
   * Deletes the record, its session records and its lock, under the run's lock, and says whether it
   * did. A lock that stays busy is overridden (a start that failed midway), unless `force` is false
   * or `keepIf` is set: then it throws. `keepIf` sees the record as it is under the lock (one that
   * names another run is refused) and keeps it when it answers true.
   */
  remove(id: string, opts?: { force?: boolean; keepIf?: (run: TeamRun) => boolean }): boolean;
  list(): TeamRun[];
}

/**
 * Why a lead may open again (ADR 0033, section 5): `/restart` (`asked`), something that waits as a terminal attaches,
 * or an `/exit` with a draft that waits. With no `hostId`, the lead ran in this terminal and has closed.
 */
export interface RestartFrom {
  run: string;
  hostId?: string;
  occasion: 'asked' | 'attach' | 'exit';
}

/**
 * What asks and opens again, given by team/index.ts (restart.ts): it starts sessions, which is above the ports, and a
 * command that opens no lead need not load it.
 */
export interface Restarting {
  restart(from: RestartFrom, ports: TeamPorts): Promise<void>;
  waits(run: string, what: 'draft' | 'all', ports: TeamPorts): boolean;
}
let restarting: Restarting | undefined;
export const provideRestart = (given: Restarting): void => {
  restarting = given;
};

/** Everything the team use cases reach outside themselves. `realPorts()` in rein, fakes in tests. */
export interface TeamPorts {
  runs: RunStore;
  claude: ClaudeStore;
  host: SessionHost;
  /** What each session started with (`<run>/sessions/<session>.json`), for `rein team status` and the rein hub. */
  sessions: {
    /** Records what a session starts with, and whether it can work with a member on another program. Best effort: never fails a start. */
    record(run: string, session: string, otherPrograms?: boolean): void;
    /** Whether the session's record has that mark. */
    takesOtherPrograms(run: string, session: string): boolean;
    /** Whether the project context changed since the session started; false when it recorded none. */
    isContextOutOfDate(run: string, session: string): boolean;
  };
  /** Runs claude in this terminal (the lead, or a member's process). */
  exec(bin: string, args: string[], hooks?: LaunchHooks): void;
  /** Asks what waits and opens the lead again as the answers say. It goes on after the command's own work. */
  restart(from: RestartFrom): void;
  /** Whether a draft, or with `all` also a context file changed outside a review or a preference, waits for a person who can answer here. */
  waits(run: string, what: 'draft' | 'all'): boolean;
  /** Moves this process to the folder the lead runs in. */
  chdir(dir: string): void;
  /** The folder the command was typed in: `chdir` moves rein, not the person's shell. */
  typedIn: string;
  /** Creates a folder and its parents, when missing. */
  mkdir(dir: string): void;
  /** Writes a file that is not there yet, and its folder; one that exists, a link included, is left as it is. */
  writeNew(file: string, text: string): void;
  /** `notice` goes where `info` does, drawn for the terminal and never fitted to it. `show` lays out a message (ADR 0032) on the stream of its mark. */
  out: { info(line: string): void; warn(line: string): void; notice(notice: Notice): void; show(message: Message): void };
  /** Stops when the `claude` that `env` names is not installed. */
  requireClaude(): void;
  /** Whether the `claude` that `env` names takes `flag`; undefined when it does not run (see `claudeSupports`). */
  claudeSupports(flag: string): boolean | undefined;
  /** Whether the Claude Code folder `dir` has a claude.ai sign-in (`claude auth status`, run in it without any account variable). */
  signedIn(dir: string): boolean;
  /**
   * What sessions that skip the permission checks meet in each of `folders` when they open, with the Claude folder `claudeDir`
   * and the settings of the team's folder `cwd` (see `bypassWarning`).
   */
  bypassWarnings(claudeDir: string, cwd: string, folders: readonly string[], repoOnly?: NodeJS.ProcessEnv): Set<BypassWarning>;
  /** Runs `git` for worktrees and the main checkout (ADR 0005). Tests that need none give a git that fails. */
  git: Git;
  /** The device number of the disk `path` is on; throws as `stat` does. Tells a disk that is not mounted from a deleted folder (ADR 0005, section 9.4). */
  deviceOf(path: string): number;
  /** Whether a project folder is there; `prune` keeps the runs of one that is not (ADR 0005, section 9.4). */
  folderExists(path: string): boolean;
  /** What the rules of a worktrees folder ask of the machine (ADR 0005, section 9.6); what a test does not answer is this machine's. */
  machine?: Partial<Machine>;
  now(): Date;
  /** Asks a yes or no question in this terminal; absent when there is none (ADR 0012, section 6). */
  ask?: Ask;
  /** Blocks this process (a command waiting for a session to close). */
  sleep(ms: number): void;
  env: NodeJS.ProcessEnv;
  /** The system the sessions run on, when it is not this one (tests). */
  platform?: NodeJS.Platform;
  /** Where to look for a company's file of MCP servers; absent: where Claude Code has it on this system. */
  managedMcp?: string;
  /** Starts the memory review that runs by itself (ADR 0026, section 3); absent: a process of its own. Tests give one. */
  startReview?: StartReview;
}

/** The host a member's session runs in (see `hostForMember`); a host this rein lacks is a UsageError. */
export function memberHost(member: RunMember, ports: TeamPorts): SessionHost {
  return hostForMember(member, ports.host);
}

/**
 * Session records on disk (`<dir>/<run>/sessions/<session>.json`), with the auto-compact window the
 * run gives the session (a run that gives none: that of `env`) and the project context of its persona
 * in the run's folder. Only for a run that exists; and best effort, since the hub falls back to the
 * run record.
 */
export function fsSessionRecords(dir: string, env: NodeJS.ProcessEnv): TeamPorts['sessions'] {
  return {
    record(run, session, otherPrograms) {
      try {
        const { cwd, lead, members, options } = readRun(run, dir);
        const found = [lead, ...members].find((s) => s.session === session);
        const autocompact = found?.autocompact ?? options.autocompact ?? autocompactWindow(env) ?? 'off';
        const context = found === undefined ? undefined : sessionContext(cwd, found.persona, env, options.repoOnly);
        writeSessionRecord(run, session, { autocompact, context, ...(otherPrograms ? { otherPrograms: true as const } : {}) }, dir);
      } catch {
        // The hub falls back to the run record's fields.
      }
    },
    takesOtherPrograms: (run, session) => readSessionRecord(run, session, dir)?.otherPrograms === true,
    isContextOutOfDate: (run, session) => isContextOutOfDate(readSessionRecord(run, session, dir)?.context),
  };
}

/** The real ports, read from `env` when called (tests change XDG_STATE_HOME and CLAUDE_CONFIG_DIR). */
export function realPorts(env: NodeJS.ProcessEnv = process.env): TeamPorts {
  const dir = stateDir(env);
  const ports: TeamPorts = {
    runs: fsRunStore({ dir }),
    claude: fsClaudeStore(env),
    host: new TmuxHost(),
    sessions: fsSessionRecords(dir, env),
    exec: (bin, args, hooks) => launch(bin, args, hooks),
    restart: (from) => {
      void restarting?.restart(from, ports).catch((err: unknown) => {
        printErr(`rein: ${err instanceof Error ? err.message : String(err)}`);
        process.exitCode = 1;
      });
    },
    waits: (run, what) => restarting?.waits(run, what, ports) ?? false,
    chdir: (to) => process.chdir(to),
    typedIn: TYPED_IN,
    mkdir: (dir) => mkdirSync(dir, { recursive: true }),
    writeNew: (file, text) => {
      mkdirSync(dirname(file), { recursive: true });
      writeNew(file, text);
    },
    // Looked up on each call, so a spy on console sees it.
    out: {
      info: (line) => printOut(line),
      warn: (line) => printErr(line),
      show: (message) => showMessage(message, env),
      // `console.log` and not `printOut`: fitting would break a command in two.
      notice: (notice) => console.log(noticeText(notice, terminalWidth(process.stdout, env), env)),
    },
    requireClaude: () => requireClaude(env),
    claudeSupports: (flag) => claudeSupports(claudeBin(env), flag),
    signedIn: (dir) => {
      const bin = claudeBin(env);
      const signedIn = claudeSignedIn(bin, dir, folderEnv(env, folderAt(dir)));
      if (signedIn === undefined) throw new LocalizedError(`"${bin}" did not answer "auth status".`, (t) => t.connection.claudeNotRun(bin));
      return signedIn;
    },
    bypassWarnings: (claudeDir, cwd, folders, repoOnly) => {
      // Sessions of `--repo-only` read the user's files through what rein passes, in that environment.
      if (repoOnly) return new Set([...new Set(folders)].map((folder) => bypassUnderRepoOnly(claudeDir, cwd, folder, repoOnly)));
      const shared = projectFiles(cwd);
      // A worktree may hold a copy of its own.
      return new Set([...new Set(folders)].map((folder) => bypassWarning(claudeDir, [...shared, { path: join(folder, '.claude', 'settings.local.json'), local: true }])));
    },
    git: realGit(env),
    deviceOf: (path) => statSync(path).dev,
    folderExists: existsSync,
    now: () => new Date(),
    ask: terminalAsk(),
    sleep: sleepSync,
    env,
  };
  return ports;
}
