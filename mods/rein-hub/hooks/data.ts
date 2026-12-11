// Reads the team from disk through `$.fs`: the rein run record, the live
// session files and the transcripts. Read-only; anything unreadable is skipped.

import type { EngineInterface } from 'claude-code'

import { encodeProjectDir, parseProcStart } from '../shared/claude-paths.js'
import { contextDigest, contextText, MAX_CONTEXT_FILE_BYTES, type SessionContext } from '../shared/context-digest.js'
import { effectiveTuning } from '../shared/member-state.js'
import { memberCwd, migrateRun, type TeamRun } from '../shared/run-record.js'
import { parseAutocompact, parseSessionRecord, sessionRecordPath } from '../shared/session-record.js'
import type { HubRow, HubSnapshot } from '../types'
import { addLine, compactOf, emptyTally, modelWindow, stateOf, tallyCost, tallyModels, tallyOut } from './format'
import type { Tally } from './format'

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

// Shared with rein (src/shared): callers of the hub's data module kept their import.
export { encodeProjectDir }

/** A session file, and whether its process is gone. */
type Seen = SessionFile & { isDead: boolean; mtimeMs?: number; size?: number }

/**
 * One transcript being followed: how far it was read and what it added up to. `isSkipping` is set
 * while the rest of a line over MAX_LINE goes unread.
 */
type Follow = { offset: number; rest: Uint8Array; tally: Tally; isSkipping?: boolean }

const CHUNK = 2 * 1024 * 1024
/** A line longer than this is not a response to count: it is left out instead of kept whole in memory. */
const MAX_LINE = 32 * 1024 * 1024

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
  /**
   * The session files already read, by file name. Claude Code never cleans up the ones a crash left, so
   * a file whose process is gone is read once and then kept as it was: a dead process stays dead.
   * A new process with the same pid rewrites the file: its time or size changes and it is read again.
   */
  dead: Map<string, Seen>
  hasProc?: boolean
}

export function newHub(paths: Paths): Hub {
  return { paths, follows: new Map(), known: new Map(), dead: new Map() }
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
    run = migrateRun(JSON.parse(await $.fs.read(`${hub.paths.stateDir}/${runId}.json`)))
  } catch (err) {
    return { run: runId, team: '', rows: [], models: [], at: now, error: String((err as Error).message ?? err) }
  }
  const sessions = await sessionFiles($, hub)
  const resumedAt = run.resumedAt ? Date.parse(run.resumedAt) : 0

  type Who = {
    name: string
    persona: string
    session: string
    /** The folder it runs in, which names its transcripts' folder. */
    cwd: string
    /** Its worktree's branch, when it has one. */
    branch?: string
    isLead: boolean
    model?: string
    effort?: string
    removed: boolean
    startedAt: number
    /** The auto-compact the run record holds: the session's, else the run's (none before rein 0.13.0). */
    autocompact: unknown
  }
  const who: Who[] = [
    {
      name: 'lead',
      persona: run.lead.persona,
      session: run.lead.session,
      cwd: run.cwd,
      isLead: true,
      ...effectiveTuning(run, run.lead),
      removed: false,
      startedAt: Math.max(Date.parse(run.startedAt), resumedAt),
      autocompact: run.lead.autocompact ?? run.options.autocompact,
    },
    ...run.members.map(m => ({
      name: m.name,
      persona: m.persona,
      session: m.session,
      cwd: memberCwd(run, m),
      branch: m.worktree?.branch,
      isLead: false,
      // As rein launches it, so the hub never reads personas.
      ...effectiveTuning(run, m),
      removed: m.removedAt !== undefined,
      startedAt: Math.max(Date.parse(m.revivedAt ?? m.addedAt), resumedAt),
      autocompact: m.autocompact ?? run.options.autocompact,
    })),
  ]

  const rows: HubRow[] = []
  // Every transcript the team wrote, a removed member's and the subagents' too: the totals per model.
  const tallies: Tally[] = []
  // Members share most context files: each is read once per snapshot.
  const texts = new Map<string, Promise<string | undefined>>()
  const textOf = (path: string) => {
    let text = texts.get(path)
    if (!text) texts.set(path, (text = readContextText($, path)))
    return text
  }
  for (const w of who) {
    const mine = sessions.filter(s => s.name === w.session)
    const live = liveOf(mine)
    // The newest file of that name, live or left behind, names the transcript.
    const newest = live ?? [...mine].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]
    if (newest?.sessionId) hub.known.set(w.session, newest.sessionId)
    // The hub runs in the lead: when no session file carries this
    // session's id (renamed, not written yet, unreadable), the lead's
    // row is still this session, alive, and not "exited".
    if (w.isLead && !live && selfId && !sessions.some(f => f.sessionId === selfId)) {
      hub.known.set(w.session, selfId)
    }
    const sessionId = hub.known.get(w.session)
    // Claude Code saves a conversation under the folder the session ran in: a member's own.
    const projectDir = `${hub.paths.claudeDir}/projects/${encodeProjectDir(w.cwd)}`
    const tally = sessionId ? await follow($, hub, `${projectDir}/${sessionId}.jsonl`, true) : undefined
    if (tally) tallies.push(tally)
    const row: HubRow = {
      name: w.name,
      persona: w.persona,
      session: w.session,
      isLead: w.isLead,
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
      ...(w.branch ? { branch: w.branch } : {}),
    }
    // The session's own file first (rein 0.15+), else the run record's fields.
    const record = await sessionRecord($, hub, run.run, w.session)
    const autocompact = parseAutocompact(record?.autocompact ?? w.autocompact)
    row.compact = compactOf(autocompact).mode
    if (typeof autocompact === 'number') row.compactAt = autocompact
    if (live && row.state === 'unknown') row.rawStatus = live.status
    // Only a session that is up: one that is down takes the current files when it comes back.
    // The lead's runs this hub, whatever its session file says.
    const isUp = w.isLead || !['removed', 'stopped', 'exited'].includes(row.state)
    if (isUp && record?.context && (await isOutOfDate(record.context, textOf))) row.isContextOutOfDate = true
    row.contextLimit = modelWindow(row.model)
    if (tally) {
      row.contextTokens = tally.contextTokens
      row.model = tally.model ?? row.model
      const subagents = await subagentTallies($, hub, projectDir, sessionId!)
      tallies.push(...subagents)
      row.costUsd = tallyCost(tally) + subagents.reduce((sum, t) => sum + tallyCost(t), 0)
      if (tally.hasUnknownPrice) row.hasUnknownPrice = true
      row.lastTool = tally.lastTool
      row.lastToolAt = tally.lastToolAt
      row.lastTurnMs = tally.lastTurnMs
      row.lastActivityAt = tally.lastActivityAt
      row.turns = tally.turns
      row.tools = tally.tools
      row.compactions = tally.compactions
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
    models: tallyModels(tallies),
    at: now,
  }
}

/** What the session's process recorded about itself (`<run>/sessions/<session>.json`), if anything. */
async function sessionRecord($: EngineInterface, hub: Hub, run: string, session: string) {
  try {
    const record = parseSessionRecord(JSON.parse(await $.fs.read(sessionRecordPath(hub.paths.stateDir, run, session))))
    return record?.session === session ? record : undefined // Another session's file, copied or renamed: not this one's.
  } catch {
    return undefined // A run from before rein 0.15, or a session not started since.
  }
}

/** What a context file gives a session, as rein reads it; nothing when it is missing or unusable. */
async function readContextText($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    const { kind, size } = await $.fs.stat(path)
    if (kind !== 'file' || size > MAX_CONTEXT_FILE_BYTES) return undefined
    return contextText(await $.fs.read(path))
  } catch {
    return undefined
  }
}

async function isOutOfDate(context: SessionContext, textOf: (path: string) => Promise<string | undefined>): Promise<boolean> {
  const taken: { path: string; text: string }[] = []
  for (const path of context.files) {
    const text = await textOf(path)
    if (text !== undefined) taken.push({ path, text })
  }
  return contextDigest(taken) !== context.digest
}

/**
 * The session files, each read again unless its process is known to be gone. A live one changes (status,
 * update time), so it is read every refresh; a dead one is read once. Entries of files that vanished go.
 */
async function sessionFiles($: EngineInterface, hub: Hub): Promise<Seen[]> {
  const dir = `${hub.paths.claudeDir}/sessions`
  const entries = await $.fs.list(dir).catch(() => [])
  if (hub.hasProc === undefined) hub.hasProc = await $.fs.exists('/proc/self/stat').catch(() => false)
  const names = new Set(entries.map(entry => entry.name))
  for (const name of hub.dead.keys()) if (!names.has(name)) hub.dead.delete(name)
  const files: Seen[] = []
  for (const { name, mtimeMs, size } of entries) {
    if (!name.endsWith('.json')) continue
    const known = hub.dead.get(name)
    if (known && known.mtimeMs === mtimeMs && known.size === size) {
      files.push(known)
      continue
    }
    try {
      const data = JSON.parse(await $.fs.read(`${dir}/${name}`)) as SessionFile
      if (typeof data.pid !== 'number') data.pid = Number.parseInt(name, 10)
      const file: Seen = { ...data, isDead: hub.hasProc ? await isGone($, data) : false, mtimeMs, size }
      if (file.isDead) hub.dead.set(name, file)
      else hub.dead.delete(name)
      files.push(file)
    } catch {
      // Half-written or foreign; skip it.
    }
  }
  return files
}

/** Whether the file's process is gone, by pid and start time where /proc exists: the file was left by a crash. */
async function isGone($: EngineInterface, f: SessionFile): Promise<boolean> {
  let stat: string
  try {
    stat = await $.fs.read(`/proc/${f.pid}/stat`)
  } catch {
    return true
  }
  const start = parseProcStart(stat)
  return !(f.procStart === undefined || start === undefined || start === String(f.procStart))
}

/** The newest file whose process still runs. Where there is no /proc to tell (macOS), the newest file. */
function liveOf(files: Seen[]): Seen | undefined {
  return [...files].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).find(f => !f.isDead)
}

/** The tallies of a session's subagents' transcripts. */
async function subagentTallies($: EngineInterface, hub: Hub, projectDir: string, sessionId: string): Promise<Tally[]> {
  const dir = `${projectDir}/${sessionId}/subagents`
  const entries = await $.fs.list(dir).catch(() => [])
  const tallies: Tally[] = []
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.jsonl')) continue
    const tally = await follow($, hub, `${dir}/${entry.name}`, false)
    if (tally) tallies.push(tally)
  }
  return tallies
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
    let chunk = bytes
    if (f.isSkipping) {
      // The rest of a line that was too long: nothing of it counts, up to its end.
      const end = bytes.indexOf(0x0a)
      if (end < 0) continue
      f.isSkipping = false
      chunk = bytes.subarray(end + 1)
    }
    // Decode only whole lines: a '\n' never sits inside a UTF-8 sequence, so
    // the bytes after the last one wait for the next chunk.
    const all = new Uint8Array(f.rest.length + chunk.length)
    all.set(f.rest)
    all.set(chunk, f.rest.length)
    const cut = all.lastIndexOf(0x0a)
    f.rest = all.slice(cut + 1)
    if (f.rest.length > MAX_LINE) {
      // Copying a growing line on every chunk adds up to the square of its length.
      f.rest = new Uint8Array(0)
      f.isSkipping = true
    }
    if (cut < 0) continue
    const lines = new TextDecoder().decode(all.subarray(0, cut)).split('\n')
    for (const line of lines) addLine(f.tally, line, isMain)
  }
  return f.tally
}
