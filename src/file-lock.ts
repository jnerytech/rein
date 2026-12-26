/**
 * A lock file that one rein holds at a time: taken with what releases it, and taken over when its holder died. The team
 * runs lock their records with it, a project its files (ADR 0007, section 7).
 */
import { closeSync, linkSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { heldByWindows, openPlain, removeFile, sleepSync, tempPathOf, writeNewFile, type OpenPorts } from './fs-util.js';
import { isSessionAlive, procStartTime } from './session-name.js';

export type LockPorts = OpenPorts & { link?: typeof linkSync; unlink?: typeof unlinkSync };

export interface TakeLockOptions {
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
    return { pid: Number.isInteger(holder) ? holder : undefined, start: start === '' ? undefined : start, ageMs: Date.now() - statSync(path).mtimeMs };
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

/** Whether the lock file was made. False while another has it, which Windows may say with its own refusal until `deadline`. */
function tryCreate(path: string, owner: string, deadline: number, ports: LockPorts | undefined): boolean {
  try {
    createLock(path, owner, ports);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST' && !(heldByWindows(err, ports?.platform) && Date.now() < deadline)) throw err;
    return false;
  }
}

/**
 * Takes the lock file `path`, waiting for a live holder up to `timeoutMs` (then `busy` makes the error), and returns what
 * releases it. A lock left by a process that died, or whose pid another process has since got (after a reboot, say), is
 * taken over. So is Windows refusing the creation while processes compete for the lock; after that time, its error is
 * thrown. The caller releases it, also when what it guards fails. `staleMs` is how old a lock with no pid in it must be
 * to be left over; absent, `timeoutMs`.
 */
export function takeLock(path: string, busy: (holder: number | undefined) => Error, opts: TakeLockOptions & { staleMs?: number } = {}): () => void {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const staleMs = opts.staleMs ?? timeoutMs;
  const startOf = opts.startOf ?? procStartTime;
  const alive = opts.alive ?? ((pid: number, start?: string) => isSessionAlive(pid, start, startOf));
  const deadline = Date.now() + timeoutMs;
  const owner = [process.pid, startOf(process.pid)].filter((v) => v !== undefined).join(' ');
  while (!tryCreate(path, owner, deadline, opts.ports)) {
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
