// `/restart` (ADR 0033, section 5): in the lead's session, asks the rein that waits in the person's terminal to open the
// lead again, with what changed. It writes a request that says nothing but the time, then sends the terminal back or,
// where the lead runs in the terminal itself, ends the session. With no rein waiting it ends nothing and says so.

import type { EngineInterface } from 'claude-code'

import { restartRequestPath, waitingDir } from '../shared/restart-files.js'
import { resolvePaths } from './data'
import { leadPlace, tmux } from './leave'
import type { Words } from './words'

const TIMEOUT_MS = 5000
/** The session ends from a timer: ended inside the command's own hook, its answer would never show. */
const END_AFTER_MS = 100
/** How far above the tmux client the waiting rein may be: the client is its child, or its child's where tmux is a script. */
const ANCESTORS = 3

/** What a program prints; `undefined` when it fails or is not there. From the root folder, as tmux is run. */
async function output($: EngineInterface, argv: string[]): Promise<string | undefined> {
  try {
    const { exitCode, stdout } = await $.process.run(argv, { cwd: '/', timeoutMs: TIMEOUT_MS })
    return exitCode === 0 ? stdout : undefined
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
    return undefined
  }
}

/** The process ids of the reins that wait for this lead, those that are gone left out. */
async function waiting($: EngineInterface, run: string, isWindows: boolean): Promise<string[]> {
  const entries = await $.fs.list(waitingDir((await resolvePaths($)).stateDir, run)).catch(() => [])
  const found: string[] = []
  for (const { name } of entries) {
    if (!/^\d+$/.test(name)) continue
    const isUp = isWindows
      ? (await output($, ['tasklist', '/FI', `PID eq ${name}`, '/NH', '/FO', 'CSV']))?.includes(`"${name}"`)
      : (await output($, ['kill', '-0', name])) !== undefined
    if (isUp) found.push(name)
  }
  return found
}

/** Whether one of `pids` is above the process `pid`. */
async function isBelowOne($: EngineInterface, pid: string, pids: readonly string[]): Promise<boolean> {
  let at = pid
  for (let up = 0; up < ANCESTORS && /^\d+$/.test(at); up++) {
    at = (await output($, ['ps', '-o', 'ppid=', '-p', at]))?.trim() ?? ''
    if (pids.includes(at)) return true
  }
  return false
}

/**
 * The tmux client that typed, when a rein waits for it: its own on Linux and macOS, where the client is below that
 * rein; on native Windows, where tmux's processes are not Windows' own, any that waits.
 */
async function waitedClient($: EngineInterface, pids: readonly string[], isWindows: boolean): Promise<string | undefined> {
  // With no terminal on the lead's session, tmux names one of another session, as in `/leave`.
  const answer = await tmux($, ['display-message', '-p', '#{==:#{client_session},#{session_name}} #{client_pid} #{client_name}'])
  const [isHere, pid = '', ...rest] = (answer ?? '').split(' ')
  const client = rest.join(' ')
  if (isHere !== '1' || !client) return undefined
  return isWindows || (await isBelowOne($, pid, pids)) ? client : undefined
}

/** What `/restart` answers, after it did what it says. `leave` is what leaves this session. */
export async function restartLead($: EngineInterface, run: string, leave: string, w: Words): Promise<string> {
  const place = await leadPlace($)
  const isWindows = (await $.env.get('OS')) === 'Windows_NT'
  const pids = await waiting($, run, isWindows)
  // A rein that opened its tmux session by switch-client waits for nothing, and neither does a `tmux attach`.
  const client = place === 'own' && pids.length ? await waitedClient($, pids, isWindows) : undefined
  const isWaited = place === 'own' ? client !== undefined : pids.length > 0
  const resume = /^[\w.-]+$/.test(run) ? `rein team resume ${run}` : 'rein team resume'
  if (!isWaited) return place === 'own' ? w.restart.noRein(leave) : w.restart.noReinHere(resume)
  const request = restartRequestPath((await resolvePaths($)).stateDir, run)
  // A member can leave a link there: it is removed, and `ifVersion: 0` writes through none.
  await $.fs.remove(request).catch(() => {})
  await $.fs.write(request, `${new Date(await $.clock.now()).toISOString()}\n`, { ifVersion: 0 })
  if (client !== undefined) return (await tmux($, ['detach-client', '-t', client])) === undefined ? w.restart.noRein(leave) : w.restart.asked
  $.clock.after(END_AFTER_MS, () => void $.command.run({ command: 'exit' }))
  return w.restart.ending
}
