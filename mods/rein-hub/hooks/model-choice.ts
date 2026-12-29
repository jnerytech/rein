// Whether a session of a team answers with another model than the one rein started it with. Claude Code moves a session
// by itself when a message is flagged, and keeps it there until /model; a person who types /model meant to.

import type { Tally } from './format'
import type { ModelChange } from '../types'

const FAMILIES = new Set(['opus', 'sonnet', 'haiku', 'fable'])

/** A model id as it is compared: without a provider's prefix, the window's mark and the date of its version. */
const bare = (id: string): string =>
  id
    .toLowerCase()
    .replace(/\[1m\]$/, '')
    .replace(/^.*?(?=claude-)/, '')
    .replace(/-v\d(:\d)?$/, '')
    .replace(/[-@]\d{8}$/, '')

/** Whether `running` is a model that `chosen`, an alias or an id, stands for. */
function isChosen(chosen: string, running: string): boolean {
  const want = bare(chosen)
  const got = bare(running)
  if (want === 'default') return true
  if (want === 'opusplan') return got.includes('opus') || got.includes('sonnet')
  // `best` is the strongest model of the day.
  if (want === 'best') return got.includes('opus') || got.includes('fable')
  return FAMILIES.has(want) ? got.includes(want) : got === want
}

export interface Started {
  /** The model rein passed to the session; none where it passed no flag. */
  chosen?: string
  /** A gateway names the models its own way: only what Claude Code recorded is compared. */
  isRenamed: boolean
  /** Epoch ms of its start: an older response says nothing of the session as it runs now. */
  startedAt: number
}

/** The latest of those that happened since the session started: before that, `--model` was passed again. */
function latest<T extends { at: number }>(since: number, found: readonly (T | undefined)[]): T | undefined {
  return found.reduce<T | undefined>((best, one) => (one && one.at >= since && (!best || one.at > best.at) ? one : best), undefined)
}

/** `earlier` are the session's past conversations: a `/clear` starts a transcript and keeps the model. */
export function modelChange(started: Started, tally: Tally, earlier: readonly Tally[]): ModelChange | undefined {
  const running = tally.model
  if (!running || (tally.modelAt ?? 0) < started.startedAt) return undefined
  // After a `/model` with no answer yet, which model the session is on is not known.
  if (tally.hand && tally.hand.model === undefined) return undefined
  const { chosen, isRenamed, startedAt } = started
  const all = [tally, ...earlier]
  // One with no model was typed just before a `/clear`: the answers after it are the person's choice.
  const hand = latest(startedAt, all.map(t => (t.hand?.model === undefined || t.hand.model === running ? t.hand : undefined)))
  const flag = latest(startedAt, all.map(t => (t.moved?.to === running ? t.moved : undefined)))
  const byHand = hand !== undefined && (!flag || hand.at >= flag.at)
  if (flag && !byHand) {
    // An alias says the family alone, so a flag that moves within it shows only here.
    const was = chosen ?? flag.from
    return bare(was) === bare(running) ? undefined : { chosen: was, running }
  }
  if (!chosen || isRenamed || isChosen(chosen, running)) return undefined
  return { chosen, running, ...(byHand ? { byHand: true as const } : {}) }
}
