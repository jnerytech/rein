/**
 * `rein team tell <member|lead>` (ADR 0021, section 2): a session of the team writes to another one when one of the two
 * runs on another program. The text comes from standard input, never from an argument. The sender is a claim: the
 * members run as the same user, so a message is information, as with SendMessage.
 */
import { setTimeout as delay } from 'node:timers/promises';
import { RefusedError, UsageError } from '../errors.js';
import { clean } from '../shared/clean-text.js';
import { MAIL_PER_HOUR, MAX_MAIL_TEXT, maySend, type MailResult, type MailSender, type Told } from '../shared/mail.js';
import { isSpendStopped, isStopped } from '../shared/quota.js';
import { findMember } from './commands.js';
import { countSent, finishMail, mailState, markQueued, MEMBER_NAME_ENV, newMailId, sentLastHour, takeMail, tellDropped, writeMail } from './mail.js';
import { askChannel, CHANNEL_ENV } from './opencode/channel.js';
import { memberHost, type TeamPorts } from './ports.js';
import { refuseOlder, type RunMember, type TeamRun } from './registry.js';
import { RUN_ENV } from './session-args.js';

const WAIT_MS = 10_000;
const POLL_MS = 200;

/** A session of the team: the lead has no `member`. */
export interface Party {
  name: string;
  member?: RunMember;
}

export type { Told } from '../shared/mail.js';

/** A refusal of `tell`, with a code: the team's tools have a sentence of their own for each (ADR 0022). */
export class TellRefusal extends RefusedError {
  constructor(
    readonly code: 'no_team_session' | 'bad_text' | 'not_a_session' | 'no_receiver' | 'yourself' | 'older_team',
    message: string,
  ) {
    super(message);
  }
}

/** Both sessions run on Claude Code, which has a way of its own: the message names the session to use. */
export class UseSendMessage extends RefusedError {}

/** `run`, whose refusal gets a code. */
function refusing<T>(code: TellRefusal['code'], run: () => T): T {
  try {
    return run();
  } catch (err) {
    throw err instanceof UsageError ? new TellRefusal(code, err.message) : err;
  }
}

/** Who runs this command: the member on another program the environment names, else the Claude session of the team. */
export function senderOf(run: TeamRun, ports: TeamPorts): Party {
  const named = run.members.find((m) => m.name === ports.env[MEMBER_NAME_ENV] && m.program !== undefined && !m.removedAt);
  if (named) return { name: named.name, member: named };
  const own = ports.env.CLAUDE_CODE_SESSION_ID;
  const session = own ? ports.claude.liveSessions().find((s) => s.id === own)?.name : undefined;
  if (session !== undefined && session === run.lead.session) return { name: 'lead' };
  const member = run.members.find((m) => m.session === session && !m.removedAt);
  if (member) return { name: member.name, member };
  throw new TellRefusal('not_a_session', `rein team tell is run by a session of team ${run.run}: this one is not.`);
}

function receiverOf(run: TeamRun, to: string): Party {
  if (to === run.lead.session || (to === 'lead' && !run.members.some((m) => m.name === to))) return { name: 'lead' };
  const member = run.members.find((m) => m.session === to) ?? refusing('no_receiver', () => findMember(run, to));
  return { name: member.name, member };
}

/** Why the message cannot reach `receiver` now or later, or undefined. A closed lead is not that: its message waits. */
function unreachable(run: TeamRun, sender: Party, receiver: Party, ports: TeamPorts): string | undefined {
  if (run.stoppedAt) return 'the team is stopped';
  const { member } = receiver;
  if (!member) return undefined;
  if (member.removedAt) return `${member.name} was removed from the team`;
  const probe = (who: RunMember) => memberHost(who, ports).probe(who.host.id);
  // A program's environment may not reach tmux: then it does not see itself there, and it cannot tell about another.
  if (sender.member?.program !== undefined && probe(sender.member) === 'absent') return undefined;
  return probe(member) === 'running' ? undefined : `${member.name} is not running`;
}

/** An isolated member whose request its supervisor got over the member's own channel: the name is a fact there. */
export interface Outside {
  run: string;
  member: string;
  /** Brings the member's commits into the project before the message can speak of them; why not, when it cannot. */
  bringOver(): string | undefined;
}

/** A message that is written, and waits to be taken. */
interface Sent {
  run: string;
  sender: string;
  receiver: string;
  id: string;
}

/** Writes the message, or says why not; `sent` when there is a delivery to wait for. */
function post(to: string, text: string, ports: TeamPorts, outside?: Outside): { told: Told } | { sent: Sent } {
  const id = outside ? outside.run : ports.env[RUN_ENV];
  if (!id) throw new TellRefusal('no_team_session', 'rein team tell is run by a session of a team: this one is in none.');
  checkText(text);
  const run = ports.runs.read(id);
  refusing('older_team', () => refuseOlder(run));
  const sender = outside ? isolatedSender(run, outside.member) : senderOf(run, ports);
  const receiver = receiverOf(run, to);
  if (sender.name === receiver.name) throw new TellRefusal('yourself', `You are ${sender.name}: write to another session of the team.`);
  if (sender.member?.program === undefined && receiver.member?.program === undefined) {
    const session = receiver.member?.session ?? run.lead.session;
    throw new UseSendMessage(`${receiver.name} runs on Claude Code, as you do: use SendMessage (session ${session}).`);
  }
  const refused = (reason: string): { told: Told } => ({ told: { line: `not delivered: ${reason}`, isOnItsWay: false } });
  const why = unreachable(run, sender, receiver, ports);
  if (why !== undefined) return refused(why);
  const from: MailSender = { member: sender.name };
  const now = ports.now().getTime();
  if (sentLastHour(run.run, from, ports.env, now) >= MAIL_PER_HOUR) return refused(`you sent ${MAIL_PER_HOUR} messages in the last hour, which is the limit`);
  const unsynced = outside?.bringOver();
  if (unsynced !== undefined) return refused(unsynced);
  const mail = { id: newMailId(now), at: now, from, text };
  // Counted first: a count that fails after the message is written would read as a message not sent, and it would be sent twice.
  try {
    countSent(run.run, from, ports.env, now);
  } catch (err) {
    return refused(`rein cannot keep the count of your messages (${(err as NodeJS.ErrnoException).code ?? (err as Error).message})`);
  }
  writeMail(run.run, receiver.name, mail, ports.env);
  // Nobody takes it until the team continues: there is nothing to wait for.
  const stopped = receiver.member?.program === undefined ? isStopped(run.options, run.quotaState) : isSpendStopped(run.options, run.quotaState);
  if (stopped) return { told: held(run.run, sender.name, receiver.name, mail.id, ports) };
  return { sent: { run: run.run, sender: sender.name, receiver: receiver.name, id: mail.id } };
}

function isolatedSender(run: TeamRun, name: string): Party {
  const member = run.members.find((m) => m.name === name && m.program !== undefined && !m.removedAt);
  if (!member) throw new TellRefusal('not_a_session', `${name} is not a member of team ${run.run} any more.`);
  return { name, member };
}

function checkText(text: string): void {
  if (!clean(text).trim()) throw new TellRefusal('bad_text', 'There is no text: write it to a file and run rein team tell <member|lead> < <file>.');
  if (text.length > MAX_MAIL_TEXT) throw new TellRefusal('bad_text', `A message has at most ${MAX_MAIL_TEXT} characters; this one has ${text.length}.`);
}

export function tell(to: string, text: string, ports: TeamPorts): Told {
  // Isolated, a member has no mail folder: the supervisor, outside, writes for it.
  if (ports.env[CHANNEL_ENV]) {
    checkText(text);
    return askChannel({ send: to, text }, ports.env);
  }
  const posted = post(to, text, ports);
  if ('told' in posted) return posted.told;
  for (let waited = 0; ; waited += POLL_MS) {
    const told = outcome(posted.sent, waited, ports);
    if (told) return told;
    ports.sleep(POLL_MS);
  }
}

/** `tell` as a supervisor runs it for its isolated member: it goes on with its work while the delivery is waited for. */
export async function tellFor(outside: Outside, to: string, text: string, ports: TeamPorts): Promise<Told> {
  const posted = post(to, text, ports, outside);
  if ('told' in posted) return posted.told;
  for (let waited = 0; ; waited += POLL_MS) {
    const told = outcome(posted.sent, waited, ports);
    if (told) return told;
    await delay(POLL_MS);
  }
}

const toldOf = (result: MailResult): Told =>
  result.status === 'delivered' ? { line: 'delivered', isOnItsWay: true } : { line: `not delivered: ${result.reason}`, isOnItsWay: false };

/**
 * Takes back a message whose sender was removed while it waited, after the list of what still goes in was made: nobody
 * would deliver it, and `queued` would be wrong. Undefined when it is not that, or someone else has the file.
 */
function takeBack(run: string, sender: string, receiver: string, id: string, ports: TeamPorts): Told | undefined {
  const member = ports.runs.read(run).members.find((m) => m.name === sender);
  if (!member || maySend(member, id) || !takeMail(run, receiver, id, ports.env)) return undefined;
  const reason = 'you were removed from the team';
  finishMail(run, receiver, id, { status: 'not-delivered', reason }, ports.env);
  mailState(run, receiver, id, ports.env);
  // The removal's own count did not have it.
  tellDropped(run, sender, 1, ports.env);
  return { line: `not delivered: ${reason}`, isOnItsWay: false };
}

/** A message for a session the quota limit has stopped: a member on opencode is stopped only by the ceiling in dollars. */
function held(run: string, sender: string, receiver: string, id: string, ports: TeamPorts): Told {
  const taken = takeBack(run, sender, receiver, id, ports);
  if (taken) return taken;
  // Marked, then read once more: a team that continued in between may have ended it before the mark.
  markQueued(run, receiver, id, ports.env);
  const last = mailState(run, receiver, id, ports.env);
  if (typeof last === 'object') return toldOf(last);
  return { line: "queued: the team's quota limit has stopped it, so this goes in when the team continues", isOnItsWay: true };
}

/** What became of a message, after `waited` milliseconds; undefined while there is still something to wait for. */
function outcome({ run, sender, receiver, id }: Sent, waited: number, ports: TeamPorts): Told | undefined {
  const state = mailState(run, receiver, id, ports.env);
  if (typeof state === 'object') return toldOf(state);
  if (waited < WAIT_MS) return undefined;
  const taken = takeBack(run, sender, receiver, id, ports);
  if (taken) return taken;
  // Marked, then read once more: a deliverer that ended in between saw no mark.
  markQueued(run, receiver, id, ports.env);
  const last = mailState(run, receiver, id, ports.env);
  if (typeof last === 'object') return toldOf(last);
  return state === 'waiting' ? { line: 'queued', isOnItsWay: true } : { line: 'unknown', isOnItsWay: false };
}
