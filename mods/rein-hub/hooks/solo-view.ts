// The hub of a single session (rein with no team): its own figures on one line above the prompt, or in detail.
// Pure, like format.ts and table.ts, so tests call it directly.

import type { SoloSnapshot } from '../types'
import { bar, COMPACT_WARN, fmtDuration, fmtK, fmtUsd, isOwnLogin, shortModel, tone } from './format'
import type { Segment } from './table'
import { limitParts } from './table'

/** What the solo hub and its command say; the hub is in English whatever the session's language. */
export const SOLO = {
  title: 'rein',
  command: 'hub',
  opened: 'rein hub: opened.',
  closed: 'rein hub: closed.',
  est: 'est.',
  left: 'left',
  compactOff: 'compact off',
  turns: 'turns',
  turn: 'turn',
  updated: 'updated',
  noLimits: 'limits: not reported by this account',
} as const

const sep = (): Segment => ({ text: ' · ', dim: true })

/** Where the context is measured against: the compaction point when on, else the model's window. */
function limitOf(s: SoloSnapshot): number {
  return s.compact === 'on' && s.compactAt !== undefined ? s.compactAt : s.window
}

/** "ctx 83k/230k 36% · 147k left", colored by how close it is to compacting; "compact off" when it never does. */
export function contextParts(s: SoloSnapshot): Segment[] {
  if (s.contextTokens === undefined) return [{ text: 'ctx ', dim: true }, { text: '—', dim: true }]
  const limit = limitOf(s)
  const ratio = s.contextTokens / limit
  const out: Segment[] = [
    { text: 'ctx ', dim: true },
    { text: `${fmtK(s.contextTokens)}/${fmtK(limit)}`, color: tone(ratio) },
    { text: ` ${Math.round(ratio * 100)}%`, dim: true },
  ]
  if (s.compact === 'on' && s.compactAt !== undefined) {
    const left = Math.max(0, s.compactAt - s.contextTokens)
    out.push(sep(), { text: `${fmtK(left)} ${SOLO.left}`, color: left / s.compactAt < COMPACT_WARN ? 'warning' : undefined })
  } else if (s.compact === 'off') {
    out.push(sep(), { text: SOLO.compactOff, dim: true })
  }
  return out
}

/** "opus-5-6 · medium": the model and, when known, the effort. */
export function modelParts(s: SoloSnapshot): Segment[] {
  return [{ text: shortModel(s.model), bold: true }, ...(s.effort ? [sep(), { text: s.effort }] : [])]
}

/** The account the session runs in, as rein told it: a profile and its host, or a gateway; nothing on the claude.ai login. */
export function accountParts(s: SoloSnapshot): Segment[] {
  return isOwnLogin(s.account) ? [] : [{ text: s.account!, dim: true }]
}

/** "$1.23 est."; a dash for a session on a gateway whose cost is not measured (ADR 0019, section 9). */
export function costParts(s: SoloSnapshot): Segment[] {
  if (s.costUnknown) return [{ text: '—' }]
  return s.costUsd === undefined ? [] : [{ text: `${fmtUsd(s.costUsd)} ${SOLO.est}` }]
}

export function turnsText(s: SoloSnapshot): string {
  return `${s.turns} ${s.turns === 1 ? SOLO.turn : SOLO.turns}`
}

/** The details: one session, a line per thing, the limits with when they renew. */
export function soloLines(s: SoloSnapshot, now: number, columns: number): Segment[][] {
  const lines: Segment[][] = [
    [{ text: 'rein', bold: true, color: 'claude' }, { text: ' · ', dim: true }, ...modelParts(s), ...(isOwnLogin(s.account) ? [] : [sep(), ...accountParts(s)])],
  ]
  const ctx = contextParts(s)
  lines.push(ctx)
  if (s.contextTokens !== undefined) {
    const cells = Math.max(10, Math.min(30, columns - 6))
    const { filled, empty } = bar(s.contextTokens / limitOf(s), cells)
    lines.push([{ text: filled, color: tone(s.contextTokens / limitOf(s)) }, { text: empty, dim: true }])
  }
  lines.push([...costParts(s), ...(costParts(s).length > 0 ? [sep()] : []), { text: turnsText(s) }])
  const limits = limitParts(s.rateLimits, now, true)
  if (limits.length > 0) lines.push(limits)
  return lines
}

/** How long a reading may age before the band shows how old it is. */
export const STALE_MS = 60_000

/** A piece of the band: `rank` is how long it stays when the line is short (a higher rank is dropped later). */
type Piece = { id: 'rein' | 'model' | 'account' | 'ctx' | 'cost' | 'turns' | 'limits' | 'hint'; rank: number; segs: Segment[] }

const width = (segs: readonly Segment[]): number => segs.reduce((n, seg) => n + [...seg.text].length, 0)

/**
 * The compact hub, on one line above the prompt:
 * `rein · opus-5-6 · medium │ ctx 83k/230k 36% · 147k left │ $1.23 est. · 14 turns │ 5h 44% (2h10m) · 7d 37% (3d) │ /hub`.
 * It never wraps: when `columns` is short it drops pieces, lowest rank first
 * (model, turns, `/hub`, the name, cost, limits; the context stays).
 * `staleFor` is how old the reading is when it is past STALE_MS, shown as a dim `· 2m`.
 */
export function soloBand(s: SoloSnapshot, now: number, columns = Infinity, staleFor?: number): Segment[] {
  const bar: Segment = { text: ' │ ', dim: true }
  const cost = costParts(s)
  const pieces: Piece[] = [
    { id: 'rein', rank: 4, segs: [{ text: 'rein', bold: true, color: 'claude' }] },
    { id: 'model', rank: 1, segs: modelParts(s) },
    { id: 'account', rank: 1.5, segs: accountParts(s) },
    { id: 'ctx', rank: 7, segs: contextParts(s) },
    { id: 'cost', rank: 5, segs: cost },
    { id: 'turns', rank: 2, segs: [{ text: turnsText(s) }] },
    { id: 'limits', rank: 6, segs: limitParts(s.rateLimits, now, true) },
    { id: 'hint', rank: 3, segs: [{ text: `/${SOLO.command}`, dim: true }] },
  ]
  let shown = pieces.filter(p => p.segs.length > 0)
  const mark: Segment[] = staleFor === undefined ? [] : [sep(), { text: fmtDuration(staleFor), dim: true }]
  const lay = (): Segment[] => {
    const out: Segment[] = []
    shown.forEach((p, i) => {
      const prev = shown[i - 1]
      // The name and the model, the cost and the turns, are one group.
      const isGroup = prev && ((prev.id === 'rein' && p.id === 'model') || (prev.id === 'model' && p.id === 'account') || (prev.id === 'cost' && p.id === 'turns'))
      if (prev) out.push(isGroup ? sep() : bar)
      out.push(...p.segs)
    })
    return [...out, ...mark]
  }
  while (shown.length > 1 && width(lay()) > columns) {
    const lowest = shown.reduce((a, b) => (b.rank < a.rank ? b : a), shown[0]!)
    shown = shown.filter(p => p !== lowest)
  }
  return lay()
}
