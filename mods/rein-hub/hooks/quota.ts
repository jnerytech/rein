// The team's quota limit (ADR 0013) in the hub: read from the run record, drawn as a line. The hub
// decides nothing here: the level is the one rein's watcher wrote, and a run without a limit has no line.

import { cleanState, QUOTA_WINDOWS, type QuotaLevel } from '../shared/quota.js'
import type { TeamRun } from '../shared/run-record.js'
import type { HubQuota } from '../types'
import { fmtDuration } from './format'
import type { Segment } from './table'

/** The quota of a run as the hub shows it; undefined when the run has no limit. */
export function quotaOf(run: TeamRun): HubQuota | undefined {
  const options = run.options.quota
  if (!options) return undefined
  const state = cleanState(run.quotaState)
  const windows = QUOTA_WINDOWS.filter(w => options.limits[w] !== undefined).map(window => ({
    window,
    limit: options.limits[window] as number,
    pct: state?.windows[window]?.pct,
    resetsAt: state?.windows[window]?.resetsAt,
  }))
  return { level: state?.level ?? 'ok', windows }
}

const TONE: Record<QuotaLevel, string | undefined> = { ok: undefined, warn: 'warning', checkpoint: 'warning', checkpointed: 'warning', resuming: undefined, stopped: 'error' }

/** "5h 44/80% · 7d 37/60%", the team's share first and its limit after; "–" for a window without a fresh reading. */
export function quotaParts(quota: HubQuota | undefined): Segment[] {
  const out: Segment[] = []
  if (!quota) return out
  for (const w of quota.windows) {
    if (out.length > 0) out.push({ text: ' · ', dim: true })
    out.push(
      { text: `${w.window} `, dim: true },
      { text: w.pct === undefined ? '–' : String(Math.round(w.pct)), color: TONE[quota.level] },
      { text: `/${w.limit}%`, dim: true },
    )
  }
  return out
}

/** When a stopped team's windows reset: "stop level · resets in 1h05m"; nothing for a team that is not stopped. */
export function quotaStopLine(quota: HubQuota | undefined, now: number): Segment[] {
  if (!quota || quota.level !== 'stopped') return []
  const resets = quota.windows.map(w => w.resetsAt).filter((t): t is number => t !== undefined && t > now)
  const text = resets.length > 0 ? `stop level · resets in ${fmtDuration(Math.min(...resets) - now)}` : 'stop level'
  return [{ text, color: 'error' }]
}

/** The pane's quota group: "team 5h 44/80% · 7d 37/60%", then the stop line when the team is stopped; empty without a limit. */
export function quotaLine(quota: HubQuota | undefined, now: number): Segment[] {
  const parts = quotaParts(quota)
  if (parts.length === 0) return []
  const stop = quotaStopLine(quota, now)
  return [{ text: 'team ', dim: true }, ...parts, ...(stop.length > 0 ? [{ text: ' · ', dim: true }, ...stop] : [])]
}
