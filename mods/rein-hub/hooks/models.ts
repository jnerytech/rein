// A session that answers with another model than the one chosen for it costs and reviews differently, and nobody reads
// its row by chance: the hub tells the lead once for each change, so that the lead tells the user.

import { atom, read, update, type EngineInterface } from 'claude-code'

import { MODEL_NAME } from '../shared/hub-status.js'
import { modelText } from '../shared/mail.js'
import { isStopped } from '../shared/quota.js'
import { migrateRun } from '../shared/run-record.js'
import type { HubRow } from '../types'
import { isDeliverer, send, type Mailroom } from './mail'

/** Kept by the session, so that a reload of the hub does not tell the lead twice. */
const told = atom({ plugin: 'rein-hub', key: 'toldModels' } as const, [] as string[], { shape: 'told-models-1' })

const keyOf = (row: HubRow): string => `${row.name}:${row.otherModel!.running}`

/** A model's name as a record or a transcript holds it goes to the lead only in a known form. */
const isWarned = (row: HubRow): boolean =>
  row.state !== 'removed' && row.otherModel !== undefined && !row.otherModel.byHand && MODEL_NAME.test(row.otherModel.running) && MODEL_NAME.test(row.otherModel.chosen)

/** As `tellWaits`: from the lead's session, while it is idle, since the message starts a turn. */
export async function tellModels($: EngineInterface, stateDir: string, runId: string, rows: readonly HubRow[], room: Mailroom): Promise<void> {
  if (!(await isDeliverer($, rows, room))) return
  const known = await read($, told)
  // A session back on its model may change again, and that is another change.
  const back = new Set(rows.filter(row => row.otherModel === undefined && row.model !== undefined).map(row => `${row.name}:`))
  const kept = known.filter(key => !back.has(key.slice(0, key.indexOf(':') + 1)))
  if (kept.length !== known.length) await update($, told, () => kept)
  const due = rows.filter(row => isWarned(row) && !kept.includes(keyOf(row)))
  if (!due.length || room.isBusy || room.isHeld || room.delivering.has('lead')) return
  room.delivering.add('lead')
  try {
    const run = migrateRun(JSON.parse(await $.fs.read(`${stateDir}/${runId}.json`)))
    if (run.stoppedAt !== null || isStopped(run.options, run.quotaState)) return
    const keys = due.map(keyOf)
    // Before it is sent: a reload while it waits to enter must not send it again.
    await update($, told, all => [...all, ...keys])
    const text = modelText(due.map(row => ({ name: row.name, ...row.otherModel! })), runId, run.options.lang)
    if ((await send($, undefined, text)) !== 'dropped') return
    // The person interrupted: it waits for the lead's next turn.
    room.isHeld = true
    await update($, told, all => all.filter(key => !keys.includes(key)))
  } finally {
    room.delivering.delete('lead')
  }
}
