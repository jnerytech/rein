import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderViewport, Timer } from 'claude-code'

import type { HubRow, HubSnapshot } from '../types'
import { newHub, resolvePaths, takeSnapshot } from './data'
import type { Hub } from './data'
import { activeCount, CONTEXT_MARK, compactGap, estimateCompactAt, fmtDuration, isOwnLogin, liveCount, MODEL_MARK, modelWindow, removedCount, totalCostText } from './format'
import { fitBand, limitParts, modelLines, modelTable, orderRows, table, topLines } from './table'
import type { Segment } from './table'
import { registerSolo, soloBandRow, soloStart, soloTurnComplete } from './solo'
import { callsLine } from './calls'
import { quotaLine } from './quota'
import { deliverMail, newMailroom } from './mail'
import type { Mailroom } from './mail'
import { tellModels } from './models'
import { writeStatus } from './status'
import { asHint, isReins, nameOf, offerCommand } from './commands'
import type { Offered } from './commands'
import { leadPlace, leaveLead, offerLeave } from './leave'
import { memoryRows, offerCurate, readMemory, registerCurate } from './memory'
import { restartLead } from './restart'
import { registerPause, teamOf } from './pause'
import { readWaits, tellWaits, waitLines } from './waits'
import { wordsFor } from './words'

const REFRESH_MS = 5000
/** Relative times ("idle 52s") move this often: a redraw from stored timestamps, no reading. */
const TICK_MS = 1000
/** How often the messages of `rein team tell` are looked for: the sender waits 10 seconds. */
const MAIL_MS = 1000
/** The smallest terminal the table opens in by itself: narrower or lower, the hub starts on its one line. */
const OPEN_COLUMNS = 80
const OPEN_ROWS = 30

// Change the tag when HubSnapshot changes: a value an earlier version stored
// outlives a reload and is declined instead of drawn wrong.
const snapshot = atom({ plugin: 'rein-hub', key: 'snapshot' } as const, null, { shape: 'snapshot-8' })
const clock = atom({ plugin: 'rein-hub', key: 'clock' } as const, 0, { shape: 'clock-1' })
/** What /team last asked for: the table or the one line. Null until then, when the terminal's size decides. */
const isTableOpen = atom({ plugin: 'rein-hub', key: 'isTableOpen' } as const, null as boolean | null)

async function teamRun($: EngineInterface): Promise<string | undefined> {
  return (await $.env.get('REIN_TEAM_RUN')) || undefined
}

/** The members with a line: a removed one has none (rein team status lists it). */
function shownRows(s: HubSnapshot): HubRow[] {
  return s.rows.filter(r => r.state !== 'removed')
}

function hasRoom(viewport: RenderViewport | undefined): boolean {
  return viewport !== undefined && viewport.columns >= OPEN_COLUMNS && viewport.rows >= OPEN_ROWS
}

/** What the lead's session says under its hub of how to leave and come back; nothing anywhere else, nor when rein did not say where it runs. */
async function leadPlaceLine($: EngineInterface, s: HubSnapshot, way: string | undefined): Promise<string | undefined> {
  if (way === undefined || !s.rows.some(r => r.isSelf && r.isLead)) return undefined
  const place = await leadPlace($)
  return place && wordsFor(s.lang).leadPlace[place](way)
}

/** The rows the table may take: half the terminal, so the conversation and the prompt keep the other half. */
function roomFor(maxRows: number, viewport: RenderViewport | undefined): number {
  return viewport === undefined ? maxRows : Math.min(maxRows, Math.floor(viewport.rows / 2))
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
  post?: Timer
  mail: Mailroom
  self?: { state: 'busy' | 'idle'; since: number }
  selfLimit?: number
  selfCompact?: 'on' | 'off'
  /** What the lead's session is left by, for the hub's line: `/leave` under the name it got, or tmux keys. */
  leaveWay?: string
  /** Whether the last drawing above the prompt was the table, for each surface: each draws at its own size. */
  tableUp: Map<string, boolean>
}

function isTableOnScreen(ctx: Ctx): boolean {
  return [...ctx.tableUp.values()].includes(true)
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
  // Alive by definition: this is the session drawing the hub.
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

/** Each second, while some surface shows the table: move its clock and this session's row. The one line shows no times. */
async function second($: EngineInterface, ctx: Ctx): Promise<void> {
  if (!isTableOnScreen(ctx)) return
  await patchSelf($, ctx)
  const now = await $.clock.now()
  await update($, clock, () => now)
}

/** Reads the team again and stores the snapshot the hub draws. */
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
    if (!next.error) next.waits = await readWaits($, next.rows, next.at)
    await update($, snapshot, () => next)
    // A run that could not be read keeps the last file, with its time.
    if (!next.error) await writeStatus($, ctx.hub.paths.stateDir, next, selfId)
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
  } finally {
    ctx.isRefreshing = false
  }
}

/** Delivers the waiting messages and tells of the members that wait for an answer, when this is the lead's session. */
async function post($: EngineInterface, ctx: Ctx): Promise<void> {
  try {
    const run = await teamRun($)
    const s = await read($, snapshot)
    if (!run || !ctx.hub || !s || s.error) return
    const { stateDir } = ctx.hub.paths
    // Beside the mail and not before it: a message to the lead may take long to enter.
    await Promise.all([
      tellWaits($, stateDir, run, { rows: s.rows, over: s.waits ?? [] }, ctx.mail),
      tellModels($, stateDir, run, s.rows, ctx.mail),
      deliverMail($, stateDir, run, s.rows, ctx.mail),
    ])
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
  }
}

export const register: Register = on => {
  const ctx: Ctx = { isRefreshing: false, tableUp: new Map(), mail: newMailroom() }
  // A session with no team has its own, smaller hub (solo.tsx).
  const offered: Offered = new Map()
  registerSolo(on, offered)
  registerPause(on, offered)
  registerCurate(on, offered)

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const run = await teamRun($)
    const w = wordsFor(run ? (await teamOf($, run)).lang : await $.env.get('REIN_HUB_LANG'))
    const { commands } = w
    await offerCommand($, offered, { name: 'team', description: commands.team }, w)
    await offerCommand($, offered, { name: 'pause', argumentHint: '[--share]', description: commands.pause }, w)
    // Only in a team's lead: a session started from it inherits the variable and is no lead.
    ctx.leaveWay = run ? await offerLeave($, offered, commands.leave, w) : undefined
    // Not at once: it runs when the lead's turn is over.
    if (run && (await leadPlace($))) await offerCommand($, offered, { name: 'restart', description: commands.restart, isTerminalOnly: true }, w)
    if (run) await offerCurate($, offered, w)
    ctx.tick?.cancel()
    ctx.second?.cancel()
    ctx.post?.cancel()
    if (run) {
      ctx.tick = $.clock.every(REFRESH_MS, () => Promise.all([refresh($, ctx), readMemory($)]).then(() => {}))
      ctx.second = $.clock.every(TICK_MS, () => second($, ctx))
      ctx.post = $.clock.every(MAIL_MS, () => post($, ctx))
      await readSelfLimit($, ctx)
      await Promise.all([refresh($, ctx), readMemory($)])
    } else {
      await soloStart($, offered)
    }
    return result
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      ctx.mail.isBusy = true
      ctx.mail.isHeld = false
      ctx.self = { state: 'busy', since: await $.clock.now() }
      if (await teamRun($)) await patchSelf($, ctx)
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) {
      ctx.mail.isBusy = false
      if (e.reason === 'aborted') ctx.mail.isHeld = true
      // At once, not at the timer's next turn: with a prompt already waiting, the lead is busy again before that. Not
      // awaited: the delivery resolves when the next turn starts.
      else void post($, ctx)
    }
    if (e.agentId === undefined && (await teamRun($))) {
      ctx.self = { state: 'idle', since: await $.clock.now() }
      await readSelfLimit($, ctx)
      await refresh($, ctx)
    } else if (e.agentId === undefined) {
      await soloTurnComplete($)
    }
    return result
  })

  for (const name of ['restart', 'rein-restart']) {
    on('command.run', { command: name }, async ($, e, next) => {
      const run = await teamRun($)
      if (!run || offered.get('restart') !== name) return next(e)
      const w = wordsFor((await teamOf($, run)).lang)
      return { text: e.origin.kind === 'composer' ? await restartLead($, run, ctx.leaveWay ?? '/leave', w) : w.leave.notTyped(name) }
    })
  }

  for (const name of ['leave', 'rein-leave']) {
    on('command.run', { command: name }, async ($, e, next) => {
      // Where the command of that name is the person's, or there is no lead to leave, the hub is not there.
      const run = await teamRun($)
      if (!run || offered.get('leave') !== name) return next(e)
      const w = wordsFor((await teamOf($, run)).lang)
      return { text: e.origin.kind === 'composer' ? await leaveLead($, run, w) : w.leave.notTyped(name) }
    })
  }

  for (const name of ['team', 'rein-team']) {
    on('command.run', { command: name }, async ($, e, next) => {
      if (!isReins(offered, 'team', name)) return next(e)
      const w = wordsFor((await read($, snapshot))?.lang ?? (await $.env.get('REIN_HUB_LANG')))
      if (!(await teamRun($))) return { text: w.noTeam }
      // The other of what the terminal shows: before the first /team that is what its size gave, and
      // another screen on the session (Remote Control) may show the one line beside it.
      const isUp = ctx.tableUp.get('terminal') ?? (await read($, isTableOpen)) ?? isTableOnScreen(ctx)
      ctx.tableUp.set('terminal', !isUp)
      await update($, isTableOpen, () => !isUp)
      return { text: isUp ? w.closed : w.opened }
    })
  }

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, snapshot)
    if (!s) return (await soloBandRow($, e, e.props.hasSurvey, offered)) ?? next(e)
    if (e.props.hasSurvey) return next(e)
    const isOpen = (await read($, isTableOpen)) ?? hasRoom(e.viewport)
    ctx.tableUp.set(e.surface, isOpen)
    if (!isOpen && s.error) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const place = await leadPlaceLine($, s, ctx.leaveWay)
    const team = nameOf(offered, 'team')
    const memory = await memoryRows($, wordsFor(s.lang), e.props.bodyColumns, offered.get('restart'))

    if (!isOpen) {
      const now = await $.clock.now()
      const waiting = waitLines(s.waits, now, e.props.bodyColumns, wordsFor(s.lang))
      if (waiting.length === 0 && place === undefined && !memory) return teamLine(Text, s, now, team)
      return (
        <Box flexDirection="column">
          {waiting.map(l => line(Text, l))}
          {teamLine(Text, s, now, team)}
          {memory?.map(l => line(Text, l))}
          {place !== undefined && placeLine(Text, place)}
        </Box>
      )
    }

    if (s.error) {
      return (
        <Box flexDirection="column">
          <Text color="error">rein hub: {s.run}</Text>
          <Text dimColor wrap="wrap">{s.error}</Text>
        </Box>
      )
    }

    // Read so the second's tick redraws the table; the engine's own time stands in before the first.
    const tickAt = await read($, clock)
    const now = Math.max(tickAt, await $.clock.now())
    return openTable({ Box, Text }, s, now, { columns: e.props.bodyColumns, maxRows: e.props.maxRows, viewport: e.viewport, place, team, memory })
  })
}

/** The table over the prompt: the totals of the team, a line for each member and one for each model. */
function openTable(
  { Box, Text }: Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Text'>,
  s: HubSnapshot,
  now: number,
  { columns, maxRows, viewport, place, team, memory }: { columns: number; maxRows: number; viewport?: RenderViewport; place?: string; team?: string; memory?: Segment[][] },
) {
  const w = wordsFor(s.lang)
  const max = s.max !== undefined ? `/${s.max}` : ''
  // A removed member has no line; its cost stays in the total, which the header says by counting it.
  const removed = removedCount(s.rows)
  const top = topLines(
    [
      [
        { text: `${w.team} ${s.team}`, bold: true, color: 'claude' },
        { text: ` · ${s.run}`, dim: true },
        // Said beside the column it heads: nothing while every session is on the claude.ai login.
        ...(s.profile && s.rows.some(r => r.state !== 'removed' && !isOwnLogin(r.profile)) ? [{ text: ` · ${s.profile}`, dim: true }] : []),
        ...(s.stoppedAt ? [{ text: ` · ${w.stopped}`, color: 'warning' }] : []),
      ],
      [
        { text: `${activeCount(s.rows)}${max} ${w.active(activeCount(s.rows))}` },
        ...(removed > 0 ? [{ text: ` · ${removed} ${w.removed(removed)}`, dim: true }] : []),
        { text: ` · ${liveCount(s.rows)} ${w.up} · `, dim: true },
        { text: `${w.total} ${totalCostText(s.rows)}`, bold: true },
        { text: ` ${w.est}`, dim: true },
      ],
      limitParts(s.rateLimits, now, true),
      quotaLine(s.quota, now, w),
      callsLine(s.callsOver, w),
    ],
    columns,
  )
  const waiting = waitLines(s.waits, now, columns, w)
  // Short of room the table drops its blank lines, then the rule, the totals and members, and says
  // what it left out: never a silent cut.
  const totals = modelLines(s.models)
  // The lines of the memory and of how to leave keep their room: the table gives up its own first.
  const kept = [place, ...(memory ?? [])].filter(one => one !== undefined).length
  // A blank line parts the memory's from the members, one more of those that go first.
  const fitted = fitBand(orderRows(shownRows(s)), roomFor(maxRows, viewport) - (top.length - 1) - waiting.length - kept, totals, Number(memory !== undefined))
  const t = table(fitted.rows, now, columns, w)
  const rule: Segment[] = [{ text: '─'.repeat(t.width), dim: true }]
  const lines = fitted.hasRule ? [...t.lines.slice(0, 1), rule, ...t.lines.slice(1)] : t.lines
  const perModel = fitted.hasModels ? modelTable(s.models, columns, w) : undefined
  const more = fitted.hidden > 0 ? `${w.more(fitted.hidden)} · ` : ''
  // Never a silent cut: the totals that did not fit say so, as the members do.
  const noTotals = totals > 0 && !fitted.hasModels ? `${w.totalsHidden} · ` : ''
  const isOutOfDate = shownRows(s).some(r => r.isContextOutOfDate)
  const otherModels = shownRows(s).filter(r => r.otherModel && !r.otherModel.byHand).map(r => r.name)
  return (
    // With no frame, the blank line above is what parts the table from the conversation.
    <Box flexDirection="column" marginTop={fitted.hasGaps ? 1 : 0}>
      {top.map(l => line(Text, l))}
      {waiting.map(l => line(Text, l))}
      <Box marginTop={fitted.hasGaps ? 1 : 0} flexDirection="column">
        {line(Text, t.header)}
        {lines.map(l => line(Text, l))}
      </Box>
      {memoryBlock({ Box, Text }, memory, fitted.hasGaps)}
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
          {otherModels.length > 0 && <Text color="warning">{`${MODEL_MARK} ${w.otherModels(otherModels.join(', '))} · `}</Text>}
          <Text dimColor>{`${w.updated(fmtDuration(Math.max(0, now - s.at)))}${asHint(team)}`}</Text>
        </Text>
      </Box>
      {place !== undefined && placeLine(Text, place)}
    </Box>
  )
}

/** The memory's lines, parted from the members by a blank line where the table has its blank lines. */
function memoryBlock({ Box, Text }: Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Text'>, memory: Segment[][] | undefined, hasGaps: boolean) {
  return (
    memory && (
      <Box marginTop={hasGaps ? 1 : 0} flexDirection="column">
        {memory.map(l => line(Text, l))}
      </Box>
    )
  )
}

function placeLine(Text: ReturnType<EngineInterface['ui']['resolve']>['Text'], place: string) {
  return (
    <Text dimColor wrap="truncate-end">
      {place}
    </Text>
  )
}

/** The team in one line: what shows while the table is closed. */
function teamLine(Text: ReturnType<EngineInterface['ui']['resolve']>['Text'], s: HubSnapshot, now: number, team: string | undefined) {
  const w = wordsFor(s.lang)
  const busy = s.rows.filter(r => r.state === 'busy').length
  const exited = s.rows.filter(r => !r.isLead && r.state === 'exited').length
  const stuck = s.rows.filter(r => !r.isLead && r.state === 'stuck').length
  const max = s.max !== undefined ? `/${s.max}` : ''
  const limits = limitParts(s.rateLimits, now, false)
  return (
    <Text wrap="truncate-end">
      <Text bold color="claude">{`${w.team} ${s.team}`}</Text>
      <Text dimColor> │ </Text>
      <Text>{`${activeCount(s.rows)}${max} ${w.active(activeCount(s.rows))}`}</Text>
      <Text dimColor>{` · ${busy} ${w.busy(busy)}`}</Text>
      {stuck > 0 && <Text color="error">{` · ${stuck} ${w.stuck(stuck)}`}</Text>}
      {exited > 0 && <Text color="error">{` · ${exited} ${w.exited(exited)}`}</Text>}
      <Text dimColor> │ </Text>
      <Text>{`${totalCostText(s.rows)} ${w.est}`}</Text>
      {limits.length > 0 && <Text dimColor> │ </Text>}
      {limits.map((seg, i) => (
        <Text key={String(i)} color={seg.color} dimColor={seg.dim}>
          {seg.text}
        </Text>
      ))}
      {team !== undefined && <Text dimColor>{` │ /${team}`}</Text>}
    </Text>
  )
}

/** One line of the table: its segments as nested Text, cut at the edge. */
function line(Text: ReturnType<EngineInterface['ui']['resolve']>['Text'], segs: readonly Segment[]) {
  return (
    <Text wrap="truncate-end">
      {segs.map((seg, i) => (
        <Text key={String(i)} color={seg.color} bold={seg.bold} dimColor={seg.dim}>
          {seg.text}
        </Text>
      ))}
    </Text>
  )
}
