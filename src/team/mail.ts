/**
 * The mail folder of a team run, `<run>/mail/<receiver>/` (ADR 0021, section 2): written by `rein team tell` and by the
 * supervisor of a member on another program, taken by whoever delivers (the hub to Claude sessions, the supervisor to its
 * program). A file is taken by renaming it, which only one can do, and then sent: at most once. A member can write here:
 * no folder or file is followed through a link, and a file is read only when it is regular and small.
 */
import { randomBytes } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RefusedError } from '../args.js';
import { openPlain, removeFile, replaceFile, safeRead, writeFileAtomic } from '../fs-util.js';
import {
  frameForProgram,
  isMailId,
  isMailName,
  isReportOfTeam,
  lastHour,
  MAIL_PER_HOUR,
  mailFile,
  mailId,
  mailRoot,
  MAX_MAIL_BYTES,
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

/** The ids of the messages to `receiver` that nobody took, oldest first. */
export function waitingMail(run: string, receiver: string, env: NodeJS.ProcessEnv): string[] {
  const dir = receiverFolder(run, receiver, env, false);
  if (dir === undefined) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json') && isMailId(entry.name.slice(0, -5)))
    .map((entry) => entry.name.slice(0, -5))
    .sort();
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

/**
 * The next message for `member`, which runs on another program, taken and framed: what its supervisor puts into the
 * program, calling `finishMail` with the outcome. Undefined when nothing waits. A message of a sender over the hourly
 * limit stays waiting; files that are no message of a session of the team are answered as not delivered on the way. `sent`
 * is the caller's, kept between calls: it counts each sender's messages, since a file written by hand is counted by no
 * `rein team tell`.
 */
export function nextForProgram(run: TeamRun, member: string, env: NodeJS.ProcessEnv, sent: Map<string, number[]>, now = Date.now()): { id: string; text: string } | undefined {
  for (const id of waitingMail(run.run, member, env)) {
    // Read before it is taken: what is over the limit is not touched.
    const seen = readMail(join(receiverFolder(run.run, member, env, false)!, `${id}.json`), id);
    const key = seen && ('from' in seen ? ('member' in seen.from ? seen.from.member : undefined) : seen.notice === 'not-delivered' ? reportsOf(seen.sender) : undefined);
    if (key !== undefined && lastHour(sent.get(key) ?? [], now).length >= MAIL_PER_HOUR) continue;
    const mail = takeMail(run.run, member, id, env);
    if (!mail) continue;
    const refuse = (reason: string): void => finishMail(run.run, member, id, { status: 'not-delivered', reason }, env);
    if ('notice' in mail) {
      if (mail.notice !== 'not-delivered') refuse('a notice goes to the lead only');
      else if (!isReportOfTeam(mail, run.members)) refuse('the notice names no session of this team');
      else {
        sent.set(reportsOf(mail.sender), [...lastHour(sent.get(reportsOf(mail.sender)) ?? [], now), now]);
        return { id, text: noticeText(mail, member, run.options.lang) };
      }
      continue;
    }
    const sender = 'member' in mail.from ? mail.from.member : undefined;
    const from = run.members.find((m) => m.name === sender);
    // What a member wrote before it was removed still counts.
    const role = sender === 'lead' ? 'lead' : from && (!from.removedAt || mail.at < Date.parse(from.removedAt)) ? from.persona : undefined;
    if (sender === undefined || sender === member || role === undefined) {
      refuse('the sender is not another session of this team');
      continue;
    }
    sent.set(sender, [...lastHour(sent.get(sender) ?? [], now), now]);
    return { id, text: frameForProgram(sender, isMailName(role) ? role : 'member', mail.text, randomBytes(6).toString('hex')) };
  }
  return undefined;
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
  if (lstatSync(mark, { throwIfNoEntry: false })) {
    const mail = result.status === 'delivered' ? undefined : readMail(taken, id);
    if (mail) report(run, receiver, mail, env);
    removeIfThere(mark);
  }
  removeIfThere(taken);
}

function report(run: string, receiver: string, mail: Mail, env: NodeJS.ProcessEnv): void {
  const { members } = readRun(run, stateDir(env));
  const reason = members.some((m) => m.name === receiver && m.removedAt) ? 'receiver-removed' : 'refused';
  const owed = reportOf(mail, receiver, reason, members);
  if (!owed) return;
  const now = Date.now();
  writeMail(run, owed.to, { id: newMailId(now), at: now, ...owed.report }, env);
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
