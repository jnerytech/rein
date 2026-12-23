// Delivers the messages `rein team tell` leaves for Claude sessions (ADR 0021, section 2): to a member with
// `$.session.send`, to the lead with `$.prompt.submit`, never as the user's own words. A file is taken by renaming it and
// only then sent: at most once, also with two hubs open. A member can write these files: they are read as a stranger's.
// A message for the lead is taken only while the lead is idle: `$.prompt.submit` resolves when the prompt's turn starts, so
// one taken during a turn would read `unknown` to its sender until that turn ended.

import type { EngineInterface } from 'claude-code'

import { frameForClaude, isMailId, isMailName, lastHour, MAIL_PER_HOUR, mailRoot, MAX_MAIL_BYTES, noticeText, NOTICE_EVERY_MS, parseMail, type Mail, type MailResult } from '../shared/mail.js'
import { migrateRun, type RunMember, type TeamRun } from '../shared/run-record.js'
import type { HubRow } from '../types'

/** What delivery keeps between turns of the timer. A reload starts it over. */
export type Mailroom = {
  /** The receivers a delivery is going on for: one that waits for the lead holds no member's back. */
  delivering: Set<string>
  /** The lead is in a turn. */
  isBusy: boolean
  /** The person interrupted the lead: what is for it waits for its next turn. */
  isHeld: boolean
  /** When each sender's messages went out in the last hour: a file written by hand is counted by no `rein team tell`. */
  sent: Map<string, number[]>
  /** When the last notice of each kind about each member went out. */
  notices: Map<string, number>
}

export const newMailroom = (): Mailroom => ({ delivering: new Set(), isBusy: false, isHeld: false, sent: new Map(), notices: new Map() })

const refused = (reason: string): MailResult => ({ status: 'not-delivered', reason })

/** The entries of a folder, none for one that is missing or is a link. */
async function entries($: EngineInterface, dir: string) {
  const stat = await $.fs.stat(dir).catch(() => undefined)
  return stat?.kind === 'dir' && !stat.isLink ? $.fs.list(dir) : []
}

/** Who a message for `receiver` goes to: the lead, a Claude member, or why it goes nowhere. `supervisor`: not the hub's. */
function target(run: TeamRun, receiver: string): { member?: RunMember } | { why: string } | 'supervisor' {
  const member = run.members.find(m => m.name === receiver)
  if (run.stoppedAt !== null) return member?.program !== undefined ? 'supervisor' : { why: 'the team is stopped' }
  if (!member) return receiver === 'lead' ? {} : { why: 'there is no such member' }
  if (member.program !== undefined) return 'supervisor'
  return member.removedAt ? { why: `${member.name} was removed from the team` } : { member }
}

/** The words to send for `mail`, or why it is not sent. */
function words(run: TeamRun, mail: Mail, toLead: boolean, room: Mailroom, now: number): { text: string; count: () => void } | { why: string } {
  const other = (name: string) => run.members.find(m => m.name === name && m.program !== undefined && !m.removedAt)
  const programOf = (m: RunMember) => (m.program?.name === 'opencode' ? 'opencode' : 'another program')
  if ('notice' in mail) {
    const about = other(mail.member)
    if (!toLead || !about) return { why: 'the notice is about no member on another program' }
    const key = `${mail.member}/${mail.notice}`
    if (now - (room.notices.get(key) ?? -Infinity) < NOTICE_EVERY_MS) return { why: 'the same notice went out a short while ago' }
    return { text: noticeText(mail, programOf(about), run.options.lang), count: () => room.notices.set(key, now) }
  }
  const sender = 'member' in mail.from ? other(mail.from.member) : undefined
  // Claude sessions write to each other with SendMessage, so only a member on another program writes through rein to one.
  if (!sender) return { why: 'the sender is not a member on another program' }
  const times = lastHour(room.sent.get(sender.name) ?? [], now)
  if (times.length >= MAIL_PER_HOUR) return { why: `the sender is over ${MAIL_PER_HOUR} messages in an hour` }
  const tag = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  return { text: frameForClaude(sender.name, programOf(sender), mail.text, tag), count: () => room.sent.set(sender.name, [...times, now]) }
}

/** Puts `text` into the receiver's queue: the lead is this session, a member another one. */
async function send($: EngineInterface, member: RunMember | undefined, text: string): Promise<MailResult> {
  try {
    if (member) {
      const sent = await $.session.send({ to: member.session, text })
      return sent.isDelivered ? { status: 'delivered' } : refused(sent.reason)
    }
    const entered = await $.prompt.submit({ text })
    return entered.drop === undefined ? { status: 'delivered' } : refused(entered.drop)
  } catch (err) {
    return refused(String((err as Error).message ?? err))
  }
}

/** Takes the message of `<id>.json` and reads it: undefined when another took it first. */
async function take($: EngineInterface, dir: string, id: string): Promise<{ mail?: Mail } | undefined> {
  const taken = `${dir}/${id}.taken`
  try {
    await $.fs.rename(`${dir}/${id}.json`, taken)
  } catch {
    return undefined
  }
  const stat = await $.fs.stat(taken).catch(() => undefined)
  if (stat?.kind !== 'file' || stat.isLink || stat.size > MAX_MAIL_BYTES) return {}
  return { mail: parseMail(await $.fs.read(taken), id) }
}

async function finish($: EngineInterface, dir: string, id: string, result: MailResult): Promise<void> {
  // `ifVersion: 0`: a new file, and never through a link.
  await $.fs.write(`${dir}/${id}.result`, `${JSON.stringify(result)}\n`, { ifVersion: 0 })
  await $.fs.remove(`${dir}/${id}.taken`)
}

/** Delivers what waits in the run's mail folder for the lead and its Claude members, oldest first for each. Only the lead does. */
export async function deliverMail($: EngineInterface, stateDir: string, runId: string, rows: readonly HubRow[], room: Mailroom): Promise<void> {
  // A member that has the hub too delivers nothing.
  if (!rows.some(r => r.isLead && r.isSelf)) return
  const root = mailRoot(`${stateDir}/${runId}`)
  let run: TeamRun | undefined
  for (const folder of await entries($, root)) {
    if (folder.kind !== 'dir' || folder.isLink || !isMailName(folder.name) || room.delivering.has(folder.name)) continue
    room.delivering.add(folder.name)
    try {
      const dir = `${root}/${folder.name}`
      const waiting = (await entries($, dir))
        .filter(e => e.kind === 'file' && !e.isLink && e.name.endsWith('.json') && isMailId(e.name.slice(0, -5)))
        .map(e => e.name.slice(0, -5))
        .sort()
      for (const id of waiting) {
        run ??= migrateRun(JSON.parse(await $.fs.read(`${stateDir}/${runId}.json`)))
        const to = target(run, folder.name)
        if (to === 'supervisor') break
        if ('member' in to && to.member) {
          // Starting or closed: the message waits for the session.
          const state = rows.find(r => r.name === to.member!.name)?.state
          if (state !== 'busy' && state !== 'idle' && state !== 'unknown') break
        } else if (!('why' in to) && (room.isBusy || room.isHeld)) break
        const got = await take($, dir, id)
        if (!got) continue
        if ('why' in to) await finish($, dir, id, refused(to.why))
        else if (!got.mail) await finish($, dir, id, refused('the file holds no message rein can read'))
        else {
          const out = words(run, got.mail, !to.member, room, await $.clock.now())
          if ('why' in out) await finish($, dir, id, refused(out.why))
          else {
            const result = await send($, to.member, out.text)
            if (result.status === 'delivered') out.count()
            await finish($, dir, id, result)
          }
        }
      }
    } finally {
      room.delivering.delete(folder.name)
    }
  }
}
