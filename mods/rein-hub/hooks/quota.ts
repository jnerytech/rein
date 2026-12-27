// The team's quota limit (ADR 0013) in the hub: read from the run record, drawn as a line. The hub
// decides nothing here: the level is the one rein's watcher wrote, and a run without a limit has no line.

import { cleanState, dollars, isHeld, QUOTA_WINDOWS, usdOf, type QuotaLevel, type SpendState } from '../shared/quota.js'
import type { TeamRun } from '../shared/run-record.js'
import type { HubQuota } from '../types'
import { fmtDuration } from './format'
import type { Segment } from './table'
import type { Words } from './words'

/** The quota of a run as the hub shows it; undefined when the run has no limit. */
export function quotaOf(run: TeamRun): HubQuota | undefined {
  const options = run.options.quota
  if (!options) return undefined
  const state = cleanState(run.quotaState)
  // A record with a ceiling in dollars alone has no window limits.
  const windows = QUOTA_WINDOWS.filter(w => options.limits?.[w] !== undefined).map(window => ({
    window,
    limit: options.limits[window] as number,
    pct: state?.windows[window]?.pct,
    resetsAt: state?.windows[window]?.resetsAt,
  }))
  const held = Object.values(state?.windows ?? {}).filter(w => isHeld(w.level))
  const heldUntil = !run.stoppedAt && held.length > 0 && held.every(w => w.resetsAt !== undefined) ? Math.max(...held.map(w => w.resetsAt as number)) : undefined
  const ceiling = usdOf(options)
  const usd = ceiling === undefined ? {} : { usd: spendOf(ceiling, state?.windows.usd) }
  return { level: state?.level ?? 'ok', windows, ...usd, ...(heldUntil === undefined ? {} : { heldUntil }), ...(state?.blocked ? { blocked: state.blocked } : {}) }
}

/** The ceiling in dollars with what the watcher last saw of it: nothing was spent that it has not looked at. */
function spendOf(ceiling: number, seen: SpendState | undefined): NonNullable<HubQuota['usd']> {
  return {
    ceiling,
    ...(seen?.spent === undefined ? {} : { spent: seen.spent }),
    ...(seen?.partial ? { partial: true as const } : {}),
    ...(seen?.level === 'stopped' ? { stopped: true as const } : {}),
  }
}

const TONE: Record<QuotaLevel, string | undefined> = { ok: undefined, warn: 'warning', checkpoint: 'warning', checkpointed: 'warning', resuming: undefined, stopped: 'error' }

/**
 * "5h 44/80% · 7d 37/60% · $4.10/$20", the team's share first and its limit after; "–" for a window without a fresh
 * reading, and "+" after a sum that not all of the team's spending is in.
 */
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
  if (quota.usd) {
    if (out.length > 0) out.push({ text: ' · ', dim: true })
    const { spent, ceiling, partial } = quota.usd
    const sum = spent === undefined ? '–' : dollars(spent)
    out.push(
      { text: spent !== undefined && partial ? `${sum}+` : sum, color: TONE[quota.level] },
      { text: `/${dollars(ceiling)}`, dim: true },
    )
  }
  return out
}

/**
 * When a stopped team's windows reset: "stop level · resets in 1h05m". Once the windows that hold a team have reset,
 * why it is still held. Money has no reset: a team the ceiling in dollars stopped has no time. Nothing for a team that is
 * free.
 */
export function quotaStopLine(quota: HubQuota | undefined, now: number, w: Words): Segment[] {
  if (!quota) return []
  const label = quota.level === 'stopped' ? w.stopLevel : w.held
  // Said once a window that held the team beside the ceiling has reset.
  if (quota.blocked === 'spent') return [{ text: `${label} · ${w.blocked.spent}`, color: 'error' }]
  if (quota.heldUntil !== undefined && quota.heldUntil <= now) {
    const why = quota.blocked ? w.notResumed(w.blocked[quota.blocked]) : w.notResumedYet
    return [{ text: `${label} · ${w.windowReset(why)}`, color: 'error' }]
  }
  if (quota.level !== 'stopped') return []
  if (quota.usd?.stopped) return [{ text: w.stopLevel, color: 'error' }]
  const resets = quota.windows.map(one => one.resetsAt).filter((t): t is number => t !== undefined && t > now)
  const text = resets.length > 0 ? `${w.stopLevel} · ${w.resetsIn(fmtDuration(Math.min(...resets) - now))}` : w.stopLevel
  return [{ text, color: 'error' }]
}

/** The hub's quota group: "team 5h 44/80% · 7d 37/60%", then the stop line when the team is stopped; empty without a limit. */
export function quotaLine(quota: HubQuota | undefined, now: number, w: Words): Segment[] {
  const parts = quotaParts(quota)
  if (parts.length === 0) return []
  const stop = quotaStopLine(quota, now, w)
  return [{ text: `${w.team} `, dim: true }, ...parts, ...(stop.length > 0 ? [{ text: ' · ', dim: true }, ...stop] : [])]
}
