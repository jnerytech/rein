/**
 * `<run>/quota/spend/<member>.json` (ADR 0013, note of 2026-12-26): what each session of a member has cost, by session id.
 * The meter writes it for a Claude session, the supervisor for one of another program. A member can write there, so it is
 * read as the meter's own files are: as a regular file of a few kilobytes, never through a link or from a named pipe.
 */
import { lstatSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readPlain, replaceFile, safeRead, writeNewFile, type OpenPorts, type Unreadable } from './fs-util.js';
import { MAX_SPEND_BYTES, parseSpend, spendText, type Spend } from './shared/quota.js';

/** The folder of the spend files, in the run's quota folder. */
export const spendDir = (quota: string): string => join(quota, 'spend');

/** What the file at `path` holds, or why it cannot be read. */
export function readSpendFile(path: string): Spend | Unreadable | 'invalid' {
  const read = safeRead(path, MAX_SPEND_BYTES);
  return 'unreadable' in read ? read.unreadable : (parseSpend(read.text) ?? 'invalid');
}

/** What says a file is gone or is nothing rein wrote: no regular file of the size. */
const NOT_OURS = new Set(['ENOENT', 'ELOOP', 'EISDIR', 'EFTYPE']);

/** What a file keeps free of new sessions, so that the amounts of those it has can still grow, and it can say that it is full. */
const KEPT_FREE = 4096;

/** Near its limit a file takes no session but those it had, and says that it is full. */
function leaveOutNew(spend: Spend, known: ReadonlySet<string>): void {
  if (Buffer.byteLength(spendText(spend)) <= MAX_SPEND_BYTES - KEPT_FREE) return;
  for (const id of [...spend.keys()]) if (!known.has(id)) spend.delete(id);
  spend.full = true;
}

/**
 * Writes what `change` makes of the member's sessions, through a temporary file and a rename; nothing when it changes
 * nothing. A deleted or damaged file, or a link in its place, starts again, so the running sessions come back. One that
 * cannot be opened for any other reason is left as it is: what older sessions cost is in it alone. A file near its limit
 * takes no new session and says in itself, for good, that it is full; sessions are not folded into one total, since an id
 * that comes back would count twice. False when the file could not be written.
 */
export function updateSpend(quota: string, member: string, change: (spend: Spend) => void, ports?: OpenPorts): boolean {
  const dir = spendDir(quota);
  for (const folder of [quota, dir]) {
    const stat = lstatSync(folder, { throwIfNoEntry: false });
    if (stat === undefined) mkdirSync(folder, { recursive: true, mode: 0o700 });
    else if (!stat.isDirectory()) return false;
  }
  const file = join(dir, `${member}.json`);
  let was: string | undefined;
  try {
    was = readPlain(file, MAX_SPEND_BYTES, ports).toString('utf8');
  } catch (err) {
    if (!NOT_OURS.has((err as NodeJS.ErrnoException).code ?? '')) return false;
  }
  const spend: Spend = (was === undefined ? undefined : parseSpend(was)) ?? new Map();
  const known = new Set(spend.keys());
  change(spend);
  leaveOutNew(spend, known);
  const now = spendText(spend);
  if (now === was) return true;
  // What rein writes it can read again: past the limit, what is there stays.
  if (Buffer.byteLength(now) > MAX_SPEND_BYTES) return false;
  const tmp = join(dir, `.${member}.${process.pid}.tmp`);
  try {
    // A link put at the temporary name is removed first, and `writeNewFile` refuses to follow one made since.
    rmSync(tmp, { force: true });
    writeNewFile(tmp, now, 0o600);
    replaceFile(tmp, file);
    return true;
  } catch {
    rmSync(tmp, { force: true });
    return false;
  }
}
