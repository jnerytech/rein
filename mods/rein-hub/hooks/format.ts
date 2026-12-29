// Pure parts of the rein hub: pricing, transcript accounting and text. No `$`,
// so tests call them directly.

import { deriveMemberState, probeWithoutHost } from '../shared/member-state.js'
import type { HubModelUse, HubRow, MemberState } from '../types'
import type { Words } from './words'

// Shared with rein (src/shared, copied by npm run sync:hub).
export { parseProcStart } from '../shared/claude-paths.js'
export { parseAutocompact } from '../shared/session-record.js'

/** The model's own context window: 1M on the 5.x line and on `[1m]`, 200K before. */
export function modelWindow(model: string | undefined): number {
  const m = (model ?? '').toLowerCase()
  if (m.includes('[1m]')) return 1_000_000
  if (/haiku-4|sonnet-4|opus-4|claude-3/.test(m)) return 200_000
  return 1_000_000
}

/** How a session compacts: at a token count, off, or Claude Code's `auto` (the registry does not say where). */
export type Compact = { mode: 'on'; at: number } | { mode: 'off' } | { mode: 'auto' }

/** The compaction a row's registry figure means: "off", tokens, or nothing (auto). */
export function compactOf(autocompact: number | 'off' | undefined): Compact {
  if (autocompact === 'off') return { mode: 'off' }
  if (typeof autocompact === 'number') return { mode: 'on', at: autocompact }
  return { mode: 'auto' }
}

/**
 * The widest gap below the window that is taken as Claude Code's own room for a summary and a buffer.
 * Past it the lead's figures say something else (a window set by the environment, a model switched
 * since the threshold was read) and the gap is not carried to the members.
 */
const MAX_COMPACT_GAP = 50_000

/**
 * How far below the configured window Claude Code compacts, from what the lead measures: the window
 * it was set to (never past the model's own) less the threshold the engine reports. Measured on a
 * 256k setting: 223k, 33k under; assumed the same for any window and model. Undefined when the
 * figures do not say: nothing configured, a threshold above the window, or a gap too wide to be that room.
 */
export function compactGap(configured: number | undefined, window: number, threshold: number | undefined): number | undefined {
  if (configured === undefined || threshold === undefined) return undefined
  const gap = Math.min(configured, window) - threshold
  return gap >= 0 && gap <= MAX_COMPACT_GAP ? gap : undefined
}

/** Where a session set to `configured` compacts, by the lead's gap: below the configured window, or the model's when that is smaller. */
export function estimateCompactAt(configured: number, window: number, gap: number): number {
  const at = Math.min(configured, window) - gap
  return at > 0 ? at : configured
}

/** Under this share of the limit left, the compact cell asks for attention. */
export const COMPACT_WARN = 0.1

/** Tokens in round thousands, as a threshold reads: 367k, 1M, 1.5M. */
export function fmtK(n: number): string {
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M`
  return `${Math.round(n / 1_000)}k`
}

export const IDLE_WARN_MS = 5 * 60_000

// ---------------------------------------------------------------- pricing

/** USD per million tokens: input, output, cache read. Writes are 1.25x (5 min) and 2x (1 h) input. */
type Price = { input: number; output: number; read: number; long?: LongPrompt }

/** A model priced by prompt length: a request whose prompt (input, cache reads and writes) is over `over` pays these for all its tokens. */
type LongPrompt = { over: number; input: number; output: number; read: number }

// List prices; the first id prefix that matches wins, so longer ids come first.
const PRICES: ReadonlyArray<readonly [string, Price]> = [
  ['claude-fable-5-2', { input: 8, output: 40, read: 0.2 }],
  ['claude-mythos-5-2', { input: 8, output: 40, read: 0.2 }],
  ['claude-fable-5-1', { input: 10, output: 50, read: 0.25 }],
  ['claude-mythos-5-1', { input: 10, output: 50, read: 0.25 }],
  ['claude-fable-5', { input: 10, output: 50, read: 1 }],
  ['claude-mythos-5', { input: 10, output: 50, read: 1 }],
  ['claude-opus-5-6', { input: 4, output: 20, read: 0.2 }],
  ['claude-opus-5-5', { input: 4, output: 20, read: 0.2 }],
  ['claude-opus-5', { input: 5, output: 25, read: 0.5 }],
  ['claude-opus-4-8', { input: 5, output: 25, read: 0.5 }],
  ['claude-opus-4-7', { input: 5, output: 25, read: 0.5 }],
  ['claude-opus-4-6', { input: 5, output: 25, read: 0.5 }],
  ['claude-opus-4-5', { input: 5, output: 25, read: 0.5 }],
  ['claude-opus-4', { input: 15, output: 75, read: 1.5 }],
  ['claude-sonnet-5-6', { input: 2, output: 10, read: 0.1 }],
  ['claude-sonnet-5-5', { input: 2, output: 10, read: 0.1 }],
  ['claude-sonnet-5', { input: 2, output: 10, read: 0.2 }],
  ['claude-sonnet-4', { input: 3, output: 15, read: 0.3 }],
  ['claude-haiku-5-5', { input: 0.1, output: 0.5, read: 0.01, long: { over: 100_000, input: 0.5, output: 2.5, read: 0.05 } }],
  ['claude-haiku-4-5', { input: 1, output: 5, read: 0.1 }],
]
const FALLBACK = PRICES.find(([id]) => id === 'claude-opus-5-6')![1]

/** Price of a model id as the API reports it (a `[1m]` suffix, a provider prefix or a date are fine). */
export function priceOf(model: string): Price | undefined {
  const id = model.toLowerCase()
  return PRICES.find(([prefix]) => id.includes(prefix))?.[1]
}

export type Usage = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number }
  speed?: string
}

/** USD of one response; unknown models go at Opus 5.6's rates. Fast mode doubles the rates. */
export function costOf(model: string, u: Usage): { usd: number; isKnown: boolean } {
  const known = priceOf(model)
  const base = known ?? FALLBACK
  const prompt = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
  const p = base.long && prompt > base.long.over ? base.long : base
  const speed = u.speed === 'fast' ? 2 : 1
  const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const w5m = Math.max(0, (u.cache_creation_input_tokens ?? 0) - w1h)
  const usd =
    ((u.input_tokens ?? 0) * p.input +
      (u.output_tokens ?? 0) * p.output +
      (u.cache_read_input_tokens ?? 0) * p.read +
      w5m * p.input * 1.25 +
      w1h * p.input * 2) *
    speed /
    1e6
  return { usd, isKnown: known !== undefined }
}

// ---------------------------------------------------------------- transcripts

/** What one response used, under the model that produced it. Cache writes are the 5 min and 1 h ones together. */
type Use = { model: string; input: number; output: number; cacheWrite: number; cacheRead: number; usd: number; isKnown: boolean }

/** What a transcript adds up to; built line by line as the file grows. */
export type Tally = {
  /** What each response used, by response id: a response spans several lines with the same usage. */
  uses: Record<string, Use>
  hasUnknownPrice: boolean
  /** The session is on a gateway whose cost is not measured (ADR 0019, section 9): its money is left out of every sum. */
  costUnknown?: boolean
  contextTokens?: number
  model?: string
  /** When `model` last answered. */
  modelAt?: number
  /** A flagged message moved the session to another model, at `at`. */
  moved?: { from: string; to: string; at: number }
  /** A `/model` of the person's since, at `at`, and the model that answered first after it. */
  hand?: { model?: string; at: number }
  lastTool?: string
  lastToolAt?: number
  lastTurnMs?: number
  lastActivityAt?: number
  /** Completed turns of the main conversation (one turn_duration line each). */
  turns: number
  /** Tool calls the main conversation made. */
  tools: number
  /** Times Claude Code compacted the main conversation on its own; `/compact` is not counted. */
  compactions: number
  /** Output tokens per response id of the main conversation. */
  outs: Record<string, number>
  /** The first time the transcript records: the session's first launch. */
  firstAt?: number
}

export function emptyTally(): Tally {
  return { uses: {}, hasUnknownPrice: false, turns: 0, tools: 0, compactions: 0, outs: {} }
}

/** Output tokens of the main conversation, each response once. */
export function tallyOut(t: Tally): number {
  let sum = 0
  for (const n of Object.values(t.outs)) sum += n
  return sum
}

export function tallyCost(t: Tally): number {
  let sum = 0
  for (const id in t.uses) sum += t.uses[id]!.usd
  return sum
}

/** Adds one response to its model's sum; the money only of a session whose cost is measured. */
function addUse(sum: HubModelUse, u: Use, isCostUnknown: boolean | undefined): void {
  sum.input += u.input
  sum.output += u.output
  sum.cacheWrite += u.cacheWrite
  sum.cacheRead += u.cacheRead
  if (isCostUnknown) sum.costUnknown = true
  else {
    sum.usd += u.usd
    if (!u.isKnown) sum.hasUnknownPrice = true
  }
}

/**
 * What the tallies used, per model, each response once: the team's totals when given every session's
 * tally and its subagents'. Models are named as the table names them, so `[1m]` and a date do not split
 * one. Biggest cost first.
 */
export function tallyModels(tallies: readonly Tally[]): HubModelUse[] {
  const byModel = new Map<string, HubModelUse>()
  const measured = new Set<string>()
  for (const t of tallies) {
    for (const id in t.uses) {
      const u = t.uses[id]!
      const key = u.model === '' ? '?' : shortModel(u.model)
      const sum = byModel.get(key) ?? { model: key, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, usd: 0 }
      addUse(sum, u, t.costUnknown)
      if (!t.costUnknown) measured.add(key)
      byModel.set(key, sum)
    }
  }
  // A model some session measured has its money; it is a dash only when none did.
  for (const m of byModel.values()) if (measured.has(m.model)) delete m.costUnknown
  return [...byModel.values()].sort((a, b) => b.usd - a.usd || a.model.localeCompare(b.model))
}

type Entry = {
  type?: string
  isSidechain?: boolean
  subtype?: string
  durationMs?: number
  timestamp?: string
  uuid?: string
  compactMetadata?: { trigger?: string }
  /** Of a `model_refusal_fallback`. */
  originalModel?: unknown
  fallbackModel?: unknown
  scope?: string
  /** A system entry's text; a message's is in `message`. */
  content?: unknown
  message?: {
    id?: string
    model?: string
    usage?: Usage
    content?: ReadonlyArray<{ type?: string; name?: string }> | string
  }
}

/** What Claude Code writes when `/model` changes the model. */
const MODEL_SET = '<local-command-stdout>Set model to'

/** What a command of Claude Code answered: typed with its argument it is a user entry, from its menu a system one. */
function commandOutput(e: Entry): unknown {
  if (e.type === 'user') return e.message?.content
  return e.type === 'system' && e.subtype === 'local_command' ? e.content : undefined
}

/** A flag that moves the session for good, or a `/model` of the person's: the later one holds. */
function addModelSwitch(t: Tally, e: Entry, at: number): void {
  if (e.isSidechain) return
  const when = Number.isNaN(at) ? 0 : at
  if (e.type === 'system' && e.subtype === 'model_refusal_fallback') {
    const { originalModel: from, fallbackModel: to } = e
    if (typeof from !== 'string' || typeof to !== 'string' || (e.scope !== undefined && e.scope !== 'session')) return
    t.moved = { from, to, at: when }
    delete t.hand
    return
  }
  // Only the command's own output starts with it: a message that quotes it is wrapped or begins otherwise.
  const said = commandOutput(e)
  if (typeof said !== 'string' || !said.startsWith(MODEL_SET)) return
  t.hand = { at: when }
  delete t.moved
}

/** The entry of a transcript line that says something of a session; undefined for the rest, most lines. */
function entryOf(line: string, isMain: boolean): Entry | undefined {
  // Cheap filter before JSON.parse.
  const isAssistant = line.includes('"type":"assistant"')
  const isTurn = isMain && line.includes('"turn_duration"')
  const isBoundary = isMain && line.includes('"compact_boundary"')
  const isModel = isMain && (line.includes('"model_refusal_fallback"') || line.includes(MODEL_SET))
  if (!isAssistant && !isTurn && !isBoundary && !isModel) return undefined
  try {
    return JSON.parse(line) as Entry
  } catch {
    return undefined
  }
}

/** Counts a finished turn, or an automatic compaction. */
function addSystem(t: Tally, e: Entry, at: number): void {
  if (e.type !== 'system') return
  if (e.subtype === 'turn_duration') {
    t.turns += 1
    if (typeof e.durationMs === 'number') t.lastTurnMs = e.durationMs
    if (!Number.isNaN(at)) t.lastActivityAt = at
  }
  if (e.subtype === 'compact_boundary' && !e.isSidechain && e.compactMetadata?.trigger === 'auto') t.compactions += 1
}

/** What a response cost, kept by its id: its several lines say the same usage. */
function addUsage(t: Tally, e: Entry, model: string, u: Usage): void {
  const { usd, isKnown } = costOf(model, u)
  t.uses[e.message?.id ?? e.uuid ?? String(Object.keys(t.uses).length)] = {
    model,
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    usd,
    isKnown,
  }
  if (!isKnown) t.hasUnknownPrice = true
}

/** The tools a response called. */
function addTools(t: Tally, content: NonNullable<Entry['message']>['content'], at: number): void {
  for (const block of Array.isArray(content) ? content : []) {
    if (block.type === 'tool_use' && block.name) {
      t.tools += 1
      t.lastTool = block.name
      if (!Number.isNaN(at)) t.lastToolAt = at
    }
  }
}

/** A response: its cost, and in the session's own transcript its context, model and tools too. */
function addResponse(t: Tally, e: Entry, isMain: boolean, at: number): void {
  const m = e.message
  if (!m) return
  const model = m.model ?? ''
  const u = model === '<synthetic>' ? undefined : m.usage
  if (u) addUsage(t, e, model, u)
  if (!isMain || e.isSidechain) return
  if (u) {
    t.contextTokens =
      (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
    t.model = model
    if (!Number.isNaN(at)) t.modelAt = at
    // The first answer after a `/model` is from the model the person chose.
    if (t.hand) t.hand.model ??= model
    t.outs[m.id ?? e.uuid ?? String(Object.keys(t.outs).length)] = u.output_tokens ?? 0
  }
  addTools(t, m.content, at)
  if (!Number.isNaN(at)) t.lastActivityAt = at
}

/**
 * Folds one transcript line into the tally. `isMain` is false for a subagent's
 * transcript: it adds cost but not context, model or activity.
 */
export function addLine(t: Tally, line: string, isMain = true): void {
  const e = entryOf(line, isMain)
  if (!e) return
  const at = e.timestamp ? Date.parse(e.timestamp) : Number.NaN
  if (isMain && !Number.isNaN(at) && (t.firstAt === undefined || at < t.firstAt)) t.firstAt = at
  if (e.type === 'assistant') addResponse(t, e, isMain, at)
  else if (isMain) {
    addSystem(t, e, at)
    addModelSwitch(t, e, at)
  }
}

// ---------------------------------------------------------------- liveness

/**
 * Claude Code's session statuses the hub knows. `shell` is a session whose turn ended while a
 * background shell it started still runs (Bash with run_in_background, a Monitor): it waits, as
 * idle, to be woken when that ends.
 */
const LIVE_STATES = new Map<string, 'busy' | 'idle' | 'stuck'>([
  ['busy', 'busy'],
  ['idle', 'idle'],
  ['shell', 'idle'],
  // Not one of Claude Code's: the hub found the session's process stopped.
  ['stuck', 'stuck'],
])

/**
 * The state of a row from what is known about it, as rein derives it (deriveMemberState). The hub
 * cannot ask tmux, so it infers the host's answer from the stop and the start time; a Claude status
 * other than busy or idle shows as `unknown`.
 */
export function stateOf(args: {
  removed: boolean
  stopped: boolean
  liveStatus?: string
  /** Epoch ms the member was added or the team resumed, whichever is later. */
  startedAt: number
  now: number
}): MemberState {
  const live = args.liveStatus === undefined ? undefined : (LIVE_STATES.get(args.liveStatus) ?? 'unknown')
  return deriveMemberState({ removed: args.removed, live, probe: probeWithoutHost(args) }) as MemberState
}

// ---------------------------------------------------------------- text

/** 84123 → "84.1k", 1_000_000 → "1.0M". */
export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(Math.round(n))
}

/** 42_000 → "42s", 300_000 → "5m", 3_900_000 → "1h05m". */
export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h${String(m % 60).padStart(2, '0')}m`
  return `${Math.floor(h / 24)}d`
}

export function fmtUsd(usd: number): string {
  return `$${usd < 10 ? usd.toFixed(2) : usd.toFixed(1)}`
}

/** "claude-opus-5-6[1m]" → "opus-5-6". */
export function shortModel(model: string): string {
  const name = model.replace(/^.*?claude-/, '')
  // The suffix in brackets, cut without a pattern that would try again from every "[" of a long name.
  const bracket = name.endsWith(']') ? name.indexOf('[') : -1
  return (bracket < 0 ? name : name.slice(0, bracket)).replace(/-\d{8}$/, '')
}

export type Tone = 'success' | 'warning' | 'error'

/** Green under 50% of the limit, yellow to 80%, red above. */
export function tone(ratio: number): Tone {
  if (ratio < 0.5) return 'success'
  if (ratio <= 0.8) return 'warning'
  return 'error'
}

/**
 * A heavy line over a light one: box-drawing characters stay inside their cell, where the shade block
 * (U+2591) is drawn shifted into the lines around it by some terminal fonts.
 */
export function bar(ratio: number, cells: number): { filled: string; empty: string } {
  const n = Math.max(0, Math.min(cells, Math.round(ratio * cells)))
  return { filled: '━'.repeat(n), empty: '─'.repeat(cells - n) }
}

/** An account that needs no saying: the user's claude.ai login, or none that rein knows (ADR 0025, section 5). */
export const isOwnLogin = (account: string | undefined): boolean => account === undefined || account === 'claude.ai'

export function stateTone(state: MemberState): string | undefined {
  switch (state) {
    case 'busy':
      return 'claude'
    case 'idle':
      return 'success'
    case 'starting':
    case 'waiting':
      return 'warning'
    case 'exited':
    case 'error':
    case 'stuck':
      return 'error'
    default:
      return undefined
  }
}

/** Beside the name of a member whose project context is out of date; the table's last line says so. */
export const CONTEXT_MARK = '!'
/** A session that answers with another model than the one chosen for it. */
export const MODEL_MARK = '≠'

export const STATE_MARK: Record<MemberState, string> = {
  busy: '●',
  idle: '○',
  starting: '◐',
  waiting: '◔',
  error: '▲',
  stuck: '‖',
  exited: '✕',
  stopped: '■',
  removed: '–',
  unknown: '?',
}

/** "idle 5m", "busy 12s", "exited". */

/** The word of a state: what Claude Code calls one the hub does not know, and why a member waits. */
function stateWord(row: HubRow, w: Words): string {
  if (row.state === 'unknown') return row.rawStatus ?? w.states.unknown
  return row.state === 'waiting' && row.waitingFor ? w.waitingFor[row.waitingFor] : w.states[row.state]
}

/** The state in a table cell: ["idle", "6m"], without the "for"; just the word when its start is unknown. */
export function stateCell(row: HubRow, now: number, w: Words): [string] | [string, string] {
  // With a next try, the time left says more than the time waited.
  if (row.state === 'waiting' && row.retryAt !== undefined && row.retryAt > now) return [`${stateWord(row, w)} · ${fmtDuration(row.retryAt - now)}`]
  const label = stateWord(row, w)
  if (['busy', 'idle', 'waiting', 'error', 'unknown'].includes(row.state) && row.stateSince !== undefined) {
    return [label, fmtDuration(Math.max(0, now - row.stateSince))]
  }
  return [label]
}

/** Members that count against the limit: not removed. */
export function activeCount(rows: readonly HubRow[]): number {
  return rows.filter(r => !r.isLead && r.state !== 'removed').length
}

/** Members removed with `rein team remove`: left out of the table, still in the total cost. */
export function removedCount(rows: readonly HubRow[]): number {
  return rows.filter(r => r.state === 'removed').length
}

export function liveCount(rows: readonly HubRow[]): number {
  return rows.filter(r => !r.isLead && ['busy', 'idle', 'waiting', 'error', 'stuck', 'unknown'].includes(r.state)).length
}

export function totalCost(rows: readonly HubRow[]): number {
  return rows.reduce((sum, r) => sum + (r.costUsd ?? 0), 0)
}

/**
 * The team's total as the hub shows it: the dollars of the sessions that were measured, a dash when only sessions on a gateway with no
 * measured cost have one, and a `+` after the sum when some were left out (ADR 0019, section 9).
 */
export function totalCostText(rows: readonly HubRow[]): string {
  const left = rows.some(r => r.costUnknown)
  if (!left) return fmtUsd(totalCost(rows))
  return rows.some(r => r.costUsd !== undefined) ? `${fmtUsd(totalCost(rows))}+` : '—'
}
