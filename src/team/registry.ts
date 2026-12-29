import { closeSync, existsSync, linkSync, mkdirSync, readdirSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { dirname, join, posix, resolve, win32 } from 'node:path';
import { runFolderName } from '../place-rules.js';
import { RefusedError, UsageError, type Worded } from '../errors.js';
import { takeLock, type TakeLockOptions } from '../file-lock.js';
import { isUnder } from '../file-place.js';
import { comparable } from '../locations.js';
import type { PermissionMode, Tier } from '../options.js';
import { nextSessionName } from '../session-name.js';
import { openPlain, plain, readPlain, tempPathOf, writeJsonAtomic, writeNewFile } from '../fs-util.js';
import { activeMembers, migrateRun, NewerRunError, RUN_SCHEMA_VERSION, type ReadRun, type RunMember, type RunPermission, type RunTier, type TeamRun } from '../shared/run-record.js';
import type { RunStore } from './ports.js';
import { stateDir } from '../run-paths.js';
import { MENU_TEXTS } from '../menu-texts.js';
import { drawnError, drawnRefused, errorOf, refused, usage } from '../say.js';

export { activeMembers, LAST_REIN_FOR_OLDER, memberCwd, NewerRunError, olderCanResume, olderRunMessage, RUN_SCHEMA_VERSION } from '../shared/run-record.js';
export type { MemberHost, MemberWorktree, ReadRun, RunGateway, RunMember, TeamRun } from '../shared/run-record.js';
export { takeLock } from '../file-lock.js';
export { boardPath, runDir, runWorkDir, specsPath, stateDir } from '../run-paths.js';

// The record's permission and tier values must stay those of the CLI (src/options.ts).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Holds<T extends true> = T;
/** Fails the type check when one of them does not match. */
export type RecordMatchesCli = [Holds<Same<PermissionMode, RunPermission>>, Holds<Same<Tier, RunTier>>];

/**
 * Refuses a run id that would reach outside `dir`: a path separator or a NUL, or one that does not
 * resolve to a name directly in `dir` ('.', '..'). A leading dot is fine: up to 0.13.2 ids kept the
 * folder's raw name (`.dotfiles-team-01`). Every path the registry builds from an id (`<id>.json`,
 * `<id>/`, `<id>.lock`) goes through it first.
 */
export function assertSafeRunId(id: string, dir: string): void {
  const safe = /^[^/\\\0]+$/.test(id) && dirname(resolve(dir, id)) === resolve(dir);
  if (!safe) throw usage((t) => t.teamErrors.invalidRunId(id));
}

export function sessionNameFor(run: string, member: string): string {
  return `${run}-${member}`;
}

/** tmux session names cannot contain dots or colons. */
export function tmuxNameFor(run: string, member: string): string {
  return tmuxSafe(`rein-${run}-${member}`);
}

function tmuxSafe(name: string): string {
  return name.replaceAll(/[.:]/g, '-');
}

/**
 * What goes on disk: the record at this version, which is the one it was read at, or a new one (also set on `run`,
 * so the record in memory matches the file). Refuses a record another rein wrote, which this one does not write (see `migrateRun`).
 */
function recordToWrite(run: TeamRun): TeamRun {
  const { newer, older, ...fields } = run as ReadRun;
  if (newer) throw new NewerRunError(run.run, run.schemaVersion ?? 0);
  refuseOlder(run);
  run.schemaVersion = RUN_SCHEMA_VERSION;
  return { ...fields, schemaVersion: run.schemaVersion };
}

/** Refuses a run from an older rein (ADR 0008): every command but the listings and `prune`. */
export function refuseOlder(run: TeamRun): void {
  const version = run.schemaVersion ?? 0;
  if ((run as ReadRun).older) throw drawnError((t) => t.teamErrors.olderRun(run.run, version), (t) => t.teamErrors.olderRunShown(run.run, version));
}

/** Why a member that runs on another program is not started (ADR 0021): this rein would start `claude` in its place. */
export const programRefusal =
  (name: string): Worded =>
  (t) =>
    t.teamErrors.programMember(name);

/** Refuses to start such a member, whatever `program` holds. */
export function refuseProgram(member: RunMember): void {
  if (member.program !== undefined) throw refused(programRefusal(member.name));
}

/** Whether a name given to a command means the lead: its session name, or `lead` when no member has that name. */
export function namesLead(run: TeamRun, name: string): boolean {
  return (name === run.lead.session || /^lead(-\d+)?$/.test(name)) && !run.members.some((m) => m.name === name);
}

/**
 * The member a command names: its exact name (removed ones included, so commands can say so), else
 * the only active member with that persona or base name (`rein team attach architect`).
 */
export function findMember(run: TeamRun, memberName: string): RunMember {
  const exact = run.members.find((m) => m.name === memberName);
  if (exact) return exact;
  const byPersona = activeMembers(run).filter((m) => m.name.replace(/-\d+$/, '') === memberName || m.persona === memberName);
  if (byPersona.length === 1) return byPersona[0]!;
  if (byPersona.length > 1) {
    throw usage((t) => t.teamErrors.ambiguousMember(memberName, byPersona.map((m) => m.name).join(', ')));
  }
  if (/^lead(-\d+)?$/.test(memberName)) {
    throw usage((t) => t.teamErrors.leadNotMember(run.run));
  }
  const names = activeMembers(run).map((m) => m.name);
  throw usage((t) => t.teamErrors.noMemberAmong(run.run, memberName, names.join(', ')));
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
    throw refused((t) => t.teamErrors.notRunRecord(path));
  }
}

/**
 * Reads a run record of any version (see `migrateRun`), without rewriting the file. A record whose `run`
 * is not its file's name is refused: acting on it would reach another run's files and worktrees.
 */
export function readRun(id: string, dir: string = stateDir()): ReadRun {
  assertSafeRunId(id, dir);
  const path = join(dir, `${id}.json`);
  if (!existsSync(path)) throw usage((t) => t.runName.none(id));
  const run = migrateRun(JSON.parse(recordText(path)));
  if (run.run !== id) throw refused((t) => t.teamErrors.otherRun(plain(path), plain(String(run.run))));
  return run;
}

/** Why a command that would start sessions refuses a stopped run. */
export function stoppedMessage(run: string): Worded {
  return (t) => t.teamErrors.stopped(run);
}

/** That refusal thrown, with the resume on a line of its own: as a usage error, or as one that points at no help. */
export const stoppedError = (run: string): UsageError => drawnError(stoppedMessage(run), (t) => t.commandErrors.stoppedShown(run));
export const stoppedRefusal = (run: string): RefusedError => drawnRefused(stoppedMessage(run), (t) => t.commandErrors.stoppedShown(run));

/** Another rein held the run's lock for longer than the wait allowed. */
export class RunBusyError extends RefusedError {}

export interface LockOptions extends TakeLockOptions {
  dir?: string;
}

/** Runs `fn` holding `<run>.lock` next to the run record, so commands that read, change and write the record (add, remove, resume, stop) never overwrite each other's changes (see `takeLock`). */
export function withRunLock<T>(id: string, fn: () => T, opts: LockOptions = {}): T {
  const dir = opts.dir ?? stateDir();
  assertSafeRunId(id, dir);
  const path = join(dir, `${id}.lock`);
  mkdirSync(dir, { recursive: true });
  const release = takeLock(path, (pid) => errorOf(RunBusyError, (t) => t.teamErrors.busy(id, pid, path)), opts);
  try {
    return fn();
  } finally {
    release();
  }
}

/**
 * Changes a run record safely: under the run's lock, rereads it from disk, applies `change` and
 * writes it back. Checks belong inside `change`, against the fresh record; if it throws, nothing is written.
 * Returns the fresh record and what `change` returned. A record written by a newer or an older rein is refused
 * before `change` runs, as a `UsageError`.
 */
export function updateRun<T>(id: string, change: (run: TeamRun) => T, opts: LockOptions = {}): { run: TeamRun; result: T } {
  const dir = opts.dir ?? stateDir();
  try {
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
  } catch (err) {
    // A member on opencode sees the records read-only (ADR 0022): a refusal, not the error of the lock's file.
    if ((err as NodeJS.ErrnoException).code === 'EROFS') throw refused((t) => t.teamErrors.readOnly(id));
    throw err;
  }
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
 * `<folder>-<team>-NN`, one past the highest run number used for that base in `used`: the ids in the registry and those
 * taken meanwhile. Ids are compared as their tmux names are made, so a run from before folder names were normalized
 * (`my.app-team-01`, tmux `rein-my-app-team-01-…`) still holds its number.
 */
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
    const worded: Worded = (t) => t.teamErrors.severalTeams(what === 'resumable', runs.map((r) => r.run).join(', '));
    super(worded(MENU_TEXTS.en), worded);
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
 * else an error listing the candidates, or naming the newest team here that `resume` would bring back.
 */
export function resolveRun(
  id: string | undefined,
  cwd: string,
  isActive: (run: TeamRun) => boolean,
  dir: string = stateDir(),
  orLatest = false,
  /** The command being run, when it also acts on a stopped team: the refusal then gives it with `--run`. */
  again?: string,
): TeamRun {
  if (id) return readRun(id, dir);
  const here = runsHere(cwd, dir);
  const active = here.filter(isActive);
  if (active.length === 1) return active[0]!;
  if (active.length === 0) {
    if (orLatest && here[0]) return here[0];
    // One of another version of rein cannot be resumed: it is not offered.
    const [newest, ...rest] = here.filter((run) => !(run as ReadRun).older && !(run as ReadRun).newer);
    throw drawnError(
      (t) => (newest ? t.teamErrors.teamNotRunning(newest.run, rest.length) : t.teamErrors.noRunningTeam),
      (t) => (newest ? t.commandErrors.teamStoppedShown(newest.run, rest.length, again) : t.commandErrors.noTeamShown()),
    );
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
  const nothing = (stopped: string[]): UsageError => {
    const worded: Worded = (t) => t.teamErrors.nothingToResume(stopped);
    // One sentence stays as it is; with a team to bring back, the command takes a line of its own.
    return stopped.length ? drawnError(worded, (t) => t.commandErrors.stoppedOnlyShown(stopped)) : usage(worded);
  };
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
