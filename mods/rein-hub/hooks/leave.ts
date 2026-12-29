// `/leave` (ADR 0027): in the lead's session, sends the terminal that typed it back where it came from. It never ends
// anything: the lead and the members keep working. Where that session runs is what rein said (REIN_LEAD_PLACE).

import type { EngineInterface } from 'claude-code'

import type { Words } from './words'

/** Where the lead's session runs: a tmux session of rein's, a pane of the person's tmux, or the terminal itself. */
export type LeadPlace = 'own' | 'pane' | 'terminal'

/** What this session offers to leave the lead by: `/leave` itself, or the tmux keys where the person has a command of that name. */
export type Leave = { isMine: boolean; way: string }

const TIMEOUT_MS = 5000

/** The keys that detach a tmux with the prefix it comes with. */
const DEFAULT_KEYS = 'C-b d'

/** What rein said of where the lead runs; `undefined` for no word, or one the hub does not know. */
export async function leadPlace($: EngineInterface): Promise<LeadPlace | undefined> {
  const place = await $.env.get('REIN_LEAD_PLACE')
  return place === 'own' || place === 'pane' || place === 'terminal' ? place : undefined
}

/** What tmux answers; `undefined` when it fails or is not there. From the root folder, so that no file of the project's is run in its place. */
async function tmux($: EngineInterface, args: string[]): Promise<string | undefined> {
  try {
    const { exitCode, stdout } = await $.process.run(['tmux', ...args], { cwd: '/', timeoutMs: TIMEOUT_MS })
    return exitCode === 0 ? stdout.trim() : undefined
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
    return undefined
  }
}

/** Registers `/leave` where rein said how this session can be left, and says by what it is left. */
export async function offerLeave($: EngineInterface, description: string): Promise<Leave | undefined> {
  const place = await leadPlace($)
  if (!place) return undefined
  try {
    await $.command.register({ name: 'leave', description, immediate: true, isTerminalOnly: true })
    return { isMine: true, way: '/leave' }
  } catch (err) {
    // The person has a command of that name: theirs stays, and the hub names the keys instead.
    $.ui.log(`rein-hub: ${String(err)}`)
    const prefix = place === 'terminal' ? undefined : await tmux($, ['display-message', '-p', '#{prefix}'])
    return { isMine: false, way: prefix ? `${prefix} d` : DEFAULT_KEYS }
  }
}

/**
 * What `/leave` answers, after it did what it says. The client is the one that typed last in this session, so another
 * terminal on the same lead stays. In a session of rein's it goes back to the session it came from, when it came from
 * one; in a pane of the person's tmux it is detached, as their line says.
 */
export async function leaveLead($: EngineInterface, run: string, w: Words): Promise<string> {
  const place = await leadPlace($)
  if (place === 'terminal') return w.leave.terminal(/^[\w.-]+$/.test(run) ? `rein team resume ${run}` : 'rein team resume')
  if (!place) return w.leave.nothing
  // With no terminal on the lead's session, tmux names one of another session: it is not the one to close.
  const answer = await tmux($, ['display-message', '-p', '#{==:#{client_session},#{session_name}} #{prefix} #{client_name}'])
  const [isHere, prefix, ...rest] = (answer ?? '').split(' ')
  const client = rest.join(' ')
  if (isHere !== '1' || !client) return w.leave.nothing
  const hasLeft =
    (place === 'own' && (await tmux($, ['switch-client', '-c', client, '-l'])) !== undefined) || (await tmux($, ['detach-client', '-t', client])) !== undefined
  return hasLeft ? w.leave[place](`${prefix} d`) : w.leave.nothing
}
