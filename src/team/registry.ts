import { closeSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, join, posix, resolve, win32 } from 'node:path';
import { RefusedError, UsageError } from '../args.js';
import { isUnder } from '../file-place.js';
import { reinStateDir, comparable } from '../locations.js';
import type { PermissionMode, Tier } from '../options.js';
import { isSessionAlive, nextSessionName, procStartTime } from '../session-name.js';
import { heldByWindows, openPlain, plain, readPlain, removeFile, sleepSync, tempPathOf, writeJsonAtomic, writeNewFile, type OpenPorts } from '../fs-util.js';
import { migrateRun, NewerRunError, olderRunMessage, MIN_WRITTEN_VERSION, PROGRAM_VERSION, RUN_SCHEMA_VERSION, type ReadRun, type RunMember, type RunPermission, type RunTier, type TeamRun } from '../shared/run-record.js';
import type { RunStore } from './ports.js';

export { activeMembers, hostOf, memberCwd, NewerRunError, RUN_SCHEMA_VERSION } from '../shared/run-record.js';
export type { MemberHost, MemberWorktree, ReadRun, RunGateway, RunMember, TeamRun } from '../shared/run-record.js';

// The record's permission and tier values must stay those of the CLI (src/options.ts).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const permissionsMatch: Same<PermissionMode, RunPermission> = true;
const tiersMatch: Same<Tier, RunTier> = true;
void permissionsMatch;
void tiersMatch;

/** The folder of the team runs: `teams/` in rein's state folder (`reinStateDir`). */
export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(reinStateDir(env), 'teams');
}

/** A run's folder, next to its record: its session records live there, and its task board unless the run recorded another `workDir`. */
export function runDir(run: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), run);
}

/** A run's work folder: the one it recorded at its start (ADR 0007), else `runDir`. */
export function runWorkDir(run: Pick<TeamRun, 'run' | 'options'>, env: NodeJS.ProcessEnv = process.env): string {
  return run.options.workDir ?? runDir(run.run, env);
}

/** The run's task board, kept by its pm, read by its lead (ADR 0004). */
export function boardPath(run: Pick<TeamRun, 'run' | 'options'>, env: NodeJS.ProcessEnv = process.env): string {
  return run.options.board ?? join(runWorkDir(run, env), 'board.md');
}

/** The folder of the short specs: the project's, as the run recorded it (ADR 0011), else `specs/` beside `board`. */
export function specsPath(run: Pick<TeamRun, 'options'>, board: string): string {
  return run.options.specs ?? join(dirname(board), 'specs');
}

/**
 * Refuses a run id that would reach outside `dir`: a path separator or a NUL, or one that does not
 * resolve to a name directly in `dir` ('.', '..'). A leading dot is fine: up to 0.13.2 ids kept the
 * folder's raw name (`.dotfiles-team-01`). Every path the registry builds from an id (`<id>.json`,
 * `<id>/`, `<id>.lock`) goes through it first.
 */
export function assertSafeRunId(id: string, dir: string): void {
  const safe = /^[^/\\\0]+$/.test(id) && dirname(resolve(dir, id)) === resolve(dir);
  if (!safe) throw new UsageError(`Invalid team run id "${id}".`);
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

/**
 * What goes on disk: the record at the version it was made with, the current one for a new record (also
 * set on `run`, so the record in memory matches the file). Refuses a record a newer rein wrote, which this one only reads (see `migrateRun`).
 */
function recordToWrite(run: TeamRun): TeamRun {
  const { newer, older, ...fields } = run as ReadRun;
  if (newer) throw new NewerRunError(run.run, run.schemaVersion ?? 0);
  if (older) throw new UsageError(olderRunMessage(run.run));
  // Raised for a member on another program: a rein that does not know the field would start `claude` in its place.
  const least = run.members.some((m) => m.program !== undefined) ? PROGRAM_VERSION : MIN_WRITTEN_VERSION;
  run.schemaVersion = Math.max(run.schemaVersion ?? RUN_SCHEMA_VERSION, least);
  return { ...fields, schemaVersion: run.schemaVersion };
}

/** Refuses a run from before record version 2 (ADR 0004): resume, add and attach start a new team instead. */
export function refuseOlder(run: TeamRun): void {
  if ((run as ReadRun).older) throw new UsageError(olderRunMessage(run.run));
}

/** Why a member that runs on another program is not started (ADR 0021): this rein would start `claude` in its place. */
export const programRefusal = (name: string): string => `${name} runs on another program than Claude Code, which this rein cannot start yet.`;

/** Refuses to start such a member, whatever `program` holds. */
export function refuseProgram(member: RunMember): void {
  if (member.program !== undefined) throw new RefusedError(programRefusal(member.name));
}

/** Writes a run record. */
export function writeRun(run: TeamRun, dir: string = stateDir()): void {
  writeJsonAtomic(join(dir, `${run.run}.json`), recordToWrite(run));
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
  const text = `${JSON.stringify(recordToWrite(run), null, 2)}\n`;
  const tmp = tempPathOf(path);
  try {
    writeNewFile(tmp, text);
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
    fd = openPlain(path, 'create');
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

/**
 * Deletes a run record and its `<run>/` folder (session records): only for a start that failed
 * right after claiming its id, so a start that reuses the id finds nothing of it.
 */
export function deleteRun(id: string, dir: string = stateDir()): void {
  assertSafeRunId(id, dir);
  rmSync(join(dir, id), { recursive: true, force: true });
  try {
    unlinkSync(join(dir, `${id}.json`));
  } catch {
    // Already gone.
  }
}

/** Far above any record rein writes. */
const MAX_RECORD_BYTES = 8 * 1024 * 1024;

/**
 * The text of a run record. A member can write the state folder, and a named pipe in the place of a record would make every
 * command that reads it wait for ever: only a regular file is read, and no link. What the system answers otherwise, such
 * as Windows holding the file for a moment, is thrown as it is.
 */
function recordText(path: string): string {
  try {
    return readPlain(path, MAX_RECORD_BYTES).toString('utf8');
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code !== 'ELOOP' && code !== 'EISDIR' && code !== 'EFTYPE') throw err;
    throw new RefusedError(`${path} is not a regular file of a team run's size, so rein does not read it.`);
  }
}

/**
 * Reads a run record of any version (see `migrateRun`), without rewriting the file. A record whose `run`
 * is not its file's name is refused: acting on it would reach another run's files and worktrees.
 */
export function readRun(id: string, dir: string = stateDir()): ReadRun {
  assertSafeRunId(id, dir);
  const path = join(dir, `${id}.json`);
  if (!existsSync(path)) throw new UsageError(`No team run "${id}". See rein team list.`);
  const run = migrateRun(JSON.parse(recordText(path)));
  if (run.run !== id) throw new RefusedError(`The record ${plain(path)} names another run ("${plain(String(run.run))}"), so rein does not use it.`);
  return run;
}

/** Why a command that would start sessions refuses a stopped run. */
export function stoppedMessage(run: string): string {
  return `Team ${run} is stopped: bring it back with rein team resume ${run} first.`;
}

/** Another rein held the run's lock for longer than the wait allowed. */
export class RunBusyError extends RefusedError {}

export type LockPorts = OpenPorts & { link?: typeof linkSync; unlink?: typeof unlinkSync };

export interface LockOptions {
  dir?: string;
  /** How long to wait for another rein holding the lock (default 5 s). */
  timeoutMs?: number;
  alive?: (pid: number, start?: string) => boolean;
  /** When a process started (default: from /proc, where there is one); tells a lock's holder from a process that later got its pid. */
  startOf?: (pid: number) => string | undefined;
  /** The platform, and the `open`, `link` and `unlink` of the lock files (tests). */
  ports?: LockPorts;
}

const LOCK_RETRY_MS = 50;

/** The pid in a lock file and when that process started. No pid in an empty one: its writer (an older rein, or a disk without hard links) has not written it yet. */
function lockHolder(path: string): { pid?: number; start?: string; ageMs: number } | undefined {
  try {
    const [pid, start] = readFileSync(path, 'utf8').trim().split(' ');
    const holder = Number.parseInt(pid ?? '', 10);
    return { pid: Number.isInteger(holder) ? holder : undefined, start: start || undefined, ageMs: Date.now() - statSync(path).mtimeMs };
  } catch {
    return undefined; // Released meanwhile.
  }
}

/**
 * Creates the lock file `path` holding `owner`, and fails with `EEXIST` when there is one. It appears with its text, by a
 * hard link: never empty, so a rein paused while taking it does not look like one that died and left it.
 */
function createLock(path: string, owner: string, ports: LockPorts = {}): void {
  const tmp = tempPathOf(path);
  try {
    writeNewFile(tmp, owner, undefined, ports);
    try {
      (ports.link ?? linkSync)(tmp, path);
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw err;
    }
  } finally {
    try {
      removeFile(tmp, { platform: ports.platform });
    } catch {
      // Never written.
    }
  }
  // A disk without hard links: still exclusive, though the file is empty for a moment.
  writeNewFile(path, owner, undefined, ports);
}

/**
 * Takes the stale lock `holder` left, if it is still there. Whoever takes it holds `<lock>.takeover`
 * while it checks and removes, so two reins that found the same stale lock do not remove the one the
 * first of them has just created. A takeover file left by a process that died is removed once it is old.
 * False when another rein is taking it over.
 */
function takeOver(path: string, holder: { pid?: number; start?: string }, staleAfterMs: number, deadline: number, ports?: LockPorts): boolean {
  const guard = `${path}.takeover`;
  try {
    closeSync(openPlain(guard, 'create', undefined, ports));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST' && !(heldByWindows(err, ports?.platform) && Date.now() < deadline)) throw err;
    try {
      if (Date.now() - statSync(guard).mtimeMs > staleAfterMs) unlinkSync(guard);
    } catch {
      // Released meanwhile.
    }
    return false;
  }
  try {
    const now = lockHolder(path);
    // One empty lock reads as any other: the age tells the one found before from one created since.
    if (now && now.pid === holder.pid && now.start === holder.start && (now.pid !== undefined || now.ageMs > staleAfterMs)) unlinkSync(path);
  } catch {
    // Released meanwhile.
  } finally {
    removeFile(guard, ports);
  }
  return true;
}

/**
 * Takes the lock file `path`, waiting for a live holder up to `timeoutMs` (then `busy` makes the error), and returns what
 * releases it. A lock left by a process that died, or whose pid another process has since got (after a reboot, say), is
 * taken over. So is Windows refusing the creation while processes compete for the lock; after that time, its error is
 * thrown. The caller releases it, also when what it guards fails. `staleMs` is how old a lock with no pid in it must be
 * to be left over; absent, `timeoutMs`.
 */
export function takeLock(path: string, busy: (holder: number | undefined) => Error, opts: Omit<LockOptions, 'dir'> & { staleMs?: number } = {}): () => void {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const staleMs = opts.staleMs ?? timeoutMs;
  const startOf = opts.startOf ?? procStartTime;
  const alive = opts.alive ?? ((pid: number, start?: string) => isSessionAlive(pid, start, startOf));
  const deadline = Date.now() + timeoutMs;
  const owner = [process.pid, startOf(process.pid)].filter((v) => v !== undefined).join(' ');
  for (;;) {
    try {
      createLock(path, owner, opts.ports);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST' && !(heldByWindows(err, opts.ports?.platform) && Date.now() < deadline)) throw err;
    }
    const holder = lockHolder(path);
    // A dead holder, or one that never wrote its pid and is long gone, leaves a stale lock.
    const stale = holder && (holder.pid !== undefined ? !alive(holder.pid, holder.start) : holder.ageMs > staleMs);
    if (stale && takeOver(path, holder, staleMs, deadline, opts.ports)) continue;
    if (Date.now() >= deadline) throw busy(holder?.pid);
    sleepSync(LOCK_RETRY_MS);
  }
  return () => {
    const { platform, unlink = unlinkSync } = opts.ports ?? {};
    // Only one's own: another may hold it by now. Read and removal are tried as one, again while Windows refuses either.
    const removeOwn = (file: Parameters<typeof unlinkSync>[0]): void => {
      if (readFileSync(file, 'utf8') === owner) unlink(file);
    };
    try {
      // Left behind, the lock of a process that goes on running would never be taken over.
      removeFile(path, { platform, unlink: removeOwn });
    } catch {
      // Already gone; nothing to release.
    }
  };
}

/** Runs `fn` holding `<run>.lock` next to the run record, so commands that read, change and write the record (add, remove, resume, stop) never overwrite each other's changes (see `takeLock`). */
export function withRunLock<T>(id: string, fn: () => T, opts: LockOptions = {}): T {
  const dir = opts.dir ?? stateDir();
  assertSafeRunId(id, dir);
  const path = join(dir, `${id}.lock`);
  mkdirSync(dir, { recursive: true });
  const release = takeLock(path, (pid) => new RunBusyError(`Team ${id} is busy: another rein team command (pid ${pid ?? '?'}) holds ${path}. Try again in a moment.`), opts);
  try {
    return fn();
  } finally {
    release();
  }
}

/**
 * Changes a run record safely: under the run's lock, rereads it from disk, applies `change` and
 * writes it back, keeping its version (one below 5 is written as 5). Checks belong inside `change`, against the fresh record;
 * if it throws, nothing is written. Returns the fresh record and what `change` returned. A record
 * written by a newer rein, or one from before version 2, is refused before `change` runs, as a `UsageError`.
 */
export function updateRun<T>(id: string, change: (run: TeamRun) => T, opts: LockOptions = {}): { run: TeamRun; result: T } {
  const dir = opts.dir ?? stateDir();
  return withRunLock(
    id,
    () => {
      const run = readRun(id, dir);
      if (run.newer) throw new UsageError(new NewerRunError(run.run, run.schemaVersion).message);
      refuseOlder(run);
      const result = change(run);
      writeRun(run, dir);
      return { run, result };
    },
    { ...opts, dir },
  );
}

/**
 * Every run record of any version (see `migrateRun`), newest first. Unreadable files are skipped,
 * and so is a record whose `run` is not its file's name: acting on it would reach another run's files.
 */
export function listRuns(dir: string = stateDir()): ReadRun[] {
  if (!existsSync(dir)) return [];
  const runs: ReadRun[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    try {
      const run = migrateRun(JSON.parse(recordText(join(dir, file))));
      if (run.run === file.slice(0, -'.json'.length)) runs.push(run);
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
  return runIdAfter(cwd, team, [...listRuns(dir).map((r) => r.run), ...taken]);
}

/** `nextRunId` over ids already known (`used`): those in the registry and those taken meanwhile. */
export function runIdAfter(cwd: string, team: string, used: Iterable<string>): string {
  const base = `${runFolderName(cwd)}-${team}`;
  return nextSessionName(base, [...used].map(tmuxSafe));
}

/** The registry on disk (`dir`, default `stateDir()`), as the `RunStore` port. */
export function fsRunStore(opts: LockOptions = {}): RunStore {
  const dir = opts.dir ?? stateDir();
  const lock = { ...opts, dir };
  return {
    claim: (run) => claimRun(run, dir),
    read: (id) => readRun(id, dir),
    update: (id, change) => updateRun(id, change, lock),
    // Under the run's lock: a member started a moment ago may be writing its session record.
    remove: (id, opts = {}) => {
      // Checked under the lock, on the record as it is now: a resume may have just brought it back.
      const removeLocked = (): boolean => {
        if (opts.keepIf) {
          if (opts.keepIf(readRun(id, dir))) return false;
        }
        deleteRun(id, dir);
        return true;
      };
      try {
        return withRunLock(id, removeLocked, lock);
      } catch (err) {
        if (opts.force === false || opts.keepIf) throw err;
        deleteRun(id, dir); // The lock stayed busy; delete anyway.
        return true;
      }
    },
    list: () => listRuns(dir),
  };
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

/** Whether a run of `runCwd` belongs to `cwd`: the same folder, or one above or below it. */
export function sameProject(runCwd: string, cwd: string): boolean {
  const [run, here] = [comparable(runCwd), comparable(cwd)];
  // The rules of the platform `comparable` wrote the paths for, which a test can stand in.
  const paths = process.platform === 'win32' ? win32 : posix;
  // Not the root of a disk as the folder above: a team started there is found there only, not from every folder.
  const above = (dir: string, path: string): boolean => paths.dirname(dir) !== dir && isUnder(dir, path, paths);
  return here === run || above(run, here) || above(here, run);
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
