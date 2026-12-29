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
  const family = want === 'best' ? 'opus' : want
  return FAMILIES.has(family) ? got.includes(family) : got === want
}

export interface Started {
  /** The model rein passed to the session; none where it passed no flag. */
  chosen?: string
  /** A gateway names the models its own way: only what Claude Code recorded is compared. */
  isRenamed: boolean
  /** Epoch ms of its start: an older response says nothing of the session as it runs now. */
  startedAt: number
}

/** `earlier` are the session's past conversations: a `/clear` starts a transcript and keeps the model. */
export function modelChange(started: Started, tally: Tally, earlier: readonly Tally[]): ModelChange | undefined {
  const running = tally.model
  if (!running || (tally.modelAt ?? 0) < started.startedAt) return undefined
  const { chosen, isRenamed } = started
  const byHand = tally.hand?.model === running
  const flagged = byHand ? undefined : [tally, ...earlier].find(t => t.moved?.to === running)?.moved
  if (flagged) {
    // An alias says the family alone, so a flag that moves within it shows only here.
    const was = chosen ?? flagged.from
    return bare(was) === bare(running) ? undefined : { chosen: was, running }
  }
  if (!chosen || isRenamed || isChosen(chosen, running)) return undefined
  return { chosen, running, ...(byHand ? { byHand: true as const } : {}) }
}
