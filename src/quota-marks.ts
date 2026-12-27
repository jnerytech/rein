/**
 * Small JSON marks in `<run>/quota/seen/` that say when a session's amount stopped coming (ADR 0013): the tool
 * batches the quota guard saw since a status line last saved a session's cost, and the cost a member on opencode's process
 * could not read. Written by the hook and by that process, read by the watchers; never through a link.
 */
import { closeSync, fstatSync, lstatSync, mkdirSync, readSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { openPlain, replaceFile, writeNewFile } from './fs-util.js';

const MAX_BYTES = 4096;
/** A session id that may be part of a file's name (a copy of shared/quota's, which the hook does not load). */
export const SESSION = /^[A-Za-z0-9_-]{1,64}$/;

/** The object a small plain file holds, or undefined when there is none or it is something else. */
function readSmall(path: string): Record<string, unknown> | undefined {
  let fd: number;
  try {
    fd = openPlain(path, 'read');
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) return undefined;
    const buffer = Buffer.alloc(stat.size);
    const n = readSync(fd, buffer, 0, buffer.length, 0);
    const parsed: unknown = JSON.parse(buffer.subarray(0, n).toString('utf8'));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

const time = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/** A `seen` that is a link or a file is not written through. A mark that cannot be written is left out. */
function writeMark(quota: string, name: string, value: object): void {
  const seen = join(quota, 'seen');
  const tmp = join(seen, `.${name}.${process.pid}.tmp`);
  try {
    const stat = lstatSync(seen, { throwIfNoEntry: false });
    if (stat === undefined) mkdirSync(seen, { mode: 0o700 });
    else if (!stat.isDirectory()) return;
    rmSync(tmp, { force: true });
    writeNewFile(tmp, JSON.stringify(value), 0o600);
    replaceFile(tmp, join(seen, name));
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // A folder at that name: the writer still goes on.
    }
  }
}

/** A session of a member: names have no dot, and a session id that reaches here has neither a dot nor a slash. */
const file = (member: string, session: string, what: 'amount' | 'batches'): string => `${member}.${session}.${what}`;

const amountAt = (quota: string, member: string, session: string): number | undefined => time(readSmall(join(quota, 'seen', file(member, session, 'amount')))?.at);
const batchesMark = (quota: string, member: string, session: string): Record<string, unknown> | undefined => readSmall(join(quota, 'seen', file(member, session, 'batches')));

/** Notes that the status line of this session has just saved what it costs: the meter file's own time does not say that. */
export function noteAmount(quota: string, member: string, session: string, now: number): void {
  writeMark(quota, file(member, session, 'amount'), { at: now });
}

/**
 * Notes a tool batch of the session against the last amount saved of it; the second one with the same amount has its
 * time kept. A session with no amount saved has nothing to compare with.
 */
export function noteBatch(quota: string, member: string, session: string, now: number): void {
  const at = amountAt(quota, member, session);
  if (at === undefined) return;
  const mark = batchesMark(quota, member, session);
  if (mark?.amount !== at) writeMark(quota, file(member, session, 'batches'), { amount: at });
  else if (time(mark.second) === undefined) writeMark(quota, file(member, session, 'batches'), { amount: at, second: now });
}

/**
 * When the session ran its second tool batch with no new amount saved, if none has been since. A status line is drawn
 * after each reply, so one batch can follow an amount (a long tool) and two cannot.
 */
export function secondBatchAt(quota: string, member: string, session: string): number | undefined {
  const mark = batchesMark(quota, member, session);
  return mark && amountAt(quota, member, session) === mark.amount ? time(mark.second) : undefined;
}

/** Notes that the cost of `member` could not be read or written, from the first time on; `kept` takes the mark away. */
export function noteUnread(quota: string, member: string, kept: boolean, now: number): void {
  try {
    if (kept) rmSync(join(quota, 'seen', `${member}.unread`), { force: true });
    else if (unreadSince(quota, member) === undefined) writeMark(quota, `${member}.unread`, { since: now });
  } catch {
    // A folder at that name, say: the member goes on.
  }
}

export const unreadSince = (quota: string, member: string): number | undefined => time(readSmall(join(quota, 'seen', `${member}.unread`))?.since);
