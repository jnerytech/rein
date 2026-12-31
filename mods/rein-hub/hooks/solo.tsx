// The hub of a single session: what a rein session with no team shows above the prompt, one line or
// the details /hub opens. It reads only the session's own figures from the engine; the team's hub
// (register.tsx) does nothing here and this does nothing in a team.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderInput, Timer } from 'claude-code'

import type { SoloSnapshot } from '../types'
import { modelWindow } from './format'
import { asHint, isReins, nameOf, offerCommand } from './commands'
import type { Offered } from './commands'
import { COMMAND, soloBand, soloLines, STALE_MS } from './solo-view'
import { memoryRows, offerCurate, readMemory } from './memory'
import type { Segment } from './table'
import { wordsFor } from './words'

const REFRESH_MS = 5000
/** The details' times move this often, from stored timestamps. */
const TICK_MS = 1000

const solo = atom({ plugin: 'rein-hub', key: 'solo' } as const, null, { shape: 'solo-1' })
const clock = atom({ plugin: 'rein-hub', key: 'clock' } as const, 0, { shape: 'clock-1' })
/** Whether /hub has the details open, in place of the line. */
const isOpen = atom({ plugin: 'rein-hub', key: 'isSoloOpen' } as const, false)
/** While readings fail: when the last good one was, and the time of this failure (so the band redraws). */
const lost = atom({ plugin: 'rein-hub', key: 'soloLost' } as const, null as { since: number; at: number } | null)

// REIN_EFFORT and REIN_HUB_LANG are set by rein when it starts the session: the effort and the language it was asked for.

async function isTeam($: EngineInterface): Promise<boolean> {
  return Boolean(await $.env.get('REIN_TEAM_RUN'))
}

/** REIN_ACCOUNT is set by rein when it starts the session; only the characters of a label are kept, as the record's are. */
function accountOf(text: string | undefined): string | undefined {
  return text?.replaceAll(/[^A-Za-z0-9._: ()[\]-]/g, '').trim() || undefined
}

/** REIN_COST is set by rein to `unknown` for a session on a gateway whose cost is not measured; any other value is no value. */
function costUnknownOf(text: string | undefined): true | undefined {
  return text === 'unknown' ? true : undefined
}

/** Whether the session compacts by itself, as the row says it; `unknown` when the engine does not tell. */
function compactMode(isOn: boolean | undefined): 'on' | 'off' | 'unknown' {
  if (isOn === undefined) return 'unknown'
  return isOn ? 'on' : 'off'
}

/** This session's figures, read from the engine. */
async function reading($: EngineInterface): Promise<SoloSnapshot> {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const b = usage.context.breakdown
  const model = await $.session.model()
  const isOn = b ? b.isAutoCompactEnabled && b.autoCompactThreshold !== undefined : undefined
  return {
    lang: await $.env.get('REIN_HUB_LANG'),
    model,
    effort: (await $.env.get('REIN_EFFORT')) || undefined,
    account: accountOf(await $.env.get('REIN_ACCOUNT')),
    contextTokens: usage.context.tokens,
    window: usage.context.window || modelWindow(model),
    compactAt: isOn ? b?.autoCompactThreshold : undefined,
    compact: compactMode(isOn),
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

/**
 * What the team hub's `session.start`, `turn.complete` and `AbovePrompt` hooks hand over to here when
 * the session has no team: a module registers each event once, so they call these instead of hooking again.
 */
let tick: Timer | undefined
let second: Timer | undefined

export async function soloStart($: EngineInterface, offered: Offered): Promise<void> {
  tick?.cancel()
  second?.cancel()
  if (await isTeam($)) return
  const w = wordsFor(await $.env.get('REIN_HUB_LANG'))
  await offerCommand($, offered, { name: COMMAND, description: w.commands.hub }, w)
  await offerCurate($, offered, w)
  tick = $.clock.every(REFRESH_MS, () => Promise.all([refresh($), readMemory($)]).then(() => {}))
  second = $.clock.every(TICK_MS, async () => {
    if (!(await read($, isOpen))) return
    const now = await $.clock.now()
    await update($, clock, () => now)
  })
  await Promise.all([refresh($), readMemory($)])
}

export async function soloTurnComplete($: EngineInterface): Promise<void> {
  if (!(await isTeam($))) await refresh($)
}

/**
 * The hub above the prompt: one line, whatever the width, or the details once `/hub` opens them.
 * Nothing (`undefined`) for a team's.
 */
export async function soloBandRow($: EngineInterface, e: RenderInput<'AbovePrompt'>, hasSurvey: boolean, offered: Offered) {
  const s = await read($, solo)
  if (hasSurvey || !s || (await isTeam($))) return undefined
  const { Box, Text } = $.ui.resolve(e)
  const columns = e.props.bodyColumns
  const command = nameOf(offered, COMMAND)
  const memory = await memoryRows($, wordsFor(s.lang), columns)
  if (await read($, isOpen)) {
    const now = Math.max(await read($, clock), await $.clock.now())
    const age = `${Math.max(0, Math.round((now - s.at) / 1000))}s`
    return (
      <Box flexDirection="column" marginTop={1}>
        {soloLines(s, now, columns).map(l => line(Text, l))}
        {memory?.map(l => line(Text, l))}
        <Text dimColor wrap="truncate-end">{`${wordsFor(s.lang).updated(age)}${asHint(command)}`}</Text>
      </Box>
    )
  }
  const now = await $.clock.now()
  const gone = await read($, lost)
  const staleFor = gone && now - gone.since >= STALE_MS ? now - gone.since : undefined
  const band = line(Text, soloBand(s, now, columns, staleFor, command))
  if (!memory) return band
  return (
    <Box flexDirection="column">
      {band}
      {memory.map(l => line(Text, l))}
    </Box>
  )
}

export const registerSolo = (on: Parameters<Register>[0], offered: Offered): void => {
  for (const name of [COMMAND, `rein-${COMMAND}`]) {
    on('command.run', { command: name }, async ($, e, next) => {
      // A team's session registers no /hub: what is typed there is the person's.
      if ((await isTeam($)) || !isReins(offered, COMMAND, name)) return next(e)
      const wasOpen = await read($, isOpen)
      if (!wasOpen) await refresh($)
      await update($, isOpen, () => !wasOpen)
      const w = wordsFor(await $.env.get('REIN_HUB_LANG'))
      return { text: wasOpen ? w.closed : w.opened }
    })
  }
}
