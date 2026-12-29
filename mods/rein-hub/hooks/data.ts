// Reads the team from disk through `$.fs`: the rein run record, the live
// session files and the transcripts. Read-only; anything unreadable is skipped.

import type { EngineInterface } from 'claude-code'

import { agentStatePath, MAX_AGENT_STATE_BYTES, parseAgentState, type AgentState } from '../shared/agent-state.js'
import { encodeProjectDir, isStoppedStat, parseProcStart } from '../shared/claude-paths.js'
import { contextDigest, contextText, MAX_CONTEXT_FILE_BYTES, type SessionContext } from '../shared/context-digest.js'
import { MEMBER_NAME, RUN_NAME } from '../shared/hub-status.js'
import { modelChange } from './model-choice'
import { effectiveTuning, probeWithoutHost } from '../shared/member-state.js'
import { programName, programRow } from '../shared/program-row.js'
import { memberCwd, migrateRun, olderRunMessage, sessionAccount, sessionCostKnown, type ReadRun, type TeamRun } from '../shared/run-record.js'
import { parseAutocompact, parseSessionRecord, sessionRecordPath } from '../shared/session-record.js'
import { xdgFolder } from '../shared/xdg-folder.js'
import type { HubModelUse, HubRow, HubSnapshot } from '../types'
import { callsOverOf } from './calls'
import { quotaOf } from './quota'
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

/**
 * Where a run's data lives: the two folders rein resolved and put in the lead's environment (`hubFolders` in
 * `src/team/hub.ts`). Without them, from the environment as rein resolves them where HOME is set: a full `XDG_STATE_HOME`, else
 * `$HOME/.local/state`, and `CLAUDE_CONFIG_DIR`, else `$HOME/.claude`. Windows sets no HOME.
 */
export async function resolvePaths($: EngineInterface): Promise<Paths> {
  const teams = await $.env.get('REIN_HUB_TEAMS_DIR')
  const claude = await $.env.get('REIN_HUB_CLAUDE_DIR')
  const home = (await $.env.get('HOME')) ?? ''
  const stateHome = xdgFolder(await $.env.get('XDG_STATE_HOME')) ?? `${home}/.local/state`
  return { stateDir: teams || `${stateHome}/rein/teams`, claudeDir: claude || (await $.env.get('CLAUDE_CONFIG_DIR')) || `${home}/.claude` }
}

// Shared with rein (src/shared): callers of the hub's data module kept their import.
export { encodeProjectDir }

/** A session file, and whether its process is gone. */
type Seen = SessionFile & { isDead: boolean; isStopped: boolean; mtimeMs?: number; size?: number }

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
  /** Every session id seen or found per session name: /clear gives a session a new one, and the earlier conversation's cost stays. */
  past: Map<string, Set<string>>
  /** The name a transcript starts with (`custom-title`), by path: which session wrote it. Set once read. */
  titles: Map<string, string>
  /** The modified time a short transcript had when it was read and had no name yet: it is read again only when that changes. */
  untitled: Map<string, number>
  /** The last good reading of each live session file, kept while a later one is half written. */
  readings: Map<string, Seen>
  /**
   * The session files already read, by file name. Claude Code never cleans up the ones a crash left, so
   * a file whose process is gone is read once and then kept as it was: a dead process stays dead.
   * A new process with the same pid rewrites the file: its time or size changes and it is read again.
   */
  dead: Map<string, Seen>
  hasProc?: boolean
}

export function newHub(paths: Paths): Hub {
  return { paths, follows: new Map(), known: new Map(), past: new Map(), titles: new Map(), untitled: new Map(), readings: new Map(), dead: new Map() }
}

/** Someone of the team, as the record has them: what a row is made from. */
type Who = {
  name: string
  persona: string
  session: string
  /** The folder it runs in, which names its transcripts' folder. */
  cwd: string
  /** The folder a removed member's worktree was in, where its conversations are still saved. */
  workedIn?: string
  /** Its worktree's branch, when it has one. */
  branch?: string
  isLead: boolean
  gateway?: string
  model?: string
  effort?: string
  removed: boolean
  startedAt: number
  /** The auto-compact the run record holds for the session. */
  autocompact: unknown
}

/** The lead and the members of a run, the removed ones too. */
function peopleOf(run: TeamRun): Who[] {
  const resumedAt = run.resumedAt ? Date.parse(run.resumedAt) : 0
  return [
    {
      name: 'lead',
      persona: run.lead.persona,
      session: run.lead.session,
      cwd: run.cwd,
      isLead: true,
      gateway: run.lead.gateway,
      ...effectiveTuning(run, run.lead),
      removed: false,
      startedAt: Math.max(Date.parse(run.startedAt), resumedAt),
      autocompact: run.lead.autocompact,
    },
    ...run.members.map(m => ({
      name: m.name,
      persona: m.persona,
      session: m.session,
      cwd: memberCwd(run, m),
      workedIn: m.workedIn,
      branch: m.worktree?.branch,
      isLead: false,
      gateway: m.gateway,
      // As rein launches it, so the hub never reads personas.
      ...effectiveTuning(run, m),
      removed: m.removedAt !== undefined,
      startedAt: Math.max(Date.parse(m.revivedAt ?? m.addedAt), resumedAt),
      autocompact: m.autocompact,
    })),
  ]
}

/** `read`, run once for each path it is asked for. */
function once<T>(read: (path: string) => T): (path: string) => T {
  const kept = new Map<string, T>()
  return path => {
    if (!kept.has(path)) kept.set(path, read(path))
    return kept.get(path)!
  }
}

/** What one snapshot reads for its rows: each file and folder once, however many rows share it. */
type Reading = {
  run: TeamRun
  now: number
  selfId: string | undefined
  sessions: Seen[]
  /** A context file's text. */
  textOf: (path: string) => Promise<string | undefined>
  /** What a folder of transcripts holds. */
  listOf: (dir: string) => Promise<{ name: string; mtimeMs?: number }[]>
}

/** The row of a member on another program: it has no session file and no transcript, so its state file is all there is (ADR 0021). */
async function programMemberRow($: EngineInterface, hub: Hub, { run, now }: Reading, w: Who, member: TeamRun['members'][number]): Promise<HubRow> {
  const file = await agentState($, hub, run.run, member.name)
  // Without /proc to ask, only a fresh file is believed, and no process is known to be stopped.
  const asked = file && hub.hasProc === true ? [file.supervisor, ...(file.server ? [file.server] : [])] : []
  const found = new Map(await Promise.all(asked.map(async one => [one.pid, await processOf($, { pid: one.pid, procStart: one.start })] as const)))
  const { costLeftOut, ...figures } = programRow({
    run: run.run,
    member,
    file,
    probe: probeWithoutHost({ stopped: run.stoppedAt !== null, startedAt: w.startedAt, now }),
    startedAt: w.startedAt,
    now,
    isAlive: one => (found.get(one.pid) ?? 'gone') !== 'gone',
    isStopped: one => found.get(one.pid) === 'stopped',
  })
  const { account, stuckPid: _, ...shown } = figures
  return {
    name: w.name,
    persona: w.persona,
    session: w.session,
    isLead: false,
    isSelf: false,
    program: programName(member.program),
    profile: account,
    ...(w.branch ? { branch: w.branch } : {}),
    ...(costLeftOut ? { costUnknown: true as const } : {}),
    ...shown,
  }
}

/** Adds to `ids` the conversations written under the session's name since the run began, and answers the newest one's id. */
async function addWritten($: EngineInterface, hub: Hub, { run, listOf }: Reading, session: string, dirs: string[], ids: Set<string>): Promise<string | undefined> {
  const startedAt = Date.parse(run.startedAt)
  let newest: { id: string; at: number } | undefined
  for (const dir of dirs) {
    for (const { name, mtimeMs } of await listOf(dir)) {
      if (!name.endsWith('.jsonl') || (mtimeMs ?? 0) < startedAt) continue
      if ((await titleOf($, hub, `${dir}/${name}`, mtimeMs ?? 0)) !== session) continue
      const id = name.slice(0, -'.jsonl'.length)
      ids.add(id)
      if (!newest || (mtimeMs ?? 0) > newest.at) newest = { id, at: mtimeMs ?? 0 }
    }
  }
  return newest?.id
}

/**
 * The conversation a session is in and every one it had, kept in `hub`: those seen while the hub ran (a /clear starts a
 * new one) and those written under its name since the run began, which a fresh hub finds too.
 */
async function conversationsOf(
  $: EngineInterface,
  hub: Hub,
  reading: Reading,
  w: Who,
  { dirs, mine, live }: { dirs: string[]; mine: Seen[]; live: Seen | undefined },
): Promise<{ sessionId: string | undefined; ids: Set<string> }> {
  const { selfId, sessions } = reading
  // The newest file of that name, live or left behind, names the transcript.
  const newest = live ?? [...mine].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]
  if (newest?.sessionId) hub.known.set(w.session, newest.sessionId)
  // The hub runs in the lead: when no session file carries this
  // session's id (renamed, not written yet, unreadable), the lead's
  // row is still this session, alive, and not "exited".
  if (w.isLead && !live && selfId && !sessions.some(f => f.sessionId === selfId)) {
    hub.known.set(w.session, selfId)
  }
  const ids = hub.past.get(w.session) ?? new Set<string>()
  hub.past.set(w.session, ids)
  if (hub.known.has(w.session)) ids.add(hub.known.get(w.session)!)
  const newestId = await addWritten($, hub, reading, w.session, dirs, ids)
  // No session file and nothing seen before: the newest conversation found is the member's last.
  if (!hub.known.has(w.session) && newestId !== undefined) hub.known.set(w.session, newestId)
  return { sessionId: hub.known.get(w.session), ids }
}

/** The transcript of the current conversation, from the first folder that has it, and those of the earlier ones. */
async function transcriptsOf(
  $: EngineInterface,
  hub: Hub,
  dirs: string[],
  sessionId: string | undefined,
  ids: Set<string>,
): Promise<{ tally: Tally | undefined; projectDir: string; earlier: Tally[] }> {
  let projectDir = dirs[0]!
  let tally: Tally | undefined
  for (const dir of dirs) {
    tally = sessionId ? await follow($, hub, `${dir}/${sessionId}.jsonl`, true) : undefined
    if (tally) {
      projectDir = dir
      break
    }
  }
  // The earlier conversations count for cost and tokens by model; the row's other figures are the current one's.
  const earlier: Tally[] = []
  for (const id of ids) {
    for (const dir of dirs) {
      if (id === sessionId && dir === projectDir) continue
      const before = await follow($, hub, `${dir}/${id}.jsonl`, true)
      if (before) earlier.push(before, ...(await subagentTallies($, hub, dir, id)))
    }
  }
  return { tally, projectDir, earlier }
}

/** What the session's record adds to its row: when it compacts, and whether the context it started with has changed. */
async function addRecorded($: EngineInterface, hub: Hub, { run, textOf }: Reading, w: Who, row: HubRow): Promise<void> {
  // The session's own file first (rein 0.15+), else the run record's fields.
  const record = await sessionRecord($, hub, run.run, w.session)
  const autocompact = parseAutocompact(record?.autocompact ?? w.autocompact)
  row.compact = compactOf(autocompact).mode
  if (typeof autocompact === 'number') row.compactAt = autocompact
  // Only a session that is up: one that is down takes the current files when it comes back.
  // The lead's runs this hub, whatever its session file says.
  const isUp = w.isLead || !['removed', 'stopped', 'exited'].includes(row.state)
  if (isUp && record?.context && (await isOutOfDate(record.context, textOf))) row.isContextOutOfDate = true
}

/** The cost of every conversation the session had, also when the current one has no transcript yet (right after a /clear). */
function addCost(row: HubRow, run: TeamRun, gateway: string | undefined, costed: Tally[]): void {
  // A profile of an OpenAI gateway: the price table does not know its models, so no dollar of it is shown or summed (ADR 0019, section 9).
  const unmeasured = !sessionCostKnown(run, gateway)
  for (const t of costed) t.costUnknown = unmeasured
  if (unmeasured) row.costUnknown = true
  else if (costed.length) {
    row.costUsd = costed.reduce((sum, t) => sum + tallyCost(t), 0)
    if (costed.some(t => t.hasUnknownPrice)) row.hasUnknownPrice = true
  }
}

/** The figures of the current conversation. */
function addFigures(row: HubRow, tally: Tally): void {
  row.contextTokens = tally.contextTokens
  row.model = tally.model ?? row.model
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

/** Marks a row that answers with another model than the one rein started it with. */
function addModelChange(row: HubRow, run: TeamRun, w: Who, tally: Tally, earlier: readonly Tally[]): void {
  const started = { chosen: w.model, isRenamed: (w.gateway ?? run.options.gateway) !== undefined, startedAt: w.startedAt }
  const change = modelChange(started, tally, earlier)
  if (change) row.otherModel = change
}

/** The row of a session of Claude Code, and every transcript it wrote, its subagents' too. */
async function claudeRow($: EngineInterface, hub: Hub, reading: Reading, w: Who): Promise<{ row: HubRow; tallies: Tally[] }> {
  const { run, now, selfId, sessions } = reading
  const mine = sessions.filter(s => s.name === w.session)
  const live = liveOf(mine)
  // Claude Code saves a conversation under the folder the session ran in: a member's own, and the
  // one a removed member's worktree was in.
  const dirs = [...new Set([w.cwd, w.workedIn].filter((cwd): cwd is string => cwd !== undefined))].map(
    cwd => `${hub.paths.claudeDir}/projects/${encodeProjectDir(cwd)}`,
  )
  const { sessionId, ids } = await conversationsOf($, hub, reading, w, { dirs, mine, live })
  const { tally, projectDir, earlier } = await transcriptsOf($, hub, dirs, sessionId, ids)
  const profile = sessionAccount(run, w.gateway)
  const row: HubRow = {
    name: w.name,
    persona: w.persona,
    session: w.session,
    isLead: w.isLead,
    isSelf: sessionId !== undefined && sessionId === selfId,
    // This session's own file carries the lead's name. Two sessions open as the lead are each it; a member never is.
    ...(w.isLead && selfId !== undefined && mine.some(s => s.sessionId === selfId) ? { isLeadHere: true as const } : {}),
    state: stateOf({
      removed: w.removed,
      stopped: run.stoppedAt !== null,
      liveStatus: live && (live.isStopped ? 'stuck' : (live.status ?? 'unknown')),
      startedAt: w.startedAt,
      now,
    }),
    // Since when it is stopped is not known: the file's time is of what it did before.
    stateSince: live?.isStopped ? undefined : live?.statusUpdatedAt,
    model: tally?.model ?? w.model,
    effort: w.effort,
    ...(w.branch ? { branch: w.branch } : {}),
    ...(profile ? { profile } : {}),
  }
  await addRecorded($, hub, reading, w, row)
  if (live && row.state === 'unknown') row.rawStatus = live.status
  row.contextLimit = modelWindow(row.model)
  const subagents = tally ? await subagentTallies($, hub, projectDir, sessionId!) : []
  const tallies = [...(tally ? [tally] : []), ...earlier, ...subagents]
  addCost(row, run, w.gateway, tallies)
  if (tally) {
    addFigures(row, tally)
    addModelChange(row, run, w, tally, earlier)
  }
  return { row, tallies }
}

export async function takeSnapshot(
  $: EngineInterface,
  hub: Hub,
  runId: string,
  selfId: string | undefined,
): Promise<HubSnapshot> {
  const now = await $.clock.now()
  let run: ReadRun
  try {
    run = migrateRun(JSON.parse(await $.fs.read(`${hub.paths.stateDir}/${runId}.json`)))
  } catch (err) {
    return { run: runId, team: '', rows: [], models: [], at: now, error: String((err as Error).message ?? err) }
  }
  // An older record names no session to show (ADR 0008).
  if (run.older) return { run: runId, team: '', rows: [], models: [], at: now, error: olderRunMessage(run.run, run.schemaVersion) }
  const reading: Reading = {
    run,
    now,
    selfId,
    sessions: await sessionFiles($, hub),
    // Members share most context files and folders of transcripts.
    textOf: once(path => readContextText($, path)),
    listOf: once(dir => $.fs.list(dir).catch(() => [])),
  }

  const rows: HubRow[] = []
  // Every transcript the team wrote, a removed member's and the subagents' too: the totals per model.
  const tallies: Tally[] = []
  for (const w of peopleOf(run)) {
    const other = run.members.find(m => m.name === w.name && m.program !== undefined)
    if (other) {
      rows.push(await programMemberRow($, hub, reading, w, other))
      continue
    }
    const claude = await claudeRow($, hub, reading, w)
    rows.push(claude.row)
    tallies.push(...claude.tallies)
  }

  return {
    run: run.run,
    autocompact: parseAutocompact(run.options.autocompact),
    team: run.team,
    lang: run.options.lang,
    ...(sessionAccount(run, run.options.gateway) ? { profile: sessionAccount(run, run.options.gateway) } : {}),
    max: run.options.dynamic?.max,
    stoppedAt: run.stoppedAt ?? undefined,
    quota: quotaOf(run),
    ...(callsOverOf(run).length > 0 ? { callsOver: callsOverOf(run) } : {}),
    rows,
    models: [...tallyModels(tallies), ...programModels(rows)],
    at: now,
  }
}

/** A member's state file, if it has one that reads as one. The member can write it: a link or a huge file is not read. */
async function agentState($: EngineInterface, hub: Hub, run: string, member: string): Promise<AgentState | undefined> {
  // The names become parts of a path.
  if (!RUN_NAME.test(run) || !MEMBER_NAME.test(member)) return undefined
  const path = agentStatePath(hub.paths.stateDir, run, member)
  try {
    const folder = await $.fs.stat(path.slice(0, path.lastIndexOf('/')))
    if (folder.kind !== 'dir' || folder.isLink) return undefined
    const { kind, isLink, size } = await $.fs.stat(path)
    if (kind !== 'file' || isLink || size > MAX_AGENT_STATE_BYTES) return undefined
    return parseAgentState(JSON.parse(await $.fs.read(path)))
  } catch {
    return undefined
  }
}

/** A line of the totals for each other program, from what its members' rows say: its cost is its own, not the price table's. */
function programModels(rows: readonly HubRow[]): HubModelUse[] {
  const lines = new Map<string, HubModelUse>()
  for (const row of rows) {
    if (!row.program || (row.costUsd === undefined && !row.outTokens && !row.costUnknown)) continue
    let line = lines.get(row.program)
    if (!line) {
      line = { model: row.program, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, usd: 0, isProgram: true }
      lines.set(row.program, line)
    }
    line.output += row.outTokens ?? 0
    line.usd += row.costUsd ?? 0
    if (row.costUnknown) line.costUnknown = true
  }
  // Without one measured figure there is no cost to say, not even zero.
  for (const line of lines.values()) if (!rows.some(r => r.program === line.model && r.costUsd !== undefined)) line.costUnknown = true
  return [...lines.values()]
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

/** One session file, as kept while its process is known to be gone, else read again; the last good reading while it is half written. */
async function sessionFile($: EngineInterface, hub: Hub, dir: string, { name, mtimeMs, size }: { name: string; mtimeMs?: number; size?: number }): Promise<Seen | undefined> {
  const known = hub.dead.get(name)
  if (known && known.mtimeMs === mtimeMs && known.size === size) return known
  try {
    const data = JSON.parse(await $.fs.read(`${dir}/${name}`)) as SessionFile
    if (typeof data.pid !== 'number') data.pid = Number.parseInt(name, 10)
    const file: Seen = { ...data, ...(await seenOf($, hub, data)), mtimeMs, size }
    if (file.isDead) hub.dead.set(name, file)
    else hub.dead.delete(name)
    hub.readings.set(name, file)
    return file
  } catch {
    // Half-written or foreign. The last good reading stands in for it, unless its process is gone by now.
    const last = hub.readings.get(name)
    return last ? { ...last, ...(await seenOf($, hub, last)) } : undefined
  }
}

/**
 * The session files, each read again unless its process is known to be gone. A live one changes (status,
 * update time), so it is read every refresh; a dead one is read once. Entries of files that vanished go.
 */
async function sessionFiles($: EngineInterface, hub: Hub): Promise<Seen[]> {
  const dir = `${hub.paths.claudeDir}/sessions`
  const entries = await $.fs.list(dir).catch(() => [])
  hub.hasProc ??= await $.fs.exists('/proc/self/stat').catch(() => false)
  const names = new Set(entries.map(entry => entry.name))
  for (const name of hub.dead.keys()) if (!names.has(name)) hub.dead.delete(name)
  for (const name of hub.readings.keys()) if (!names.has(name)) hub.readings.delete(name)
  const files: Seen[] = []
  for (const entry of entries) {
    if (!entry.name.endsWith('.json')) continue
    const file = await sessionFile($, hub, dir, entry)
    if (file) files.push(file)
  }
  return files
}

/** What `/proc` says of a process: gone (by pid and start time: its file was left by a crash), stopped by a signal, or running. */
async function processOf($: EngineInterface, f: SessionFile): Promise<'gone' | 'stopped' | 'running'> {
  let stat: string
  try {
    stat = await $.fs.read(`/proc/${f.pid}/stat`)
  } catch {
    return 'gone'
  }
  const start = parseProcStart(stat)
  if (f.procStart !== undefined && start !== undefined && start !== String(f.procStart)) return 'gone'
  return isStoppedStat(stat) ? 'stopped' : 'running'
}

/** A session file's process, where /proc exists to tell; else every file counts as of a running one. */
async function seenOf($: EngineInterface, hub: Hub, f: SessionFile): Promise<{ isDead: boolean; isStopped: boolean }> {
  const found = hub.hasProc ? await processOf($, f) : 'running'
  return { isDead: found === 'gone', isStopped: found === 'stopped' }
}

/** The newest file whose process runs, a stopped one only when none does. Where there is no /proc to tell (macOS), the newest file. */
function liveOf(files: Seen[]): Seen | undefined {
  const open = [...files].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).filter(f => !f.isDead)
  return open.find(f => !f.isStopped) ?? open[0]
}

/** How much of a transcript's start is read to find its name. */
const TITLE_BYTES = 16 * 1024

/**
 * The session name a transcript starts with (its `custom-title` line), or `undefined` when it has none
 * yet. It is read once and kept; a short file with no name may still get one, so it is read again when
 * its modified time changes.
 */
async function titleOf($: EngineInterface, hub: Hub, path: string, mtimeMs: number): Promise<string | undefined> {
  const known = hub.titles.get(path)
  if (known !== undefined) return known || undefined
  if (hub.untitled.get(path) === mtimeMs) return undefined
  let head: Uint8Array
  try {
    const { base64 } = (await $.fs.read(path, { as: 'bytes', offset: 0, length: TITLE_BYTES })) as { base64: string }
    head = fromBase64(base64)
  } catch {
    return undefined
  }
  for (const line of new TextDecoder().decode(head).split('\n')) {
    if (!line.includes('"custom-title"')) continue
    try {
      const parsed = JSON.parse(line) as { type?: string; customTitle?: unknown }
      if (parsed.type === 'custom-title' && typeof parsed.customTitle === 'string') {
        hub.titles.set(path, parsed.customTitle)
        return parsed.customTitle
      }
    } catch {
      // A line cut at the end of what was read.
    }
  }
  // Names come first in a transcript: past this much there is none, and the file is not read again.
  if (head.length >= TITLE_BYTES) hub.titles.set(path, '')
  else hub.untitled.set(path, mtimeMs)
  return undefined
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

/** Folds into the tally the whole lines that `bytes`, the next of the file, completes. */
function foldChunk(f: Follow, bytes: Uint8Array, isMain: boolean): void {
  let chunk = bytes
  if (f.isSkipping) {
    // The rest of a line that was too long: nothing of it counts, up to its end.
    const end = bytes.indexOf(0x0a)
    if (end < 0) return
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
  if (cut < 0) return
  const lines = new TextDecoder().decode(all.subarray(0, cut)).split('\n')
  for (const line of lines) addLine(f.tally, line, isMain)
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
    let base64: string
    try {
      ;({ base64 } = (await $.fs.read(path, { as: 'bytes', offset: f.offset, length })) as { base64: string })
    } catch {
      // This conversation alone keeps what was read of it, and is read from there the next time. One never read has no numbers.
      return f.offset > 0 ? f.tally : undefined
    }
    const bytes = fromBase64(base64)
    if (bytes.length === 0) break
    f.offset += bytes.length
    foldChunk(f, bytes, isMain)
  }
  return f.tally
}
