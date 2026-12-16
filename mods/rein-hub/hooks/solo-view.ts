// The hub of a single session (rein with no team): its own figures in a pane and a one-line band.
// Pure, like format.ts and table.ts, so tests call it directly.

import type { SoloSnapshot } from '../types'
import { bar, COMPACT_WARN, fmtK, fmtUsd, shortModel, tone } from './format'
import type { Segment } from './table'
import { limitParts } from './table'

/** What the solo pane and its command say; the hub is in English whatever the session's language. */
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

/** "opus-5-5 · medium": the model and, when known, the effort. */
export function modelParts(s: SoloSnapshot): Segment[] {
  return [{ text: shortModel(s.model), bold: true }, ...(s.effort ? [sep(), { text: s.effort }] : [])]
}

/** "$1.23 est." */
export function costParts(s: SoloSnapshot): Segment[] {
  return s.costUsd === undefined ? [] : [{ text: `${fmtUsd(s.costUsd)} ${SOLO.est}` }]
}

export function turnsText(s: SoloSnapshot): string {
  return `${s.turns} ${s.turns === 1 ? SOLO.turn : SOLO.turns}`
}

/** The pane: one session, a line per thing, the limits with when they renew. */
export function soloLines(s: SoloSnapshot, now: number, columns: number): Segment[][] {
  const lines: Segment[][] = [
    [{ text: 'rein', bold: true, color: 'claude' }, { text: ' · ', dim: true }, ...modelParts(s)],
  ]
  const ctx = contextParts(s)
  lines.push(ctx)
  if (s.contextTokens !== undefined) {
    const cells = Math.max(10, Math.min(30, columns - 6))
    const { filled, empty } = bar(s.contextTokens / limitOf(s), cells)
    lines.push([{ text: filled, color: tone(s.contextTokens / limitOf(s)) }, { text: empty, dim: true }])
  }
  lines.push([...costParts(s), ...(s.costUsd === undefined ? [] : [sep()]), { text: turnsText(s) }])
  const limits = limitParts(s.rateLimits, now, true)
  if (limits.length > 0) lines.push(limits)
  return lines
}

/** The band above the prompt: the same, on one line, with how to open the pane. */
export function soloBand(s: SoloSnapshot, now: number): Segment[] {
  const bar: Segment = { text: ' │ ', dim: true }
  const groups: Segment[][] = [
    [{ text: 'rein', bold: true, color: 'claude' }],
    modelParts(s),
    contextParts(s),
    [...costParts(s), ...(s.costUsd === undefined ? [] : [sep()]), { text: turnsText(s) }],
    limitParts(s.rateLimits, now, false),
  ].filter(g => g.length > 0)
  const out: Segment[] = []
  groups.forEach((g, i) => out.push(...(i > 0 ? [bar] : []), ...g))
  out.push(bar, { text: `/${SOLO.command}`, dim: true })
  return out
}
