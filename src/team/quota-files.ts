/**
 * The files of a team's quota meter (ADR 0013): `<run>/quota/<member>.json`, which each session's status
 * line writes and every rein process reads. A member can write there, so a file is read only as a regular
 * file of a few bytes: never through a link, never a named pipe (opening one for reading would block).
 */
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { plain, safeRead, type Unreadable } from '../fs-util.js';
import { parseReading, type QuotaReading, type QuotaState } from '../shared/quota.js';
import { runDir } from './registry.js';

/** `<run>/quota`, next to the run's record. */
export function quotaDir(run: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(runDir(run, env), 'quota');
}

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
  for (const name of readdirSync(dir).sort()) {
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

/** The flag the hooks read, in the quota folder (ADR 0013, decision 5). Not a meter file. */
export const FLAG = 'state.json';

export const flagFile = (run: string, env: NodeJS.ProcessEnv = process.env): string => join(quotaDir(run, env), FLAG);
/** Where each member writes its checkpoint (`<member>.md`); the one place of the folder that a member may write. */
export const checkpointsDir = (run: string, env: NodeJS.ProcessEnv = process.env): string => join(quotaDir(run, env), 'checkpoints');
/** Where the hook keeps what it told a member already (`<member>-<level>-<since>`, one file per stretch of a level). */
export const seenDir = (run: string, env: NodeJS.ProcessEnv = process.env): string => join(quotaDir(run, env), 'seen');

/**
 * What the flag says: the level, when it began and when the window resets. No text and no number that a
 * member wrote: the hook reads the level from a closed list and `since` as a number.
 */
export function flagText(state: QuotaState): string {
  const until = Math.min(
    ...Object.values(state.windows)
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
    writeFileSync(tmp, want, { mode: 0o600, flag: 'wx' });
    renameSync(tmp, file);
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
