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
import type { TeamRun } from './registry.js';
import { secondBatchAt, unreadSince } from '../quota-marks.js';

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

/** Whether the spend file of `member` shows what it spends, or why none of it counts. */
export const showsAmount = (files: ReturnType<typeof readSpendFiles>['files'], member: string): boolean =>
  files.some((one) => one.member === member && [...one.spend.values()].some(({ mark, usd }) => mark === 'subscription' || mark === 'unpriced' || (mark === undefined && usd > 0)));

/** Those whose spending is not all in the sum, and why: a model with no known price, a file that is full or cannot be read, no amount. */
export interface Uncounted {
  member: string;
  why: 'unpriced' | 'full' | 'file' | 'silent' | 'stale';
}

/** How long after its second batch with no new amount, or since its cost could not be read, an amount has stopped. */
export const STALE_SETTLE_MS = 60_000;
export const UNREAD_SETTLE_MS = 3 * 60_000;

/**
 * Whether an amount that was counted (or a first one, of which nothing is counted yet) for `member` has stopped coming (ADR 0013): a session of it, which only that
 * session brings back, or the whole cost of a member on opencode. `dir` is the quota folder. A time ahead of the
 * clock is as old as any, so a wrong clock cannot hide it.
 */
export function amountStopped(files: ReturnType<typeof readSpendFiles>['files'], dir: string, member: string, now: number): boolean {
  const counted = files.filter((one) => one.member === member).flatMap((one) => [...one.spend].flatMap(([session, { mark, usd }]) => (mark === 'unknown' || (mark === undefined && usd > 0) ? [session] : [])));
  if (!counted.length) return false;
  const older = (at: number | undefined, ms: number): boolean => at !== undefined && (now - at >= ms || at - now > STALE_SETTLE_MS);
  return older(unreadSince(dir, member), UNREAD_SETTLE_MS) || counted.some((session) => older(secondBatchAt(dir, member, session), STALE_SETTLE_MS));
}

/** `noAmount` is who had a turn and shows none, or showed one that stopped. Only the lead and the members of `run`, removed ones included, are named. */
export function uncountedOf(run: TeamRun, { files, problems }: ReturnType<typeof readSpendFiles>, noAmount: readonly string[]): Uncounted[] {
  const all: Uncounted[] = [
    ...sumSpend(files).left.flatMap(({ member, why }) => (why === 'unpriced' ? [{ member, why }] : [])),
    ...files.flatMap(({ member, spend }) => (spend.full ? [{ member, why: 'full' as const }] : [])),
    // A file is named after its member; a problem of the folder itself is of no member.
    ...problems.flatMap(({ file }) => (file.endsWith('.json') ? [{ member: file.slice(0, -'.json'.length), why: 'file' as const }] : [])),
    ...noAmount.map((member) => ({ member, why: showsAmount(files, member) ? ('stale' as const) : ('silent' as const) })),
  ];
  const names = new Set(['lead', ...run.members.map((member) => member.name)]);
  return all.filter((one, i) => names.has(one.member) && all.findIndex((other) => other.member === one.member) === i);
}

/** What the team's sessions cost, and whether some of it is not counted. A session on an account is not paid for, so it is not missed. */
export function sumOf({ files, problems }: ReturnType<typeof readSpendFiles>, noAmount: readonly string[] = []): Sum {
  const { usd, left } = sumSpend(files);
  const partial = noAmount.length > 0 || problems.length > 0 || files.some((one) => one.spend.full) || left.some((one) => one.why === 'unpriced');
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
  // Who shows no amount: the lead's hook marks each by name and tells only how many (ADR 0013). Cut so the flag stays small.
  const uncounted = state.noAmount?.slice(0, 32);
  return JSON.stringify({ level: state.level, since: state.since ?? 0, ...(Number.isFinite(until) ? { until } : {}), ...(uncounted?.length ? { uncounted } : {}) });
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
