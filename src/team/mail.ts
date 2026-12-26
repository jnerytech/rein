/**
 * The mail folder of a team run, `<run>/mail/<receiver>/` (ADR 0021, section 2): written by `rein team tell` and by the
 * supervisor of a member on another program, taken by whoever delivers (the hub to Claude sessions, the supervisor to its
 * program). A file is taken by renaming it, which only one can do, and then sent: at most once. A member can write here:
 * no folder or file is followed through a link, and a file is read only when it is regular and small.
 */
import { randomBytes } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RefusedError } from '../errors.js';
import { openPlain, removeFile, replaceFile, safeRead, writeFileAtomic } from '../fs-util.js';
import {
  frameForProgram,
  isMailId,
  isMailName,
  isReportOfTeam,
  lastHour,
  LOOK_AGAIN_MS,
  MAIL_PER_HOUR,
  mailFile,
  mailId,
  mailRoot,
  MAX_DROPPED,
  MAX_MAIL_BYTES,
  maySend,
  noticeText,
  parseMail,
  parseResult,
  reportOf,
  reportsOf,
  type Mail,
  type MailResult,
  type MailSender,
  type Notice,
  type NoticeReason,
} from '../shared/mail.js';
import { readRun, runDir, stateDir, type TeamRun } from './registry.js';

/** Who a member on another program is, in the environment its supervisor gives it, so `rein team tell` knows who speaks. */
export const MEMBER_NAME_ENV = 'REIN_TEAM_MEMBER';

const MAX_SENT_BYTES = 1024 * 1024;

/** The folder `path` names, made private when `make`; false when it is not there. A link in its place is refused. */
function folder(path: string, make: boolean): boolean {
  if (make) mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory()) throw new RefusedError(`${path} is not a folder, so rein puts no message there and reads none from it.`);
  return true;
}

/** The folder of the messages to `receiver`, a member's name or `lead`; undefined when there is none and `make` is off. */
function receiverFolder(run: string, receiver: string, env: NodeJS.ProcessEnv, make: boolean): string | undefined {
  if (!isMailName(receiver)) throw new RefusedError('That is not the name of a session of the team.');
  const root = mailRoot(runDir(run, env));
  if (!folder(root, make)) return undefined;
  const path = join(root, receiver);
  return folder(path, make) ? path : undefined;
}

export const newMailId = (now: number): string => mailId(now, randomBytes(6).toString('hex'));

/** Puts `mail` in the folder of `receiver`, whole or not at all. */
export function writeMail(run: string, receiver: string, mail: Mail, env: NodeJS.ProcessEnv): void {
  writeFileAtomic(join(receiverFolder(run, receiver, env, true)!, `${mail.id}.json`), mailFile(mail), 0o600);
}

/** A notice of rein's to the lead about `member`: a code, which the hub puts into words. */
export function writeNotice(run: string, member: string, notice: Notice, reason: NoticeReason, env: NodeJS.ProcessEnv, now = Date.now()): void {
  writeMail(run, 'lead', { id: newMailId(now), at: now, notice, member, reason }, env);
}

/**
 * The notices to the lead that the hub gave up sending, and the folder they stay in; undefined when there are none. A
 * member can write there: only regular files with a message's name count, and nothing of them is read.
 */
export function failedNotices(run: string, env: NodeJS.ProcessEnv): { count: number; folder: string } | undefined {
  const dir = receiverFolder(run, 'lead', env, false);
  if (dir === undefined) return undefined;
  const count = readdirSync(dir, { withFileTypes: true }).filter(
    (entry) => entry.isFile() && entry.name.endsWith('.failed') && isMailId(entry.name.slice(0, -'.failed'.length)),
  ).length;
  return count > 0 ? { count, folder: dir } : undefined;
}

/** The ids of the messages to `receiver` that nobody took, oldest first. */
export function waitingMail(run: string, receiver: string, env: NodeJS.ProcessEnv): string[] {
  const dir = receiverFolder(run, receiver, env, false);
  if (dir === undefined) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json') && isMailId(entry.name.slice(0, -5)))
    .map((entry) => entry.name.slice(0, -5))
    .sort((a, b) => (a < b ? -1 : 1));
}

function readMail(path: string, id: string): Mail | undefined {
  const read = safeRead(path, MAX_MAIL_BYTES);
  return 'text' in read ? parseMail(read.text, id) : undefined;
}

/**
 * Takes a message to deliver it: only one caller gets it. Undefined when another took it, and for a file that holds no
 * message, which is answered as not delivered. The caller sends what it got and then calls `finishMail`.
 */
export function takeMail(run: string, receiver: string, id: string, env: NodeJS.ProcessEnv): Mail | undefined {
  const dir = receiverFolder(run, receiver, env, false);
  if (dir === undefined || !isMailId(id)) return undefined;
  const taken = join(dir, `${id}.taken`);
  try {
    replaceFile(join(dir, `${id}.json`), taken);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
  const mail = readMail(taken, id);
  if (!mail) finishMail(run, receiver, id, { status: 'not-delivered', reason: 'the file holds no message rein can read' }, env);
  return mail;
}

/** When to look again at a message that was left waiting, by the caller's `sent`: a pile of them is not read at every call. */
const lookAgain = new WeakMap<Map<string, number[]>, Map<string, number>>();

/**
 * The next message for `member`, which runs on another program, taken and framed: what its supervisor puts into the
 * program, calling `finishMail` with the outcome. Undefined when nothing waits. A message of a sender over the hourly
 * limit stays waiting; files that are no message of a session of the team are answered as not delivered on the way. `sent`
 * is the caller's, kept between calls: it counts each sender's messages, since a file written by hand is counted by no
 * `rein team tell`.
 */
export function nextForProgram(run: TeamRun, member: string, env: NodeJS.ProcessEnv, sent: Map<string, number[]>, now = Date.now()): { id: string; text: string } | undefined {
  const later = lookAgain.get(sent) ?? new Map<string, number>();
  lookAgain.set(sent, later);
  const count = (key: string): void => {
    sent.set(key, [...lastHour(sent.get(key) ?? [], now), now]);
  };
  const isFull = (key: string): boolean => lastHour(sent.get(key) ?? [], now).length >= MAIL_PER_HOUR;
  for (const id of waitingMail(run.run, member, env)) {
    if ((later.get(id) ?? 0) > now) continue;
    // Read before it is taken: what stays waiting is not touched.
    const seen = readMail(join(receiverFolder(run.run, member, env, false)!, `${id}.json`), id);
    if (seen && isHeld(run, seen, id, isFull)) {
      later.set(id, now + LOOK_AGAIN_MS);
      continue;
    }
    const mail = takeMail(run.run, member, id, env);
    const next = mail && intoProgram(run, member, id, mail, env, count);
    if (next) return next;
  }
  return undefined;
}

/**
 * What goes into the program for a message just taken. One that is from no session of the team is answered as not
 * delivered, and nothing goes. `count` notes it for its sender's hourly limit.
 */
function intoProgram(run: TeamRun, member: string, id: string, mail: Mail, env: NodeJS.ProcessEnv, count: (key: string) => void): { id: string; text: string } | undefined {
  const refuse = (reason: string): void => finishMail(run.run, member, id, { status: 'not-delivered', reason }, env);
  if ('notice' in mail) {
    if (mail.notice !== 'not-delivered') refuse('a notice goes to the lead only');
    else if (!isReportOfTeam(mail, run.members)) refuse('the notice names no session of this team');
    else {
      count(reportsOf(mail.sender));
      return { id, text: noticeText(mail, member, run.options.lang) };
    }
    return undefined;
  }
  const sender = 'member' in mail.from ? mail.from.member : undefined;
  const role = sender === 'lead' ? 'lead' : run.members.find((m) => m.name === sender)?.persona;
  if (sender === undefined || sender === member || role === undefined) {
    refuse('the sender is not another session of this team');
    return undefined;
  }
  count(sender);
  return { id, text: frameForProgram(sender, isMailName(role) ? role : 'member', mail.text, randomBytes(6).toString('hex')) };
}

/** Whether `mail` stays waiting: over the hourly limit, or of a removed member and not on its list. */
function isHeld(run: TeamRun, mail: Mail, id: string, isFull: (key: string) => boolean): boolean {
  if ('notice' in mail) return mail.notice === 'not-delivered' && isFull(reportsOf(mail.sender));
  if (!('member' in mail.from)) return false;
  const name = mail.from.member;
  const sender = run.members.find((m) => m.name === name);
  return (sender !== undefined && !maySend(sender, id)) || isFull(name);
}

/** The messages `member` wrote whose file ends in one of `endings`, whoever they are for, oldest first. */
function mailOf(run: string, member: string, env: NodeJS.ProcessEnv, endings: readonly string[]): { receiver: string; id: string }[] {
  const root = mailRoot(runDir(run, env));
  if (!folder(root, false)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((receiver) => receiver.isDirectory() && isMailName(receiver.name))
    .flatMap(({ name: receiver }) =>
      readdirSync(join(root, receiver), { withFileTypes: true }).flatMap((entry) => {
        const ending = endings.find((end) => entry.name.endsWith(end));
        const id = ending ? entry.name.slice(0, -ending.length) : '';
        if (!entry.isFile() || !isMailId(id)) return [];
        const mail = readMail(join(root, receiver, entry.name), id);
        return mail && 'from' in mail && 'member' in mail.from && mail.from.member === member ? [{ receiver, id }] : [];
      }),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** The ids that still go in when `member` is removed: the oldest 60 of what it has waiting, for all receivers together. */
export function keptMail(run: string, member: string, env: NodeJS.ProcessEnv): string[] {
  return mailOf(run, member, env, ['.json', '.taken']).slice(0, MAIL_PER_HOUR).map((m) => m.id);
}

/**
 * Takes what the removed `member` left waiting beyond `kept`, also what arrived while it was being stopped, and tells the
 * lead in one notice how many are not delivered. What it takes is `.dropped` until the lead is told, so a call that died
 * is finished by the next one. The caller holds the run's lock.
 */
export function dropMail(run: string, member: string, kept: readonly string[], env: NodeJS.ProcessEnv, now = Date.now()): void {
  for (const { receiver, id } of mailOf(run, member, env, ['.json'])) {
    if (kept.includes(id)) continue;
    const dir = receiverFolder(run, receiver, env, true)!;
    try {
      replaceFile(join(dir, `${id}.json`), join(dir, `${id}.dropped`));
    } catch (err) {
      // Its deliverer took it a moment ago.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
  const dropped = mailOf(run, member, env, ['.dropped']);
  if (dropped.length === 0) return;
  tellDropped(run, member, dropped.length, env, now);
  for (const { receiver, id } of dropped) {
    const dir = receiverFolder(run, receiver, env, true)!;
    // No report of its own: the notice above counts it. A sender still waiting reads the result.
    removeIfThere(join(dir, `${id}.queued`));
    try {
      replaceFile(join(dir, `${id}.dropped`), join(dir, `${id}.taken`));
      finishMail(run, receiver, id, { status: 'not-delivered', reason: `${member} was removed from the team` }, env);
    } catch {
      // It stays where it is, and it is in the count.
    }
  }
}

/** rein's notice to the lead that `count` messages of the removed `member` are not delivered. */
export function tellDropped(run: string, member: string, count: number, env: NodeJS.ProcessEnv, now = Date.now()): void {
  writeMail(run, 'lead', { id: newMailId(now), at: now, notice: 'messages-dropped', member, count: Math.min(count, MAX_DROPPED) }, env);
}

/**
 * Says that `rein team tell` stops waiting for a message and calls it queued: from here on, one that does not arrive is
 * reported to its sender. The deliverer writes the result before it looks for this mark, and the sender reads the result
 * after writing it, so one of the two always says how it ended.
 */
export function markQueued(run: string, receiver: string, id: string, env: NodeJS.ProcessEnv): void {
  writeFileAtomic(join(receiverFolder(run, receiver, env, true)!, `${id}.queued`), '', 0o600);
}

/** Tells the sender what happened to a message taken with `takeMail`: the result it waits for, else a report. */
export function finishMail(run: string, receiver: string, id: string, result: MailResult, env: NodeJS.ProcessEnv): void {
  const dir = receiverFolder(run, receiver, env, true)!;
  const taken = join(dir, `${id}.taken`);
  writeFileAtomic(join(dir, `${id}.result`), `${JSON.stringify(result)}\n`, 0o600);
  const mark = join(dir, `${id}.queued`);
  const isMarked = lstatSync(mark, { throwIfNoEntry: false }) !== undefined;
  const mail = result.status === 'delivered' ? undefined : readMail(taken, id);
  // rein's report is owed to someone as a queued message is, though nobody marked it.
  if (mail && (isMarked || ('notice' in mail && mail.notice === 'not-delivered'))) report(run, receiver, mail, env);
  if (isMarked) removeIfThere(mark);
  removeIfThere(taken);
}

function report(run: string, receiver: string, mail: Mail, env: NodeJS.ProcessEnv): void {
  const { members } = readRun(run, stateDir(env));
  const reason = members.some((m) => m.name === receiver && m.removedAt) ? 'receiver-removed' : 'refused';
  const owed = reportOf(mail, receiver, reason, members);
  if (!owed) return;
  const now = Date.now();
  const mailOut: Mail = { id: newMailId(now), at: now, ...owed.report };
  try {
    writeMail(run, owed.to, mailOut, env);
  } catch (err) {
    if (owed.to === 'lead') throw err;
    writeMail(run, 'lead', mailOut, env);
  }
}

function removeIfThere(path: string): void {
  try {
    removeFile(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

/** What happened to a message so far. `taken`: someone has it and has not said how it ended. The result is read once. */
export function mailState(run: string, receiver: string, id: string, env: NodeJS.ProcessEnv): MailResult | 'waiting' | 'taken' {
  const dir = receiverFolder(run, receiver, env, false);
  if (dir === undefined) return 'taken';
  const path = join(dir, `${id}.result`);
  const read = safeRead(path, MAX_MAIL_BYTES);
  const result = 'text' in read ? parseResult(read.text) : undefined;
  if (result) {
    removeIfThere(path);
    return result;
  }
  return lstatSync(join(dir, `${id}.json`), { throwIfNoEntry: false }) ? 'waiting' : 'taken';
}

/** The file that holds when `sender` wrote, one time a line. */
function sentLog(run: string, sender: MailSender, env: NodeJS.ProcessEnv): string {
  const root = mailRoot(runDir(run, env));
  folder(root, true);
  return join(root, 'member' in sender ? `sent-${sender.member}` : `outside-${sender.outside}`);
}

/** How many messages `sender` wrote in the hour before `now`. */
export function sentLastHour(run: string, sender: MailSender, env: NodeJS.ProcessEnv, now: number): number {
  const read = safeRead(sentLog(run, sender, env), MAX_SENT_BYTES);
  return 'text' in read ? lastHour(read.text.split('\n').map(Number), now).length : 0;
}

export function countSent(run: string, sender: MailSender, env: NodeJS.ProcessEnv, now: number): void {
  const fd = openPlain(sentLog(run, sender, env), 'append', 0o600);
  try {
    writeFileSync(fd, `${now}\n`);
  } finally {
    closeSync(fd);
  }
}
