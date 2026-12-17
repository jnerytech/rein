import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { HubRow, HubSnapshot } from '../types'
import { newHub, resolvePaths, takeSnapshot } from './data'
import type { Hub } from './data'
import { activeCount, CONTEXT_MARK, compactGap, estimateCompactAt, fmtDuration, liveCount, modelWindow, removedCount, totalCostText, W } from './format'
import { fitPane, limitParts, modelLines, modelTable, orderRows, paneRows, table, topLines } from './table'
import type { Segment } from './table'
import { registerSolo, soloBandRow, soloStart, soloTurnComplete } from './solo'
import { callsLine } from './calls'
import { quotaLine } from './quota'

const PANE = 'rein-hub'
const REFRESH_MS = 5000
/** Relative times ("idle 52s") move this often: a redraw from stored timestamps, no reading. */
const TICK_MS = 1000

// Change the tag when HubSnapshot changes: a value an earlier version stored
// outlives a reload and is declined instead of drawn wrong.
const snapshot = atom({ plugin: 'rein-hub', key: 'snapshot' } as const, null, { shape: 'snapshot-6' })
const clock = atom({ plugin: 'rein-hub', key: 'clock' } as const, 0, { shape: 'clock-1' })
/** Whether the pane is on screen. The engine's list of panes redraws nothing, so the band reads this. */
const isPaneUp = atom({ plugin: 'rein-hub', key: 'isPaneUp' } as const, false)

async function teamRun($: EngineInterface): Promise<string | undefined> {
  return (await $.env.get('REIN_TEAM_RUN')) || undefined
}

function title(s: HubSnapshot | null): string {
  return s?.team ? `rein · ${s.team}` : 'rein'
}

/** The members with a line: a removed one has none (rein team status lists it). */
function shownRows(s: HubSnapshot): HubRow[] {
  return s.rows.filter(r => r.state !== 'removed')
}

/** The rows the pane asks for: the members' lines and the totals per model. */
function wantedRows(s: HubSnapshot): number {
  return paneRows(shownRows(s).length, modelLines(s.models))
}

/**
 * Opens the pane (or retitles it) asking for the rows the whole team needs:
 * left out, an inline pane gets a third of the terminal and cuts the table.
 */
async function openPane($: EngineInterface, ctx: Ctx, s: HubSnapshot | null, raise = false): Promise<void> {
  ctx.paneRows = s && !s.error ? wantedRows(s) : undefined
  // `focus` is what brings a pane from behind another's tab: opening it again alone does not.
  await $.ui.open({ id: PANE, title: title(s), ...(ctx.paneRows ? { rows: ctx.paneRows } : {}), ...(raise ? { focus: true as const } : {}) })
  await syncPane($)
}

/**
 * Records, and answers, whether the pane is on screen: open, drawn (an unasked one waits on a narrow
 * terminal) and not behind another pane's tab.
 */
async function syncPane($: EngineInterface): Promise<boolean> {
  const isUp = (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced && p.isShown)
  if (isUp !== (await read($, isPaneUp))) await update($, isPaneUp, () => isUp)
  return isUp
}

/**
 * What the module keeps between hooks; a reload starts it over. `self` is this
 * session's own state from its turns, and `selfLimit` the auto-compact window
 * the engine measures it against: neither comes from files or /proc.
 */
type Ctx = {
  hub?: Hub
  isRefreshing: boolean
  tick?: Timer
  second?: Timer
  self?: { state: 'busy' | 'idle'; since: number }
  selfLimit?: number
  selfCompact?: 'on' | 'off'
  /** The rows the pane was last opened asking for; a team that grows asks again. */
  paneRows?: number
}

/** Where this session compacts, as the session HUD shows it, and the model's window. */
async function readSelfLimit($: EngineInterface, ctx: Ctx): Promise<void> {
  try {
    const usage = await $.session.usage({ breakdown: 'summary' })
    const b = usage.context.breakdown
    if (!b) return
    const isOn = b.isAutoCompactEnabled && b.autoCompactThreshold !== undefined
    ctx.selfCompact = isOn ? 'on' : 'off'
    ctx.selfLimit = isOn ? b.autoCompactThreshold : undefined
  } catch {
    // Keep the last reading; the registry's figure stands in until there is one.
  }
}

type Usage = Awaited<ReturnType<EngineInterface['session']['usage']>>

/**
 * Moves the other sessions' compact figure from the window they were set to down to where Claude Code
 * compacts them, by the gap the lead measured. The figure stays marked as an estimate (`~`).
 */
function estimateCompactAts(rows: HubRow[], gap: number): void {
  for (const row of rows) {
    if (row.isSelf || row.compact !== 'on' || row.compactAt === undefined) continue
    row.compactAt = estimateCompactAt(row.compactAt, row.contextLimit ?? modelWindow(row.model), gap)
  }
}

/** Writes this session's own figures, from the engine, onto its row and the account's limits onto the snapshot. */
function applySelf(next: HubSnapshot, ctx: Ctx, usage: Usage): void {
  // The account's windows: the same in every session, so this one's reading serves the team.
  next.rateLimits = usage.rateLimits
    .filter(r => r.kind === 'five_hour' || r.kind === 'seven_day')
    .map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt ? Date.parse(r.resetsAt) : undefined }))
  const self = next.rows.find(r => r.isSelf)
  if (!self) return
  if (usage.context.tokens !== undefined) self.contextTokens = usage.context.tokens
  // The engine's cost is at the price table's rates too, so a session whose cost is not measured keeps its dash.
  if (usage.cost && !self.costUnknown) self.costUsd = usage.cost.usd
  // The model's window, as every other row; ctx is measured against the threshold below when it is on.
  if (usage.context.window) self.contextLimit = usage.context.window
  // The registry's figure is still on a row just collected; a row this function already wrote holds the engine's.
  const gap = self.isCompactExact ? undefined : compactGap(self.compactAt, self.contextLimit ?? modelWindow(self.model), ctx.selfLimit)
  if (gap !== undefined) estimateCompactAts(next.rows, gap)
  if (ctx.selfCompact) self.compact = ctx.selfCompact
  self.compactAt = ctx.selfLimit
  self.isCompactExact = ctx.selfLimit !== undefined
  self.sessionStartedAt = usage.startedAt
  // Alive by definition: this is the session drawing the pane.
  const state = ctx.self ?? { state: 'idle' as const, since: usage.startedAt }
  self.state = state.state
  self.stateSince = state.since
  self.rawStatus = undefined
}

/**
 * The cheap part, between collections: this session's own row from the engine,
 * stored only when something it shows changed, so the band does not redraw for nothing.
 */
async function patchSelf($: EngineInterface, ctx: Ctx): Promise<void> {
  try {
    const s = await read($, snapshot)
    if (!s || s.error) return
    const next: HubSnapshot = { ...s, rows: s.rows.map(r => ({ ...r })) }
    applySelf(next, ctx, await $.session.usage())
    if (JSON.stringify(next) !== JSON.stringify(s)) await update($, snapshot, () => next)
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
  }
}

/**
 * Each second: note whether the pane is on screen (the person switches tabs and resizes with no event),
 * and while it is, move its clock and this session's row. Otherwise nothing more runs: the band shows no times.
 */
async function second($: EngineInterface, ctx: Ctx): Promise<void> {
  if (!(await syncPane($))) return
  await patchSelf($, ctx)
  const now = await $.clock.now()
  await update($, clock, () => now)
}

/** Reads the team again and stores the snapshot the pane and the band draw. */
async function refresh($: EngineInterface, ctx: Ctx): Promise<void> {
  if (ctx.isRefreshing) return
  ctx.isRefreshing = true
  try {
    const run = await teamRun($)
    if (!run) return
    ctx.hub ??= newHub(await resolvePaths($))
    const selfId = await $.session.id()
    const next = await takeSnapshot($, ctx.hub, run, selfId)
    // This session's own figures come from the engine, as the session HUD shows them.
    applySelf(next, ctx, await $.session.usage())
    await update($, snapshot, () => next)
    if (!next.error && wantedRows(next) !== ctx.paneRows) {
      const panes = await $.ui.panes()
      if (panes.some(p => p.id === PANE)) await openPane($, ctx, next)
    }
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
  } finally {
    ctx.isRefreshing = false
  }
}

export const register: Register = on => {
  const ctx: Ctx = { isRefreshing: false }
  // A session with no team has its own, smaller hub (solo.tsx).
  registerSolo(on)

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({ name: 'team', description: 'Show or hide the rein team hub pane' })
    ctx.tick?.cancel()
    ctx.second?.cancel()
    if (await teamRun($)) {
      ctx.tick = $.clock.every(REFRESH_MS, () => refresh($, ctx))
      ctx.second = $.clock.every(TICK_MS, () => second($, ctx))
      await readSelfLimit($, ctx)
      await refresh($, ctx)
      void openPane($, ctx, await read($, snapshot))
    } else {
      await soloStart($)
    }
    return result
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      ctx.self = { state: 'busy', since: await $.clock.now() }
      if (await teamRun($)) await patchSelf($, ctx)
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && (await teamRun($))) {
      ctx.self = { state: 'idle', since: await $.clock.now() }
      await readSelfLimit($, ctx)
      await refresh($, ctx)
    } else if (e.agentId === undefined) {
      await soloTurnComplete($)
    }
    return result
  })

  on('command.run', { command: 'team' }, async $ => {
    const s = await read($, snapshot)
    if (!(await teamRun($))) return { text: W.noTeam }
    const panes = await $.ui.panes()
    // Only a pane on screen is closed. One still waiting for room, or behind another's tab, is shown.
    const pane = panes.find(p => p.id === PANE)
    if (pane?.isPlaced && pane.isShown) {
      await $.ui.close({ id: PANE })
      await syncPane($)
      return { text: 'rein hub: closed.' }
    }
    await openPane($, ctx, s, pane?.isPlaced === true)
    return { text: 'rein hub: opened.' }
  })

  // The person's own close: the band is back at once.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    const result = await next(e)
    await syncPane($)
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, snapshot)
    // Read so the second's tick redraws the pane; the engine's own time stands in before the first.
    const tickAt = await read($, clock)
    const now = Math.max(tickAt, await $.clock.now())
    const w = W
    const columns = e.props.bodyColumns ?? 60

    if (!s) return <Text dimColor>{w.noTeam}</Text>
    if (s.error) {
      return (
        <Box flexDirection="column">
          <Text color="error">rein hub: {s.run}</Text>
          <Text dimColor wrap="wrap">{s.error}</Text>
        </Box>
      )
    }

    const max = s.max !== undefined ? `/${s.max}` : ''
    // A removed member has no line; its cost stays in the total, which the header says by counting it.
    const removed = removedCount(s.rows)
    const top = topLines(
      [
        [
          { text: `${w.team} ${s.team}`, bold: true, color: 'claude' },
          { text: ` · ${s.run}`, dim: true },
          ...(s.profile ? [{ text: ` · ${s.profile}`, dim: true }] : []),
          ...(s.stoppedAt ? [{ text: ` · ${w.stopped}`, color: 'warning' }] : []),
        ],
        [
          { text: `${activeCount(s.rows)}${max} ${w.active}` },
          ...(removed > 0 ? [{ text: ` · ${removed} ${w.removed}`, dim: true }] : []),
          { text: ` · ${liveCount(s.rows)} ${w.up} · `, dim: true },
          { text: `${w.total} ${totalCostText(s.rows)}`, bold: true },
          { text: ` ${w.est}`, dim: true },
        ],
        limitParts(s.rateLimits, now, true),
        quotaLine(s.quota, now),
        callsLine(s.callsOver),
      ],
      columns,
    )
    // Short of room (the person sized the pane, or the layout spares less than it asked) the pane
    // drops its blank lines, then members, and says how many: never a silent cut.
    const totals = modelLines(s.models)
    const fitted = fitPane(orderRows(shownRows(s)), e.props.scroll.bodyRows - (top.length - 1), totals)
    const t = table(fitted.rows, now, columns, w)
    const rule: Segment[] = [{ text: '─'.repeat(t.width), dim: true }]
    const lines = fitted.hasRule ? [...t.lines.slice(0, 1), rule, ...t.lines.slice(1)] : t.lines
    const perModel = fitted.hasModels ? modelTable(s.models, columns, w) : undefined
    const more = fitted.hidden > 0 ? `+${fitted.hidden} ${w.more} · ` : ''
    // Never a silent cut: the totals that did not fit say so, as the members do.
    const noTotals = totals > 0 && !fitted.hasModels ? `${w.totalsHidden} · ` : ''
    const isOutOfDate = shownRows(s).some(r => r.isContextOutOfDate)
    return (
      <Box flexDirection="column">
        {top.map(l => line(Text, l))}
        <Box marginTop={fitted.hasGaps ? 1 : 0} flexDirection="column">
          {line(Text, t.header)}
          {lines.map(l => line(Text, l))}
        </Box>
        {perModel && (
          <Box marginTop={fitted.hasGaps ? 1 : 0} flexDirection="column">
            {line(Text, perModel.header)}
            {perModel.lines.map(l => line(Text, l))}
          </Box>
        )}
        <Box marginTop={fitted.hasGaps ? 1 : 0}>
          <Text wrap="truncate-end">
            {more && <Text color="warning">{more}</Text>}
            {noTotals && <Text color="warning">{noTotals}</Text>}
            {isOutOfDate && <Text color="warning">{`${CONTEXT_MARK} ${w.contextOutOfDate} · `}</Text>}
            <Text dimColor>{`${w.updated} ${fmtDuration(Math.max(0, now - s.at))} · /team`}</Text>
          </Text>
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, snapshot)
    // The pane's top line says what the band does, and its last how to close it: one of the two shows.
    if (!s) return (await soloBandRow($, e, e.props.hasSurvey)) ?? next(e)
    if (e.props.hasSurvey || s.error || (await read($, isPaneUp))) return next(e)
    const { Text } = $.ui.resolve(e)
    const w = W
    const busy = s.rows.filter(r => r.state === 'busy').length
    const exited = s.rows.filter(r => !r.isLead && r.state === 'exited').length
    const max = s.max !== undefined ? `/${s.max}` : ''
    const band = limitParts(s.rateLimits, await $.clock.now(), false)
    return (
      <Text wrap="truncate-end">
        <Text bold color="claude">{`${w.team} ${s.team}`}</Text>
        <Text dimColor> │ </Text>
        <Text>{`${activeCount(s.rows)}${max} ${w.active}`}</Text>
        <Text dimColor>{` · ${busy} ${w.busy}`}</Text>
        {exited > 0 && <Text color="error">{` · ${exited} ${w.exited}`}</Text>}
        <Text dimColor> │ </Text>
        <Text>{`${totalCostText(s.rows)} ${w.est}`}</Text>
        {band.length > 0 && <Text dimColor> │ </Text>}
        {band.map(seg => (
          <Text color={seg.color} dimColor={seg.dim}>
            {seg.text}
          </Text>
        ))}
        <Text dimColor> │ /team</Text>
      </Text>
    )
  })
}

/** One line of the pane: its segments as nested Text, cut at the pane's edge. */
function line(Text: ReturnType<EngineInterface['ui']['resolve']>['Text'], segs: readonly Segment[]) {
  return (
    <Text wrap="truncate-end">
      {segs.map(seg => (
        <Text color={seg.color} bold={seg.bold} dimColor={seg.dim}>
          {seg.text}
        </Text>
      ))}
    </Text>
  )
}
