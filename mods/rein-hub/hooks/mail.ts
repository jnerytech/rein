// Delivers the messages `rein team tell` leaves for Claude sessions (ADR 0021, section 2): to a member with
// `$.session.send`, to the lead with `$.prompt.submit`, never as the user's own words. A file is taken by renaming it and
// only then sent: at most once, also with two hubs open. A member can write these files: they are read as a stranger's.
// A message for the lead is taken only while the lead is idle: `$.prompt.submit` resolves when the prompt's turn starts, so
// one taken during a turn would read `unknown` to its sender until that turn ended.
// A message `rein team tell` called queued is never let go in silence: it goes in, waits, or is reported (`reportOf`).

import { atom, read, update, type EngineInterface } from 'claude-code'

import { frameForClaude, isMailId, isMailName, isReportOfTeam, lastHour, LOOK_AGAIN_MS, MAIL_PER_HOUR, mailFile, mailId, mailRoot, MAX_MAIL_BYTES, maySend, noticeText, NOTICE_EVERY_MS, parseMail, reportOf, reportsOf, type Mail, type MailResult } from '../shared/mail.js'
import { isStopped } from '../shared/quota.js'
import { programName } from '../shared/program-row.js'
import { migrateRun, type RunMember, type TeamRun } from '../shared/run-record.js'
import type { HubRow } from '../types'
import { wordsFor } from './words'

/** Kept by the session, so that a reload of the hub does not forget it was the lead. */
const wasLead = atom({ plugin: 'rein-hub', key: 'isLead' } as const, false)

/** A file still taken after this long has no deliverer any more. */
const STALE_MS = 10 * 60_000

/** How often a notice to the lead is sent when sending it fails: then it is given up, and the person told. */
const NOTICE_TRIES = 3

/** What delivery keeps between turns of the timer. A reload starts it over. */
export type Mailroom = {
  /** The receivers a delivery is going on for: one that waits for the lead holds no member's back. */
  delivering: Set<string>
  /** This session's file carried the lead's name once, so it is the lead, also after a rename. */
  isLead: boolean
  /** The lead is in a turn. */
  isBusy: boolean
  /** The person interrupted the lead: what is for it waits for its next turn. */
  isHeld: boolean
  /** When each sender's messages went out in the last hour: a file written by hand is counted by no `rein team tell`. */
  sent: Map<string, number[]>
  /** When the last notice of each kind about each member went out. */
  notices: Map<string, number>
  /** When each taken file that someone is owed an answer on was first seen. */
  taken: Map<string, number>
  /** When to look again at each file left as it is. */
  later: Map<string, number>
  /** How often sending each notice to the lead failed. */
  tries: Map<string, number>
  /** The person was told that a notice was given up. */
  isToldOfFailure: boolean
}

export const newMailroom = (): Mailroom => ({ delivering: new Set(), isLead: false, isBusy: false, isHeld: false, sent: new Map(), notices: new Map(), taken: new Map(), later: new Map(), tries: new Map(), isToldOfFailure: false })

const refused = (reason: string): MailResult => ({ status: 'not-delivered', reason })

/** The entries of a folder, none for one that is missing or is a link. */
async function entries($: EngineInterface, dir: string) {
  const stat = await $.fs.stat(dir).catch(() => undefined)
  return stat?.kind === 'dir' && !stat.isLink ? $.fs.list(dir) : []
}

/**
 * Who a message for `receiver` goes to: the lead, a Claude member, or why it goes nowhere. `leave`: it stays as it is,
 * for the member's supervisor or for a team that is resumed.
 */
function target(run: TeamRun, receiver: string): { member?: RunMember } | { why: string } | 'leave' {
  const member = run.members.find(m => m.name === receiver)
  if (run.stoppedAt !== null) return 'leave'
  // A message starts a turn, and the user set the limit to stop spending: it waits for the team to continue.
  const toClaude = <T>(to: T) => (isStopped(run.options, run.quotaState) ? 'leave' : to)
  if (!member) return receiver === 'lead' ? toClaude({}) : { why: 'there is no such member' }
  if (member.removedAt) return { why: `${member.name} was removed from the team` }
  return member.program !== undefined ? 'leave' : toClaude({ member })
}

type Wording = { text: string; count: () => void } | { why: string } | 'wait'

/** 60 an hour under `key`, and the rest wait. */
function limited(room: Mailroom, key: string, now: number, text: () => string): Wording {
  const times = () => lastHour(room.sent.get(key) ?? [], now)
  // Read again when counted: another receiver's delivery may have gone out meanwhile.
  return times().length >= MAIL_PER_HOUR ? 'wait' : { text: text(), count: () => room.sent.set(key, [...times(), now]) }
}

/** `words` for one of rein's own notices. */
function noticeWords(run: TeamRun, mail: Extract<Mail, { notice: unknown }>, receiver: string, toLead: boolean, room: Mailroom, now: number): Wording {
  if (mail.notice === 'not-delivered') {
    if (!isReportOfTeam(mail, run.members)) return { why: 'the notice names no session of this team' }
    return limited(room, reportsOf(mail.sender), now, () => noticeText(mail, receiver, run.options.lang))
  }
  if (mail.notice === 'messages-dropped') {
    // One brought back before the lead read it was removed all the same.
    if (!toLead || !run.members.some(m => m.name === mail.member && (m.removedAt || m.revivedAt))) return { why: 'the notice is about no member that was removed' }
    return limited(room, `dropped ${mail.member}`, now, () => noticeText(mail, receiver, run.options.lang))
  }
  const about = run.members.find(m => m.name === mail.member && m.program !== undefined && !m.removedAt)
  if (!toLead || !about) return { why: 'the notice is about no member on another program' }
  const key = `${mail.member}/${mail.notice}`
  if (now - (room.notices.get(key) ?? -Infinity) < NOTICE_EVERY_MS) return { why: 'the same notice went out a short while ago' }
  return { text: noticeText(mail, receiver, run.options.lang, programName(about.program)), count: () => room.notices.set(key, now) }
}

/** The words to send for `mail`, why it is not sent, or `wait` for one over the hourly limit. */
function words(run: TeamRun, mail: Mail, receiver: string, toLead: boolean, room: Mailroom, now: number): Wording {
  if ('notice' in mail) return noticeWords(run, mail, receiver, toLead, room, now)
  // Claude sessions write to each other with SendMessage, so only a member on another program writes through rein to one.
  const sender = run.members.find(m => 'member' in mail.from && m.name === mail.from.member && m.program !== undefined)
  if (!sender) return { why: 'the sender is not a member on another program' }
  // Of a removed member, only what waited as it was removed goes in. The removal takes the rest and tells the lead.
  if (!maySend(sender, mail.id)) return 'wait'
  const tag = crypto.randomUUID().replaceAll('-', '').slice(0, 12)
  return limited(room, sender.name, now, () => frameForClaude(sender.name, programName(sender.program), mail.text, tag))
}

/**
 * Puts `text` into the receiver's queue: the lead is this session, a member another one. `dropped`: the lead's prompt did
 * not enter, as when the person interrupts while it waits. `unclear`: the call failed, so it may have entered.
 */
export async function send($: EngineInterface, member: RunMember | undefined, text: string): Promise<MailResult | 'dropped' | 'unclear'> {
  try {
    if (member) {
      const sent = await $.session.send({ to: member.session, text })
      return sent.isDelivered ? { status: 'delivered' } : refused(sent.reason)
    }
    const entered = await $.prompt.submit({ text })
    return entered.drop === undefined ? { status: 'delivered' } : 'dropped'
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
    return 'unclear'
  }
}

/** The message a file holds, when it is a regular file of a small size and holds one. */
async function readMail($: EngineInterface, path: string, id: string): Promise<Mail | undefined> {
  const stat = await $.fs.stat(path).catch(() => undefined)
  if (stat?.kind !== 'file' || stat.isLink || stat.size > MAX_MAIL_BYTES) return undefined
  return parseMail(await $.fs.read(path), id)
}

const newId = (now: number): string => mailId(now, crypto.randomUUID().replaceAll('-', '').slice(0, 12))

/** Writes the report owed for `mail`, whole before it can be taken. */
async function report($: EngineInterface, root: string, run: TeamRun, receiver: string, mail: Mail, reason: 'refused' | 'unknown'): Promise<void> {
  const gone = run.members.some(m => m.name === receiver && m.removedAt)
  const owed = reportOf(mail, receiver, gone ? 'receiver-removed' : reason, run.members)
  if (!owed) return
  const now = await $.clock.now()
  const id = newId(now)
  // Never through a link: a report that cannot go to its sender goes to the lead.
  let to = owed.to
  if (!(await isUsable($, `${root}/${to}`))) to = 'lead'
  if (!(await isUsable($, `${root}/${to}`))) return $.ui.log(`rein-hub: ${root}/${to} is a link or a file, so a notice was not written`)
  await $.fs.write(`${root}/${to}/${id}.tmp`, mailFile({ id, at: now, ...owed.report }), { ifVersion: 0 })
  await $.fs.rename(`${root}/${to}/${id}.tmp`, `${root}/${to}/${id}.json`)
}

/** Whether a file can be written in `dir`: a folder that is no link, or one that is not there yet. */
async function isUsable($: EngineInterface, dir: string): Promise<boolean> {
  const stat = await $.fs.stat(dir).catch(() => undefined)
  return stat === undefined || (stat.kind === 'dir' && !stat.isLink)
}

/** rein's own word that a message was not delivered: owed as a queued message is, though nobody marked it. */
const isReport = (mail: Mail | undefined): boolean => mail !== undefined && 'notice' in mail && mail.notice === 'not-delivered'

async function isThere($: EngineInterface, path: string): Promise<boolean> {
  return (await $.fs.stat(path).catch(() => undefined)) !== undefined
}

/**
 * Says how a taken message ended: the result its sender reads while it waits, and a report when it was told `queued`
 * (the mark `.queued`). The result is written before the mark is looked for. `unclear` leaves the file taken, with no result.
 */
async function ended($: EngineInterface, root: string, run: TeamRun, receiver: string, id: string, mail: Mail | undefined, result: MailResult | 'unclear'): Promise<void> {
  const dir = `${root}/${receiver}`
  // `ifVersion: 0`: a new file, and never through a link.
  if (result !== 'unclear') await $.fs.write(`${dir}/${id}.result`, `${JSON.stringify(result)}\n`, { ifVersion: 0 })
  const isMarked = await isThere($, `${dir}/${id}.queued`)
  if (mail && (isMarked || isReport(mail)) && (result === 'unclear' || result.status !== 'delivered')) await report($, root, run, receiver, mail, result === 'unclear' ? 'unknown' : 'refused')
  if (isMarked) await $.fs.remove(`${dir}/${id}.queued`)
  // A report that was passed on to the lead is done with, however it ended.
  if (result !== 'unclear' || (receiver !== 'lead' && isReport(mail))) await $.fs.remove(`${dir}/${id}.taken`)
}

/**
 * A notice to the lead whose sending failed stays taken, so that `sweep` sends it again, and after a few failures it is
 * set aside as `.failed` and the person told once.
 */
async function failed($: EngineInterface, dir: string, id: string, room: Mailroom, lang: string): Promise<void> {
  const tries = (room.tries.get(`${dir}/${id}`) ?? 0) + 1
  room.tries.set(`${dir}/${id}`, tries)
  if (tries < NOTICE_TRIES) return
  await $.fs.rename(`${dir}/${id}.taken`, `${dir}/${id}.failed`)
  if (room.isToldOfFailure) return
  room.isToldOfFailure = true
  $.ui.toast(wordsFor(lang).noticeGivenUp(`${dir}/${id}.failed`))
}

/** Takes `<id>.taken` out of the way: rein's notice waits again, anything else goes, and the mark of a queued message with it. */
async function putAway($: EngineInterface, dir: string, id: string, isNotice: boolean, isMarked: boolean): Promise<void> {
  if (isMarked) await $.fs.remove(`${dir}/${id}.queued`)
  if (isNotice) await $.fs.rename(`${dir}/${id}.taken`, `${dir}/${id}.json`)
  else await $.fs.remove(`${dir}/${id}.taken`)
}

/**
 * Looks after what a deliverer died with, ten minutes after it is first seen: a queued message or a report is reported,
 * and rein's notice to the lead goes back to wait, since nobody else would hear of it.
 */
async function sweep($: EngineInterface, root: string, run: () => Promise<TeamRun>, receiver: string, names: ReadonlySet<string>, room: Mailroom): Promise<void> {
  const dir = `${root}/${receiver}`
  for (const name of names) {
    const id = name.slice(0, -'.taken'.length)
    if (!name.endsWith('.taken') || !isMailId(id)) continue
    const key = `${dir}/${id}`
    const now = await $.clock.now()
    if ((room.later.get(key) ?? 0) > now) continue
    const mail = await readMail($, `${dir}/${name}`, id)
    const isNotice = receiver === 'lead' && mail !== undefined && 'notice' in mail
    const isMarked = names.has(`${id}.queued`)
    if (!isMarked && !isNotice && !isReport(mail)) {
      room.later.set(key, now + LOOK_AGAIN_MS)
      continue
    }
    const since = room.taken.get(key) ?? now
    room.taken.set(key, since)
    if (now - since < STALE_MS) continue
    if (mail && !isNotice) await report($, root, await run(), receiver, mail, 'unknown')
    await putAway($, dir, id, isNotice, isMarked)
    room.taken.delete(key)
  }
}

/** What one pass of delivery works with. */
type Round = { root: string; run: () => Promise<TeamRun>; rows: readonly HubRow[]; room: Mailroom }

type Target = Exclude<ReturnType<typeof target>, 'leave'>

/** Whether this session is the lead, which alone delivers: a member that has the hub too delivers nothing. */
export async function isDeliverer($: EngineInterface, rows: readonly HubRow[], room: Mailroom): Promise<boolean> {
  if (room.isLead) return true
  const isNamed = rows.some(r => r.isLead && r.isLeadHere)
  if (!isNamed && !(await read($, wasLead))) return false
  room.isLead = true
  if (isNamed) await update($, wasLead, () => true)
  return true
}

/** Whether nothing can be sent there now: a member that is starting or closed, or a lead that is busy or was interrupted. */
function isNotReady(to: Target, { rows, room }: Round): boolean {
  if ('why' in to) return false
  const { member } = to
  if (!member) return room.isBusy || room.isHeld
  // Starting or closed: the message waits for the session.
  const state = rows.find(r => r.name === member.name)?.state
  return state !== 'busy' && state !== 'idle' && state !== 'unknown'
}

/** Whether a message has to wait: it is not touched then, and not read again for a while. */
async function mustWait($: EngineInterface, { run, room }: Round, dir: string, receiver: string, id: string, toLead: boolean, now: number): Promise<boolean> {
  const key = `${dir}/${id}`
  if ((room.later.get(key) ?? 0) > now) return true
  const seen = await readMail($, `${key}.json`, id)
  if (!seen || words(await run(), seen, receiver, toLead, room, now) !== 'wait') return false
  room.later.set(key, now + LOOK_AGAIN_MS)
  return true
}

/** Sends a message this pass has taken, or says why not. False when it did not enter: the receiver takes nothing more now. */
async function deliverTaken($: EngineInterface, { root, run, room }: Round, receiver: string, id: string, to: Target, now: number): Promise<boolean> {
  const dir = `${root}/${receiver}`
  const taken = `${dir}/${id}.taken`
  const member = 'why' in to ? undefined : to.member
  const mail = await readMail($, taken, id)
  const end = (result: MailResult | 'unclear') => run().then(r => ended($, root, r, receiver, id, mail, result))
  const wording = async () => (mail ? words(await run(), mail, receiver, !member, room, now) : { why: 'the file holds no message rein can read' })
  const out = 'why' in to ? to : await wording()
  if (out === 'wait') await $.fs.rename(taken, `${dir}/${id}.json`)
  else if ('why' in out) await end(refused(out.why))
  else {
    const result = await send($, member, out.text)
    if (result === 'dropped') {
      // It did not enter: it waits for the lead's next turn, as an interrupted lead's does.
      room.isHeld = true
      await $.fs.rename(taken, `${dir}/${id}.json`)
      return false
    }
    // What may have gone in counts too.
    if (result === 'unclear' || result.status === 'delivered') out.count()
    await end(result)
    if (result === 'unclear' && !member && mail && 'notice' in mail) await failed($, dir, id, room, (await run()).options.lang)
  }
  return true
}

/**
 * Takes the message `id` and delivers it; one that has to wait is left as it is. False when the receiver takes nothing
 * more in this pass.
 */
async function deliverOne($: EngineInterface, round: Round, receiver: string, id: string): Promise<boolean> {
  const dir = `${round.root}/${receiver}`
  const to = target(await round.run(), receiver)
  if (to === 'leave' || isNotReady(to, round)) return false
  const now = await $.clock.now()
  if (!('why' in to) && (await mustWait($, round, dir, receiver, id, !to.member, now))) return true
  try {
    await $.fs.rename(`${dir}/${id}.json`, `${dir}/${id}.taken`)
  } catch {
    return true
  }
  return deliverTaken($, round, receiver, id, to, now)
}

/** Delivers what waits for one receiver, oldest first. */
async function deliverTo($: EngineInterface, round: Round, receiver: string): Promise<void> {
  const dir = `${round.root}/${receiver}`
  const files = (await entries($, dir)).filter(e => e.kind === 'file' && !e.isLink)
  await sweep($, round.root, round.run, receiver, new Set(files.map(e => e.name)), round.room)
  const waiting = files
    .filter(e => e.name.endsWith('.json') && isMailId(e.name.slice(0, -5)))
    .map(e => e.name.slice(0, -5))
    .sort()
  for (const id of waiting) if (!(await deliverOne($, round, receiver, id))) break
}

/** Delivers what waits in the run's mail folder for the lead and its Claude members. Only the lead does. */
export async function deliverMail($: EngineInterface, stateDir: string, runId: string, rows: readonly HubRow[], room: Mailroom): Promise<void> {
  if (!(await isDeliverer($, rows, room))) return
  const root = mailRoot(`${stateDir}/${runId}`)
  let record: TeamRun | undefined
  const run = async (): Promise<TeamRun> => (record ??= migrateRun(JSON.parse(await $.fs.read(`${stateDir}/${runId}.json`))))
  // The lead last: its delivery may take long, and the states read for the members' would be old by then.
  const folders = (await entries($, root)).sort((a, b) => Number(a.name === 'lead') - Number(b.name === 'lead'))
  for (const folder of folders) {
    const receiver = folder.name
    if (folder.kind !== 'dir' || folder.isLink || !isMailName(receiver) || room.delivering.has(receiver)) continue
    room.delivering.add(receiver)
    try {
      await deliverTo($, { root, run, rows, room }, receiver)
    } finally {
      room.delivering.delete(receiver)
    }
  }
}
