// The hub of a single session: the pane and the band for a rein session with no team. It reads only
// the session's own figures from the engine; the team's hub (register.tsx) does nothing here and this
// does nothing in a team.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { SoloSnapshot } from '../types'
import { modelWindow } from './format'
import { SOLO, soloBand, soloLines, STALE_MS } from './solo-view'
import type { Segment } from './table'

const PANE = 'rein-solo'
const REFRESH_MS = 5000
/** The pane's times move this often, from stored timestamps. */
const TICK_MS = 1000

const solo = atom({ plugin: 'rein-hub', key: 'solo' } as const, null, { shape: 'solo-1' })
const clock = atom({ plugin: 'rein-hub', key: 'clock' } as const, 0, { shape: 'clock-1' })
const isPaneUp = atom({ plugin: 'rein-hub', key: 'isSoloPaneUp' } as const, false)
/** While readings fail: when the last good one was, and the time of this failure (so the band redraws). */
const lost = atom({ plugin: 'rein-hub', key: 'soloLost' } as const, null as { since: number; at: number } | null)

// REIN_EFFORT is set by rein when it starts the session: the effort the session was asked for.

async function isTeam($: EngineInterface): Promise<boolean> {
  return Boolean(await $.env.get('REIN_TEAM_RUN'))
}

/** REIN_ACCOUNT is set by rein when it starts the session; only the characters of a label are kept, as the record's are. */
function accountOf(text: string | undefined): string | undefined {
  return text?.replace(/[^A-Za-z0-9._: ()\[\]-]/g, '').trim() || undefined
}

/** REIN_COST is set by rein to `unknown` for a session on a gateway whose cost is not measured; any other value is no value. */
function costUnknownOf(text: string | undefined): true | undefined {
  return text === 'unknown' ? true : undefined
}

/** This session's figures, read from the engine. */
async function reading($: EngineInterface): Promise<SoloSnapshot> {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const b = usage.context.breakdown
  const model = await $.session.model()
  const isOn = b ? b.isAutoCompactEnabled && b.autoCompactThreshold !== undefined : undefined
  return {
    model,
    effort: (await $.env.get('REIN_EFFORT')) || undefined,
    account: accountOf(await $.env.get('REIN_ACCOUNT')),
    contextTokens: usage.context.tokens,
    window: usage.context.window || modelWindow(model),
    compactAt: isOn ? b?.autoCompactThreshold : undefined,
    compact: isOn === undefined ? 'unknown' : isOn ? 'on' : 'off',
    ...(costUnknownOf(await $.env.get('REIN_COST')) ? { costUnknown: true as const } : {}),
    costUsd: usage.cost?.usd,
    turns: await $.session.turns(),
    rateLimits: usage.rateLimits
      .filter(r => r.kind === 'five_hour' || r.kind === 'seven_day')
      .map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt ? Date.parse(r.resetsAt) : undefined })),
    at: await $.clock.now(),
  }
}

/** When the last reading worked; `solo.at` only moves when a figure does, so it cannot tell. */
let lastGood: number | undefined

async function refresh($: EngineInterface): Promise<void> {
  try {
    const next = await reading($)
    lastGood = next.at
    const before = await read($, solo)
    // The reading time alone does not redraw the band.
    if (!before || JSON.stringify({ ...before, at: 0 }) !== JSON.stringify({ ...next, at: 0 })) await update($, solo, () => next)
    if (await read($, lost)) await update($, lost, () => null)
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
    const now = await $.clock.now()
    const since = (await read($, lost))?.since ?? lastGood ?? now
    await update($, lost, () => ({ since, at: now }))
  }
}

async function syncPane($: EngineInterface): Promise<boolean> {
  const isUp = (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced && p.isShown)
  if (isUp !== (await read($, isPaneUp))) await update($, isPaneUp, () => isUp)
  return isUp
}

async function openPane($: EngineInterface, raise = false): Promise<void> {
  await $.ui.open({ id: PANE, title: SOLO.title, rows: 6, ...(raise ? { focus: true as const } : {}) })
  await syncPane($)
}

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

/**
 * What the team hub's `session.start`, `turn.complete` and `AbovePrompt` hooks hand over to here when
 * the session has no team: a module registers each event once, so they call these instead of hooking again.
 */
let tick: Timer | undefined
let second: Timer | undefined

export async function soloStart($: EngineInterface): Promise<void> {
  tick?.cancel()
  second?.cancel()
  if (await isTeam($)) return
  await $.command.register({ name: SOLO.command, description: 'Show or hide the rein session pane' })
  tick = $.clock.every(REFRESH_MS, () => refresh($))
  second = $.clock.every(TICK_MS, async () => {
    if (!(await syncPane($))) return
    const now = await $.clock.now()
    await update($, clock, () => now)
  })
  await refresh($)
}

export async function soloTurnComplete($: EngineInterface): Promise<void> {
  if (!(await isTeam($))) await refresh($)
}

/**
 * The compact hub: one line above the prompt, whatever the width, in place of the pane until `/hub`
 * opens it. Nothing (`undefined`) for a team's, or while the pane is on screen.
 */
export async function soloBandRow($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], hasSurvey: boolean) {
  const s = await read($, solo)
  if (hasSurvey || !s || (await read($, isPaneUp)) || (await isTeam($))) return undefined
  const { Text } = $.ui.resolve(e)
  const now = await $.clock.now()
  const gone = await read($, lost)
  const staleFor = gone && now - gone.since >= STALE_MS ? now - gone.since : undefined
  return line(Text, soloBand(s, now, e.props.bodyColumns, staleFor))
}

export const registerSolo = (on: Parameters<Register>[0]): void => {
  on('command.run', { command: SOLO.command }, async $ => {
    const pane = (await $.ui.panes()).find(p => p.id === PANE)
    // Only a pane on screen is closed. One still waiting for room, or behind another's tab, is shown.
    if (pane?.isPlaced && pane.isShown) {
      await $.ui.close({ id: PANE })
      await syncPane($)
      return { text: SOLO.closed }
    }
    await refresh($)
    await openPane($, pane?.isPlaced === true)
    return { text: SOLO.opened }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const result = await next(e)
    await syncPane($)
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, solo)
    if (!s) return <Text dimColor>…</Text>
    const now = Math.max(await read($, clock), await $.clock.now())
    return (
      <Box flexDirection="column">
        {soloLines(s, now, e.props.bodyColumns ?? 60).map(l => line(Text, l))}
        <Text dimColor wrap="truncate-end">{`${SOLO.updated} ${Math.max(0, Math.round((now - s.at) / 1000))}s ago · /${SOLO.command}`}</Text>
      </Box>
    )
  })
}
