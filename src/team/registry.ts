import { closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { UsageError } from '../args.js';
import type { PermissionMode } from '../options.js';
import { isProcessAlive, nextSessionName } from '../session-name.js';
import { writeJsonAtomic } from '../fs-util.js';

export interface RunMember {
  name: string;
  persona: string;
  /** Claude session name, the address teammates use with SendMessage. */
  session: string;
  /** Detached tmux session the member runs in. */
  tmux: string;
  model?: string;
  effort?: string;
  addedAt: string;
  /** Set by `rein team remove`. The member stays in the record so its name is never reused. */
  removedAt?: string;
  /** Last time `rein team add` brought it back after a removal (informative). */
  revivedAt?: string;
  /**
   * Auto-compact window its current process started with (same format as `options.autocompact`),
   * recorded by the process itself on each start; absent until then.
   */
  autocompact?: string;
}

/** A team that was started: the source of status, add, attach, stop and the coordinator's {{TEAM}}. */
export interface TeamRun {
  run: string;
  team: string;
  cwd: string;
  startedAt: string;
  coordinator: {
    persona: string;
    session: string;
    model?: string;
    effort?: string;
    /** Auto-compact window its current process started with (same format as `options.autocompact`). */
    autocompact?: string;
  };
  members: RunMember[];
  options: {
    lang: string;
    permission: PermissionMode;
    model?: string;
    effort?: string;
    /** Present in a dynamic team: the limits `rein team add` enforces, with `max` resolved. */
    dynamic?: { max: number; allow?: string[]; model?: string; effort?: string };
    /**
     * The auto-compact window the sessions were started with: the value passed to --autocompact
     * (REIN_AUTOCOMPACT verbatim, default '256000'), or 'off' when rein passes none. Absent in runs
     * started before 0.13.0. The window of the team's start: each session records its own (see
     * `RunMember.autocompact`), which the rein hub reads first.
     */
    autocompact?: string;
  };
  stoppedAt: string | null;
  /** Last time `rein team resume` brought the team back (absent in runs never resumed). */
  resumedAt?: string;
}

/** Members that were not removed with `rein team remove`. */
export function activeMembers(run: TeamRun): RunMember[] {
  return run.members.filter((m) => !m.removedAt);
}

export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  const stateHome = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  return join(stateHome, 'rein', 'teams');
}

export function sessionNameFor(run: string, member: string): string {
  return `${run}-${member}`;
}

/** tmux session names cannot contain dots or colons. */
export function tmuxNameFor(run: string, member: string): string {
  return tmuxSafe(`rein-${run}-${member}`);
}

function tmuxSafe(name: string): string {
  return name.replace(/[.:]/g, '-');
}

export function writeRun(run: TeamRun, dir: string = stateDir()): void {
  writeJsonAtomic(join(dir, `${run.run}.json`), run);
}

/**
 * Writes a new run record only if no record has its id, and says whether it did. The id is
 * reserved atomically (a hard link fails if the name exists), so two `rein team` started at once
 * never share a run; and the record appears whole, so readers such as the rein hub never see it
 * half written.
 */
export function claimRun(run: TeamRun, dir: string = stateDir()): boolean {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${run.run}.json`);
  const text = `${JSON.stringify(run, null, 2)}\n`;
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text);
    linkSync(tmp, path);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return false;
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'ENOSYS') throw err;
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      // Never written.
    }
  }
  // A filesystem without hard links: still exclusive, though readers may see the file empty for a moment.
  let fd: number;
  try {
    fd = openSync(path, 'wx');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
  return true;
}

/** Deletes a run record: only for a start that failed right after claiming its id. */
export function deleteRun(id: string, dir: string = stateDir()): void {
  try {
    unlinkSync(join(dir, `${id}.json`));
  } catch {
    // Already gone.
  }
}

export function readRun(id: string, dir: string = stateDir()): TeamRun {
  const path = join(dir, `${id}.json`);
  if (!existsSync(path)) throw new UsageError(`No team run "${id}". See rein team list.`);
  return JSON.parse(readFileSync(path, 'utf8')) as TeamRun;
}

export interface LockOptions {
  dir?: string;
  /** How long to wait for another rein holding the lock (default 5 s). */
  timeoutMs?: number;
  alive?: (pid: number) => boolean;
}

const LOCK_RETRY_MS = 50;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The pid in a lock file, or undefined while its writer has not written it yet. */
function lockHolder(path: string): { pid?: number; ageMs: number } | undefined {
  try {
    const pid = Number.parseInt(readFileSync(path, 'utf8'), 10);
    return { pid: Number.isInteger(pid) ? pid : undefined, ageMs: Date.now() - statSync(path).mtimeMs };
  } catch {
    return undefined; // Released meanwhile.
  }
}

/**
 * Runs `fn` holding `<run>.lock` next to the run record, so commands that read, change and write
 * the record (add, remove, resume, stop) never overwrite each other's changes. A lock left by a
 * process that died is taken over; a live holder is waited for, up to `timeoutMs`.
 */
export function withRunLock<T>(id: string, fn: () => T, opts: LockOptions = {}): T {
  const dir = opts.dir ?? stateDir();
  const timeoutMs = opts.timeoutMs ?? 5000;
  const alive = opts.alive ?? isProcessAlive;
  const path = join(dir, `${id}.lock`);
  mkdirSync(dir, { recursive: true });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const fd = openSync(path, 'wx');
      writeSync(fd, String(process.pid));
      closeSync(fd);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const holder = lockHolder(path);
    // A dead holder, or one that never wrote its pid and is long gone, leaves a stale lock.
    const stale = holder && (holder.pid !== undefined ? !alive(holder.pid) : holder.ageMs > timeoutMs);
    if (stale) {
      // Only remove the file if it is still the stale one: another rein may have just taken it over.
      if (lockHolder(path)?.pid === holder.pid) {
        try {
          unlinkSync(path);
        } catch {
          // Another rein removed it first; try again.
        }
      }
      continue;
    }
    if (Date.now() >= deadline) {
      throw new UsageError(
        `Team ${id} is busy: another rein team command (pid ${holder?.pid ?? '?'}) holds ${path}. Try again in a moment.`,
      );
    }
    sleepSync(LOCK_RETRY_MS);
  }
  try {
    return fn();
  } finally {
    try {
      unlinkSync(path);
    } catch {
      // Already gone; nothing to release.
    }
  }
}

/**
 * Changes a run record safely: under the run's lock, rereads it from disk, applies `change` and
 * writes it back. Checks belong inside `change`, against the fresh record; if it throws, nothing is
 * written. Returns the fresh record and what `change` returned.
 */
export function updateRun<T>(id: string, change: (run: TeamRun) => T, opts: LockOptions = {}): { run: TeamRun; result: T } {
  const dir = opts.dir ?? stateDir();
  return withRunLock(
    id,
    () => {
      const run = readRun(id, dir);
      const result = change(run);
      writeRun(run, dir);
      return { run, result };
    },
    { ...opts, dir },
  );
}

export function listRuns(dir: string = stateDir()): TeamRun[] {
  if (!existsSync(dir)) return [];
  const runs: TeamRun[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    try {
      runs.push(JSON.parse(readFileSync(join(dir, file), 'utf8')) as TeamRun);
    } catch {
      // Half-written or foreign file; skip it.
    }
  }
  return runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/**
 * The folder part of a run id: the folder's name in lowercase letters, digits and single hyphens
 * (as member and team names), accents dropped, or 'root'. Run ids end up in tmux names, attach commands and prompts.
 */
export function runFolderName(cwd: string): string {
  const name = basename(cwd)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Accents dropped: "projeção" → "projecao".
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return name || 'root';
}

/**
 * `<folder>-<team>-NN`, one past the highest run number used for that base (or in `taken`). Ids are
 * compared as their tmux names are made, so a run from before folder names were normalized
 * (`my.app-team-01`, tmux `rein-my-app-team-01-…`) still holds its number.
 */
export function nextRunId(cwd: string, team: string, dir: string = stateDir(), taken: Iterable<string> = []): string {
  const base = `${runFolderName(cwd)}-${team}`;
  return nextSessionName(base, [...listRuns(dir).map((r) => r.run), ...taken].map(tmuxSafe));
}

/** Several teams run (or could be resumed) in this folder and none was named. */
export class AmbiguousRunError extends UsageError {
  constructor(
    readonly runs: TeamRun[],
    what: 'running' | 'resumable' = 'running',
  ) {
    const are = what === 'running' ? 'are running' : 'can be resumed';
    super(`Several teams ${are} here; pass --run with one of: ${runs.map((r) => r.run).join(', ')}.`);
  }
}

function sameProject(runCwd: string, cwd: string): boolean {
  return cwd === runCwd || cwd.startsWith(`${runCwd}/`) || runCwd.startsWith(`${cwd}/`);
}

/** Runs of this folder (or a folder above or below it), newest first. */
export function runsHere(cwd: string, dir: string = stateDir()): TeamRun[] {
  return listRuns(dir).filter((r) => sameProject(r.cwd, cwd));
}

/**
 * The run a subcommand without `--run` means: the only active run for this folder,
 * else an error listing the candidates.
 */
export function resolveRun(
  id: string | undefined,
  cwd: string,
  isActive: (run: TeamRun) => boolean,
  dir: string = stateDir(),
  orLatest = false,
): TeamRun {
  if (id) return readRun(id, dir);
  const here = runsHere(cwd, dir);
  const active = here.filter(isActive);
  if (active.length === 1) return active[0]!;
  if (active.length === 0) {
    if (orLatest && here[0]) return here[0];
    throw new UsageError('No running team for this folder. Start one with rein team.');
  }
  throw new AmbiguousRunError(active);
}

/**
 * The run `rein team resume` means: a run named with `<run>`/`--run` (even a stopped one), else the
 * session's own team (`fromEnv`, from $REIN_TEAM_RUN) unless it was stopped, else the only run of
 * this folder that is not stopped and has something to bring back. Several → `AmbiguousRunError`.
 */
export function resolveResumableRun(
  id: string | undefined,
  cwd: string,
  isResumable: (run: TeamRun) => boolean,
  dir: string = stateDir(),
  fromEnv?: string,
): TeamRun {
  if (id) return readRun(id, dir);
  const nothing = (stopped: string[]): UsageError =>
    new UsageError(
      stopped.length
        ? `Nothing to resume here. Stopped teams: ${stopped.join(', ')} — resume one with rein team resume <run>.`
        : 'Nothing to resume here.',
    );
  if (fromEnv) {
    // A stop is an intent to end the team; only naming it reopens it.
    const own = readRun(fromEnv, dir);
    if (own.stoppedAt) throw nothing([own.run]);
    return own;
  }
  const here = runsHere(cwd, dir);
  const candidates = here.filter((r) => !r.stoppedAt && isResumable(r));
  if (candidates.length === 1) return candidates[0]!;
  if (candidates.length > 1) throw new AmbiguousRunError(candidates, 'resumable');
  throw nothing(here.filter((r) => r.stoppedAt).map((r) => r.run));
}
