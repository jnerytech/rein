// The model-call limit of a turn (ADR 0014) in the hub: the sessions that passed the stop, as rein's lead process
// copied them into the run record. The hub decides nothing: it draws what the record says.

import { cleanOver } from '../shared/model-calls.js'
import type { TeamRun } from '../shared/run-record.js'
import type { HubCallsOver } from '../types'
import type { Segment } from './table'
import type { Words } from './words'

/** The sessions the record says passed the stop, by name; empty when none did. */
export function callsOverOf(run: TeamRun): HubCallsOver[] {
  return Object.entries(cleanOver(run.modelCallsOver)).map(([name, entry]) => ({ name, at: entry.at, paused: entry.paused === true }))
}

/** "model calls: dev-01 over the stop · dev-02 paused"; empty when no session passed the stop. */
export function callsLine(over: HubCallsOver[] | undefined, w: Words): Segment[] {
  if (!over || over.length === 0) return []
  const out: Segment[] = [{ text: `${w.calls} `, dim: true }]
  over.forEach((o, i) => {
    if (i > 0) out.push({ text: ' · ', dim: true })
    out.push({ text: o.name }, { text: ` ${o.paused ? w.callsPaused : w.callsOver}`, color: o.paused ? 'error' : 'warning' })
  })
  return out
}
