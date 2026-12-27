/**
 * The files of a team's quota meter (ADR 0013): `<run>/quota/<member>.json`, which each session's status
 * line writes and every rein process reads. A member can write there, so a file is read only as a regular
 * file of a few bytes: never through a link, never a named pipe (opening one for reading would block).
 * The spend files of `quota/spend/` are read here the same way, and added up.
 */
import { lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { byCode } from '../by-code.js';
import { plain, replaceFile, safeRead, writeNewFile, type Unreadable } from '../fs-util.js';
import { quotaDir } from '../run-paths.js';
import { isHeld, parseReading, sumSpend, type Sum, type QuotaReading, type QuotaState, type Spend, type Spent } from '../shared/quota.js';
import { readSpendFile, spendDir } from '../spend-file.js';

export { quotaDir } from '../run-paths.js';

export interface Meters {
  readings: QuotaReading[];
  /** The files that were ignored and why, for the person to see. File names are made safe to show. */
  problems: { file: string; why: Unreadable | 'invalid' }[];
}

/**
 * The readings of the meter files in `dir`, one per member. A file that is not a regular file, is too big or
 * is not a valid reading is ignored and listed in `problems`. A folder that is not a real folder is
 * not read at all.
 */
export function readMeters(dir: string): Meters {
  const out: Meters = { readings: [], problems: [] };
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat === undefined) return out;
  if (!stat.isDirectory()) {
    out.problems.push({ file: plain(dir), why: 'not-a-file' });
    return out;
  }
  for (const name of readdirSync(dir).toSorted(byCode)) {
    if (!name.endsWith('.json') || name === FLAG) continue;
    const read = safeRead(join(dir, name));
    if ('unreadable' in read) {
      out.problems.push({ file: plain(name), why: read.unreadable });
      continue;
    }
    const reading = parseReading(read.text);
    if (reading) out.readings.push(reading);
    else out.problems.push({ file: plain(name), why: 'invalid' });
  }
  return out;
}

export type TeamSpend = Spent & Pick<Meters, 'problems'>;

/**
 * The spend files in `dir/spend`. Every file counts, a removed member's too. One that cannot be read is left out and
 * listed in `problems`.
 */
export function readSpendFiles(dir: string): { files: { member: string; spend: Spend }[] } & Pick<Meters, 'problems'> {
  const problems: Meters['problems'] = [];
  const files: { member: string; spend: Spend }[] = [];
  for (const folder of [dir, spendDir(dir)]) {
    const stat = lstatSync(folder, { throwIfNoEntry: false });
    if (stat === undefined) return { files, problems };
    if (!stat.isDirectory()) return { files, problems: [{ file: plain(folder), why: 'not-a-file' }] };
  }
  for (const name of readdirSync(spendDir(dir)).toSorted(byCode)) {
    if (!name.endsWith('.json')) continue;
    const read = readSpendFile(join(spendDir(dir), name));
    if (typeof read === 'string') problems.push({ file: plain(name), why: read });
    else files.push({ member: plain(name.slice(0, -'.json'.length)), spend: read });
  }
  return { files, problems };
}

/** What the team's sessions cost, and whether some of it is not counted. A session on an account is not paid for, so it is not missed. */
export function sumOf({ files, problems }: ReturnType<typeof readSpendFiles>): Sum {
  const { usd, left } = sumSpend(files);
  const partial = problems.length > 0 || files.some((one) => one.spend.full) || left.some((one) => one.why === 'unpriced');
  return { spent: usd, ...(partial ? { partial } : {}) };
}

/** What the team has cost, from the spend files. */
export function readSpend(dir: string): TeamSpend {
  const { files, problems } = readSpendFiles(dir);
  return { ...sumSpend(files), problems };
}

/** The flag the hooks read, in the quota folder (ADR 0013, decision 5). Not a meter file. */
export const FLAG = 'state.json';

export const flagFile = (run: string, env: NodeJS.ProcessEnv = process.env): string => join(quotaDir(run, env), FLAG);
/** Where each member writes its checkpoint (`<member>.md`); the one place of the folder that a member may write. */
export const checkpointsDir = (run: string, env: NodeJS.ProcessEnv = process.env): string => join(quotaDir(run, env), 'checkpoints');

/**
 * What the flag says: the level, when it began and when the window resets. No text and no number that a
 * member wrote: the hook reads the level from a closed list and `since` as a number.
 */
export function flagText(state: QuotaState): string {
  // The ceiling in dollars has no reset: while it holds, the flag names none of another window.
  const spent = state.windows.usd !== undefined && isHeld(state.windows.usd.level);
  const until = Math.min(
    ...Object.values(spent ? {} : state.windows)
      .map((w) => w?.resetsAt)
      .filter((t): t is number => t !== undefined),
  );
  return JSON.stringify({ level: state.level, since: state.since ?? 0, ...(Number.isFinite(until) ? { until } : {}) });
}

export interface FlagWrite {
  /** The file was missing, or was something that is not what rein wrote then or writes now. */
  tampered: boolean;
  /** False when `quota` is not a real folder: nothing was written. */
  written: boolean;
}

/**
 * Makes the flag hold `state`. `previous` is the state the file should hold when nothing else wrote there:
 * a file that is neither that nor `state`, or that is gone, was tampered with. Over a regular file the new
 * one goes by `rename`, so the hook never sees it missing; a folder or a link in its place is removed (the
 * link, not what it points to) first, since `rename` over a folder would fail for good. `quota` itself must
 * be a real folder.
 */
export function writeFlag(run: string, env: NodeJS.ProcessEnv, state: QuotaState, previous: QuotaState | undefined): FlagWrite {
  const dir = quotaDir(run, env);
  const folder = lstatSync(dir, { throwIfNoEntry: false });
  if (folder === undefined) mkdirSync(dir, { recursive: true, mode: 0o700 });
  else if (!folder.isDirectory()) return { tampered: false, written: false };
  const file = join(dir, FLAG);
  const want = flagText(state);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  let tampered = false;
  if (stat === undefined) tampered = previous !== undefined;
  else if (stat.isFile()) {
    const read = safeRead(file);
    const text = 'text' in read ? read.text : undefined;
    if (text === want) return { tampered: false, written: true };
    if (text === undefined || text !== (previous === undefined ? undefined : flagText(previous))) tampered = true;
  } else {
    rmSync(file, { recursive: true, force: true });
    tampered = true;
  }
  const tmp = join(dir, `.${FLAG}.${process.pid}.tmp`);
  try {
    rmSync(tmp, { force: true });
    writeNewFile(tmp, want, 0o600);
    replaceFile(tmp, file);
  } catch {
    rmSync(tmp, { force: true });
    return { tampered, written: false };
  }
  return { tampered, written: true };
}

/** The most of a checkpoint that is shown. */
export const CHECKPOINT_SHOWN = 500;

/**
 * A member's checkpoint file: when it was written and the first `CHECKPOINT_SHOWN` characters, made safe to
 * show. Undefined when it is not there, is not a regular file (a link, a pipe, a folder) or is too big.
 * The rein shows it; it never reads it into an agent's context.
 */
export function readCheckpoint(run: string, env: NodeJS.ProcessEnv, member: string): { at: number; text: string } | undefined {
  const file = join(checkpointsDir(run, env), `${member}.md`);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) return undefined;
  const read = safeRead(file, 64 * 1024);
  if (!('text' in read)) return undefined;
  return { at: stat.mtimeMs, text: plain(read.text).slice(0, CHECKPOINT_SHOWN) };
}
