// Reads the team from disk through `$.fs`: the rein run record, the live
// session files and the transcripts. Read-only; anything unreadable is skipped.

import type { EngineInterface } from 'claude-code'

import type { HubRow, HubSnapshot } from '../types'
import { addLine, compactOf, emptyTally, modelWindow, parseAutocompact, parseProcStart, stateOf, tallyCost, tallyOut } from './format'
import type { Tally } from './format'

/** The parts of rein's `TeamRun` (src/team/registry.ts) the hub reads. */
type RunMember = {
  name: string
  persona: string
  session: string
  model?: string
  effort?: string
  /** This session's `--autocompact`: tokens ("256000", "1M") or "off" (rein 0.13+). */
  autocompact?: string | number
  addedAt: string
  removedAt?: string
  revivedAt?: string
}
type TeamRun = {
  run: string
  team: string
  cwd: string
  startedAt: string
  coordinator: { persona: string; session: string; model?: string; effort?: string; autocompact?: string | number }
  members: RunMember[]
  options: {
    lang?: string
    model?: string
    effort?: string
    dynamic?: { max: number; model?: string; effort?: string }
    /** Effective auto-compact window in tokens; absent when off (rein 0.13+) or before the field. */
    autocompact?: string | number
  }
  stoppedAt: string | null
  resumedAt?: string
}

/** A `sessions/<pid>.json` file, as Claude Code writes it. */
type SessionFile = {
  pid?: number
  sessionId?: string
  cwd?: string
  name?: string
  status?: string
  procStart?: string | number
  updatedAt?: number
  statusUpdatedAt?: number
}

export type Paths = {
  /** `$XDG_STATE_HOME/rein/teams` or `~/.local/state/rein/teams`. */
  stateDir: string
  /** `$CLAUDE_CONFIG_DIR` or `~/.claude`. */
  claudeDir: string
}

/** Where a run's data lives, from the environment, as rein resolves it. */
export async function resolvePaths($: EngineInterface): Promise<Paths> {
  const home = (await $.env.get('HOME')) ?? ''
  const stateHome = (await $.env.get('XDG_STATE_HOME')) || `${home}/.local/state`
  const claudeDir = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${home}/.claude`
  return { stateDir: `${stateHome}/rein/teams`, claudeDir }
}

/** Claude Code keeps a project's transcripts under its cwd with every non-alphanumeric char as `-`. */
export function encodeProjectDir(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-')
}

/** One transcript being followed: how far it was read and what it added up to. */
type Follow = { offset: number; rest: Uint8Array; tally: Tally }

const CHUNK = 2 * 1024 * 1024

// The environment has Uint8Array.fromBase64; the bundled lib types may not.
const fromBase64 = (b64: string): Uint8Array =>
  (Uint8Array as unknown as { fromBase64(s: string): Uint8Array }).fromBase64(b64)

/**
 * What the hub keeps between refreshes: the transcripts' tallies, so each
 * refresh reads only what a file gained. Lives in the module: a reload starts over.
 */
export type Hub = {
  paths: Paths
  follows: Map<string, Follow>
  /** Last session id seen per session name, so an exited member keeps its figures. */
  known: Map<string, string>
  hasProc?: boolean
}

export function newHub(paths: Paths): Hub {
  return { paths, follows: new Map(), known: new Map() }
}

export async function takeSnapshot(
  $: EngineInterface,
  hub: Hub,
  runId: string,
  selfId: string | undefined,
): Promise<HubSnapshot> {
  const now = await $.clock.now()
  let run: TeamRun
  try {
    run = JSON.parse(await $.fs.read(`${hub.paths.stateDir}/${runId}.json`)) as TeamRun
  } catch (err) {
    return { run: runId, team: '', rows: [], at: now, error: String((err as Error).message ?? err) }
  }
  const sessions = await sessionFiles($, hub)
  const projectDir = `${hub.paths.claudeDir}/projects/${encodeProjectDir(run.cwd)}`
  const resumedAt = run.resumedAt ? Date.parse(run.resumedAt) : 0

  type Who = {
    name: string
    persona: string
    session: string
    isCoordinator: boolean
    model?: string
    effort?: string
    removed: boolean
    startedAt: number
    /** The session's own auto-compact, else the run's; undefined on runs before rein 0.13.0. */
    autocompact: unknown
  }
  const who: Who[] = [
    {
      name: 'coordinator',
      persona: run.coordinator.persona,
      session: run.coordinator.session,
      isCoordinator: true,
      model: run.coordinator.model ?? run.options.model,
      effort: run.coordinator.effort ?? run.options.effort,
      removed: false,
      startedAt: Math.max(Date.parse(run.startedAt), resumedAt),
      autocompact: run.coordinator.autocompact ?? run.options.autocompact,
    },
    ...run.members.map(m => ({
      name: m.name,
      persona: m.persona,
      session: m.session,
      isCoordinator: false,
      // As rein launches it (memberLaunchOptions): each session's record holds the model and effort
      // rein resolved when it was created (its own, the team's or the recruit's, else its
      // persona's), so the hub never reads personas. Runs from before that record none: the team's.
      model: m.model ?? run.options.model,
      effort: m.effort ?? run.options.effort,
      removed: m.removedAt !== undefined,
      startedAt: Math.max(Date.parse(m.revivedAt ?? m.addedAt), resumedAt),
      autocompact: m.autocompact ?? run.options.autocompact,
    })),
  ]

  const rows: HubRow[] = []
  for (const w of who) {
    const mine = sessions.filter(s => s.name === w.session)
    const live = await liveOf($, hub, mine)
    // The newest file of that name, live or left behind, names the transcript.
    const newest = live ?? [...mine].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]
    if (newest?.sessionId) hub.known.set(w.session, newest.sessionId)
    // The hub runs in the coordinator: when no session file carries this
    // session's id (renamed, not written yet, unreadable), the coordinator's
    // row is still this session, alive, and not "exited".
    if (w.isCoordinator && !live && selfId && !sessions.some(f => f.sessionId === selfId)) {
      hub.known.set(w.session, selfId)
    }
    const sessionId = hub.known.get(w.session)
    const tally = sessionId ? await follow($, hub, `${projectDir}/${sessionId}.jsonl`, true) : undefined
    const row: HubRow = {
      name: w.name,
      persona: w.persona,
      session: w.session,
      isCoordinator: w.isCoordinator,
      isSelf: sessionId !== undefined && sessionId === selfId,
      state: stateOf({
        removed: w.removed,
        stopped: run.stoppedAt !== null,
        liveStatus: live ? (live.status ?? 'unknown') : undefined,
        startedAt: w.startedAt,
        now,
      }),
      stateSince: live?.statusUpdatedAt,
      model: tally?.model ?? w.model,
      effort: w.effort,
    }
    const autocompact = parseAutocompact(w.autocompact)
    row.compact = compactOf(autocompact).mode
    if (typeof autocompact === 'number') row.compactAt = autocompact
    if (live && row.state === 'unknown') row.rawStatus = live.status
    row.contextLimit = modelWindow(row.model)
    if (tally) {
      row.contextTokens = tally.contextTokens
      row.model = tally.model ?? row.model
      row.costUsd = tallyCost(tally) + (await subagentCost($, hub, projectDir, sessionId!))
      if (tally.hasUnknownPrice) row.hasUnknownPrice = true
      row.lastTool = tally.lastTool
      row.lastToolAt = tally.lastToolAt
      row.lastTurnMs = tally.lastTurnMs
      row.lastActivityAt = tally.lastActivityAt
      row.turns = tally.turns
      row.tools = tally.tools
      row.outTokens = tallyOut(tally)
      row.sessionStartedAt = tally.firstAt
    }
    rows.push(row)
  }

  return {
    run: run.run,
    autocompact: parseAutocompact(run.options.autocompact),
    team: run.team,
    max: run.options.dynamic?.max,
    stoppedAt: run.stoppedAt ?? undefined,
    rows,
    at: now,
  }
}

async function sessionFiles($: EngineInterface, hub: Hub): Promise<SessionFile[]> {
  const dir = `${hub.paths.claudeDir}/sessions`
  const entries = await $.fs.list(dir).catch(() => [])
  const files: SessionFile[] = []
  for (const entry of entries) {
    if (!entry.name.endsWith('.json')) continue
    try {
      const data = JSON.parse(await $.fs.read(`${dir}/${entry.name}`)) as SessionFile
      if (typeof data.pid !== 'number') data.pid = Number.parseInt(entry.name, 10)
      files.push(data)
    } catch {
      // Half-written or foreign; skip it.
    }
  }
  return files
}

/** The file whose process still runs, checked by pid and start time where /proc exists. */
async function liveOf($: EngineInterface, hub: Hub, files: SessionFile[]): Promise<SessionFile | undefined> {
  if (hub.hasProc === undefined) hub.hasProc = await $.fs.exists('/proc/self/stat').catch(() => false)
  for (const f of [...files].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))) {
    if (!hub.hasProc) return f // No way to tell (macOS): trust the newest file.
    let stat: string
    try {
      stat = await $.fs.read(`/proc/${f.pid}/stat`)
    } catch {
      continue // The process is gone: the file was left by a crash.
    }
    const start = parseProcStart(stat)
    if (f.procStart === undefined || start === undefined || start === String(f.procStart)) return f
  }
  return undefined
}

async function subagentCost($: EngineInterface, hub: Hub, projectDir: string, sessionId: string): Promise<number> {
  const dir = `${projectDir}/${sessionId}/subagents`
  const entries = await $.fs.list(dir).catch(() => [])
  let sum = 0
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.jsonl')) continue
    const tally = await follow($, hub, `${dir}/${entry.name}`, false)
    if (tally) sum += tallyCost(tally)
  }
  return sum
}

/** Reads what the file gained since the last call and folds it into its tally. */
async function follow($: EngineInterface, hub: Hub, path: string, isMain: boolean): Promise<Tally | undefined> {
  let size: number
  try {
    size = (await $.fs.stat(path)).size
  } catch {
    return hub.follows.get(path)?.tally
  }
  let f = hub.follows.get(path)
  if (!f || size < f.offset) {
    f = { offset: 0, rest: new Uint8Array(0), tally: emptyTally() }
    hub.follows.set(path, f)
  }
  while (f.offset < size) {
    const length = Math.min(CHUNK, size - f.offset)
    const { base64 } = (await $.fs.read(path, { as: 'bytes', offset: f.offset, length })) as { base64: string }
    const bytes = fromBase64(base64)
    if (bytes.length === 0) break
    f.offset += bytes.length
    // Decode only whole lines: a '\n' never sits inside a UTF-8 sequence, so
    // the bytes after the last one wait for the next chunk.
    const all = new Uint8Array(f.rest.length + bytes.length)
    all.set(f.rest)
    all.set(bytes, f.rest.length)
    const cut = all.lastIndexOf(0x0a)
    f.rest = all.slice(cut + 1)
    if (cut < 0) continue
    const lines = new TextDecoder().decode(all.subarray(0, cut)).split('\n')
    for (const line of lines) addLine(f.tally, line, isMain)
  }
  return f.tally
}
