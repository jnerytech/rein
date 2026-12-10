// The pane's table: one line per member, columns aligned, the less important
// ones dropped first when the pane is narrow. Pure, so tests call it directly.

import type { HubRateLimit, HubRow } from '../types'
import {
  bar,
  COMPACT_WARN,
  fmtDuration,
  fmtK,
  fmtTokens,
  fmtUsd,
  IDLE_WARN_MS,
  modelWindow,
  shortModel,
  STATE_MARK,
  stateCell,
  stateTone,
  tone,
} from './format'
import type { Words } from './format'

export type Segment = { text: string; color?: string; bold?: boolean; dim?: boolean }

type ColumnId =
  | 'mark'
  | 'member'
  | 'persona'
  | 'state'
  | 'ctx'
  | 'tokens'
  | 'compact'
  | 'model'
  | 'effort'
  | 'cost'
  | 'turns'
  | 'tools'
  | 'out'
  | 'age'
  | 'last'

type Column = {
  id: ColumnId
  header: string
  align: 'left' | 'right'
  /** The cell's widest allowed text; the column takes the widest cell up to this. */
  cap: number
  cell: (row: HubRow) => Segment
}

/**
 * Dropped in this order when the pane is too narrow: activity first, compact
 * last. Mark, member, state, ctx and cost always stay.
 */
const DROP_ORDER: readonly ColumnId[] = [
  'age',
  'out',
  'tools',
  'turns',
  'last',
  'effort',
  'persona',
  'tokens',
  'model',
  'compact',
]

const BAR_CELLS = 5
const GAP = '  '

/** Context used as a ratio of the row's limit, or undefined without figures. */
function ratioOf(row: HubRow): number | undefined {
  if (row.contextTokens === undefined) return undefined
  return row.contextTokens / (row.contextLimit ?? modelWindow(row.model))
}

/**
 * Colour only where it signals: the state mark, and the context figure once it
 * needs attention (yellow) or is critical (red). Everything else stays plain.
 */
function signal(ratio: number): string | undefined {
  const t = tone(ratio)
  return t === 'success' ? undefined : t
}

function columns(now: number, w: Words): Column[] {
  return [
    {
      id: 'mark',
      header: ' ',
      align: 'left',
      cap: 1,
      cell: row => {
        const idleFor = row.stateSince !== undefined ? now - row.stateSince : 0
        const color = row.state === 'idle' && idleFor > IDLE_WARN_MS ? 'warning' : stateTone(row.state)
        return { text: STATE_MARK[row.state], color }
      },
    },
    {
      id: 'member',
      header: w.hMember,
      align: 'left',
      cap: 18,
      cell: row => ({
        text: row.isCoordinator ? w.coordinator : row.name,
        bold: row.isSelf,
        dim: row.state === 'removed' || row.state === 'stopped',
      }),
    },
    { id: 'persona', header: w.hPersona, align: 'left', cap: 12, cell: row => ({ text: row.persona, dim: true }) },
    {
      id: 'state',
      header: w.hState,
      align: 'left',
      cap: 14,
      cell: row => ({ text: stateCell(row, now, w), dim: row.state !== 'busy' }),
    },
    {
      id: 'ctx',
      header: w.hCtx,
      align: 'left',
      cap: BAR_CELLS + 5,
      cell: row => {
        const ratio = ratioOf(row)
        if (ratio === undefined) return { text: '—', dim: true }
        const b = bar(ratio, BAR_CELLS)
        const cells = [...`${b.filled}${b.empty}`]
        // Where it compacts, on the same scale: the session HUD's marker.
        if (row.compact === 'on' && row.compactAt !== undefined) {
          const at = row.compactAt / (row.contextLimit ?? modelWindow(row.model))
          if (at < 1) cells[Math.min(BAR_CELLS - 1, Math.floor(at * BAR_CELLS))] = '┃'
        }
        return { text: `${cells.join('')} ${String(Math.round(ratio * 100)).padStart(3)}%`, color: signal(ratio) }
      },
    },
    {
      id: 'tokens',
      header: w.hTokens,
      align: 'right',
      cap: 13,
      cell: row =>
        row.contextTokens === undefined
          ? { text: '—', dim: true }
          : {
              text: `${fmtTokens(row.contextTokens)}/${fmtTokens(row.contextLimit ?? modelWindow(row.model))}`,
              dim: true,
            },
    },
    {
      id: 'compact',
      header: w.hCompact,
      align: 'left',
      cap: 24,
      cell: row => {
        if (row.compact === 'off') return { text: w.off, color: 'warning' }
        if (row.compact !== 'on' || row.compactAt === undefined) return { text: w.auto, dim: true }
        const at = `on · @${fmtK(row.compactAt)}`
        if (row.contextTokens === undefined) return { text: at, dim: true }
        const left = row.compactAt - row.contextTokens
        const color = left <= 0 ? 'error' : left / row.compactAt < COMPACT_WARN ? 'warning' : undefined
        // The registry's setting is approximate: Claude Code compacts a little below it.
        const approx = row.isCompactExact ? '' : '~'
        return { text: `${at} · ${approx}${fmtK(Math.max(0, left))} ${w.left}`, color, dim: color === undefined }
      },
    },
    { id: 'model', header: w.hModel, align: 'left', cap: 12, cell: row => ({ text: row.model ? shortModel(row.model) : '—' }) },
    { id: 'effort', header: w.hEffort, align: 'left', cap: 6, cell: row => ({ text: row.effort ?? '—', dim: true }) },
    {
      id: 'cost',
      header: w.hCost,
      align: 'right',
      cap: 8,
      cell: row => ({ text: row.costUsd === undefined ? '—' : fmtUsd(row.costUsd) + (row.hasUnknownPrice ? '*' : '') }),
    },
    { id: 'turns', header: w.hTurns, align: 'right', cap: 6, cell: row => count(row.turns) },
    { id: 'tools', header: w.hTools, align: 'right', cap: 6, cell: row => count(row.tools) },
    {
      id: 'out',
      header: w.hOut,
      align: 'right',
      cap: 7,
      cell: row => (row.outTokens === undefined ? { text: '—', dim: true } : { text: fmtTokens(row.outTokens), dim: true }),
    },
    {
      id: 'age',
      header: w.hAge,
      align: 'right',
      cap: 6,
      cell: row =>
        row.sessionStartedAt === undefined
          ? { text: '—', dim: true }
          : { text: fmtDuration(Math.max(0, now - row.sessionStartedAt)), dim: true },
    },
    {
      id: 'last',
      header: w.hLast,
      align: 'left',
      cap: 20,
      cell: row => {
        if (row.lastTool === undefined) return { text: '—', dim: true }
        const ago = row.lastToolAt !== undefined ? ` ${fmtDuration(Math.max(0, now - row.lastToolAt))} ${w.ago}` : ''
        return { text: `${row.lastTool}${ago}`, dim: true }
      },
    },
  ]
}

function count(n: number | undefined): Segment {
  return n === undefined ? { text: '—', dim: true } : { text: String(n), dim: true }
}

/** Over this share of a window used, the limit asks for attention; over the second, it is critical. */
const LIMIT_WARN = 80
const LIMIT_CRIT = 95

/**
 * The account's rate limits, "5h 44% · 7d 37%", each with when it renews when
 * `withResets` ("5h 44% ↻2h10m"). Empty when the engine has no reading yet.
 */
export function limitParts(limits: readonly HubRateLimit[] | undefined, now: number, withResets: boolean): Segment[] {
  const out: Segment[] = []
  for (const kind of ['five_hour', 'seven_day']) {
    const l = limits?.find(r => r.kind === kind)
    if (!l) continue
    const pct = Math.round(l.percentUsed)
    const color = pct >= LIMIT_CRIT ? 'error' : pct >= LIMIT_WARN ? 'warning' : undefined
    if (out.length > 0) out.push({ text: ' · ', dim: true })
    out.push({ text: kind === 'five_hour' ? '5h ' : '7d ', dim: true }, { text: `${pct}%`, color })
    if (withResets && l.resetsAt !== undefined && l.resetsAt > now) {
      out.push({ text: ` ↻${fmtDuration(l.resetsAt - now)}`, dim: true })
    }
  }
  return out
}

function fit(text: string, width: number, align: 'left' | 'right'): string {
  const chars = [...text]
  const cut = chars.length > width ? chars.slice(0, Math.max(0, width - 1)).join('') + '…' : text
  const pad = ' '.repeat(Math.max(0, width - [...cut].length))
  return align === 'right' ? pad + cut : cut + pad
}

export type Table = { header: Segment[]; lines: Segment[][]; shown: ColumnId[] }

/**
 * Lays the rows out in `width` columns: drops columns in DROP_ORDER until the
 * line fits, then narrows the member column as a last resort.
 */
export function table(rows: readonly HubRow[], now: number, width: number, w: Words): Table {
  const all = columns(now, w)
  const cells = rows.map(row => all.map(c => c.cell(row)))
  const widths = all.map((c, i) =>
    Math.min(c.cap, Math.max([...c.header].length, ...cells.map(r => [...(r[i]!.text)].length))),
  )
  const shown = new Set(all.map(c => c.id))
  const total = () => all.reduce((sum, c, i) => (shown.has(c.id) ? sum + widths[i]! + GAP.length : sum), -GAP.length)
  for (const id of DROP_ORDER) {
    if (total() <= width) break
    shown.delete(id)
  }
  const member = all.findIndex(c => c.id === 'member')
  if (total() > width) widths[member] = Math.max(6, widths[member]! - (total() - width))

  const keep = all.map((c, i) => ({ c, i })).filter(({ c }) => shown.has(c.id))
  const line = (segs: (i: number) => Segment): Segment[] =>
    keep.flatMap(({ c, i }, k) => {
      const seg = segs(i)
      const text = fit(seg.text, widths[i]!, c.align)
      // The last column needs no padding: no trailing blanks at the line's end.
      const out: Segment = { ...seg, text: k === keep.length - 1 ? text.trimEnd() : text }
      return k === 0 ? [out] : [{ text: GAP }, out]
    })

  return {
    header: line(i => ({ text: all[i]!.header, dim: true, bold: true })),
    lines: cells.map(r => line(i => r[i]!)),
    shown: keep.map(({ c }) => c.id),
  }
}
