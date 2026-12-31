// The memory under the team or the session (ADR 0026, note of 2026-12-28, section 4): how far a run that looks after it
// is, from the file rein writes, and `/curate`, which has rein start one. No model takes part in either.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { CURATE_ANSWERS, MAX_PROGRESS_BYTES, parseMemoryProgress, type MemoryProgress } from '../shared/memory-progress.js'
import { isReins, offerCommand } from './commands'
import type { Offered } from './commands'
import { fmtUsd } from './format'
import { BY_A_PERSON, teamOf } from './pause'
import type { HubMemory } from '../types'
import type { Segment } from './table'
import { wordsFor } from './words'
import type { Words } from './words'

const TIMEOUT_MS = 20_000

/** With when it was read: the time of a run that goes on moves with it. */
const progress = atom({ plugin: 'rein-hub', key: 'memory' } as const, null, { shape: 'memory-1' })

/** The file rein said; `undefined` in a session whose project's memory rein does not look after. */
async function fileOf($: EngineInterface): Promise<string | undefined> {
  const path = await $.env.get('REIN_HUB_MEMORY')
  return path === '' ? undefined : path
}

async function reading($: EngineInterface): Promise<HubMemory | null> {
  const path = await fileOf($)
  if (!path) return null
  try {
    const { kind, isLink, size } = await $.fs.stat(path)
    if (kind !== 'file' || isLink || size > MAX_PROGRESS_BYTES) return null
    const now = await $.clock.now()
    const run = parseMemoryProgress(JSON.parse(await $.fs.read(path)), now)
    return run ? { run, at: run.stage === 'done' ? run.endedAt! : now } : null
  } catch {
    return null
  }
}

/** Reads the file again; the hub draws only when it says something else. */
export async function readMemory($: EngineInterface): Promise<void> {
  const next = await reading($)
  if (JSON.stringify(next) !== JSON.stringify(await read($, progress))) await update($, progress, () => next)
}

/** "1m20s": minutes alone would stand still through half of a run. */
function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
}

/** What parts the line's name from the rest. */
const AFTER_NAME = '   '

/**
 * The line of a run, while it goes on and for some minutes after. What waits for the person comes first and alone is in colour;
 * the figures follow, dim, where a narrow terminal may cut them. It is more than one line only where `width` would cut what the
 * person must act on. `restart` is the name of `/restart` where it is there: it asks what waits.
 */
export function memoryLines(p: MemoryProgress, now: number, w: Words, width: number, restart?: string): Segment[][] {
  const name = `${w.memory.name}${AFTER_NAME}`
  const cost = p.usd >= 0.005 ? fmtUsd(p.usd) : undefined
  const joined = (parts: (string | undefined)[]): string => parts.filter(Boolean).join(' · ')
  if (p.stage !== 'done') {
    const what = p.stage === 'look' ? w.memory.looking(p.dealt, p.items) : w.memory.reviewing
    return [[{ text: name, dim: true }, { text: what }, { text: ` · ${joined([elapsed(now - p.startedAt), cost])}`, dim: true }]]
  }
  const { facts, discarded, left } = p.result ?? { facts: 0, discarded: 0, left: 0 }
  const asks = [
    ...(p.result ? [] : [w.memory.failed]),
    ...(left ? [w.memory.left(left, restart ? `/${restart}` : 'rein memory')] : []),
    ...(p.noLook ? [w.memory.noLook] : []),
  ]
  // With something waiting, that nothing changed is no news.
  const changed = facts || discarded || asks.length === 0
  const figures = joined([p.result && changed ? w.memory.done(facts, discarded) : undefined, cost])
  if (asks.length === 0) return [[{ text: name, dim: true }, { text: figures, dim: true }]]
  const whole = joined(asks)
  const rows = name.length + whole.length > width ? asks : [whole]
  return rows.map((ask, at) => [
    { text: at === 0 ? name : ' '.repeat(name.length), dim: true },
    { text: ask, color: 'warning' },
    ...(at === rows.length - 1 && figures ? [{ text: ` · ${figures}`, dim: true }] : []),
  ])
}

/** The lines above the prompt, when there is a run to tell of. */
export async function memoryRows($: EngineInterface, w: Words, width: number, restart?: string): Promise<Segment[][] | undefined> {
  const p = await read($, progress)
  return p ? memoryLines(p.run, p.at, w, width, restart) : undefined
}

export async function offerCurate($: EngineInterface, offered: Offered, w: Words): Promise<void> {
  if (await fileOf($)) await offerCommand($, offered, { name: 'curate', description: w.commands.curate }, w)
}

/** Has rein start a run, which goes on by itself, and returns what the person is told. */
async function curate($: EngineInterface, w: Words): Promise<string> {
  const node = await $.env.get('REIN_HUB_NODE')
  if (!node) return w.memory.notStarted
  // Never a profile saved for the project since: the notes go where the session's words go.
  const profile = await $.env.get('REIN_HUB_PROFILE')
  const account = profile ? ['--profile', profile] : ['--no-env']
  try {
    // rein is two folders above this plugin, which comes with it.
    const { exitCode, stdout } = await $.process.run([node, `${$.plugin.root}/../../dist/cli.js`, 'memory', 'curate', '--start', ...account], { env: await $.process.hookEnv(), timeoutMs: TIMEOUT_MS })
    const answer = CURATE_ANSWERS.find(one => one === stdout.trim())
    return exitCode === 0 && answer ? w.memory.answers[answer] : w.memory.notStarted
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
    return w.memory.notStarted
  }
}

/** The words of the team's language, or of the single session's. */
async function wordsHere($: EngineInterface): Promise<Words> {
  const run = await $.env.get('REIN_TEAM_RUN')
  return wordsFor(run ? (await teamOf($, run)).lang : await $.env.get('REIN_HUB_LANG'))
}

export function registerCurate(on: Parameters<Register>[0], offered: Offered): void {
  for (const name of ['curate', 'rein-curate']) {
    on('command.run', { command: name }, async ($, e, next) => {
      if (!(await fileOf($)) || !isReins(offered, 'curate', name)) return next(e)
      const w = await wordsHere($)
      return { text: BY_A_PERSON.has(e.origin.kind) ? await curate($, w) : w.pause.notTyped(name) }
    })
  }
}
