import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { HubRow, HubSnapshot } from '../types'
import { newHub, resolvePaths, takeSnapshot } from './data'
import type { Hub } from './data'
import { activeCount, fmtDuration, fmtUsd, liveCount, totalCost, W } from './format'
import { table } from './table'
import type { Segment } from './table'

const PANE = 'rein-hub'
const REFRESH_MS = 5000

// Change the tag when HubSnapshot changes: a value an earlier version stored
// outlives a reload and is declined instead of drawn wrong.
const snapshot = atom({ plugin: 'rein-hub', key: 'snapshot' } as const, null, { shape: 'snapshot-2' })

async function teamRun($: EngineInterface): Promise<string | undefined> {
  return (await $.env.get('REIN_TEAM_RUN')) || undefined
}

function title(s: HubSnapshot | null): string {
  return s?.team ? `rein · ${s.team}` : 'rein'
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
  self?: { state: 'busy' | 'idle'; since: number }
  selfLimit?: number
}

/** The window this session compacts at, as the session HUD shows it; the model's when off. */
async function readSelfLimit($: EngineInterface, ctx: Ctx): Promise<void> {
  try {
    const usage = await $.session.usage({ breakdown: 'summary' })
    const b = usage.context.breakdown
    ctx.selfLimit = b?.isAutoCompactEnabled && b.autoCompactThreshold ? b.autoCompactThreshold : usage.context.window
  } catch {
    // Keep the last reading; the registry's figure stands in until there is one.
  }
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
    const self = next.rows.find(r => r.isSelf)
    if (self) {
      const usage = await $.session.usage()
      if (usage.context.tokens !== undefined) self.contextTokens = usage.context.tokens
      if (usage.cost) self.costUsd = usage.cost.usd
      if (ctx.selfLimit) self.contextLimit = ctx.selfLimit
      // Alive by definition: this is the session drawing the pane.
      const state = ctx.self ?? { state: 'idle' as const, since: usage.startedAt }
      self.state = state.state
      self.stateSince = state.since
      self.rawStatus = undefined
    }
    await update($, snapshot, () => next)
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
  } finally {
    ctx.isRefreshing = false
  }
}

export const register: Register = on => {
  const ctx: Ctx = { isRefreshing: false }

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({ name: 'team', description: 'Show or hide the rein team hub pane' })
    ctx.tick?.cancel()
    if (await teamRun($)) {
      ctx.tick = $.clock.every(REFRESH_MS, () => refresh($, ctx))
      await readSelfLimit($, ctx)
      await refresh($, ctx)
      void $.ui.open({ id: PANE, title: title(await read($, snapshot)) })
    }
    return result
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) ctx.self = { state: 'busy', since: await $.clock.now() }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && (await teamRun($))) {
      ctx.self = { state: 'idle', since: await $.clock.now() }
      await readSelfLimit($, ctx)
      await refresh($, ctx)
    }
    return result
  })

  on('command.run', { command: 'team' }, async $ => {
    const s = await read($, snapshot)
    if (!(await teamRun($))) return { text: W.noTeam }
    const panes = await $.ui.panes()
    if (panes.some(p => p.id === PANE)) {
      await $.ui.close({ id: PANE })
      return { text: 'rein hub: closed.' }
    }
    await $.ui.open({ id: PANE, title: title(s) })
    return { text: 'rein hub: opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, snapshot)
    const now = await $.clock.now()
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
    const t = table(s.rows, now, columns, w)
    return (
      <Box flexDirection="column">
        <Text wrap="truncate-end">
          <Text bold color="claude">{`${w.team} ${s.team}`}</Text>
          <Text dimColor>{` · ${s.run}`}</Text>
          {s.stoppedAt && <Text color="warning">{` · ${w.stopped}`}</Text>}
          <Text dimColor>{'  │  '}</Text>
          <Text>{`${activeCount(s.rows)}${max} ${w.active}`}</Text>
          <Text dimColor>{` · ${liveCount(s.rows)} ${w.up} · `}</Text>
          <Text bold>{`${w.total} ${fmtUsd(totalCost(s.rows))}`}</Text>
          <Text dimColor>{` ${w.est}`}</Text>
        </Text>
        <Box marginTop={1} flexDirection="column">
          {line(Text, t.header)}
          {t.lines.map(l => line(Text, l))}
        </Box>
        <Box marginTop={1}>
          <Text dimColor>{`${w.updated} ${fmtDuration(Math.max(0, now - s.at))} · /team`}</Text>
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, snapshot)
    if (e.props.hasSurvey || !s || s.error) return next(e)
    const { Text } = $.ui.resolve(e)
    const w = W
    const busy = s.rows.filter(r => r.state === 'busy').length
    const exited = s.rows.filter(r => !r.isCoordinator && r.state === 'exited').length
    const max = s.max !== undefined ? `/${s.max}` : ''
    return (
      <Text wrap="truncate-end">
        <Text bold color="claude">{`${w.team} ${s.team}`}</Text>
        <Text dimColor> │ </Text>
        <Text>{`${activeCount(s.rows)}${max} ${w.active}`}</Text>
        <Text dimColor>{` · ${busy} ${w.busy}`}</Text>
        {exited > 0 && <Text color="error">{` · ${exited} ${w.exited}`}</Text>}
        <Text dimColor> │ </Text>
        <Text>{`${fmtUsd(totalCost(s.rows))} ${w.est}`}</Text>
        <Text dimColor> │ /team</Text>
      </Text>
    )
  })
}

/** One table line: its segments as nested Text, cut at the pane's edge. */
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
