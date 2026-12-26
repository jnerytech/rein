// A member that waits for a person's answer (a permission prompt, a dialog of Claude Code, a question of opencode) stands
// still until somebody looks. After two minutes the hub says so above the prompt until the wait ends, and tells the lead
// once, so that the lead tells the user. What is asked is not in the files the hub reads, so it is not said.

import { atom, read, update, type EngineInterface } from 'claude-code'

import { waitText } from '../shared/mail.js'
import { isStopped } from '../shared/quota.js'
import { migrateRun } from '../shared/run-record.js'
import type { HubRow, HubWait, HubWaits } from '../types'
import { fmtDuration } from './format'
import { isDeliverer, send, type Mailroom } from './mail'
import type { Segment } from './table'

/** Members run without prompts, so a wait rarely ends by itself; this leaves time to someone already answering. */
export const WAIT_LIMIT_MS = 2 * 60_000

/** The members the hub names above the prompt; the others are counted. */
const MAX_LINES = 2

/** Kept by the session, so that a reload of the hub neither starts a wait over nor tells the lead twice. */
const waits = atom({ plugin: 'rein-hub', key: 'waits' } as const, {} as HubWaits, { shape: 'waits-1' })

/** Whether a member waits for a person. A provider or a rate limit is not one: rein has notices for those. */
export function isAsking(row: HubRow): boolean {
  if (row.isLead) return false
  return row.state === 'waiting' ? row.waitingFor === 'person' : row.state === 'unknown' && row.rawStatus === 'waiting'
}

/** The waits after a reading: a new one starts now, one that goes on keeps its start, one that ended is forgotten. */
export function followWaits(before: HubWaits, rows: readonly HubRow[], now: number): HubWaits {
  return Object.fromEntries(rows.filter(isAsking).map(row => [row.name, Object.hasOwn(before, row.name) ? before[row.name]! : { since: now, isTold: false }]))
}

/** Takes a reading in, and returns the waits that are past the limit, the longest first. */
export async function readWaits($: EngineInterface, rows: readonly HubRow[], now: number): Promise<HubWait[]> {
  await update($, waits, before => followWaits(before, rows, now))
  return Object.entries(await read($, waits))
    .filter(([, wait]) => now - wait.since >= WAIT_LIMIT_MS)
    .map(([name, wait]) => ({ name, since: wait.since }))
    .sort((a, b) => a.since - b.since)
}

/**
 * The lines above the prompt: who waits, for how long, and how to open it. In English, as all of the hub (`W` in format.ts). Where the
 * two do not fit side by side the command takes a line of its own: cut, it would open nobody.
 */
export function waitLines(over: readonly HubWait[] | undefined, now: number, columns: number): Segment[][] {
  const all = over ?? []
  const more = all.length - MAX_LINES
  return all.slice(0, MAX_LINES).flatMap(({ name, since }, i): Segment[][] => {
    const who = `${name} waits for an answer, ${fmtDuration(now - since)}`
    const others = more > 0 && i === MAX_LINES - 1 ? ` · +${more} more` : ''
    const how = `rein team attach ${name}${others}`
    const isShort = `${who} · ${how}`.length <= columns
    const first: Segment = { text: who, color: 'warning', bold: true }
    return isShort ? [[first, { text: ` · ${how}`, color: 'warning' }]] : [[first], [{ text: `  ${how}`, color: 'warning' }]]
  })
}

async function markTold($: EngineInterface, names: ReadonlySet<string>, isTold: boolean): Promise<void> {
  await update($, waits, all => Object.fromEntries(Object.entries(all).map(([name, wait]) => [name, names.has(name) ? { ...wait, isTold } : wait])))
}

/**
 * Tells the lead of the waits in `over` it was not told of, in one message. As mail does: only from the lead's session,
 * while it is idle and was not interrupted, and not while the quota stopped the team, since the message starts a turn.
 */
export async function tellWaits($: EngineInterface, stateDir: string, runId: string, { rows, over }: { rows: readonly HubRow[]; over: readonly HubWait[] }, room: Mailroom): Promise<void> {
  if (!over.length || !(await isDeliverer($, rows, room))) return
  const known = await read($, waits)
  const due = over.filter(({ name }) => Object.hasOwn(known, name) && !known[name]!.isTold)
  // The lead takes one thing at a time, from here or from its mail.
  if (!due.length || room.isBusy || room.isHeld || room.delivering.has('lead')) return
  room.delivering.add('lead')
  try {
    const run = migrateRun(JSON.parse(await $.fs.read(`${stateDir}/${runId}.json`)))
    if (run.stoppedAt !== null || isStopped(run.options, run.quotaState)) return
    const now = await $.clock.now()
    const names = new Set(due.map(({ name }) => name))
    // Before it is sent: a reload while it waits to enter must not send it again.
    await markTold($, names, true)
    const text = waitText(due.map(({ name, since }) => ({ name, minutes: Math.floor((now - since) / 60_000) })), runId, run.options.lang)
    if ((await send($, undefined, text)) !== 'dropped') return
    // The person interrupted: it waits for the lead's next turn.
    room.isHeld = true
    await markTold($, names, false)
  } finally {
    room.delivering.delete('lead')
  }
}
