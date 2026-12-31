// The hub's table: one line per member, columns aligned, the less important
// ones dropped first when the terminal is narrow. Pure, so tests call it directly.

import type { HubModelUse, HubRateLimit, HubRow } from '../types'
import {
  bar,
  COMPACT_WARN,
  CONTEXT_MARK,
  MODEL_MARK,
  fmtDuration,
  fmtK,
  fmtTokens,
  fmtUsd,
  IDLE_WARN_MS,
  isOwnLogin,
  modelWindow,
  shortModel,
  STATE_MARK,
  stateCell,
  stateTone,
  tone,
} from './format'
import type { Words } from './words'

export type Segment = { text: string; color?: string; bold?: boolean; dim?: boolean }

/**
 * A cell: plain `text`, or `parts` that line up across rows as subcolumns of
 * their column (a tool name and its age, a figure and its unit), `text` then
 * being what they read joined.
 */
type Cell = Segment & { parts?: readonly string[] }

type Align = 'left' | 'right'

/** How a column's subcolumns line up: each one's alignment, what joins them, and the one that may be cut. */
type Parts = { align: readonly Align[]; sep: string; shrink?: number }

type ColumnId =
  | 'mark'
  | 'member'
  | 'persona'
  | 'branch'
  | 'program'
  | 'profile'
  | 'state'
  | 'ctx'
  | 'tokens'
  | 'compact'
  | 'compactions'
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
  align: Align
  /**
   * The cell's widest allowed text; the column takes the widest cell up to this.
   * In a column with parts, only the `shrink` part is cut to keep under it.
   */
  cap: number
  /** A cell over the cap loses its start, not its end: the end is what tells the rows apart (a branch). */
  isCutAtStart?: boolean
  parts?: Parts
  cell: (row: HubRow) => Cell
}

/**
 * Dropped in this order when the terminal is too narrow: activity first, compact last. The persona and the
 * branch repeat the member's name, so they go early; tokens and model are said nowhere else, and stay
 * longer. Mark, member, state, ctx, cost and turns always stay: the turns show a member in a loop, and
 * with them the line is about 55 columns wide, which any terminal has.
 */
const DROP_ORDER: readonly ColumnId[] = [
  'age',
  'out',
  'tools',
  'last',
  'effort',
  'persona',
  'branch',
  'program',
  'profile',
  'tokens',
  'model',
  'compactions',
  'compact',
]

const BAR_CELLS = 5
const GAP = '  '
/** The narrowest a part that may be cut gets ("Se…"), before its column is dropped instead. */
const MIN_PART = 3

/** A cell of subcolumns; one part alone (a state without its time) reads as plain text. */
function partsCell(parts: readonly string[], seg: Omit<Segment, 'text'>, sep: string): Cell {
  return parts.length > 1 ? { ...seg, text: parts.join(sep), parts } : { ...seg, text: parts[0] ?? '' }
}

/**
 * How full the context is, 0 to 1, or undefined without figures: of where it auto-compacts when that
 * is on at a known figure (never past the model's window), else of the model's window.
 */
function ratioOf(row: HubRow): number | undefined {
  if (row.contextTokens === undefined) return undefined
  // Another program's window is what it says, never one guessed from the model's name.
  if (row.program && row.contextLimit === undefined) return undefined
  const window = row.contextLimit ?? modelWindow(row.model)
  const limit = row.compact === 'on' && row.compactAt !== undefined ? Math.min(row.compactAt, window) : window
  return Math.min(1, row.contextTokens / limit)
}

/**
 * Colour only where it signals: the state mark, a busy member's name and state, and the context figure
 * once it needs attention (yellow) or is critical (red). Everything else stays plain.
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
      // The name, then the mark of an out-of-date context: a long name is cut, never the mark.
      parts: { align: ['left', 'left'], sep: ' ', shrink: 0 },
      cell: row => {
        const name = row.isLead ? w.lead : row.name
        const isBusy = row.state === 'busy'
        const busyColor = isBusy ? 'claude' : undefined
        const style = {
          bold: isBusy,
          dim: row.state === 'removed' || row.state === 'stopped',
          color: row.isContextOutOfDate ? 'warning' : busyColor,
        }
        return partsCell(row.isContextOutOfDate ? [name, CONTEXT_MARK] : [name], style, ' ')
      },
    },
    { id: 'persona', header: w.hPersona, align: 'left', cap: 12, cell: row => ({ text: row.persona, dim: true }) },
    // The member's worktree branch (ADR 0005); the column exists only while some member has one.
    { id: 'branch', header: w.hBranch, align: 'left', cap: 34, isCutAtStart: true, cell: row => ({ text: row.branch ?? '', dim: true }) },
    // What the session runs on (ADR 0021); the column exists only in a team with more than Claude Code.
    { id: 'program', header: w.hProgram, align: 'left', cap: 15, cell: row => ({ text: row.program ?? 'claude', dim: true }) },
    // The profile or account of the session (ADR 0018); the column exists only while one is not on the claude.ai login.
    { id: 'profile', header: w.hProfile, align: 'left', cap: 36, cell: row => ({ text: row.profile ?? '', dim: true }) },
    {
      id: 'state',
      header: w.hState,
      align: 'left',
      // Wide enough for why a member on another program waits and for how long: "rate limit · 40s".
      cap: 18,
      // The word, then how long, right-aligned: "busy 12s" over "idle  1m".
      parts: { align: ['left', 'right'], sep: ' ', shrink: 0 },
      cell: row => {
        const style = row.state === 'busy' ? { bold: true, color: 'claude' } : { dim: true }
        return partsCell(stateCell(row, now, w), style, ' ')
      },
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
        return { text: `${b.filled}${b.empty} ${String(Math.round(ratio * 100)).padStart(3)}%`, color: signal(ratio) }
      },
    },
    {
      id: 'tokens',
      header: w.hTokens,
      align: 'right',
      cap: 13,
      // Used, right-aligned, then the window: the slashes line up whatever the windows are.
      parts: { align: ['right', 'left'], sep: '/' },
      cell: row => {
        if (row.contextTokens === undefined) return { text: '—', dim: true }
        // Another program may not say how large its window is.
        if (row.program && row.contextLimit === undefined) return { text: fmtTokens(row.contextTokens), dim: true }
        return partsCell([fmtTokens(row.contextTokens), fmtTokens(row.contextLimit ?? modelWindow(row.model))], { dim: true }, '/')
      },
    },
    {
      id: 'compact',
      header: w.hCompact,
      align: 'left',
      cap: 24,
      // Where it compacts, then how far off, right-aligned: "@1M ·  900k left" over "@256k · ~153k left".
      parts: { align: ['left', 'right'], sep: ' · ' },
      cell: row => {
        // Not measured for another program.
        if (row.program) return { text: '' }
        if (row.compact === 'off') return { text: w.off, color: 'warning' }
        if (row.compact !== 'on' || row.compactAt === undefined) return { text: w.auto, dim: true }
        const at = w.on(fmtK(row.compactAt))
        if (row.contextTokens === undefined) return { text: at, dim: true }
        const left = row.compactAt - row.contextTokens
        const nearColor = left / row.compactAt < COMPACT_WARN ? 'warning' : undefined
        const color = left <= 0 ? 'error' : nearColor
        // The registry's setting is approximate: Claude Code compacts a little below it.
        const approx = row.isCompactExact ? '' : '~'
        return partsCell([at, `${approx}${fmtK(Math.max(0, left))} ${w.left}`], { color, dim: color === undefined }, ' · ')
      },
    },
    {
      id: 'compactions',
      header: w.hCompactions,
      align: 'right',
      cap: 9,
      // Blank for none, so the sessions that lost context stand out.
      cell: row => ({ text: row.compactions ? `${row.compactions}×` : '' }),
    },
    // Of another program's `provider/model` the model alone: the account column has the provider.
    {
      id: 'model',
      header: w.hModel,
      align: 'left',
      cap: 12,
      cell: row => {
        if (!row.model) return { text: '—' }
        const name = shortModel(row.program ? row.model.slice(row.model.indexOf('/') + 1) : row.model)
        if (!row.otherModel) return { text: name }
        return { text: `${name} ${MODEL_MARK}`, ...(row.otherModel.byHand ? {} : { color: 'warning' }) }
      },
    },
    { id: 'effort', header: w.hEffort, align: 'left', cap: 6, cell: row => ({ text: row.effort ?? '—', dim: true }) },
    {
      id: 'cost',
      header: w.hCost,
      align: 'right',
      cap: 8,
      cell: row => {
        if (row.costUsd === undefined) return { text: '—' }
        return { text: fmtUsd(row.costUsd) + (row.hasUnknownPrice ? '*' : '') }
      },
    },
    { id: 'turns', header: w.hTurns, align: 'right', cap: 6, cell: row => count(row.turns, row) },
    { id: 'tools', header: w.hTools, align: 'right', cap: 6, cell: row => count(row.tools, row) },
    {
      id: 'out',
      header: w.hOut,
      align: 'right',
      cap: 7,
      cell: row => (row.outTokens === undefined ? missing(row) : { text: fmtTokens(row.outTokens), dim: true }),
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
      cap: 24,
      // The tool, padded to the widest, then its age right-aligned; short of room, the tool is cut, never the age.
      parts: { align: ['left', 'right'], sep: ' ', shrink: 0 },
      cell: row => {
        if (row.lastTool === undefined) return missing(row)
        // Without a time the age part stays, empty: the tool still lines up, and is cut, as the others.
        const ago = row.lastToolAt !== undefined ? w.ago(fmtDuration(Math.max(0, now - row.lastToolAt))) : ''
        return { text: `${row.lastTool} ${ago}`.trimEnd(), parts: [row.lastTool, ago], dim: true }
      },
    },
  ]
}

/** A figure counted from the session: blank for another program that gives none (ADR 0021), else a dash. */
function missing(row: HubRow): Segment {
  return { text: row.program ? '' : '—', dim: true }
}

function count(n: number | undefined, row: HubRow): Segment {
  return n === undefined ? missing(row) : { text: String(n), dim: true }
}

/** Over this share of a window used, the limit asks for attention; over the second, it is critical. */
const LIMIT_WARN = 80
const LIMIT_CRIT = 95

/**
 * The account's rate limits, "5h 44% · 7d 37%", each with the time left until it renews when
 * `withResets` ("5h 44% (2h10m)"). Empty when the engine has no reading yet. Plain characters: a
 * renewal symbol is drawn wider than its cell by some terminals, over the figure after it.
 */
export function limitParts(limits: readonly HubRateLimit[] | undefined, now: number, withResets: boolean): Segment[] {
  const out: Segment[] = []
  for (const kind of ['five_hour', 'seven_day']) {
    const l = limits?.find(r => r.kind === kind)
    if (!l) continue
    const pct = Math.round(l.percentUsed)
    const warnColor = pct >= LIMIT_WARN ? 'warning' : undefined
    const color = pct >= LIMIT_CRIT ? 'error' : warnColor
    if (out.length > 0) out.push({ text: ' · ', dim: true })
    out.push({ text: kind === 'five_hour' ? '5h ' : '7d ', dim: true }, { text: `${pct}%`, color })
    if (withResets && l.resetsAt !== undefined && l.resetsAt > now) {
      out.push({ text: ` (${fmtDuration(l.resetsAt - now)})`, dim: true })
    }
  }
  return out
}

/** `text` in at most `width` characters, with `…` on the side that was cut. */
function cutTo(text: string, width: number, isCutAtStart: boolean): string {
  const chars = [...text]
  if (chars.length <= width) return text
  const room = Math.max(0, width - 1)
  return isCutAtStart ? '…' + chars.slice(chars.length - room).join('') : chars.slice(0, room).join('') + '…'
}

function fit(text: string, width: number, align: Align, isCutAtStart = false): string {
  const cut = cutTo(text, width, isCutAtStart)
  const pad = ' '.repeat(Math.max(0, width - [...cut].length))
  return align === 'right' ? pad + cut : cut + pad
}

export type Table = {
  header: Segment[]
  lines: Segment[][]
  shown: ColumnId[]
  /** The widest line drawn, never over the room given. */
  width: number
}

/**
 * Lays the rows out in `width` columns: drops columns in DROP_ORDER until the
 * line fits (a column whose part may be cut gives that room first), then
 * narrows the member column as a last resort. Parts line up as subcolumns.
 */
export function table(rows: readonly HubRow[], now: number, width: number, w: Words): Table {
  // The count takes no room until a session has compacted.
  const all = columns(now, w).filter(
    c =>
      (c.id !== 'compactions' || rows.some(r => r.compactions)) &&
      (c.id !== 'branch' || rows.some(r => r.branch)) &&
      (c.id !== 'program' || rows.some(r => r.program)) &&
      (c.id !== 'profile' || rows.some(r => !isOwnLogin(r.profile))),
  )
  // So whoever works shows at a glance, a busy row has nothing grey. The other rows are as the columns say.
  const cells = rows.map(row => all.map(c => (row.state === 'busy' ? { ...c.cell(row), dim: false } : c.cell(row))))
  const len = (s: string) => [...s].length
  // Each subcolumn as wide as its widest part.
  const partWidths = all.map((c, i) => {
    const n = c.parts?.align.length ?? 0
    return Array.from({ length: n }, (_, k) => Math.max(0, ...cells.map(r => len(r[i]!.parts?.[k] ?? ''))))
  })
  const partsWidth = (i: number) => {
    const p = all[i]!.parts
    const ws = partWidths[i]!
    if (!p || ws.every(x => x === 0)) return 0
    return ws.reduce((a, b) => a + b, 0) + len(p.sep) * (ws.length - 1)
  }
  /** Cuts the column's `shrink` part by up to `by`, never under MIN_PART; returns what it took. */
  const shrinkPart = (i: number, by: number): number => {
    const k = all[i]!.parts?.shrink
    if (k === undefined || partsWidth(i) === 0) return 0
    const ws = partWidths[i]!
    const took = Math.max(0, Math.min(by, ws[k]! - MIN_PART))
    ws[k] = ws[k]! - took
    return took
  }
  const widths = all.map((c, i) => {
    const plain = cells.map(r => (r[i]!.parts ? 0 : len(r[i]!.text)))
    const natural = Math.max(len(c.header), partsWidth(i), ...plain)
    if (natural <= c.cap) return natural
    shrinkPart(i, partsWidth(i) - c.cap)
    // Parts that cannot be cut keep their room: an age is never cut.
    return Math.max(c.cap, partsWidth(i))
  })
  const shown = new Set(all.map(c => c.id))
  const total = () => all.reduce((sum, c, i) => (shown.has(c.id) ? sum + widths[i]! + GAP.length : sum), -GAP.length)
  for (const id of DROP_ORDER) {
    if (total() <= width) break
    // A column whose part may be cut gives that room first ("Send… 2m ago"), then goes.
    const i = all.findIndex(c => c.id === id)
    if (i < 0) continue
    const floor = Math.max(len(all[i]!.header), ...cells.map(r => (r[i]!.parts ? 0 : len(r[i]!.text))))
    const took = shrinkPart(i, Math.min(total() - width, widths[i]! - floor))
    widths[i] = Math.max(floor, partsWidth(i), widths[i]! - took)
    if (total() <= width) break
    shown.delete(id)
  }
  const member = all.findIndex(c => c.id === 'member')
  if (total() > width) widths[member] = Math.max(6, widths[member]! - (total() - width))

  /** A cell of parts: each one fitted to its subcolumn, only the `shrink` one cut. */
  const joined = (i: number, parts: readonly string[]): string => {
    const p = all[i]!.parts!
    return parts
      .map((part, k) => {
        const pw = partWidths[i]![k]!
        return k === p.shrink ? fit(part, pw, p.align[k]!) : fit(part, Math.max(pw, len(part)), p.align[k]!)
      })
      .join(p.sep)
  }

  const keep = all.map((c, i) => ({ c, i })).filter(({ c }) => shown.has(c.id))
  const line = (segs: (i: number) => Cell): Segment[] =>
    keep.flatMap(({ c, i }, k) => {
      const { parts, ...seg } = segs(i)
      const text = fit(parts ? joined(i, parts) : seg.text, widths[i]!, c.align, c.isCutAtStart)
      // The last column needs no padding: no trailing blanks at the line's end.
      const out: Segment = { ...seg, text: k === keep.length - 1 ? text.trimEnd() : text }
      return k === 0 ? [out] : [{ text: GAP }, out]
    })

  const header = line(i => ({ text: all[i]!.header, dim: true, bold: true }))
  const lines = cells.map(r => line(i => r[i]!))
  const widest = Math.max(...[header, ...lines].map(segs => len(segs.map(s => s.text).join(''))))
  return { header, lines, shown: keep.map(({ c }) => c.id), width: Math.min(width, widest) }
}

/** What parts the groups of the table's top line. */
const TOP_SEP = '  │  '

/**
 * The table's top line, as many as it takes: the groups side by side while they fit in `width`, and one
 * that does not goes whole to the next, since with the table up no summary line repeats it. A group is
 * never split: only one wider than the table by itself is cut at its edge.
 */
export function topLines(groups: readonly (readonly Segment[])[], width: number): Segment[][] {
  const len = (segs: readonly Segment[]) => segs.reduce((n, s) => n + [...s.text].length, 0)
  const lines: Segment[][] = []
  for (const group of groups) {
    if (group.length === 0) continue
    const last = lines.at(-1)
    if (last && len(last) + TOP_SEP.length + len(group) <= width) last.push({ text: TOP_SEP, dim: true }, ...group)
    else lines.push([...group])
  }
  return lines
}

/** The hub's lines besides the members': the team line, the table's header and the "updated" line. */
const BAND_FRAME = 3
/** The blank lines, above the hub and around the table, the first thing to go when room is short. */
const BAND_GAPS = 3

/**
 * The rows the hub wants for `members` lines and `models` lines of totals: all of them, with the
 * blank lines and the rule under the lead.
 */
export function bandRows(members: number, models = 0): number {
  return BAND_FRAME + BAND_GAPS + members + (members > 1 ? 1 : 0) + models + (models > 0 ? 1 : 0)
}

/** Where a state's group stands in the table: working on top, then coming up, waiting, gone. */
const STATE_RANK: Record<HubRow['state'], number> = { busy: 0, starting: 1, waiting: 2, error: 3, stuck: 3, idle: 4, exited: 5, stopped: 6, removed: 7, unknown: 8 }

/**
 * The table's order, so whoever works shows at a glance: the lead first, always; then busy,
 * starting, waiting, error and stuck, idle, exited, stopped, removed and unknown. Within a group the latest change comes first
 * (the one that just started working, the one idle 13m before the one idle 1h05m); a row whose
 * change is unknown goes after those of its group. Ties keep the team's order.
 *
 * Steady between refreshes: `stateSince` moves only when a row's state does, so rows of a group
 * age together and a row changes place only when its own state changes.
 */
export function orderRows(rows: readonly HubRow[]): HubRow[] {
  const key = (row: HubRow) => [row.isLead ? 0 : 1, STATE_RANK[row.state] ?? STATE_RANK.unknown, -(row.stateSince ?? -Infinity)]
  return rows
    .map((row, i) => ({ row, i, k: key(row) }))
    .sort((a, b) => a.k[0]! - b.k[0]! || a.k[1]! - b.k[1]! || a.k[2]! - b.k[2]! || a.i - b.i)
    .map(({ row }) => row)
}

export type BandFit = {
  /** The members that get a line, in the table's order. */
  rows: HubRow[]
  /** How many did not fit: the "updated" line says "+N more". */
  hidden: number
  /** Whether the blank lines around the table stay. */
  hasGaps: boolean
  /** Whether a rule under the lead sets it apart from the members. */
  hasRule: boolean
  /** Whether the team's totals per model stay under the table. */
  hasModels: boolean
}

/**
 * Fits the rows, in orderRows' order, in `room` lines, never cutting silently: the blank lines go
 * first, then the rule under the lead, then the totals per model, then the last rows (exited, then the longest idle; the lead
 * and busy ones last of all), and the last line counts those left out. `moreGaps` are the blank lines the caller adds under the
 * members, which go with the others.
 */
export function fitBand(rows: readonly HubRow[], room: number, models = 0, moreGaps = 0): BandFit {
  // Only with someone to set the lead apart from.
  const isLed = rows.length > 1 && rows[0]!.isLead
  if (bandRows(rows.length, models) + moreGaps <= room) return { rows: [...rows], hidden: 0, hasGaps: true, hasRule: isLed, hasModels: models > 0 }
  const fits = Math.max(0, room - BAND_FRAME)
  // The totals give way after the rule and before a member: without room for every member, the rule
  // and them, they go.
  if (models > 0 && rows.length + (isLed ? 1 : 0) + models <= fits) {
    return { rows: [...rows], hidden: 0, hasGaps: false, hasRule: isLed, hasModels: true }
  }
  return { rows: rows.slice(0, fits), hidden: Math.max(0, rows.length - fits), hasGaps: false, hasRule: isLed && fits > rows.length, hasModels: false }
}

/** The lines the totals per model take: a header, a line per model, and a sum once there are two or more. */
export function modelLines(models: readonly HubModelUse[]): number {
  if (models.length === 0) return 0
  return models.length + 1 + (models.length > 1 ? 1 : 0)
}

/**
 * What the team used per model, one line each, columns aligned: input, output, cache writes, cache
 * reads and cost, with a line that sums them once there are two models. Tokens are told apart because
 * cache reads dwarf the rest. A model with no known price has its cost starred, as a member's is.
 * Short of room only the model's name gives way; a line still too wide is cut at the edge.
 */
export function modelTable(models: readonly HubModelUse[], width: number, w: Words): { header: Segment[]; lines: Segment[][] } | undefined {
  if (models.length === 0) return undefined
  const sum: HubModelUse = { model: w.sum, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, usd: 0 }
  for (const m of models) {
    sum.input += m.input
    sum.output += m.output
    sum.cacheWrite += m.cacheWrite
    sum.cacheRead += m.cacheRead
    sum.usd += m.usd
    if (m.hasUnknownPrice) sum.hasUnknownPrice = true
    if (m.costUnknown) sum.costUnknown = true
  }
  // The sum is a dash only when no line has a measured cost; with some, it is what was measured and a `+`. So is another
  // program's line, which sums several members.
  const measured = (m: HubModelUse) => !m.costUnknown || (m.isProgram === true && m.usd > 0)
  const costOfLine = (m: HubModelUse, isSum: boolean): string => {
    if (!m.costUnknown) return fmtUsd(m.usd) + (m.hasUnknownPrice ? '*' : '')
    const hasMeasured = isSum ? models.some(measured) : measured(m)
    return hasMeasured ? `${fmtUsd(m.usd)}+` : '—'
  }
  const shown = models.length > 1 ? [...models, sum] : [...models]
  const heads = [w.hModel, w.hIn, w.hOut, w.hCacheWrite, w.hCacheRead, w.hCost]
  // Another program says what was written and what it cost, not what went in.
  const counted = (m: HubModelUse, tokens: number) => (m.isProgram ? '—' : fmtTokens(tokens))
  const cells = shown.map((m, k) => [
    m.model,
    counted(m, m.input),
    fmtTokens(m.output),
    counted(m, m.cacheWrite),
    counted(m, m.cacheRead),
    costOfLine(m, models.length > 1 && k === shown.length - 1),
  ])
  const widths = heads.map((h, i) => Math.max([...h].length, ...cells.map(c => [...c[i]!].length)))
  const rest = widths.slice(1).reduce((n, x) => n + x + GAP.length, 0)
  widths[0] = Math.max(6, Math.min(widths[0]!, width - rest))
  const line = (parts: readonly string[], style: Omit<Segment, 'text'>): Segment[] =>
    parts.map((part, i) => ({ ...style, text: (i === 0 ? '' : GAP) + fit(part, widths[i]!, i === 0 ? 'left' : 'right') }))
  const isSum = (k: number) => models.length > 1 && k === shown.length - 1
  return {
    header: line(heads, { dim: true, bold: true }),
    lines: cells.map((c, k) => line(c, isSum(k) ? { bold: true } : {})),
  }
}
