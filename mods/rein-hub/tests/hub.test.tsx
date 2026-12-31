import { expect, mock, test, type TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { addLine, compactGap, costOf, emptyTally, estimateCompactAt, fmtK, modelWindow, parseAutocompact, parseProcStart, stateOf, tallyCost, tallyModels, totalCostText } from '../hooks/format'
import { callsLine, callsOverOf } from '../hooks/calls'
import { quotaLine, quotaOf } from '../hooks/quota'
import { wordsFor } from '../hooks/words'
import { bandRows, fitBand, modelLines, modelTable, orderRows, table } from '../hooks/table'
import { contextDigest } from '../shared/context-digest.js'
import type { HubRow } from '../types'
import { slashed } from './slashed'

// ------------------------------------------------------------------ fixtures

const W = wordsFor('en')
const PT = wordsFor('pt-BR')
const NOW = Date.parse('2026-12-10T19:00:00.000Z')
const HOME = '/home/u'
const CWD = '/work/rein'
const PROJECT = `${HOME}/.claude/projects/-work-rein`
const STATE = `${HOME}/.local/state/rein/teams`

const RUN = {
  schemaVersion: 7,
  run: 'rein-forge-01',
  team: 'forge',
  cwd: CWD,
  startedAt: '2026-12-10T13:00:00.000Z',
  lead: { persona: 'lead', session: 'rein-forge-01-lead-01' },
  members: [
    { name: 'developer-01', persona: 'developer', session: 'rein-forge-01-developer-01', host: { kind: 'tmux', id: 't1' }, addedAt: '2026-12-10T13:00:00.000Z', autocompact: '256000' },
    { name: 'sdd-01', persona: 'sdd', session: 'rein-forge-01-sdd-01', host: { kind: 'tmux', id: 't2' }, addedAt: '2026-12-10T13:00:00.000Z' },
    { name: 'qa-01', persona: 'qa', session: 'rein-forge-01-qa-01', host: { kind: 'tmux', id: 't3' }, addedAt: '2026-12-10T13:00:00.000Z', removedAt: '2026-12-10T14:00:00.000Z' },
  ],
  options: { lang: 'en', permission: 'yolo', model: 'opus', effort: 'medium', dynamic: { max: 6 } },
  stoppedAt: null,
}

const session = (pid: number, name: string, sessionId: string, status: string, procStart: string) =>
  JSON.stringify({ pid, sessionId, cwd: CWD, name, status, procStart, updatedAt: NOW - 12_000, statusUpdatedAt: NOW - 12_000 })

const assistant = (id: string, model: string, usage: object, content: object[], at: string, isSidechain = false) =>
  JSON.stringify({ type: 'assistant', isSidechain, timestamp: at, message: { id, model, usage, content } })

const DEV_USAGE_A = { input_tokens: 10, output_tokens: 1000, cache_read_input_tokens: 100_000, cache_creation_input_tokens: 2000, cache_creation: { ephemeral_1h_input_tokens: 2000, ephemeral_5m_input_tokens: 0 } }
const DEV_USAGE_B = { input_tokens: 5, output_tokens: 500, cache_read_input_tokens: 102_000, cache_creation_input_tokens: 1000, cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 1000 } }

const DEV_TRANSCRIPT = [
  JSON.stringify({ type: 'custom-title', customTitle: 'rein-forge-01-developer-01' }),
  // One response spans two lines with the same id and usage: counted once.
  assistant('msg_a', 'claude-opus-5-5', DEV_USAGE_A, [{ type: 'thinking' }], '2026-12-10T18:58:00.000Z'),
  assistant('msg_a', 'claude-opus-5-5', DEV_USAGE_A, [{ type: 'tool_use', name: 'Bash' }], '2026-12-10T18:58:00.000Z'),
  JSON.stringify({ type: 'user', message: { role: 'user', content: 'ação ✓' } }),
  assistant('msg_b', 'claude-opus-5-5', DEV_USAGE_B, [{ type: 'text' }], '2026-12-10T18:58:30.000Z'),
  JSON.stringify({ type: 'system', subtype: 'turn_duration', durationMs: 65_000, timestamp: '2026-12-10T18:58:31.000Z' }),
  '',
].join('\n')

const DEV_SUBAGENT = assistant('msg_s', 'claude-sonnet-5-5', { input_tokens: 1000, output_tokens: 1000 }, [{ type: 'text' }], '2026-12-10T18:57:00.000Z', true) + '\n'

// developer: 0.05604 + 0.03542 + subagent 0.012 = 0.10346; context 5 + 102000 + 1000.
const DEV_COST = 0.10346

const FILES: Record<string, string> = {
  [`${STATE}/rein-forge-01.json`]: JSON.stringify(RUN),
  [`${HOME}/.claude/sessions/111.json`]: session(111, 'rein-forge-01-developer-01', 'dev-id', 'busy', '600'),
  // Left behind by a crash: pid 222 is gone.
  [`${HOME}/.claude/sessions/222.json`]: session(222, 'rein-forge-01-sdd-01', 'sdd-id', 'idle', '700'),
  [`${PROJECT}/dev-id.jsonl`]: DEV_TRANSCRIPT,
  [`${PROJECT}/dev-id/subagents/agent-1.jsonl`]: DEV_SUBAGENT,
  '/proc/self/stat': '1 (claude) S 0',
  '/proc/111/stat': `111 (claude) S ${'0 '.repeat(18)}600 0`,
}

const enc = new TextEncoder()
/**
 * The bytes of a file's text, for the text asked last: the fake disk is asked for the same file again and again (every
 * read, stat and listing), and a test with a 40 MiB line would otherwise encode all of it each time.
 */
let measured: { text: string; bytes: Uint8Array } | undefined
function measure(text: string) {
  if (measured?.text !== text) measured = { text, bytes: enc.encode(text) }
  return measured
}
/** A file written again shows a new time, as on disk: each text has its own, the same whenever it is asked. */
const written = new Map<string, number>()
function writtenAt(text: string): number {
  if (!written.has(text)) written.set(text, NOW + written.size + 1)
  return written.get(text)!
}
/** How many directory listings the hub made: one round per collection. */
let listings = 0
/** The paths the hub read through `fs.read`, in order. */
const reads: string[] = []
const toBase64 = (bytes: Uint8Array): string => (bytes as unknown as { toBase64(): string }).toBase64()

/** The paths the fake disk knows of and will not let be read. */
const UNREADABLE = new Set<string>()

/** Answers `$.fs` from FILES, and the session's own nouns, beneath the plugin. */
type World = {
  threshold?: number | null
  rateLimits?: { kind: string; percentUsed: number; resetsAt?: string }[]
  opens?: object[]
  told?: (string | undefined)[]
  /** Commands the engine refuses to register, as one the person has. */
  taken?: string[]
  toasts?: string[]
  registered?: { name: string }[]
  /** What tmux answers each call; `undefined` is a failure. Each call is recorded in `ran`. */
  tmux?: (args: readonly string[]) => string | undefined
  ran?: string[][]
  wrote?: { path: string; data: string; ifVersion?: number; isRemoval?: true }[]
}

/** The paths the fake disk reports as symbolic links, with the kind of what each leads to. */
const LINKS = new Map<string, 'file' | 'other'>()

function world(on: On, env: Record<string, string>, opts: World = {}) {
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, env)
  mock.store(on)
  const missing = (path: string) => new Error(`${path} failed: ENOENT`)
  on('fs.read', (_, e) => {
    const path = slashed(e.path)
    reads.push(path)
    const text = FILES[path]
    if (text === undefined) throw missing(path)
    if (UNREADABLE.has(path)) throw new Error(`${path} failed: EACCES`)
    if (e.as !== 'bytes') return { value: text }
    const bytes = measure(text).bytes
    const from = e.offset ?? 0
    return { value: { base64: toBase64(bytes.subarray(from, from + (e.length ?? bytes.length))) } }
  })
  on('fs.stat', (_, e) => {
    const path = slashed(e.path)
    const text = FILES[path]
    // A folder is there while some file is under it.
    if (text === undefined && Object.keys(FILES).some(p => p.startsWith(`${path}/`))) return { value: { kind: 'dir', size: 0, mtimeMs: NOW, isLink: LINKS.has(path), version: 1 } }
    if (text === undefined) throw missing(path)
    // As the engine answers for a link: the kind and size of what it leads to; `other` when to nothing.
    return { value: { kind: LINKS.get(path) ?? 'file', size: measure(text).bytes.length, mtimeMs: NOW, isLink: LINKS.has(path), version: 1 } }
  })
  on('fs.exists', (_, e) => ({ value: FILES[slashed(e.path)] !== undefined }))
  on('fs.list', (_, e) => {
    const path = slashed(e.path)
    listings += 1
    const prefix = `${path}/`
    const names = Object.keys(FILES)
      .filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
      .map(p => p.slice(prefix.length))
    if (names.length === 0) throw missing(path)
    return {
      value: names.map(name => {
        const text = FILES[`${prefix}${name}`]!
        return { name, kind: 'file', size: measure(text).bytes.length, mtimeMs: writtenAt(text), isLink: false }
      }),
    }
  })
  on('session.id', () => ({ value: 'coord-id' }))
  // The engine's own figures for this session (the lead): auto-compact at 367k, as `auto` settles it, unless the test sets one (null: off).
  const threshold = opts.threshold === undefined ? 367_000 : (opts.threshold ?? undefined)
  on('session.usage', (_, e) => ({
    value: {
      context: {
        tokens: 50_000,
        window: 1_000_000,
        // Only the fields the hub reads; the rest of the breakdown is the engine's business.
        ...(e?.breakdown ? { breakdown: { isAutoCompactEnabled: threshold !== undefined, autoCompactThreshold: threshold } as never } : {}),
      },
      cost: { usd: 1.5 },
      rateLimits: opts.rateLimits ?? [],
      startedAt: NOW - 60_000,
    },
  }))
  on('command.register', (_, e) => {
    if (opts.taken?.includes(e.name)) throw new Error(`/${e.name} is taken`)
    opts.told?.push(e.description)
    opts.registered?.push(e)
    return { value: { command: 'team' } }
  })
  on('ui.toast', (_, e) => {
    opts.toasts?.push(e.text)
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    opts.ran?.push([...e.argv, `cwd=${e.init?.cwd}`])
    const stdout = opts.tmux?.(e.argv.slice(1))
    return { value: { exitCode: stdout === undefined ? 1 : 0, stdout: stdout ?? '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // The hub draws above the prompt and opens no pane, which the engine would frame: a test reads `opens`.
  on('ui.open', (_, e) => {
    opts.opens?.push(e)
    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // Only for a test that asks: others answer `fs.write` themselves.
  const { wrote } = opts
  if (wrote) {
    on('fs.remove', (_, e) => {
      wrote.push({ path: slashed(e.path), data: '', isRemoval: true })
      return { value: { isDeleted: true, version: 0 } }
    })
    on('fs.write', (_, e) => {
      wrote.push({ path: slashed(e.path), data: e.text, ifVersion: e.ifVersion })
      return { value: { isSet: true, version: 1 } }
    })
  }
  return clock
}

const TEAM_ENV = { HOME, REIN_TEAM_RUN: 'rein-forge-01' }

/** The table above the prompt, on a terminal roomy enough for it to open by itself. */
const TABLE = {
  plugin: 'rein-hub',
  component: 'AbovePrompt',
  props: { isWorking: false, hasSurvey: false, isCollapsed: false, maxRows: 40, bodyColumns: 70, scroll: { offset: 0, bodyRows: 40 }, view: {} },
  viewport: { columns: 150, rows: 80 },
} as const

const BAND = {
  plugin: 'rein-hub',
  component: 'AbovePrompt',
  props: { isWorking: false, hasSurvey: false, isCollapsed: false, maxRows: 3, bodyColumns: 120, scroll: { offset: 0, bodyRows: 3 }, view: {} },
} as const

async function texts(ui: { find: (q: object) => Promise<{ text?: string } | undefined> }, patterns: RegExp[]) {
  return Promise.all(patterns.map(async text => (await ui.find({ type: 'Text', text }))?.text))
}

// ------------------------------------------------------------------ the table and the one line

const WIDE = { ...TABLE, props: { ...TABLE.props, bodyColumns: 140 } }

test('the hub is a table: one line per member, columns aligned', async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...WIDE, surface })
    const [top, head, coord, dev, sdd, qa] = await texts(ui, [/^team forge/, /^ +member/, /^○ +lead/, /developer-01/, /sdd-01/, /qa-01/])
    expect(top).toBe(`team forge · rein-forge-01  │  2/6 active · 1 removed · 1 up · total $${(DEV_COST + 1.5).toFixed(2)} est.`)
    expect(head).toBe('   member        persona    state     ctx              tokens  compact                  model     effort   cost  turns  tools  last')
    // ctx is how full each is of where it compacts; tokens keeps the model's window.
    // The lead's threshold is the engine's own (367k); the developer's the registry's 256000, approximate.
    expect(coord).toBe('○  lead          lead       idle  1m  ━────  14%   50.0k/1.0M  on · @367k ·  317k left  opus      medium  $1.50      —      —  —')
    expect(dev).toBe(`●  developer-01  developer  busy 12s  ━━───  40%  103.0k/1.0M  on · @256k · ~153k left  opus-5-5  medium  $${DEV_COST.toFixed(2)}      1      1  Bash 2m ago`)
    // No figure in the registry: Claude Code's own auto-compact, which only that session knows.
    expect(sdd).toBe('✕  sdd-01        sdd        exited    —                     —  auto                     opus      medium      —      —      —  —')
    // Removed: no line (rein team status lists it), only the count in the header.
    expect(qa).toBeUndefined()
    await ui.unmount()
  }
})

// Tools of different lengths, used 5s, 2m and 2h06m ago: the lead, the developer and the sdd.
const TOOL_FILES = {
  [`${PROJECT}/coord-id.jsonl`]: `${assistant('msg_c', 'claude-opus-5-5', { input_tokens: 10, output_tokens: 10 }, [{ type: 'tool_use', name: 'SendMessage' }], '2026-12-10T18:59:55.000Z')}\n`,
  [`${PROJECT}/sdd-id.jsonl`]: `${assistant('msg_r', 'claude-opus-5-5', { input_tokens: 10, output_tokens: 10 }, [{ type: 'tool_use', name: 'Read' }], '2026-12-10T16:54:00.000Z')}\n`,
}

test("last: the tool padded to the widest, its age right-aligned in a subcolumn, and only the tool cut when narrow", async ($, on) => {
  await withFiles(TOOL_FILES, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const rows = async (cols: number) => {
      const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: cols }, surface: 'terminal' })
      const lines = (await texts(ui, [/^○ +lead/, /developer-01/, /sdd-01/])) as string[]
      await ui.unmount()
      return lines
    }
    const wide = await rows(147)
    expect(wide.map(l => l.slice(-21))).toEqual(['SendMessage    5s ago', 'Bash           2m ago', 'Read        2h06m ago'])
    // Every age ends on the same column, and its subcolumn starts on the same one: the lines end together.
    expect(new Set(wide.map(l => [...l].length)).size).toBe(1)
    // Short of room, the tool gives way ("Send…", then "Se…") before the column goes; the age never does.
    expect((await rows(135)).map(l => l.slice(-15))).toEqual(['Send…    5s ago', 'Bash     2m ago', 'Read  2h06m ago'])
    const narrow = await rows(133)
    expect(narrow.map(l => l.slice(-13))).toEqual(['Se…    5s ago', 'Ba…    2m ago', 'Re… 2h06m ago'])
    expect(new Set(narrow.map(l => [...l].length)).size).toBe(1)
    expect(Math.max(...narrow.map(l => [...l].length))).toBeLessThanOrEqual(133)
    // Narrower still, the whole column goes, before effort and persona.
    const narrower = await rows(131)
    expect(narrower[0]).toMatch(/medium  \$1\.50 +0$/)
    expect(Math.max(...narrower.map(l => [...l].length))).toBeLessThanOrEqual(131)
  })
})

test('a tool without a time lines up with the others, and is cut as they are', () => {
  const now = Date.parse('2026-12-10T19:00:00.000Z')
  const row = (name: string, lastTool: string, lastToolAt?: number): HubRow => ({
    name,
    persona: 'developer',
    session: name,
    isLead: false,
    isSelf: false,
    state: 'exited',
    lastTool,
    lastToolAt,
  })
  const rows = [row('a-01', 'SendMessage', now - 5_000), row('b-01', 'WebFetch'), row('c-01', 'Read', now - 7_560_000)]
  const text = (width: number) => table(rows, now, width, W).lines.map(l => l.map(s => s.text).join(''))
  const wide = text(200)
  // The timeless tool starts where the others do; its empty age leaves no trailing blanks.
  const at = wide[0]!.indexOf('SendMessage')
  expect(wide.map(l => l.slice(at))).toEqual(['SendMessage    5s ago', 'WebFetch', 'Read        2h06m ago'])
  // Short of room it is cut as far as the others: the widest table that cuts SendMessage to "Se…".
  let width = [...wide[0]!].length
  while (width > 40 && !text(width)[0]!.includes('Se…')) width--
  const tight = text(width)
  const cut = tight[0]!.indexOf('Se…')
  expect(cut).toBeGreaterThan(0)
  expect(tight.map(l => l.slice(cut))).toEqual(['Se…    5s ago', 'We…', 'Re… 2h06m ago'])
  expect(Math.max(...tight.map(l => [...l].length))).toBeLessThanOrEqual(width)
})

test('rows go by state, the latest change first in each, the lead always on top', () => {
  const now = Date.parse('2026-12-10T19:00:00.000Z')
  const min = 60_000
  const row = (name: string, state: HubRow['state'], ago?: number, isLead = false): HubRow => ({
    name,
    persona: name.replace(/-\d+$/, ''),
    session: name,
    isLead,
    isSelf: isLead,
    state,
    stateSince: ago === undefined ? undefined : now - ago,
  })
  // In the team's order, as the run record lists them.
  const team = [
    row('lead', 'idle', 3 * min, true),
    row('architect-01', 'idle', 65 * min),
    row('developer-01', 'busy', 5 * min),
    row('reviewer-01', 'exited'),
    row('tech-writer-01', 'idle', 13 * min),
    row('developer-02', 'busy', 1 * min),
    row('qa-01', 'unknown', 2 * min),
    row('developer-03', 'starting'),
    row('refactorer-01', 'idle', 13 * min),
    row('sdd-01', 'stopped'),
    row('ux-01', 'idle'),
  ]
  const names = (rows: readonly HubRow[]) => rows.map(r => r.name)
  expect(names(orderRows(team))).toEqual([
    'lead',
    // Busy, the one that just started first.
    'developer-02',
    'developer-01',
    'developer-03',
    // Idle, latest first; a tie keeps the team's order; an unknown start goes last.
    'tech-writer-01',
    'refactorer-01',
    'architect-01',
    'ux-01',
    'reviewer-01',
    'sdd-01',
    'qa-01',
  ])
  // Steady: ordering again (the next refresh, every row older, none changed) gives the same order.
  expect(names(orderRows(team))).toEqual(names(orderRows(orderRows(team))))
  // A row moves only when its own state does: architect-01 starts working and goes on top.
  const moved = team.map(r => (r.name === 'architect-01' ? { ...r, state: 'busy' as const, stateSince: now } : r))
  expect(names(orderRows(moved)).slice(0, 4)).toEqual(['lead', 'architect-01', 'developer-02', 'developer-01'])
})

test('the table draws the team in that order', async ($, on) => {
  // Two of the six extras are up: architect-01 idle, developer-03 busy.
  const up = {
    [`${HOME}/.claude/sessions/333.json`]: session(333, 'rein-forge-01-extra-0', 'arch-id', 'idle', '800'),
    '/proc/333/stat': `333 (claude) S ${'0 '.repeat(18)}800 0`,
    [`${HOME}/.claude/sessions/444.json`]: session(444, 'rein-forge-01-extra-4', 'dev3-id', 'busy', '900'),
    '/proc/444/stat': `444 (claude) S ${'0 '.repeat(18)}900 0`,
  }
  await withFiles({ ...BIG_FILES, ...up }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const { lines } = await tableLines(ui)
    await ui.unmount()
    const members = lines.filter(l => /^[○●✕◌?] /.test(l)).map(l => l.split(/ +/)[1])
    // The lead; the busy, both busy 12s, in the team's order; the idle; the exited in the team's order.
    expect(members).toEqual(['lead', 'developer-01', 'developer-03', 'architect-01', 'sdd-01', 'reviewer-01', 'tech-writer-01', 'developer-02', 'refactorer-01'])
  })
})

test('state, tokens and compact line their parts up too: durations, slashes and what is left', async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  const [coord = '', dev = ''] = await texts(ui, [/^○ +lead/, /developer-01/])
  await ui.unmount()
  // "idle  1m" over "busy 12s"; " 50.0k/1.0M" over "103.0k/1.0M"; " 317k left" over "~153k left".
  for (const [a, b] of [['idle  1m', 'busy 12s'], [' 50.0k/1.0M', '103.0k/1.0M'], ['·  317k left', '· ~153k left']] as const) {
    expect(coord.indexOf(a)).toBeGreaterThan(0)
    expect(coord.indexOf(a)).toBe(dev.indexOf(b))
  }
})

// A removed member that had worked: its session file (its process gone) and its transcript.
const QA_LINE = assistant('msg_q', 'claude-opus-5-5', { input_tokens: 1000, output_tokens: 2000 }, [{ type: 'text' }], '2026-12-10T13:30:00.000Z')
const QA_FILES = {
  [`${HOME}/.claude/sessions/333.json`]: session(333, 'rein-forge-01-qa-01', 'qa-id', 'idle', '800'),
  [`${PROJECT}/qa-id.jsonl`]: `${QA_LINE}\n`,
}

/** Runs `body` with these files added to (or replacing some in) the fake disk, then puts it back. */
async function withFiles<T>(files: Record<string, string>, body: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(files).map(path => [path, FILES[path]]))
  Object.assign(FILES, files)
  try {
    return await body()
  } finally {
    for (const [path, text] of Object.entries(before)) {
      if (text === undefined) Reflect.deleteProperty(FILES, path)
      else FILES[path] = text
    }
    // Let go of the bytes of the last text (40 MiB in one test): the tests after it run in the same process, and the memory would slow them.
    measured = undefined
  }
}

test('a removed member has no line, but its cost stays in the total and the header counts it', async ($, on) => {
  const qaTally = emptyTally()
  addLine(qaTally, QA_LINE, true)
  const qaCost = tallyCost(qaTally)
  expect(qaCost).toBeGreaterThan(0)
  await withFiles(QA_FILES, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [top, qa] = await texts(ui, [/^team forge/, /qa-01/])
    expect(top).toBe(`team forge · rein-forge-01  │  2/6 active · 1 removed · 1 up · total $${(DEV_COST + 1.5 + qaCost).toFixed(2)} est.`)
    expect(qa).toBeUndefined()
    await ui.unmount()
  })
})

/** The cost of the transcript lines, as the hub adds them up. */
function costOfLines(...lines: string[]): number {
  const tally = emptyTally()
  for (const line of lines) addLine(tally, line, true)
  return tallyCost(tally)
}

const TITLE = (session: string) => `${JSON.stringify({ type: 'custom-title', customTitle: session })}\n`
const QA_SESSION = 'rein-forge-01-qa-01'
const TOTAL = /^team forge/

test('the cost of a removed member whose worktree the sweep dropped stays in the total', async ($, on) => {
  const worktree = '/state/worktrees/rein-forge-01/qa-01'
  const moved = `${HOME}/.claude/projects/-state-worktrees-rein-forge-01-qa-01`
  // The sweep removed the worktree and kept its folder in `workedIn`; the run's own folder has no transcript of it.
  const run = { ...RUN, members: RUN.members.map(m => (m.name === 'qa-01' ? { ...m, workedIn: worktree } : m)) }
  await withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(run), [`${moved}/qa-id.jsonl`]: `${TITLE(QA_SESSION)}${QA_LINE}\n` }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [top] = await texts(ui, [TOTAL])
    expect(top).toContain(`total $${(DEV_COST + 1.5 + costOfLines(QA_LINE)).toFixed(2)} est.`)
    await ui.unmount()
  })
})

test('a hub started anew finds a member whose session file is gone by the name its transcript starts with', async ($, on) => {
  await withFiles({ [`${PROJECT}/qa-id.jsonl`]: `${TITLE(QA_SESSION)}${QA_LINE}\n`, [`${PROJECT}/other.jsonl`]: `${TITLE('rein-forge-01-nobody')}${QA_LINE}\n` }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [top] = await texts(ui, [TOTAL])
    // Another session's transcript in the same folder is not the member's.
    expect(top).toContain(`total $${(DEV_COST + 1.5 + costOfLines(QA_LINE)).toFixed(2)} est.`)
    await ui.unmount()
  })
})

test("a transcript from before the run began is not a member's, whatever name it carries", async ($, on) => {
  const early = { ...RUN, startedAt: '2026-12-11T00:00:00.000Z' }
  await withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(early), [`${PROJECT}/qa-id.jsonl`]: `${TITLE(QA_SESSION)}${QA_LINE}\n` }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [top] = await texts(ui, [TOTAL])
    expect(top).toContain(`total $${(DEV_COST + 1.5).toFixed(2)} est.`)
    await ui.unmount()
  })
})

test("a member's /clear starts a new conversation: the earlier one's cost stays in its row and the total", async ($, on) => {
  const live = `${HOME}/.claude/sessions/111.json`
  const first = FILES[live]!
  const later = assistant('msg_c', 'claude-opus-5-5', { input_tokens: 1000, output_tokens: 2000 }, [{ type: 'text' }], '2026-12-10T18:59:00.000Z')
  const clock = world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  try {
    FILES[live] = session(111, 'rein-forge-01-developer-01', 'dev-id-2', 'busy', '600')
    FILES[`${PROJECT}/dev-id-2.jsonl`] = `${later}\n`
    await clock.advance(5000)
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [top, dev] = await texts(ui, [TOTAL, /developer-01/])
    expect(top).toContain(`total $${(DEV_COST + 1.5 + costOfLines(later)).toFixed(2)} est.`)
    expect(dev).toContain(`$${(DEV_COST + costOfLines(later)).toFixed(2)}`)
    await ui.unmount()
  } finally {
    FILES[live] = first
    Reflect.deleteProperty(FILES, `${PROJECT}/dev-id-2.jsonl`)
  }
})

test('a /clear whose conversation has no transcript yet keeps the earlier cost in the row and the total', async ($, on) => {
  const live = `${HOME}/.claude/sessions/111.json`
  const first = FILES[live]!
  const clock = world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  try {
    // The new id is in the session file, but nothing was said in it yet: it has no transcript.
    FILES[live] = session(111, 'rein-forge-01-developer-01', 'dev-id-2', 'idle', '600')
    await clock.advance(5000)
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [top, dev] = await texts(ui, [TOTAL, /developer-01/])
    expect(top).toContain(`total $${(DEV_COST + 1.5).toFixed(2)} est.`)
    expect(dev).toContain(`$${DEV_COST.toFixed(2)}`)
    await ui.unmount()
  } finally {
    FILES[live] = first
  }
})

test('a session file read half written leaves the member as it was', async ($, on) => {
  const live = `${HOME}/.claude/sessions/111.json`
  const whole = FILES[live]!
  const clock = world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  try {
    FILES[live] = whole.slice(0, 40)
    await clock.advance(5000)
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [dev] = await texts(ui, [/developer-01/])
    expect(dev).toMatch(/busy/)
    expect(dev).not.toMatch(/exited/)
    await ui.unmount()
  } finally {
    FILES[live] = whole
  }
})

/** A second member's conversation, beside the developer's: one response of `read` tokens each. */
const sddTranscript = (...read: number[]) =>
  [
    JSON.stringify({ type: 'custom-title', customTitle: 'rein-forge-01-sdd-01' }),
    ...read.map((tokens, k) => assistant(`msg_d${k}`, 'claude-opus-5-5', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: tokens }, [], '2026-12-10T18:59:00.000Z')),
    '',
  ].join('\n')

test('a conversation that cannot be read keeps its numbers, and the others go on updating', async ($, on) => {
  const dev = `${PROJECT}/dev-id.jsonl`
  const sdd = `${PROJECT}/sdd-id.jsonl`
  const before = FILES[dev]!
  FILES[sdd] = sddTranscript(40_000)
  const clock = world(on, TEAM_ENV)
  try {
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    await clock.advance(5000)
    // Both grow, and the developer's can no longer be read.
    FILES[dev] = before + assistant('msg_c', 'claude-opus-5-5', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 128_000 }, [], '2026-12-10T18:59:00.000Z') + '\n'
    FILES[sdd] = sddTranscript(40_000, 60_000)
    UNREADABLE.add(dev)
    await clock.advance(5000)
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [kept, moved] = await texts(ui, [/developer-01/, /sdd-01/])
    expect(kept).toMatch(/103\.0k/)
    expect(moved).toMatch(/60\.0k/)
    await ui.unmount()
    // Readable again: what it gained is read from where the reading stopped.
    UNREADABLE.delete(dev)
    await clock.advance(5000)
    const again = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    expect((await again.find({ type: 'Text', text: /developer-01/ }))?.text).toMatch(/128\.0k/)
    await again.unmount()
  } finally {
    UNREADABLE.clear()
    FILES[dev] = before
    delete FILES[sdd]
  }
})

test('a conversation that could never be read shows no figures, and the team is shown', async ($, on) => {
  const dev = `${PROJECT}/dev-id.jsonl`
  UNREADABLE.add(dev)
  const clock = world(on, TEAM_ENV)
  try {
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    await clock.advance(5000)
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [top, row] = await texts(ui, [/^team forge/, /developer-01/])
    expect(top).toMatch(/2\/6 active/)
    expect(row).toMatch(/busy/)
    expect(row).not.toMatch(/0\.0k|\$0\.00/)
    await ui.unmount()
  } finally {
    UNREADABLE.clear()
  }
})

// A team of eight with lines: the developer (busy), the sdd (exited) and six more with no session file.
const BIG_RUN = {
  ...RUN,
  members: [
    ...RUN.members,
    ...['architect', 'reviewer', 'tech-writer', 'developer', 'developer', 'refactorer'].map((persona, k) => ({
      name: `${persona}-0${k === 4 ? 3 : k === 3 ? 2 : 1}`,
      persona,
      session: `rein-forge-01-extra-${k}`,
      host: { kind: 'tmux', id: `x${k}` },
      addedAt: '2026-12-10T13:00:00.000Z',
    })),
  ],
}
const BIG_FILES = { [`${STATE}/rein-forge-01.json`]: JSON.stringify(BIG_RUN) }

/** The table's lines as drawn: each line is a Text cut at the edge, and each blank line a Box's top margin. */
async function tableLines(ui: { findAll: (q: object) => Promise<{ props: Record<string, unknown>; text: string }[]> }) {
  const lines = (await ui.findAll({ type: 'Text' })).filter(t => t.props.wrap === 'truncate-end').map(t => t.text)
  const gaps = (await ui.findAll({ type: 'Box' })).reduce((n, b) => n + (Number(b.props.marginTop) || 0), 0)
  return { lines, height: lines.length + gaps }
}

test('the table shows every member and the totals with room for them, and never takes over half the terminal', async ($, on) => {
  await withFiles(BIG_FILES, async () => {
    const opens: object[] = []
    world(on, TEAM_ENV, { opens })
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const mount = (rows: number) =>
      $.ui.mount({ ...WIDE, props: { ...WIDE.props, maxRows: rows }, viewport: { columns: 150, rows }, surface: 'terminal' })
    // Nine lines (the lead and eight members), the rule under the lead, the team line, the table's header,
    // the "updated" line and three blank lines, then the totals per model (two models here: their header, a
    // line each and the sum, and a blank line).
    let ui = await mount(42)
    let drawn = await tableLines(ui)
    expect(drawn.height).toBe(21)
    expect(drawn.lines.filter(l => /^[○●✕◌?·] /.test(l))).toHaveLength(9)
    expect(drawn.lines.at(-1)).toMatch(/^updated .* · \/team$/)
    await ui.unmount()
    // 30 rows leave the hub 15, though the engine would give it all 30: the conversation and the prompt stay.
    ui = await mount(30)
    drawn = await tableLines(ui)
    expect(drawn.height).toBeLessThanOrEqual(15)
    expect(drawn.lines.filter(l => /^[○●✕◌?·] /.test(l))).toHaveLength(9)
    expect(drawn.lines.at(-1)).toMatch(/^totals hidden · updated /)
    await ui.unmount()
    expect(opens).toEqual([])
  })
})

test('a table with less room than the team drops its blank lines, then its last rows, and says how many', async ($, on) => {
  await withFiles(BIG_FILES, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const mount = (maxRows: number) => $.ui.mount({ ...WIDE, props: { ...WIDE.props, maxRows }, surface: 'terminal' })

    // One short: the blank lines go, every member and the rule stay.
    let ui = await mount(14)
    let drawn = await tableLines(ui)
    expect(drawn.height).toBe(13)
    expect(drawn.lines.at(-1)).toMatch(/^totals hidden · updated /)
    await ui.unmount()

    // Then the rule goes, before any member.
    ui = await mount(12)
    drawn = await tableLines(ui)
    expect(drawn.height).toBe(12)
    expect(drawn.lines.filter(l => l.startsWith('─'))).toEqual([])
    expect(drawn.lines.at(-1)).toMatch(/^totals hidden · updated /)
    await ui.unmount()

    // The screenshot's eight rows: five lines fit, the working and the exited ones among them, and
    // the lead's, idle but never cut, ahead of six exited members.
    ui = await mount(8)
    drawn = await tableLines(ui)
    expect(drawn.height).toBeLessThanOrEqual(8)
    const members = drawn.lines.slice(2, -1)
    expect(members).toHaveLength(5)
    expect(members[0]).toMatch(/^○ +lead +lead +idle/)
    expect(members.some(l => /developer-01 +developer +busy/.test(l))).toBe(true)
    expect(members.some(l => /sdd-01 +sdd +exited/.test(l))).toBe(true)
    expect(drawn.lines.at(-1)).toMatch(/^\+4 more · totals hidden · updated .* · \/team$/)
    const more = await ui.find({ type: 'Text', text: /^\+4 more · $/ })
    expect(more?.props.color).toBe('warning')
    await ui.unmount()
  })
})

test("a rule as wide as the table sets the lead apart from the members", async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  for (const bodyColumns of [140, 80]) {
    const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns }, surface: 'terminal' })
    const { lines } = await tableLines(ui)
    // The team line, the header, the lead, the rule, then the members.
    expect(lines[2]).toMatch(/^○ +lead /)
    const widest = Math.max(...lines.slice(1, -1).filter((_, i) => i !== 2).map(l => [...l].length))
    expect(lines[3]).toBe('─'.repeat(widest))
    expect(widest).toBeLessThanOrEqual(bodyColumns)
    expect(lines[4]).toMatch(/developer-01/)
    expect((await ui.findAll({ type: 'Text', text: /^─+$/ })).some(t => t.props.dimColor === true)).toBe(true)
    await ui.unmount()
  }
})

test('a team with no members has no rule under the lead', async ($, on) => {
  const path = `${STATE}/rein-forge-01.json`
  await withFiles({ [path]: JSON.stringify({ ...RUN, members: [] }) }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const { lines, height } = await tableLines(ui)
    expect(height).toBe(7)
    expect(lines.some(l => /^─+$/.test(l))).toBe(false)
    await ui.unmount()
  })
})

test('a member brought back with rein team add shows again, and nothing counts as removed', async ($, on) => {
  const path = `${STATE}/rein-forge-01.json`
  const revived = RUN.members.map(({ removedAt: _, ...m }) => (m.name === 'qa-01' ? { ...m, revivedAt: '2026-12-10T18:00:00.000Z' } : m))
  await withFiles({ ...QA_FILES, [path]: JSON.stringify({ ...RUN, members: revived }) }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [top, qa] = await texts(ui, [/^team forge/, /qa-01/])
    expect(top).toMatch(/│  3\/6 active · 1 up · total /)
    expect(top).not.toMatch(/removed/)
    expect(qa).toMatch(/^✕  qa-01 +qa +exited /)
    await ui.unmount()
  })
})

test("a member's transcripts are read from its own folder: its worktree's, when the record has one", async ($, on) => {
  const worktree = '/state/worktrees/rein-forge-01/developer-01'
  const run = { ...RUN, members: RUN.members.map(m => (m.name === 'developer-01' ? { ...m, worktree: { root: worktree, cwd: worktree, branch: 'rein/rein-forge-01/developer-01' } } : m)) }
  const moved = `${HOME}/.claude/projects/-state-worktrees-rein-forge-01-developer-01`
  await withFiles(
    {
      [`${STATE}/rein-forge-01.json`]: JSON.stringify(run),
      // Nothing under the run's folder any more: the row can only come from the worktree's.
      [`${PROJECT}/dev-id.jsonl`]: '',
      [`${PROJECT}/dev-id/subagents/agent-1.jsonl`]: '',
      [`${moved}/dev-id.jsonl`]: DEV_TRANSCRIPT,
      [`${moved}/dev-id/subagents/agent-1.jsonl`]: DEV_SUBAGENT,
    },
    async () => {
      world(on, TEAM_ENV)
      await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
      const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 80 }, surface: 'terminal' })
      const [dev] = await texts(ui, [/developer-01/])
      expect(dev).toBe(`●  developer-01  busy 12s  ━━───  40%  on · @256k · ~153k left  $${DEV_COST.toFixed(2)}      1`)
      await ui.unmount()
    },
  )
})

test('a narrow table drops activity, then last, effort, persona and model, before cutting a name; the turns stay', async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 80 }, surface: 'terminal' })
  const [head, dev] = await texts(ui, [/^ +member/, /developer-01/])
  expect(head).toBe('   member        state     ctx         compact                   cost  turns')
  expect(dev).toBe(`●  developer-01  busy 12s  ━━───  40%  on · @256k · ~153k left  $${DEV_COST.toFixed(2)}      1`)
  await ui.unmount()
  const tiny = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 51 }, surface: 'terminal' })
  expect((await tiny.find({ type: 'Text', text: /busy 12s/ }))?.text).toBe(`●  developer-01  busy 12s  ━━───  40%  $${DEV_COST.toFixed(2)}      1`)
  await tiny.unmount()
  // Narrower still, the member column gives way last, cut with an ellipsis.
  const tinier = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 44 }, surface: 'terminal' })
  expect((await tinier.find({ type: 'Text', text: /busy 12s/ }))?.text).toBe(`●  devel…  busy 12s  ━━───  40%  $${DEV_COST.toFixed(2)}      1`)
  await tinier.unmount()
})

test("the lead's own row is this session, alive, even with no session file naming it", async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  // No session file names the lead here, yet the row is this session: idle, never "exited".
  const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^○ +lead/ }))?.text).toMatch(/^○ +lead +lead +idle +1m/)
  await ui.unmount()
})

test('the band sums the team up above the prompt', async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const band = await ui.find({ type: 'Text', text: /team forge/ })
  expect(band?.text).toBe(`team forge │ 2/6 active · 1 busy · 1 exited │ $${(DEV_COST + 1.5).toFixed(2)} est. │ /team`)
  await ui.unmount()
})

test('the snapshot follows the clock: a new response shows on the next refresh', async ($, on) => {
  const clock = world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const path = `${PROJECT}/dev-id.jsonl`
  const before = FILES[path]!
  FILES[path] = before + assistant('msg_c', 'claude-opus-5-5', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 128_000 }, [], '2026-12-10T18:59:00.000Z') + '\n'
  try {
    await clock.advance(5000)
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /128\.0k/ }))?.text).toMatch(/ 50% +128\.0k\/1\.0M  on · @256k · ~128k left /)
    await ui.unmount()
  } finally {
    FILES[path] = before
  }
})

test('a session file whose process is gone is read once, then kept; one that vanishes is forgotten', async ($, on) => {
  const gone = `${HOME}/.claude/sessions/222.json`
  const live = `${HOME}/.claude/sessions/111.json`
  const text0 = FILES[gone]!
  const clock = world(on, TEAM_ENV)
  reads.length = 0
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const count = (path: string) => reads.filter(p => p === path).length
  expect(count(gone)).toBe(1)
  expect(count(live)).toBe(1)
  await clock.advance(5000)
  await clock.advance(5000)
  // The live file changes between refreshes, so it is read each time; the dead one never again.
  expect(count(gone)).toBe(1)
  expect(count(live)).toBe(3)
  const rows = async () => {
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const lines = await texts(ui, [/sdd-01/])
    await ui.unmount()
    return lines[0]
  }
  expect(await rows()).toMatch(/exited/)
  try {
    // A new process with the pid of the dead one rewrites its file: the file is read again, and it is live.
    FILES[gone] = session(222, 'rein-forge-01-sdd-01', 'sdd-id', 'busy', '710')
    FILES['/proc/222/stat'] = `222 (claude) S ${'0 '.repeat(18)}710 0`
    await clock.advance(5000)
    expect(count(gone)).toBe(2)
    expect(await rows()).not.toMatch(/exited/)
    // Dead again and left as it was: read once more, then not at all.
    FILES[gone] = text0
    Reflect.deleteProperty(FILES, '/proc/222/stat')
    await clock.advance(5000)
    expect(await rows()).toMatch(/exited/)
    reads.length = 0
    await clock.advance(5000)
    expect(count(gone)).toBe(0)
    // The file goes, and comes back as a live session under the same name: it is read again.
    Reflect.deleteProperty(FILES, gone)
    await clock.advance(5000)
    FILES[gone] = session(222, 'rein-forge-01-sdd-01', 'sdd-id', 'idle', '700')
    FILES['/proc/222/stat'] = `222 (claude) S ${'0 '.repeat(18)}700 0`
    await clock.advance(5000)
    expect(count(gone)).toBe(1)
    expect(await rows()).not.toMatch(/exited/)
  } finally {
    FILES[gone] = text0
    Reflect.deleteProperty(FILES, '/proc/222/stat')
  }
})

test('a line too long to be a response is left out, and the lines after it still count', async ($, on) => {
  const path = `${PROJECT}/dev-id.jsonl`
  // A response of 40 MiB: past the 32 MiB a line may have by more than the 2 MiB read at a time, so it is given up
  // before its end is read. Were it counted, its model would have a line in the totals.
  const huge = assistant('msg_huge', 'claude-haiku-5-5', { input_tokens: 1, output_tokens: 1 }, [{ type: 'text', text: 'x'.repeat(40 * 1024 * 1024) }], '2026-12-10T18:58:45.000Z')
  const last = assistant('msg_c', 'claude-opus-5-5', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 128_000 }, [], '2026-12-10T18:59:00.000Z')
  await withFiles({ [path]: `${DEV_TRANSCRIPT}${huge}\n${last}\n` }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /128\.0k/ }))?.text).toBeDefined()
    // The totals are drawn, with no line for the model of the response left out.
    expect((await ui.find({ type: 'Text', text: /^opus-5-5 / }))?.text).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /haiku-5-5/ })).toBeUndefined()
    await ui.unmount()
  })
})

function engineBand(on: On) {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
}

const teamCommand = ($: Parameters<TestBody>[0]) =>
  $.command.run({ command: 'team', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 }, args: '' })

type Terminal = { columns: number; rows: number }
const ROOMY: Terminal = { columns: 150, rows: 50 }

/** What stands above the prompt: the hub's table, its one line, both, or what else is drawn there. */
async function hubDrawn($: Parameters<TestBody>[0], viewport?: Terminal, props: { hasSurvey?: boolean } = {}) {
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, maxRows: viewport?.rows ?? 3, ...props }, ...(viewport ? { viewport } : {}), surface: 'terminal' })
  const header = await ui.find({ type: 'Text', text: /^ +member / })
  const summary = await ui.find({ type: 'Text', text: /│ \/team$/ })
  const first = (await ui.find({ type: 'Text' }))?.text
  await ui.unmount()
  if (header) return summary ? 'both' : 'table'
  return summary ? 'line' : first
}

test('the hub starts on the table where there is room, and on its one line in a narrow or low terminal', async ($, on) => {
  const opens: object[] = []
  world(on, TEAM_ENV, { opens })
  engineBand(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await hubDrawn($, ROOMY)).toBe('table')
  expect(await hubDrawn($, { columns: 80, rows: 30 })).toBe('table')
  expect(await hubDrawn($, { columns: 79, rows: 50 })).toBe('line')
  expect(await hubDrawn($, { columns: 150, rows: 29 })).toBe('line')
  // Nothing measured yet: the line, which is safe anywhere.
  expect(await hubDrawn($)).toBe('line')
  // A survey has the space above the prompt to itself.
  expect(await hubDrawn($, ROOMY, { hasSurvey: true })).toBe('engine')
  // Never the engine's pane, which it would draw in a box.
  expect(opens).toEqual([])
})

test('/team switches between the table and the one line, and what was asked for holds at any size', async ($, on) => {
  const opens: object[] = []
  world(on, TEAM_ENV, { opens })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await hubDrawn($, ROOMY)).toBe('table')
  expect(await teamCommand($)).toMatchObject({ text: 'rein hub: closed.' })
  expect(await hubDrawn($, ROOMY)).toBe('line')
  expect(await teamCommand($)).toMatchObject({ text: 'rein hub: opened.' })
  expect(await hubDrawn($, { columns: 70, rows: 20 })).toBe('table')
  expect(await teamCommand($)).toMatchObject({ text: 'rein hub: closed.' })
  expect(await hubDrawn($, ROOMY)).toBe('line')
  expect(opens).toEqual([])
})

test('another screen on the session, drawn at its own size, changes neither /team nor the clock at the terminal', async ($, on) => {
  const clock = world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const terminal = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  // Remote Control: a phone, which measures no terminal, draws the one line after the table was drawn.
  const phone = await $.ui.mount({ ...BAND, surface: 'mobile' })
  await clock.advance(3000)
  expect((await terminal.find({ type: 'Text', text: /developer-01/ }))?.text).toMatch(/busy 15s /)
  expect(await teamCommand($)).toMatchObject({ text: 'rein hub: closed.' })
  expect(await terminal.find({ type: 'Text', text: /^ +member / })).toBeUndefined()
  expect(await teamCommand($)).toMatchObject({ text: 'rein hub: opened.' })
  // What was asked for holds on every screen.
  expect(await phone.find({ type: 'Text', text: /^ +member / })).toBeDefined()
  await phone.unmount()
  await terminal.unmount()
})

test('in a low terminal the first /team opens the table', async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const low = { columns: 120, rows: 24 }
  expect(await hubDrawn($, low)).toBe('line')
  expect(await teamCommand($)).toMatchObject({ text: 'rein hub: opened.' })
  expect(await hubDrawn($, low)).toBe('table')
})

const typed = ($: Parameters<TestBody>[0], kind: 'composer' | 'bridge' = 'composer') =>
  $.command.run({ command: 'leave', origin: { kind }, presentation: { isFullscreen: false, columns: 120 }, args: '' })

/** tmux with one client on the lead's session, whose prefix is C-a; `back` when it came from another session. */
const oneClient =
  ({ back }: { back: boolean }) =>
  (args: readonly string[]) =>
    args[0] === 'display-message' ? '1 C-a /dev/pts/7\n' : args[0] === 'switch-client' && !back ? undefined : ''

/** The tmux calls of `/leave`, without the one that asks who typed. */
const acted = (ran: string[][]) => ran.filter(call => call[1] !== 'display-message').map(call => call.slice(1, -1).join(' '))

for (const [place, back, calls] of [
  ['own', true, ['switch-client -c /dev/pts/7 -l']],
  ['own', false, ['switch-client -c /dev/pts/7 -l', 'detach-client -t /dev/pts/7']],
  // In the person's tmux, their line says `tmux attach`: going to another of their sessions would not be it.
  ['pane', true, ['detach-client -t /dev/pts/7']],
] as const) {
  test(`/leave in ${place} lets go of the client that typed it, ${back ? 'which came from another session' : 'which attached to this one'}`, async ($, on) => {
    const ran: string[][] = []
    const registered: { name: string }[] = []
    world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: place }, { ran, registered, tmux: oneClient({ back }) })
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const answer = await typed($)
    expect(registered.find(c => c.name === 'leave')).toMatchObject({ immediate: true, isTerminalOnly: true })
    expect(acted(ran)).toEqual(calls)
    // Run from the root folder: a project can have a file named tmux.
    expect(ran.every(call => call[0] === 'tmux' && call.at(-1) === 'cwd=/')).toBe(true)
    expect(answer).toEqual({
      text: `rein: the lead goes on without this terminal. To come back: ${place === 'own' ? 'rein team attach' : 'tmux attach'}. The tmux keys that detach: C-a d.`,
    })
  })
}

test('/leave in a plain terminal touches nothing, and says how to end the lead and come back', async ($, on) => {
  const ran: string[][] = []
  world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: 'terminal' }, { ran })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await typed($)).toEqual({
    text: 'rein: this lead runs in this terminal, so it cannot go on without it. Type /exit, then: rein team resume rein-forge-01. The members keep working.',
  })
  expect(ran).toEqual([])
})

for (const [what, tmux] of [
  ['does not answer', () => undefined],
  ['names no client', () => '0 C-a '],
  // Nobody is on the lead's session: what tmux names is a terminal of another one, which stays.
  ['names a client of another session', (args: readonly string[]) => (args[0] === 'display-message' ? '0 C-a /dev/pts/9' : '')],
  ['cannot detach it', (args: readonly string[]) => (args[0] === 'display-message' ? '1 C-a /dev/pts/7' : undefined)],
] as const) {
  test(`when tmux ${what}, /leave says that nothing changed`, async ($, on) => {
    const ran: string[][] = []
    world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: 'own' }, { tmux, ran })
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    expect(await typed($)).toMatchObject({ text: expect.stringMatching(/^rein: tmux named no terminal on this session, so nothing changed/) })
    if (what === 'names a client of another session') expect(acted(ran)).toEqual([])
  })
}

test('/leave from a phone leaves nothing', async ($, on) => {
  const ran: string[][] = []
  world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: 'own' }, { ran, tmux: oneClient({ back: true }) })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await typed($, 'bridge')).toEqual({ text: 'rein: /leave works only when you type it in the terminal.' })
  expect(ran).toEqual([])
})

const run = ($: Parameters<TestBody>[0], command: string) =>
  $.command.run({ command, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 }, args: '' })

test("where the person has a /leave, theirs runs, and rein's is /rein-leave, named in the line and said once", async ($, on) => {
  const ran: string[][] = []
  const toasts: string[] = []
  world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: 'own' }, { ran, toasts, taken: ['leave'], tmux: oneClient({ back: true }) })
  on('command.run', () => ({ text: 'theirs' }))
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await run($, 'leave')).toEqual({ text: 'theirs' })
  expect(ran).toEqual([])
  expect(toasts).toEqual(["rein: you have your own /leave. rein's is /rein-leave."])
  expect(await placeLines($)).toEqual(['/rein-leave: go out, the team keeps working · back: rein team attach'])
  expect(await run($, 'rein-leave')).toMatchObject({ text: expect.stringMatching(/^rein: the lead goes on/) })
  expect(acted(ran)).toEqual(['switch-client -c /dev/pts/7 -l'])
})

test("where the person has both names, the hub's line names their tmux keys", async ($, on) => {
  const ran: string[][] = []
  world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: 'own' }, { ran, taken: ['leave', 'rein-leave'], tmux: () => 'C-a' })
  on('command.run', () => ({ text: 'theirs' }))
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await run($, 'leave')).toEqual({ text: 'theirs' })
  expect(await run($, 'rein-leave')).toEqual({ text: 'theirs' })
  expect(await placeLines($)).toEqual(['C-a d: go out, the team keeps working · back: rein team attach'])
  expect(acted(ran)).toEqual([])
})

test("where the person has a /pause, theirs runs, and rein's is /rein-pause", async ($, on) => {
  const registered: { name: string }[] = []
  const toasts: string[] = []
  world(on, TEAM_ENV, { registered, toasts, taken: ['pause'] })
  on('command.run', () => ({ text: 'theirs' }))
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await run($, 'pause')).toEqual({ text: 'theirs' })
  expect(registered.map(c => c.name)).toContain('rein-pause')
  expect(toasts).toEqual(["rein: you have your own /pause. rein's is /rein-pause."])
  expect(await run($, 'rein-pause')).toEqual({ text: 'rein: pausing the team.' })
})

test("a /team of the person's does not stop the hub: theirs runs, rein's is /rein-team, and the hub names it", async ($, on) => {
  const registered: { name: string }[] = []
  world(on, TEAM_ENV, { registered, taken: ['team'] })
  on('command.run', () => ({ text: 'theirs' }))
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(registered.map(c => c.name)).toEqual(expect.arrayContaining(['rein-team', 'pause']))
  expect(await run($, 'team')).toEqual({ text: 'theirs' })
  const ui = await $.ui.mount({ ...TABLE, viewport: ROOMY, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /· \/rein-team$/ })).toBeTruthy()
  await ui.unmount()
  expect(await run($, 'rein-team')).toMatchObject({ text: expect.stringMatching(/^rein hub: (closed|opened)\.$/) })
})

test("a team's session has no /hub: what the person calls so is theirs", async ($, on) => {
  world(on, TEAM_ENV)
  on('command.run', () => ({ text: 'theirs' }))
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await run($, 'hub')).toEqual({ text: 'theirs' })
})

test("a command of the person's named as rein's second name stays theirs while the first name is free", async ($, on) => {
  const registered: { name: string }[] = []
  world(on, TEAM_ENV, { registered })
  on('command.run', () => ({ text: 'theirs' }))
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(registered.map(c => c.name)).not.toContain('rein-pause')
  expect(await run($, 'rein-pause')).toEqual({ text: 'theirs' })
})

test('with no word of where the lead runs, there is no /leave of the hub', async ($, on) => {
  const registered: { name: string }[] = []
  world(on, TEAM_ENV, { registered })
  on('command.run', () => ({ text: 'theirs' }))
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(registered.map(c => c.name)).not.toContain('leave')
  expect(await typed($)).toEqual({ text: 'theirs' })
})

/** The lines under the prompt that say how to leave the lead or come back, in the table or under the one line. */
async function placeLines($: Parameters<TestBody>[0], columns = 140, viewport: Terminal = ROOMY) {
  const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: columns }, viewport, surface: 'terminal' })
  const drawn = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(t => /^(\/leave|\/rein-leave|C-a d|Closing this terminal|Fechar este terminal)/.test(t))
  await ui.unmount()
  return drawn
}

for (const [place, said] of [
  ['own', '/leave: go out, the team keeps working · back: rein team attach'],
  ['pane', '/leave: go out, the team keeps working · back: tmux attach'],
  ['terminal', 'Closing this terminal ends the lead · back: rein team resume'],
] as const) {
  test(`the lead's session says under the table and under the one line how to leave, where it runs in ${place}`, async ($, on) => {
    world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: place })
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    expect(await placeLines($)).toEqual([said])
    expect(await placeLines($, 50, { columns: 50, rows: 20 })).toEqual([said])
  })
}

test("the line of how to leave is in the team's language, and takes its row from the table, not from the line", async ($, on) => {
  await withFiles({ ...BIG_FILES, [`${STATE}/rein-forge-01.json`]: BIG_FILES[`${STATE}/rein-forge-01.json`]!.replace('"lang":"en"', '"lang":"pt-BR"') }, async () => {
    world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: 'own' })
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, props: { ...WIDE.props, maxRows: 12 }, surface: 'terminal' })
    const drawn = await tableLines(ui)
    expect(drawn.lines.at(-1)).toBe('/leave: sair, a equipe continua trabalhando · voltar: rein team attach')
    expect(drawn.height).toBeLessThanOrEqual(12)
    await ui.unmount()
  })
})

test('with no word from rein of where the lead runs, or a word it does not know, there is no line', async ($, on) => {
  world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: 'toString' })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await placeLines($)).toEqual([])
})

test("a member's hub says nothing of leaving, whatever its environment holds", async ($, on) => {
  await withFiles({ [`${HOME}/.claude/sessions/111.json`]: session(111, 'rein-forge-01-developer-01', 'coord-id', 'busy', '600') }, async () => {
    world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: 'own' })
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    expect(await placeLines($)).toEqual([])
  })
})

test("a run that cannot be read is said in the table's place; the one line leaves the space alone", async ($, on) => {
  world(on, { ...TEAM_ENV, REIN_TEAM_RUN: 'rein-gone-01' })
  engineBand(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(await hubDrawn($, ROOMY)).toBe('rein hub: rein-gone-01')
  expect(await teamCommand($)).toMatchObject({ text: 'rein hub: closed.' })
  expect(await hubDrawn($, ROOMY)).toBe('engine')
})

test('a relative XDG_STATE_HOME does not count: the run is read from the default folder, as rein does', async ($, on) => {
  world(on, { ...TEAM_ENV, XDG_STATE_HOME: 'state' })
  reads.length = 0
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(reads).toContain(`${STATE}/rein-forge-01.json`)
  expect(reads.filter(path => path.startsWith('state/'))).toEqual([])
})

test('a run from an older rein has no rows: the table says why it is not shown', async ($, on) => {
  const path = `${STATE}/rein-forge-01.json`
  await withFiles({ [path]: JSON.stringify({ ...RUN, schemaVersion: 6 }) }, async () => {
    world(on, TEAM_ENV)
    engineBand(on)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    expect(await hubDrawn($, ROOMY)).toBe('rein hub: rein-forge-01')
    expect(await teamCommand($)).toMatchObject({ text: 'rein hub: closed.' })
  })
})

test('without REIN_TEAM_RUN there is no band and /team says why', async ($, on) => {
  world(on, { HOME })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
  const ran = await $.command.run({ command: 'team', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 }, args: '' })
  expect(ran).toEqual(expect.objectContaining({ text: expect.stringContaining('REIN_TEAM_RUN') }))
})

// ------------------------------------------------------------------ the pure parts

const round = (n: number): number => Math.round(n * 1e8) / 1e8

test('Haiku 5.5 is priced by prompt length: over 100k tokens of input, cache reads and writes, the whole request pays more', () => {
  const usd = (u: Parameters<typeof costOf>[1]) => round(costOf('claude-haiku-5-5', u).usd * 1e3)
  const at = { input_tokens: 10_000, cache_read_input_tokens: 80_000, cache_creation_input_tokens: 10_000, output_tokens: 1_000 }
  // Exactly 100k: the lower prices (input 0.1, output 0.5, read 0.01, 5 min write 1.25 times the input).
  expect(usd(at)).toBe(round((10_000 * 0.1 + 1_000 * 0.5 + 80_000 * 0.01 + 10_000 * 0.125) / 1e3))
  // One token more, of any of the three kinds of input, and every token pays the higher prices, output included.
  for (const more of [{ input_tokens: 10_001 }, { cache_read_input_tokens: 80_001 }, { cache_creation_input_tokens: 10_001 }]) {
    const u = { ...at, ...more }
    expect(usd(u)).toBe(round((u.input_tokens * 0.5 + 1_000 * 2.5 + u.cache_read_input_tokens * 0.05 + u.cache_creation_input_tokens * 0.625) / 1e3))
  }
  // A 1 h write is 2 times the input price of the band.
  expect(usd({ cache_creation_input_tokens: 100_001, cache_creation: { ephemeral_1h_input_tokens: 100_001 } })).toBe(round(100_001 * 1 / 1e3))
  // Output does not count towards the prompt.
  expect(usd({ input_tokens: 100_000, output_tokens: 100_000 })).toBe(round((100_000 * 0.1 + 100_000 * 0.5) / 1e3))
})

test('the price of the current ids, with [1m] and a provider prefix too; earlier ids keep theirs', () => {
  const usd = (model: string) => round(costOf(model, { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 1_000_000 }).usd)
  for (const [id, price] of [['claude-opus-5-6', 24.2], ['claude-sonnet-5-6', 12.1], ['claude-opus-5-5', 24.2], ['claude-sonnet-5-5', 12.1], ['claude-opus-5', 30.5], ['claude-sonnet-5', 12.2]] as const) {
    for (const model of [id, `${id}[1m]`, `us.anthropic.${id}`]) expect([model, usd(model)]).toEqual([model, round(price)])
  }
  // A model the hub does not know is counted at the current Opus's rates, and marked.
  expect([usd('some-gateway-model'), costOf('some-gateway-model', {}).isKnown]).toEqual([round(24.2), false])
})

test('cost follows list prices, cache lifetimes and fast mode', async () => {
  expect(round(costOf('claude-opus-5-5', DEV_USAGE_A).usd)).toBe(round(0.05604))
  expect(round(costOf('claude-opus-5-5[1m]', DEV_USAGE_B).usd)).toBe(round(0.03542))
  expect(round(costOf('claude-opus-5-5', { output_tokens: 1_000_000, speed: 'fast' }).usd)).toBe(round(40))
  expect(round(costOf('claude-sonnet-4-6', { input_tokens: 1_000_000 }).usd)).toBe(round(3))
  expect(costOf('some-new-model', { input_tokens: 1_000_000 })).toEqual({ usd: 4, isKnown: false })
})

test('a transcript is tallied once per response, sidechains add cost only', async () => {
  const t = emptyTally()
  for (const line of DEV_TRANSCRIPT.split('\n')) addLine(t, line)
  expect(round(tallyCost(t))).toBe(round(0.05604 + 0.03542))
  expect(t.contextTokens).toBe(103_005)
  expect(t.lastTool).toBe('Bash')
  expect(t.lastTurnMs).toBe(65_000)
  addLine(t, DEV_SUBAGENT.trim())
  expect(t.contextTokens).toBe(103_005)
})

test('liveness and state', async () => {
  expect(parseProcStart(`9 (a) b) S ${'0 '.repeat(18)}42 7`)).toBe('42')
  const base = { removed: false, stopped: false, startedAt: NOW - 10 * 60_000, now: NOW }
  expect(stateOf({ ...base, liveStatus: 'busy' })).toBe('busy')
  expect(stateOf({ ...base, liveStatus: 'waiting' })).toBe('unknown')
  // Turn over, a background shell still running: waiting to be woken, as idle.
  expect(stateOf({ ...base, liveStatus: 'shell' })).toBe('idle')
  expect(stateOf({ ...base })).toBe('exited')
  expect(stateOf({ ...base, startedAt: NOW - 30_000 })).toBe('starting')
  expect(stateOf({ ...base, stopped: true })).toBe('stopped')
  expect(stateOf({ ...base, removed: true, liveStatus: 'idle' })).toBe('removed')
})

test("auto-compact settings parse, and so does the model's window", async () => {
  expect(parseAutocompact('256000')).toBe(256_000)
  expect(parseAutocompact('1M')).toBe(1_000_000)
  expect(parseAutocompact('256k')).toBe(256_000)
  expect(parseAutocompact('off')).toBe('off')
  expect(parseAutocompact('lots')).toBeUndefined()
  expect(parseAutocompact(undefined)).toBeUndefined()
  expect(modelWindow('claude-opus-5-5')).toBe(1_000_000)
  expect(modelWindow('claude-haiku-4-5')).toBe(200_000)
  expect(fmtK(367_000)).toBe('367k')
  expect(fmtK(1_000_000)).toBe('1M')
  expect(fmtK(98_600)).toBe('99k')
})

test("each session compacts where its own auto-compact says, not the team's", async ($, on) => {
  const path = `${STATE}/rein-forge-01.json`
  const before = FILES[path]!
  // The team's own window is for members added later.
  FILES[path] = JSON.stringify({ ...RUN, lead: { ...RUN.lead, autocompact: '400k' }, options: { ...RUN.options, autocompact: '200k' }, members: RUN.members.map(m => ({ ...m, autocompact: m.name === 'sdd-01' ? '1M' : '400k' })) })
  try {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    // The tokens' window stays the model's; the member's own figure is its 400k, where the lead's
    // 367k (33k under its 400k) puts it, approximate. sdd-01's own 1M, the same way: 967k.
    expect((await ui.find({ type: 'Text', text: /developer-01/ }))?.text).toMatch(/ 28% +103\.0k\/1\.0M  on · @367k · ~264k left /)
    expect((await ui.find({ type: 'Text', text: /sdd-01/ }))?.text).toMatch(/ on · @967k /)
    await ui.unmount()
  } finally {
    FILES[path] = before
  }
})

/** The compact cell of each line of a table of 140 columns, with the lead's engine threshold and the auto-compact of lead and members as given. */
async function compactCells($: Parameters<TestBody>[0], on: On, threshold: number | null, autocompact: string | undefined, advance?: () => Promise<void>) {
  const path = `${STATE}/rein-forge-01.json`
  const before = FILES[path]!
  FILES[path] = JSON.stringify({ ...RUN, lead: { ...RUN.lead, autocompact }, members: RUN.members.map(m => ({ ...m, autocompact })) })
  try {
    const clock = world(on, TEAM_ENV, { threshold })
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    if (advance) await clock.advance(3000)
    const cell = async (name: RegExp) => ((await ui.find({ type: 'Text', text: name }))?.text.match(/on · @\S+ · +~?\S+ left/) ?? [])[0]
    const cells = [await cell(/^○ +lead/), await cell(/developer-01/)]
    await ui.unmount()
    return cells
  } finally {
    FILES[path] = before
  }
}

test("a member compacts where the lead's gap puts it: the configured window less what the lead measures, with a ~", async ($, on) => {
  // The lead set to 256k compacts at 223k: 33k under. The member, set to the same, does too, but only estimated.
  expect(await compactCells($, on, 223_000, '256000')).toEqual(['on · @223k ·  173k left', 'on · @223k · ~120k left'])
})

test("the estimate stays between the refreshes, while the lead's own row moves each second", async ($, on) => {
  expect(await compactCells($, on, 223_000, '256000', async () => {})).toEqual(['on · @223k ·  173k left', 'on · @223k · ~120k left'])
})

test("without a figure from the lead, a member's compact is the configured window as before", async ($, on) => {
  // The lead is set to nothing (auto): there is nothing to measure the gap against.
  expect(await compactCells($, on, 367_000, undefined)).toEqual(['on · @367k · 317k left', undefined])
})

test("with auto-compact off in the lead there is no threshold to measure: a member's figure stays the configured window", async ($, on) => {
  expect((await compactCells($, on, null, '256000'))[1]).toBe('on · @256k · ~153k left')
})

// The auto-compact a row shows, with the run record and the session files as given.
async function sddCompact($: Parameters<TestBody>[0], on: On, run: object, sessionFile?: object) {
  const path = `${STATE}/rein-forge-01.json`
  const file = `${STATE}/rein-forge-01/sessions/rein-forge-01-sdd-01.json`
  const before = FILES[path]!
  FILES[path] = JSON.stringify(run)
  if (sessionFile) FILES[file] = JSON.stringify(sessionFile)
  try {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const row = (await ui.find({ type: 'Text', text: /sdd-01/ }))?.text
    await ui.unmount()
    return row
  } finally {
    FILES[path] = before
    delete FILES[file]
  }
}

const SDD_FILE = { schemaVersion: 1, session: 'rein-forge-01-sdd-01', startedAt: '2026-12-10T18:00:00.000Z', autocompact: '1M' }
const withSdd = (autocompact: string | undefined) => RUN.members.map(m => ({ ...m, autocompact: m.name === 'sdd-01' ? autocompact : m.autocompact }))

test("a run with no sessions/ folder shows the record's auto-compact", async ($, on) => {
  expect(await sddCompact($, on, { ...RUN, members: withSdd('1M') })).toMatch(/ on · @1M /)
})

test("a run with a sessions/ folder shows the same auto-compact from the session's own file", async ($, on) => {
  expect(await sddCompact($, on, { ...RUN, members: withSdd(undefined) }, SDD_FILE)).toMatch(/ on · @1M /)
})

test("a session file naming another session is ignored: the record's figure stays", async ($, on) => {
  expect(await sddCompact($, on, { ...RUN, members: withSdd('256000') }, { ...SDD_FILE, session: 'rein-forge-01-developer-01' })).toMatch(/ on · @256k /)
})

test("the session's own file wins over a figure the record holds from an older start", async ($, on) => {
  expect(await sddCompact($, on, { ...RUN, members: withSdd('256000') }, SDD_FILE)).toMatch(/ on · @1M /)
})

test("a dynamic team's starting members show the team's model and effort, recruits their own", async ($, on) => {
  const path = `${STATE}/rein-forge-01.json`
  const before = FILES[path]!
  // As rein records them: a recruit carries the recruit model and effort; starting members carry none.
  const recruit = { name: 'tester-01', persona: 'tester', session: 'rein-forge-01-tester-01', host: { kind: 'tmux', id: 't4' }, model: 'sonnet', effort: 'high', addedAt: '2026-12-10T15:00:00.000Z' }
  FILES[path] = JSON.stringify({ ...RUN, members: [...RUN.members, recruit], options: { ...RUN.options, dynamic: { max: 6, model: 'sonnet', effort: 'high' } } })
  try {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /sdd-01/ }))?.text).toMatch(/ opus +medium /)
    expect((await ui.find({ type: 'Text', text: /tester-01/ }))?.text).toMatch(/ sonnet +high /)
    await ui.unmount()
  } finally {
    FILES[path] = before
  }
})

test("each member shows the model and effort rein recorded for it, persona defaults included", async ($, on) => {
  const path = `${STATE}/rein-forge-01.json`
  const before = FILES[path]!
  // A run that sets no team model or effort: each session carries what its persona declares.
  const [developer, sdd, qa] = RUN.members
  const recruit = { name: 'tester-01', persona: 'tester', session: 'rein-forge-01-tester-01', host: { kind: 'tmux', id: 't4' }, model: 'sonnet', effort: 'high', addedAt: '2026-12-10T15:00:00.000Z' }
  FILES[path] = JSON.stringify({
    ...RUN,
    lead: { ...RUN.lead, model: 'opus', effort: 'medium' },
    members: [developer, { ...sdd, model: 'opus', effort: 'xhigh' }, qa, recruit],
    options: { lang: 'pt-BR', permission: 'yolo', dynamic: { max: 6 } },
  })
  try {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /sdd-01/ }))?.text).toMatch(/ opus +xhigh /)
    expect((await ui.find({ type: 'Text', text: /tester-01/ }))?.text).toMatch(/ sonnet +high /)
    await ui.unmount()
  } finally {
    FILES[path] = before
  }
})

// ------------------------------------------------------------------ compact, the account's limits, the second's tick

const XWIDE = { ...TABLE, props: { ...TABLE.props, bodyColumns: 200 } }

test('the widest table adds compact and activity: turns, tools, out and age', async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...XWIDE, surface: 'terminal' })
  const [head, coord, dev] = await texts(ui, [/^ +member/, /^○ +lead/, /developer-01/])
  expect(head).toBe('   member        persona    state     ctx              tokens  compact                  model     effort   cost  turns  tools   out  age  last')
  // This session's age is the engine's; a member's, its transcript's first entry.
  expect(coord).toBe('○  lead          lead       idle  1m  ━────  14%   50.0k/1.0M  on · @367k ·  317k left  opus      medium  $1.50      —      —     —   1m  —')
  expect(dev).toBe(`●  developer-01  developer  busy 12s  ━━───  40%  103.0k/1.0M  on · @256k · ~153k left  opus-5-5  medium  $${DEV_COST.toFixed(2)}      1      1  1.5k   2m  Bash 2m ago`)
  await ui.unmount()
})

test('compact says how far each session is from compacting, and warns when little is left', async ($, on) => {
  world(on, TEAM_ENV)
  // The developer at 103k of a 110k auto-compact: under 10% left.
  const before = FILES[`${STATE}/rein-forge-01.json`]!
  FILES[`${STATE}/rein-forge-01.json`] = before.replace('"autocompact":"256000"', '"autocompact":"110000"')
  try {
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^ *on · @110k · +~7k left *$/ }))?.props.color).toBe('warning')
    // ctx follows the same figure: 103k of 110k, in red.
    expect((await ui.find({ type: 'Text', text: /^━━━━━  94%/ }))?.props.color).toBe('error')
    // The lead's own, from the engine: 367k − 50k.
    expect((await ui.find({ type: 'Text', text: /^ *on · @367k · +317k left *$/ }))?.props.color).toBeUndefined()
    await ui.unmount()
  } finally {
    FILES[`${STATE}/rein-forge-01.json`] = before
  }
})

test("the account's 5h and 7d limits head the table and the line, warning past 80%", async ($, on) => {
  world(on, TEAM_ENV, {
    rateLimits: [
      { kind: 'five_hour', percentUsed: 44, resetsAt: new Date(NOW + 2 * 3_600_000 + 10 * 60_000).toISOString() },
      { kind: 'seven_day', percentUsed: 86.4 },
      { kind: 'gateway', percentUsed: 99 },
    ],
  })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^team forge/ }))?.text).toMatch(/│  5h 44% \(2h10m\) · 7d 86%$/)
  expect((await ui.find({ type: 'Text', text: /^86%$/ }))?.props.color).toBe('warning')
  expect((await ui.find({ type: 'Text', text: /^44%$/ }))?.props.color).toBeUndefined()
  await ui.unmount()
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /team forge/ }))?.text).toBe(
    `team forge │ 2/6 active · 1 busy · 1 exited │ $${(DEV_COST + 1.5).toFixed(2)} est. │ 5h 44% · 7d 86% │ /team`,
  )
  await band.unmount()
})

test('relative times move each second with the table up, without reading the team again', async ($, on) => {
  const clock = world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /developer-01/ }))?.text).toMatch(/busy 12s /)
  const after = listings
  await clock.advance(3000)
  expect((await ui.find({ type: 'Text', text: /developer-01/ }))?.text).toMatch(/busy 15s /)
  expect((await ui.find({ type: 'Text', text: /^updated/ }))?.text).toMatch(/^updated 3s/)
  expect(listings).toBe(after)
  await ui.unmount()
})

// ------------------------------------------------------------------ project context

const GLOBAL_ALL = `${HOME}/.config/rein/context/all.md`
const REPO = `${CWD}/.rein/context`
const RECORDS = `${STATE}/rein-forge-01/sessions`

/** A session record whose context is what `taken` gave when the session started. */
function contextRecord(name: string, taken: { path: string; text: string }[]) {
  const persona = name.replace(/-\d+$/, '')
  const session = `rein-forge-01-${name}`
  return {
    [`${RECORDS}/${session}.json`]: JSON.stringify({
      schemaVersion: 1,
      session,
      startedAt: '2026-12-10T18:00:00.000Z',
      autocompact: '256000',
      context: { files: [GLOBAL_ALL, `${REPO}/all.md`, `${REPO}/${persona}.md`], digest: contextDigest(taken) },
    }),
  }
}

const REPO_RULE = { path: `${REPO}/all.md`, text: 'Test first.' }

/** The member lines and the table's last one, with `files` added. */
async function contextTable($: Parameters<TestBody>[0], on: On, files: Record<string, string>) {
  let lines: (string | undefined)[] = []
  await withFiles(files, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    lines = await texts(ui, [/^. +lead/, /developer-01/, /sdd-01/, /updated /])
    await ui.unmount()
  })
  return lines
}

test('a member whose context files changed since it started is marked, and the last line says why', async ($, on) => {
  const [lead, dev, sdd, last] = await contextTable($, on, {
    // The same text, as rein trims it: nothing changed for the lead.
    [REPO_RULE.path]: '\nTest first.\n\n',
    [`${REPO}/developer.md`]: 'A rule written after the developer started.',
    ...contextRecord('lead-01', [REPO_RULE]),
    ...contextRecord('developer-01', [REPO_RULE]),
    // Down: it takes the current files when it comes back.
    ...contextRecord('sdd-01', []),
  })
  expect(dev).toMatch(/^● {2}developer-01 ! +developer /)
  expect(lead).toMatch(/^○ {2}lead +lead /)
  expect(sdd).not.toContain('!')
  expect(last).toMatch(/^! context out of date · updated /)
})

test('with the files as they were, empty or unusable ones aside, nothing is marked', async ($, on) => {
  const [, dev, , last] = await contextTable($, on, {
    [GLOBAL_ALL]: '  \n',
    [REPO_RULE.path]: REPO_RULE.text,
    // Over 64 KB: no session takes it.
    [`${REPO}/developer.md`]: 'x'.repeat(64 * 1024 + 1),
    ...contextRecord('developer-01', [REPO_RULE]),
  })
  expect(dev).toMatch(/^● {2}developer-01 +developer /)
  expect(last).toMatch(/^updated /)
})

test('context files that are links are read as what they lead to', async ($, on) => {
  const taken = [{ path: GLOBAL_ALL, text: 'Answer in Portuguese.' }, REPO_RULE]
  LINKS.set(GLOBAL_ALL, 'file').set(REPO_RULE.path, 'file').set(`${REPO}/developer.md`, 'other')
  try {
    const [, dev, , last] = await contextTable($, on, {
      [GLOBAL_ALL]: 'Answer in Portuguese.\n',
      [REPO_RULE.path]: REPO_RULE.text,
      // A link to nothing gives a session nothing.
      [`${REPO}/developer.md`]: 'never read',
      ...contextRecord('developer-01', taken),
    })
    expect(dev).toMatch(/^● {2}developer-01 +developer /)
    expect(last).toMatch(/^updated /)
  } finally {
    LINKS.clear()
  }
})

test('a file the session took and is gone marks it too', async ($, on) => {
  const [, dev] = await contextTable($, on, contextRecord('developer-01', [REPO_RULE]))
  expect(dev).toMatch(/developer-01 !/)
})

test('the mark stays when a long name is cut', () => {
  const row: HubRow = { name: 'a-very-long-member-name-01', persona: 'developer', session: 's', isLead: false, isSelf: false, state: 'idle', isContextOutOfDate: true }
  const [line] = table([row], NOW, 140, W).lines
  expect(line!.map(s => s.text).join('')).toMatch(/ a-very-long-mem… ! +developer /)
})

// ------------------------------------------------------------------ what ctx is measured against

/** The ctx cell and the tokens cell of one member at 212.7k on a 1M model, compacting as given. */
function ctxOf(over: Partial<HubRow>) {
  const row: HubRow = { name: 'developer-01', persona: 'developer', session: 's', isLead: false, isSelf: false, state: 'idle', contextTokens: 212_700, contextLimit: 1_000_000, ...over }
  const { lines } = table([row], NOW, 140, W)
  const ctx = lines[0]!.find(s => s.text.includes('%'))!
  return { ctx: ctx.text.trimEnd(), color: ctx.color, tokens: lines[0]!.find(s => s.text.includes('/'))!.text.trim() }
}

test('with auto-compact on, ctx is how full the context is of the configured figure; tokens keeps the window', () => {
  expect(ctxOf({ compact: 'on', compactAt: 256_000 })).toEqual({ ctx: '━━━━─  83%', color: 'error', tokens: '212.7k/1.0M' })
  // The lead's figure is the engine's effective threshold.
  expect(ctxOf({ compact: 'on', compactAt: 223_000 })).toEqual({ ctx: '━━━━━  95%', color: 'error', tokens: '212.7k/1.0M' })
  expect(ctxOf({ compact: 'on', compactAt: 367_000 })).toEqual({ ctx: '━━━──  58%', color: 'warning', tokens: '212.7k/1.0M' })
})

test("with auto-compact off or auto, ctx is measured against the model's window", () => {
  for (const compact of ['off', 'auto'] as const) {
    expect(ctxOf({ compact })).toEqual({ ctx: '━────  21%', color: undefined, tokens: '212.7k/1.0M' })
  }
})

test('ctx stops at 100%, and a figure past the model window counts as the window', () => {
  expect(ctxOf({ compact: 'on', compactAt: 200_000 }).ctx).toBe('━━━━━ 100%')
  expect(ctxOf({ compact: 'off', contextTokens: 1_200_000 }).ctx).toBe('━━━━━ 100%')
  // A 256k figure on a 200k model: it cannot hold more than 200k.
  expect(ctxOf({ compact: 'on', compactAt: 256_000, contextTokens: 150_000, contextLimit: 200_000 }).ctx).toBe('━━━━─  75%')
})

// ------------------------------------------------------------------ how many times each has auto-compacted

/** The line Claude Code writes in the transcript when it compacts. */
const boundary = (trigger: 'auto' | 'manual', isSidechain = false) =>
  JSON.stringify({ type: 'system', subtype: 'compact_boundary', isSidechain, content: 'Conversation compacted', timestamp: '2026-12-10T18:59:00.000Z', compactMetadata: { trigger, preTokens: 256_000, postTokens: 30_000 } })

const turnEnd = JSON.stringify({ type: 'system', subtype: 'turn_duration', durationMs: 5000, timestamp: '2026-12-10T18:59:30.000Z' })

test('a turn is a finished turn of the main conversation: a compaction keeps the count, a subagent adds none', () => {
  const t = emptyTally()
  addLine(t, turnEnd)
  addLine(t, turnEnd)
  expect(t.turns).toBe(2)
  // A compaction, auto or manual, writes a boundary into the same transcript: the turns before it stay.
  addLine(t, boundary('auto'))
  addLine(t, boundary('manual'))
  expect(t.turns).toBe(2)
  addLine(t, turnEnd)
  expect(t.turns).toBe(3)
  // A subagent's transcript, and a message that only quotes the entry, are not turns of the session.
  addLine(t, turnEnd, false)
  addLine(t, JSON.stringify({ type: 'user', message: { role: 'user', content: turnEnd } }))
  expect(t.turns).toBe(3)
})

test('a transcript counts its auto compactions: not /compact, sidechains or subagents', () => {
  const t = emptyTally()
  for (const line of DEV_TRANSCRIPT.split('\n')) addLine(t, line)
  expect(t.compactions).toBe(0)
  addLine(t, boundary('manual'))
  addLine(t, boundary('auto', true))
  addLine(t, boundary('auto'), false)
  // A message that only quotes the entry is not one.
  addLine(t, JSON.stringify({ type: 'user', message: { role: 'user', content: boundary('auto') } }))
  expect(t.compactions).toBe(0)
  addLine(t, boundary('auto'))
  expect(t.compactions).toBe(1)
  addLine(t, boundary('auto'))
  addLine(t, boundary('auto'))
  expect(t.compactions).toBe(3)
})

test('the table counts each session\'s auto compactions, and follows new ones', async ($, on) => {
  const dev = `${PROJECT}/dev-id.jsonl`
  const files = {
    [dev]: `${DEV_TRANSCRIPT}${boundary('auto')}\n${boundary('manual')}\n${boundary('auto')}\n`,
    [`${PROJECT}/coord-id.jsonl`]: `${boundary('auto')}\n`,
  }
  await withFiles(files, async () => {
    const clock = world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const read = async () => {
      const ui = await $.ui.mount({ ...XWIDE, surface: 'terminal' })
      const lines = await texts(ui, [/^ +member/, /^○ +lead/, /developer-01/, /sdd-01/])
      await ui.unmount()
      return lines as string[]
    }
    const [head = '', coord = '', developer = '', sdd = ''] = await read()
    const at = head.indexOf('compacted')
    expect(at).toBeGreaterThan(head.indexOf('compact '))
    const cell = (line: string) => line.slice(at, at + 'compacted'.length).trim()
    // None: the cell is blank.
    expect([coord, developer, sdd].map(cell)).toEqual(['1×', '2×', ''])
    FILES[dev] += `${boundary('auto')}\n`
    await clock.advance(5000)
    expect(cell((await read())[2]!)).toBe('3×')
  })
})

test('the count has a column only once a session compacted, and it goes before compact does', () => {
  const row: HubRow = { name: 'developer-01', persona: 'developer', session: 's', isLead: false, isSelf: false, state: 'idle', compact: 'on', compactAt: 256_000, compactions: 0 }
  expect(table([row], NOW, 200, W).shown).not.toContain('compactions')
  const compacted = [{ ...row, compactions: 2 }]
  expect(table(compacted, NOW, 200, W).shown).toContain('compactions')
  // Narrowing a column at a time: the count is never left without the compact column beside it.
  const widths = Array.from({ length: 160 }, (_, i) => 200 - i)
  const shown = widths.map(width => table(compacted, NOW, width, W).shown)
  expect(shown.some(s => s.includes('compact') && !s.includes('compactions'))).toBe(true)
  expect(shown.some(s => s.includes('compactions') && !s.includes('compact'))).toBe(false)
})

/** A busy-free team as a 155-column table draws it: the lead and two members on worktree branches. */
function teamRows(): HubRow[] {
  const row = (name: string, over: Partial<HubRow> = {}): HubRow => ({
    name, persona: name.replace(/-\d+$/, ''), session: `rein-rein-01-${name}`, isLead: false, isSelf: false, state: 'idle', stateSince: NOW - 60_000,
    contextTokens: 120_000, contextLimit: 1_000_000, compact: 'on', compactAt: 223_000, model: 'claude-opus-5-5', effort: 'medium',
    costUsd: 12.5, turns: 42, tools: 310, outTokens: 90_000, compactions: 2, sessionStartedAt: NOW - 3_600_000, lastTool: 'Bash', lastToolAt: NOW - 5000, ...over,
  })
  return [
    row('lead', { isLead: true, isSelf: true, persona: 'lead', isCompactExact: true }),
    row('developer-01', { branch: 'rein/rein-rein-01/developer-01' }),
    row('architect-01', { branch: 'rein/rein-rein-01/architect-01', turns: 7 }),
    row('tech-writer-01', { branch: 'rein/rein-rein-01/tech-writer-01', turns: 123 }),
  ]
}

test('turns show at every width, with the names of this team, and the table is drawn at 158 columns and narrower', () => {
  const draw = (width: number) => {
    const t = table(teamRows(), NOW, width, W)
    return { shown: t.shown, text: [t.header, ...t.lines].map(l => l.map(s => s.text).join('')) }
  }
  for (const width of [158, 120, 100, 80, 60]) {
    const { shown, text } = draw(width)
    // The turns are never the column that gives way, and no line is wider than the table.
    expect(shown).toContain('turns')
    expect(Math.max(...text.map(l => [...l].length))).toBeLessThanOrEqual(width)
    expect(text[0]).toMatch(/ turns$/)
    // The longest name of the team is whole, with its turns at the end of its line.
    expect(text[4]).toContain('tech-writer-01')
    expect(text.slice(1).map(l => l.match(/ (\d+)$/)?.[1])).toEqual(['42', '42', '7', '123'])
  }
  // Wide: the persona, which repeats the member's name, is the first of those left to go.
  expect(draw(158).shown).toEqual(['mark', 'member', 'persona', 'branch', 'state', 'ctx', 'tokens', 'compact', 'compactions', 'model', 'cost', 'turns'])
  expect(draw(60).shown).toEqual(['mark', 'member', 'state', 'ctx', 'cost', 'turns'])
  // The widest line a table that keeps only those needs, with the longest name: about 55 columns.
  expect(Math.max(...draw(1).text.map(l => [...l].length))).toBeLessThan(60)
})

// ------------------------------------------------------------------ where a member compacts

test('the lead measures how far below the configured window Claude Code compacts', () => {
  expect(compactGap(256_000, 1_000_000, 223_000)).toBe(33_000)
  // The window is never past the model's own.
  expect(compactGap(256_000, 200_000, 167_000)).toBe(33_000)
  expect(compactGap(1_000_000, 1_000_000, 967_000)).toBe(33_000)
  // Nothing configured, nothing measured, or a threshold above the window: no figure to carry over.
  expect(compactGap(undefined, 1_000_000, 223_000)).toBeUndefined()
  expect(compactGap(256_000, 1_000_000, undefined)).toBeUndefined()
  expect(compactGap(256_000, 1_000_000, 300_000)).toBeUndefined()
  // A gap too wide to be Claude Code's own room: the lead switched model since it read the threshold,
  // or the environment set another window than the one recorded. The members keep the configured figure.
  expect(compactGap(256_000, 1_000_000, 167_000)).toBeUndefined()
  expect(compactGap(1_000_000, 1_000_000, 117_000)).toBeUndefined()
  expect(compactGap(256_000, 1_000_000, 206_000)).toBe(50_000)
})

test('a member compacts below its configured window by the lead\'s gap, within its model\'s window', () => {
  expect(estimateCompactAt(256_000, 1_000_000, 33_000)).toBe(223_000)
  expect(estimateCompactAt(256_000, 200_000, 33_000)).toBe(167_000)
  expect(estimateCompactAt(500_000, 1_000_000, 0)).toBe(500_000)
  // A gap as large as the window leaves nothing to show: the configured figure stands.
  expect(estimateCompactAt(30_000, 1_000_000, 40_000)).toBe(30_000)
})

// ------------------------------------------------------------------ who is working

test('a busy row stands out, and the others keep their look', () => {
  const row = (name: string, state: HubRow['state'], over: Partial<HubRow> = {}): HubRow => ({
    name, persona: 'developer', session: name, isLead: false, isSelf: false, state,
    contextTokens: 100_000, compact: 'on', compactAt: 256_000, model: 'claude-opus-5-5', costUsd: 1, ...over,
  })
  const rows = [
    row('busy-01', 'busy', { stateSince: NOW - 60_000 }),
    row('full-01', 'busy', { contextTokens: 250_000, isContextOutOfDate: true }),
    // The lead, this session, is a row like the others: lit only while it works.
    row('lead', 'idle', { isLead: true, isSelf: true, stateSince: NOW - 60_000 }),
  ]
  const { lines } = table(rows, NOW, 200, W)
  const [busy, full, idle] = lines.map(l => l.filter(s => s.text.trim() !== ''))
  const seg = (line: typeof busy, text: RegExp) => line!.find(s => text.test(s.text))!

  expect(seg(busy, /^busy-01/)).toMatchObject({ bold: true, color: 'claude' })
  expect(seg(busy, /^busy +1m/)).toMatchObject({ bold: true, color: 'claude' })
  // Persona, tokens and the rest are grey in the columns' own styles: not in a busy row.
  expect(busy!.filter(s => s.dim)).toEqual([])
  // A warning wins over the busy color.
  expect(seg(full, /^full-01/)).toMatchObject({ bold: true, color: 'warning' })
  // Idle: the name plain and readable, the state grey as before.
  expect(seg(idle, /^lead/)).toMatchObject({ bold: false, dim: false, color: undefined })
  expect(seg(idle, /^idle +1m/)).toEqual({ text: expect.any(String), dim: true })
})

test("a top line wider than the table goes on to the next, limits first, each group whole", async ($, on) => {
  world(on, TEAM_ENV, {
    rateLimits: [
      { kind: 'five_hour', percentUsed: 44, resetsAt: new Date(NOW + 2 * 3_600_000 + 10 * 60_000).toISOString() },
      { kind: 'seven_day', percentUsed: 86.4 },
    ],
  })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const team = 'team forge · rein-forge-01'
  const counts = `2/6 active · 1 removed · 1 up · total $${(DEV_COST + 1.5).toFixed(2)} est.`
  const limits = '5h 44% (2h10m) · 7d 86%'
  const one = `${team}  │  ${counts}  │  ${limits}`
  /** The lines above the table's header, at this width and height. */
  const top = async (bodyColumns: number, maxRows = 40) => {
    const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns, maxRows }, surface: 'terminal' })
    const drawn = await tableLines(ui)
    const color = (await ui.find({ type: 'Text', text: /^86%$/ }))?.props.color
    await ui.unmount()
    return { ...drawn, color, top: drawn.lines.slice(0, drawn.lines.findIndex(l => /^ +member/.test(l))) }
  }
  expect((await top([...one].length)).top).toEqual([one])
  // One column short: the limits move down, as they read, warning and all.
  const two = await top([...one].length - 1)
  expect(two.top).toEqual([`${team}  │  ${counts}`, limits])
  expect(two.color).toBe('warning')
  // Too narrow for the counts beside the team too: each part on its own line.
  expect((await top(60)).top).toEqual([team, counts, limits])
  // The lines the top takes come out of the table's room: the gaps go, never a member without being counted.
  const short = await top(90, 9)
  expect(short.height).toBeLessThanOrEqual(9)
  expect(short.lines.filter(l => /^[○●✕] /.test(l))).toHaveLength(3)
})

// ------------------------------------------------------------------ the team's tokens per model

const use = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
})

test('tokens are summed per model, a response once, each under the model that produced it', () => {
  const t = emptyTally()
  const lines = [
    // One response over two lines: once. The `[1m]` and dated ids are the same model as the plain one.
    assistant('m1', 'claude-opus-5-5', use(10, 100, 5000, 200), [{ type: 'thinking' }], '2026-12-10T18:00:00.000Z'),
    assistant('m1', 'claude-opus-5-5', use(10, 100, 5000, 200), [{ type: 'text' }], '2026-12-10T18:00:00.000Z'),
    assistant('m2', 'claude-opus-5-5[1m]', use(20, 300, 7000, 0), [{ type: 'text' }], '2026-12-10T18:01:00.000Z'),
    // The session switches model mid-conversation: this response is the haiku's.
    assistant('m3', 'claude-haiku-5-5', use(1000, 50), [{ type: 'text' }], '2026-12-10T18:02:00.000Z'),
    assistant('m4', '<synthetic>', use(9, 9), [{ type: 'text' }], '2026-12-10T18:03:00.000Z'),
  ]
  for (const line of lines) addLine(t, line)
  const models = tallyModels([t])
  // Opus: the two ids are one model and the response over two lines counts once; haiku: its own response.
  expect(models.map(m => [m.model, m.input, m.output, m.cacheRead, m.cacheWrite, round(m.usd)])).toEqual([
    ['opus-5-5', 30, 400, 12_000, 200, round(costOf('claude-opus-5-5', use(10, 100, 5000, 200)).usd + costOf('claude-opus-5-5', use(20, 300, 7000, 0)).usd)],
    ['haiku-5-5', 1000, 50, 0, 0, round(0.000125)],
  ])
})

test("tallies add up across sessions and subagents, and a model with no price says so", () => {
  const a = emptyTally()
  const b = emptyTally()
  addLine(a, assistant('x', 'claude-sonnet-5-5', use(1000, 1000), [], '2026-12-10T18:00:00.000Z'))
  // The same response id in another transcript is another response.
  addLine(b, assistant('x', 'claude-sonnet-5-5', use(1000, 1000), [], '2026-12-10T18:00:00.000Z'), false)
  addLine(b, assistant('y', 'some-new-model', use(1_000_000, 0), [], '2026-12-10T18:00:00.000Z'), false)
  const models = tallyModels([a, b])
  expect(models.map(m => [m.model, m.input, m.output, m.hasUnknownPrice])).toEqual([
    ['some-new-model', 1_000_000, 0, true],
    ['sonnet-5-5', 2000, 2000, undefined],
  ])
  expect(tallyModels([emptyTally()])).toEqual([])
})

test('a line per model: input, output and cache apart, a sum line from two models, a star for an unknown price', () => {
  const models = [
    { model: 'opus-5-5', input: 1035, output: 3530, cacheWrite: 3100, cacheRead: 207_000, usd: 0.13764 },
    { model: 'some-new-model', input: 1_000_000, output: 0, cacheWrite: 0, cacheRead: 0, usd: 4, hasUnknownPrice: true },
  ]
  const text = (t: ReturnType<typeof modelTable>) => [t!.header, ...t!.lines].map(l => l.map(s => s.text).join(''))
  expect(text(modelTable(models, 80, W))).toEqual([
    'model             in   out  cache wr  cache rd    cost',
    'opus-5-5        1.0k  3.5k      3.1k    207.0k   $0.14',
    'some-new-model  1.0M     0         0         0  $4.00*',
    'sum             1.0M  3.5k      3.1k    207.0k  $4.14*',
  ])
  // One model needs no sum; none, no table.
  expect(text(modelTable(models.slice(0, 1), 80, W))).toHaveLength(2)
  expect(modelTable([], 80, W)).toBeUndefined()
  // Short of room only the model's name gives way.
  const narrow = text(modelTable(models, 50, W))
  expect(narrow[2]).toMatch(/^some-new-… +1\.0M/)
  expect(modelLines(models)).toBe(4)
  expect(modelLines(models.slice(0, 1))).toBe(2)
  expect(modelLines([])).toBe(0)
})

test('the totals give way after the rule and before a member', () => {
  const rows: HubRow[] = ['lead', 'a-01', 'b-01'].map((name, i) => ({ name, persona: name, session: name, isLead: i === 0, isSelf: false, state: 'idle' }))
  // Three lines, the rule, six lines of frame and gaps, and two models' totals (4 lines and a blank).
  expect(bandRows(3, 4)).toBe(bandRows(3) + 5)
  expect(fitBand(rows, bandRows(3, 4), 4)).toMatchObject({ hasGaps: true, hasRule: true, hasModels: true, hidden: 0 })
  // Short of the blank lines only.
  expect(fitBand(rows, bandRows(3, 4) - 1, 4)).toMatchObject({ hasGaps: false, hasRule: true, hasModels: true, hidden: 0 })
  // Short of the totals: they go, the members and the rule stay; then the rule; then the members.
  expect(fitBand(rows, 3 + 3 + 4 + 1, 4)).toMatchObject({ hasRule: true, hasModels: true, hidden: 0 })
  expect(fitBand(rows, 3 + 3 + 4, 4)).toMatchObject({ hasRule: true, hasModels: false, hidden: 0 })
  expect(fitBand(rows, 3 + 3, 4)).toMatchObject({ hasRule: false, hasModels: false, hidden: 0 })
  expect(fitBand(rows, 3 + 2, 4)).toMatchObject({ hasModels: false, hidden: 1 })
})

test("the table totals the whole team per model: the lead, subagents, a removed member, a switch of model", async ($, on) => {
  const LEAD = [
    assistant('c1', 'claude-opus-5-5', use(20, 30, 5000, 100), [{ type: 'text' }], '2026-12-10T18:59:00.000Z'),
    assistant('c2', 'claude-haiku-5-5', use(1000, 500), [{ type: 'text' }], '2026-12-10T18:59:30.000Z'),
  ].join('\n')
  await withFiles({ ...QA_FILES, [`${PROJECT}/coord-id.jsonl`]: `${LEAD}\n` }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const { lines } = await tableLines(ui)
    await ui.unmount()
    const at = lines.findIndex(l => /^model +in +out/.test(l))
    // Opus: the developer's two responses, the removed qa's and the lead's first; sonnet: the developer's
    // subagent; haiku: the lead's second. Biggest cost first, the cache apart from the rest.
    expect(lines.slice(at, at + 5)).toEqual([
      'model         in   out  cache wr  cache rd   cost',
      'opus-5-5    1.0k  3.5k      3.1k    207.0k  $0.14',
      'sonnet-5-5  1.0k  1.0k         0         0  $0.01',
      'haiku-5-5   1.0k   500         0         0  $0.00',
      'sum         3.0k  5.0k      3.1k    207.0k  $0.15',
    ])
    // The lead last answered with haiku, and the team's model is opus.
    expect(lines.at(-1)).toMatch(/^≠ not the chosen model: lead \(\/model there\) · updated /)
  })
})

test('no response yet: no totals, and no error', async ($, on) => {
  await withFiles({ [`${PROJECT}/dev-id.jsonl`]: '', [`${PROJECT}/dev-id/subagents/agent-1.jsonl`]: '' }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const { lines } = await tableLines(ui)
    await ui.unmount()
    expect(lines.some(l => /^model +in +out/.test(l))).toBe(false)
    expect(lines.at(-1)).toMatch(/^updated /)
  })
})

test('a member in a worktree shows its branch; one without has an empty cell', async ($, on) => {
  const branch = 'rein/rein-forge-01/developer-01'
  const worktree = '/state/worktrees/rein-forge-01/developer-01'
  const run = { ...RUN, members: RUN.members.map(m => (m.name === 'developer-01' ? { ...m, worktree: { root: worktree, cwd: worktree, branch } } : m)) }
  const moved = `${HOME}/.claude/projects/-state-worktrees-rein-forge-01-developer-01`
  await withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(run), [`${moved}/dev-id.jsonl`]: DEV_TRANSCRIPT }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    // Wider than the table that drops the persona to keep the turns.
    const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 200 }, surface: 'terminal' })
    const [head, coord, dev, sdd] = await texts(ui, [/^ +member/, /^○ +lead/, /developer-01/, /sdd-01/])
    expect(head).toMatch(/persona +branch +state/)
    expect(dev).toContain(`developer  ${branch}  busy`)
    // No worktree: the cell is empty, the line as it was.
    expect(coord).not.toContain('rein/')
    expect(sdd).toMatch(/sdd-01 +sdd +exited/)
    await ui.unmount()
  })
})

test('a session with a profile shows its name and host; the default profile is in the header, and no key or scheme is drawn', async ($, on) => {
  const KEY = 'sk-fake-key-for-the-test-0123456789'
  const run = {
    ...RUN,
    schemaVersion: 7,
    lead: { ...RUN.lead, gateway: 'empresa-a' },
    options: { ...RUN.options, gateway: 'empresa-a', gateways: { 'empresa-a': { host: 'https://gateway.example.com:443' }, 'empresa-b': { host: 'http://127.0.0.1:4000' } } },
    members: RUN.members.map(m => (m.name === 'developer-01' ? { ...m, gateway: 'empresa-b' } : m)),
  }
  await withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(run), [`${PROJECT}/dev-id.jsonl`]: DEV_TRANSCRIPT }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 220 }, surface: 'terminal' })
    const [top, head, lead, dev, sdd] = await texts(ui, [/^team forge/, /^ +member/, /^○ +lead/, /developer-01/, /sdd-01/])
    expect(top).toContain('· empresa-a (gateway.example.com:443)')
    expect(head).toMatch(/account +state/)
    expect(lead).toContain('empresa-a (gateway.example.com:443)')
    expect(dev).toContain('empresa-b (127.0.0.1:4000)')
    // A member with no profile has an empty cell.
    expect(sdd).not.toContain('empresa')
    const everything = [top, head, lead, dev, sdd].join('\n')
    expect(everything).not.toContain(KEY)
    expect(everything).not.toContain('https://')
    await ui.unmount()
  })
})

test('a team with no profile and another account than the claude.ai login shows it: the header and each session', async ($, on) => {
  const run = { ...RUN, schemaVersion: 7, options: { ...RUN.options, account: 'Anthropic API key' } }
  await withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(run), [`${PROJECT}/dev-id.jsonl`]: DEV_TRANSCRIPT }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 220 }, surface: 'terminal' })
    const [top, head, dev] = await texts(ui, [/^team forge/, /^ +member/, /developer-01/])
    expect(top).toContain('· Anthropic API key')
    expect(head).toMatch(/account +state/)
    expect(dev).toContain('Anthropic API key')
    await ui.unmount()
  })
})

// ADR 0025, section 5: an account that is the same for all, the user's own login, says nothing.
test('a team all on the claude.ai login shows no account, in the header or in a column', async ($, on) => {
  const run = { ...RUN, schemaVersion: 7, options: { ...RUN.options, account: 'claude.ai' } }
  await withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(run), [`${PROJECT}/dev-id.jsonl`]: DEV_TRANSCRIPT }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 220 }, surface: 'terminal' })
    const [top, head, dev] = await texts(ui, [/^team forge/, /^ +member/, /developer-01/])
    expect([top, head, dev].join('\n')).not.toMatch(/claude\.ai|account/)
    await ui.unmount()
  })
})

test('a team with no profile draws no profile column and no profile in the header', async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 220 }, surface: 'terminal' })
  const [head] = await texts(ui, [/^ +member/])
  expect(head).not.toContain('account')
  await ui.unmount()
})

test('a branch too long for its column loses its start: the end tells the members apart', () => {
  const now = Date.parse('2026-12-10T19:00:00.000Z')
  const row = (name: string): HubRow => ({ name, persona: 'developer', session: name, isLead: false, isSelf: false, state: 'idle', branch: `rein/backend-refactor-team-07/${name}` })
  const lines = table([row('developer-01'), row('developer-02')], now, 200, W).lines.map(l => l.map(s => s.text).join(''))
  // 41 columns in a column of 34: the head goes, with an ellipsis; both lines still end in the member's name.
  expect(lines[0]).toContain('  …end-refactor-team-07/developer-01  ')
  expect(lines[1]).toContain('  …end-refactor-team-07/developer-02  ')
})

test('a team with no worktree has no branch column', async ($, on) => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  expect((await texts(ui, [/^ +member/]))[0]).not.toContain('branch')
  await ui.unmount()
})

// ------------------------------------------------------------------ the team's quota limit (ADR 0013)

const joined = (segments: { text: string }[]) => segments.map(x => x.text).join('')
const withQuota = (quota: object | undefined, quotaState?: object) => ({ ...RUN, options: { ...RUN.options, quota }, quotaState }) as never

test('a run without a limit has no quota line', () => {
  expect(quotaOf(RUN as never)).toBeUndefined()
  expect(quotaLine(undefined, NOW, W)).toEqual([])
})

test('a ceiling in dollars alone shows the sum and the ceiling, and a stop with no time to wait for', () => {
  const usd = (extra: object = {}) => ({ level: 'stopped', windows: { usd: { level: 'stopped', limit: 100, margins: [10, 5, 2], pct: 100, spent: 20, ceiling: 20, since: NOW, ...extra } } })
  const quota = quotaOf(withQuota({ usd: 20 }, usd()))
  expect(quota).toMatchObject({ level: 'stopped', windows: [], usd: { ceiling: 20, spent: 20 } })
  expect(quota?.heldUntil).toBeUndefined()
  expect(joined(quotaLine(quota, NOW, W))).toBe('team $20/$20 · stop level')
  // Not all the team spends is in the sum.
  expect(joined(quotaLine(quotaOf(withQuota({ usd: 20 }, usd({ spent: 4.1, partial: true, level: 'ok' }))), NOW, W))).toContain('$4.10+/$20')
  // Before the watcher has looked, only the ceiling is known.
  expect(joined(quotaLine(quotaOf(withQuota({ usd: 20 })), NOW, W))).toBe('team –/$20')
})

test('beside a window, a team the dollars hold has no reset to wait for, and after one it says that it is money', () => {
  const state = (extra: object = {}) => ({
    level: 'stopped',
    windows: {
      '5h': { level: 'stopped', limit: 80, margins: [10, 5, 2], pct: 79, resetsAt: NOW + 3_900_000 },
      usd: { level: 'stopped', limit: 100, margins: [10, 5, 2], pct: 99, spent: 19.8, ceiling: 20, since: NOW },
    },
    ...extra,
  })
  const line = (extra?: object) => joined(quotaLine(quotaOf(withQuota({ limits: { '5h': 80 }, usd: 20 }, state(extra))), NOW, W))
  expect(line()).toBe('team 5h 79/80% · $19.80/$20 · stop level')
  // Both windows and the dollars fit the narrowest table, at the stop too.
  const both = { limits: { '5h': 80, '7d': 60 }, usd: 20 }
  const seen = { ...state(), windows: { ...state().windows, '7d': { level: 'ok', limit: 60, margins: [10, 5, 2], pct: 37 } } }
  expect([...joined(quotaLine(quotaOf(withQuota(both, seen)), NOW, W))].length).toBeLessThanOrEqual(80)
  expect(line({ blocked: 'spent' })).toBe(`team 5h 79/80% · $19.80/$20 · stop level · ${W.blocked.spent}`)
})

test('the quota line gives the share and the limit of each window, "–" while no reading is fresh', () => {
  const limits = { '5h': 80, '7d': 60 }
  expect(joined(quotaLine(quotaOf(withQuota({ limits })), NOW, W))).toBe('team 5h –/80% · 7d –/60%')
  const state = { level: 'warn', windows: { '5h': { level: 'warn', limit: 80, margins: [10, 5, 2], pct: 44.4, resetsAt: NOW + 3_600_000 }, '7d': { level: 'ok', limit: 60, margins: [10, 5, 2], pct: 37 } } }
  const quota = quotaOf(withQuota({ limits }, state))
  expect(quota?.level).toBe('warn')
  expect(joined(quotaLine(quota, NOW, W))).toBe('team 5h 44/80% · 7d 37/60%')
})

test('a stopped team says when its window resets, and a state that is not what rein writes is ignored', () => {
  const state = { level: 'stopped', windows: { '5h': { level: 'stopped', limit: 80, margins: [10, 5, 2], pct: 79, resetsAt: NOW + 3_900_000 } } }
  expect(joined(quotaLine(quotaOf(withQuota({ limits: { '5h': 80 } }, state)), NOW, W))).toBe('team 5h 79/80% · stop level · resets in 1h05m')
  expect(quotaOf(withQuota({ limits: { '5h': 80 } }, { level: 'stopped', windows: 'x' }))?.level).toBe('ok')
})

test('a team still held after its reset says why', () => {
  const held = (level: string, extra: object = {}, run: object = {}) => {
    const windows = { '5h': { level, limit: 80, margins: [10, 5, 2], pct: 6, resetsAt: NOW - 60_000 }, '7d': { level: 'ok', limit: 60, margins: [10, 5, 2], pct: 9, resetsAt: NOW + 3_600_000 } }
    return joined(quotaLine(quotaOf({ ...RUN, options: { ...RUN.options, quota: { limits: { '5h': 80, '7d': 60 } } }, quotaState: { level, windows, ...extra }, ...run } as never), NOW, W))
  }
  expect(held('stopped')).toBe('team 5h 6/80% · 7d 9/60% · stop level · window reset, not resumed yet')
  expect(held('stopped', { blocked: 'resumes' })).toBe('team 5h 6/80% · 7d 9/60% · stop level · window reset, not resumed: automatic resumes used up')
  expect(held('checkpointed', { blocked: 'manual' })).toBe('team 5h 6/80% · 7d 9/60% · held · window reset, not resumed: manual resume')
  // A team the user stopped is not waiting for anything.
  expect(held('stopped', {}, { stoppedAt: '2026-12-24T03:00:00Z' })).not.toContain('not resumed')
})

// ------------------------------------------------------------------ the model-call stop of a turn (ADR 0014)

test('the table names the sessions that passed the model-call stop, and says nothing when none did', () => {
  expect(callsOverOf(RUN as never)).toEqual([])
  expect(callsLine([], W)).toEqual([])
  const over = callsOverOf({ ...RUN, modelCallsOver: { 'dev-01': { at: 5 }, 'dev-02': { at: 9, paused: true }, 'a;b': { at: 1 }, '-x': { at: 'n' } } } as never)
  expect(over).toEqual([{ name: 'dev-01', at: 5, paused: false }, { name: 'dev-02', at: 9, paused: true }])
  expect(callsLine(over, W).map(s => s.text).join('')).toBe('model calls dev-01 over the stop · dev-02 paused')
})

// ADR 0019, section 9: a session on a profile the record marks `openai` has no cost in the hub: a dash, and no dollar in any sum.
const openaiRun = (who: { lead?: boolean; dev?: boolean }, api: unknown = 'openai') => ({
  ...RUN,
  schemaVersion: 7,
  lead: who.lead ? { ...RUN.lead, gateway: 'nim' } : RUN.lead,
  options: { ...RUN.options, gateways: { nim: { host: 'https://gw.example.com:443', api } } },
  members: RUN.members.map(m => (who.dev && m.name === 'developer-01' ? { ...m, gateway: 'nim' } : m)),
})

test('a member on an openai profile shows a dash for cost, and the total leaves it out with a +', async ($, on) => {
  await withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(openaiRun({ dev: true })), [`${PROJECT}/dev-id.jsonl`]: DEV_TRANSCRIPT }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [top, dev] = await texts(ui, [/^team forge/, /developer-01/])
    expect(top).toContain('total $1.50+ est.')
    expect(dev).not.toContain('$')
    expect(dev).toMatch(/opus-5-5 +— +1/)
    await ui.unmount()
  })
})

test('when every costed session is on an openai profile the total is a dash', async ($, on) => {
  await withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(openaiRun({ lead: true, dev: true })), [`${PROJECT}/dev-id.jsonl`]: DEV_TRANSCRIPT }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    expect(await texts(ui, [/^team forge/])).toEqual([expect.stringContaining('total — est.')])
    await ui.unmount()
  })
})

// The record can be written by a member: only the exact value `openai` counts.
for (const api of ['anthropic', 1, {}, 'OpenAI', 'openai\u001b[31m']) {
  test(`an api of ${JSON.stringify(api)} in the record changes nothing: the cost shows as before`, async ($, on) => {
    await withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(openaiRun({ dev: true }, api)), [`${PROJECT}/dev-id.jsonl`]: DEV_TRANSCRIPT }, async () => {
      world(on, TEAM_ENV)
      await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
      const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
      expect(await texts(ui, [/^team forge/])).toEqual([expect.stringContaining(`total $${(DEV_COST + 1.5).toFixed(2)} est.`)])
      await ui.unmount()
    })
  })
}

test('the total text: dollars, a dash when only unmeasured sessions have a cost, a + when some were left out', () => {
  const row = (costUsd?: number, costUnknown?: true) => ({ costUsd, costUnknown }) as HubRow
  expect(totalCostText([row(1), row(2)])).toBe('$3.00')
  expect(totalCostText([row(1), row(undefined, true)])).toBe('$1.00+')
  expect(totalCostText([row(undefined, true), row(undefined, true)])).toBe('—')
  expect(totalCostText([row(undefined, true), row()])).toBe('—')
})

test('the totals per model leave the money of an unmeasured session out, and show a dash where no session measured the model', () => {
  const measured = emptyTally()
  const unmeasured = emptyTally()
  addLine(measured, assistant('a', 'claude-opus-5-5', use(1000, 1000), [], '2026-12-10T18:00:00.000Z'))
  addLine(unmeasured, assistant('b', 'claude-opus-5-5', use(1000, 1000), [], '2026-12-10T18:00:00.000Z'), false)
  addLine(unmeasured, assistant('c', 'nvidia/nemo', use(500, 500), [], '2026-12-10T18:00:00.000Z'), false)
  unmeasured.costUnknown = true
  const models = tallyModels([measured, unmeasured])
  const opus = models.find(m => m.model === 'opus-5-5')!
  const nemo = models.find(m => m.model.includes('nemo'))!
  // The tokens of both count, the dollars of the measured one only.
  expect(opus.input).toBe(2000)
  expect(Math.abs(opus.usd - costOf('claude-opus-5-5', use(1000, 1000)).usd)).toBeLessThan(1e-9)
  expect(opus.costUnknown).toBeUndefined()
  expect(nemo).toMatchObject({ input: 500, usd: 0, costUnknown: true })
  const text = (t: ReturnType<typeof modelTable>) => [t!.header, ...t!.lines].map(l => l.map(s => s.text).join(''))
  const lines = text(modelTable(models, 100, W))
  expect(lines.find(l => l.includes('nemo'))).toMatch(/ —$/)
  expect(lines.find(l => l.startsWith('opus-5-5'))).toMatch(/\$/)
  expect(lines.at(-1)).toMatch(/\+$/)
  expect(text(modelTable([nemo], 100, W))[1]).toMatch(/ —$/)
})

// ------------------------------------------------------- status.json (ADR 0020)

/** The writes, removals and renames the hub asked for, over a disk that takes them; `fail` makes every write reject. */
function disk(on: On, fail = false) {
  const done: string[] = []
  const files = new Map<string, string>()
  on('fs.remove', (_, e) => {
    const path = slashed(e.path)
    done.push(`remove ${path}`)
    return { value: { isDeleted: true, version: 0 } }
  })
  on('fs.write', (_, e) => {
    const path = slashed(e.path)
    if (fail) throw new Error('EACCES')
    done.push(`write ${path} ifVersion ${e.ifVersion}`)
    files.set(path, e.text)
    return { value: { isSet: true, version: 1 } }
  })
  on('fs.rename', (_, e) => {
    const from = slashed(e.from)
    const to = slashed(e.to)
    done.push(`rename ${from} ${to}`)
    files.set(to, files.get(from)!)
    files.delete(from)
    return { value: undefined }
  })
  return { done, files }
}

const STATUS = `${STATE}/rein-forge-01/hub/status.json`

test('the hub writes the figures of the team, field by field, through a temporary file of its own', async ($, on) => {
  world(on, TEAM_ENV)
  const { done, files } = disk(on)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const temporary = `${STATE}/rein-forge-01/hub/status.coord-id.tmp`
  expect(done).toEqual([`remove ${temporary}`, `write ${temporary} ifVersion 0`, `rename ${temporary} ${STATUS}`])
  const written = JSON.parse(files.get(STATUS)!)
  expect(Object.keys(written)).toEqual(['version', 'run', 'at', 'sessions'])
  expect(written.run).toBe('rein-forge-01')
  expect(written.at).toBe(NOW)
  expect(written.sessions.map((s: { name: string }) => s.name)).toEqual(['lead', 'developer-01', 'sdd-01', 'qa-01'])
  const developer = written.sessions[1]
  expect(developer).toMatchObject({ state: 'busy', model: 'claude-opus-5-5', contextTokens: 103_005 })
  expect(developer.costUsd.toFixed(5)).toBe(DEV_COST.toFixed(5))
  // Nothing of the account, the session or the transcripts.
  expect(files.get(STATUS)).not.toMatch(/profile|session"|lastTool|persona|isSelf|claude\.ai/)
})

test('the hub draws as before when the status file cannot be written', async ($, on) => {
  world(on, TEAM_ENV)
  const { files } = disk(on, true)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  expect(files.size).toBe(0)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /team forge/ }))?.text).toMatch(/2\/6 active/)
  await ui.unmount()
})

test('the hub writes nothing into a hub folder that is a link, and nothing for a run it cannot read', async ($, on) => {
  const folder = `${STATE}/rein-forge-01/hub`
  FILES[folder] = ''
  LINKS.set(folder, 'other')
  const record = FILES[`${STATE}/rein-forge-01.json`]!
  try {
    const clock = world(on, TEAM_ENV)
    const { done } = disk(on)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    expect(done).toEqual([])
    delete FILES[folder]
    LINKS.delete(folder)
    FILES[`${STATE}/rein-forge-01.json`] = '{'
    await clock.advance(5000)
    expect(done).toEqual([])
  } finally {
    delete FILES[folder]
    LINKS.delete(folder)
    FILES[`${STATE}/rein-forge-01.json`] = record
  }
})

test('the status file says that a session waits, which the hub draws as unknown', async ($, on) => {
  const live = `${HOME}/.claude/sessions/111.json`
  const before = FILES[live]!
  FILES[live] = session(111, 'rein-forge-01-developer-01', 'dev-id', 'waiting', '600')
  try {
    world(on, TEAM_ENV)
    const { files } = disk(on)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const developer = JSON.parse(files.get(STATUS)!).sessions[1]
    expect(developer.name).toBe('developer-01')
    expect(developer.state).toBe('waiting')
    expect(typeof developer.stateSince).toBe('number')
  } finally {
    FILES[live] = before
  }
})

// ------------------------------------------------------------------ a member on another program (ADR 0021)

const OP = { name: 'op-01', persona: 'developer', session: 'rein-forge-01-op-01', host: { kind: 'tmux', id: 't4' }, addedAt: '2026-12-10T13:00:00.000Z', program: { name: 'opencode', session: 'ses_1' }, model: 'openai/gpt-5.1' }
const MIXED = { ...RUN, schemaVersion: 7, members: [...RUN.members, OP] }
const OP_STATE = `${STATE}/rein-forge-01/agents/op-01.json`

const opState = (more: object = {}) =>
  JSON.stringify({ version: 1, run: 'rein-forge-01', member: 'op-01', at: NOW - 1000, state: 'busy', supervisor: { pid: 999 }, model: 'openai/gpt-5.1', contextTokens: 12_000, outTokens: 900, turns: 2, tools: 3, costUsd: 0.5, lastTool: 'bash', lastToolAt: NOW - 120_000, ...more })

/** The top line, the header, the member's line, the totals' line and a Claude member's, with every column shown. */
async function mixed($: Parameters<TestBody>[0], on: On, state: string): Promise<(string | undefined)[]> {
  return withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(MIXED), [OP_STATE]: state }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns: 220 }, surface: 'terminal' })
    const found = await texts(ui, [/^team forge/, /^ +member/, /op-01/, /^opencode +/, /developer-01/])
    await ui.unmount()
    return found
  })
}

test('a member on opencode has its row from its state file: why it waits, the account, and nothing guessed', async ($, on) => {
  const [top, head, op, totals, dev] = await mixed($, on, opState({ state: 'waiting', waitingFor: 'rate-limit', retryAt: NOW + 40_000, stateSince: NOW - 30_000 }))
  expect(top).toContain(`total $${(DEV_COST + 1.5 + 0.5).toFixed(2)} est.`)
  expect(head).toContain(' program ')
  expect(dev).toContain(' claude ')
  // No window in the file: the tokens alone, no percentage, and nothing about compaction.
  expect(op).toMatch(/^◔ +op-01 +developer +opencode +opencode: openai +rate limit · 40s +— +12\.0k +gpt-5\.1 +— +\$0\.50 +2 +3 +900 +— +bash +2m ago$/)
  expect(totals).toMatch(/^opencode +— +900 +— +— +\$0\.50$/)
})

test('a member on opencode with a stale file is exited, and a cost it does not have is in no total', async ($, on) => {
  const [top, , op, totals] = await mixed($, on, opState({ at: NOW - 60_000, costUsd: 0 }))
  expect(op).toMatch(/^✕ +op-01 .* exited +/)
  expect(op).not.toContain('$')
  expect(top).toContain(`total $${(DEV_COST + 1.5).toFixed(2)}+ est.`)
  expect(totals).toMatch(/^opencode +— +900 +— +— +—$/)
})

test('a state file that is a link is not read', async ($, on) => {
  LINKS.set(OP_STATE, 'file')
  try {
    const [, , op, totals] = await mixed($, on, opState())
    expect(op).toMatch(/^✕ +op-01 .* exited +/)
    expect(op).not.toContain('12.0k')
    expect(totals).toBeUndefined()
  } finally {
    LINKS.delete(OP_STATE)
  }
})

// ------------------------------------------------------------------ a process stopped by a signal

test('a member whose process is stopped is stuck, with no time, and counted on the one line', async ($, on) => {
  await withFiles({ '/proc/111/stat': `111 (claude) T ${'0 '.repeat(18)}600 0` }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [dev] = await texts(ui, [/developer-01/])
    await ui.unmount()
    // Its file still says busy, since before it froze.
    expect(dev).toMatch(/^‖ +developer-01 +developer +stuck +[━─]/)
    expect(dev).not.toContain('busy')
    // The one line, which is all a narrow or low terminal shows.
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const line = (await band.find({ type: 'Text', text: /team forge/ }))?.text
    await band.unmount()
    expect(line).toContain('│ 2/6 active · 0 busy · 1 stuck · 1 exited │')
  })
})

test('a status the hub does not know is shown in the word Claude Code uses', async ($, on) => {
  await withFiles({ [`${HOME}/.claude/sessions/111.json`]: session(111, 'rein-forge-01-developer-01', 'dev-id', 'reviewing', '600') }, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [dev] = await texts(ui, [/developer-01/])
    await ui.unmount()
    expect(dev).toMatch(/developer-01 +developer +reviewing 12s /)
  })
})

test('a stopped session of the same name as one that runs does not make the member stuck', async ($, on) => {
  const files = {
    '/proc/111/stat': `111 (claude) T ${'0 '.repeat(18)}600 0`,
    [`${HOME}/.claude/sessions/555.json`]: session(555, 'rein-forge-01-developer-01', 'dev-id', 'busy', '650'),
    '/proc/555/stat': `555 (claude) S ${'0 '.repeat(18)}650 0`,
  }
  await withFiles(files, async () => {
    world(on, TEAM_ENV)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
    const [dev] = await texts(ui, [/developer-01/])
    await ui.unmount()
    expect(dev).toContain('busy')
    expect(dev).not.toContain('stuck')
  })
})

test('a member on opencode whose supervisor or server is stopped is stuck', async ($, on) => {
  const state = opState({ server: { pid: 998, port: 4096 } })
  const files = { '/proc/999/stat': `999 (node) S ${'0 '.repeat(18)}600 0`, '/proc/998/stat': `998 (opencode) T ${'0 '.repeat(18)}600 0` }
  await withFiles(files, async () => {
    const [, , op] = await mixed($, on, state)
    expect(op).toMatch(/^‖ +op-01 +developer +opencode +opencode: openai +stuck +/)
  })
})

// ------------------------------------------------------- where it reads (data.ts)

// Windows sets no HOME, and a Git Bash one of its own: rein says where the team's folders are.
for (const [said, home] of [['with no HOME', {}], ['with another HOME', { HOME: '/c/other' }]] as const) {
  test(`the hub reads and writes the folders rein gives it, ${said}`, async ($, on) => {
    world(on, { ...home, REIN_TEAM_RUN: 'rein-forge-01', REIN_HUB_TEAMS_DIR: STATE, REIN_HUB_CLAUDE_DIR: `${HOME}/.claude` })
    const { files } = disk(on)
    await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
    const written = JSON.parse(files.get(STATUS)!)
    expect(written.sessions.map((s: { name: string }) => s.name)).toEqual(['lead', 'developer-01', 'sdd-01', 'qa-01'])
    expect(written.sessions[1]).toMatchObject({ state: 'busy', contextTokens: 103_005 })
  })
}

// ------------------------------------------------------------------ the team's language

const inPortuguese = { ...RUN, options: { ...RUN.options, lang: 'pt-BR', quota: { limits: { '5h': 80 } } } }

test('a team in Portuguese has its table, its one line and what /team answers in Portuguese', async ($, on) => withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(inPortuguese) }, async () => {
  world(on, TEAM_ENV)
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  const drawn = async () => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, maxRows: 50 }, viewport: ROOMY, surface: 'terminal' })
    const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    await ui.unmount()
    return all
  }
  const open = await drawn()
  expect(open.some(l => /^ +membro .* estado .* modelo .* custo +turnos/.test(l))).toBe(true)
  expect(open.some(l => l.startsWith('equipe forge · rein-forge-01'))).toBe(true)
  expect(open.some(l => l.includes('/6 ativos · 1 removido · '))).toBe(true)
  expect(open.some(l => l.includes('equipe 5h –/80%'))).toBe(true)
  expect(open.some(l => /^atualizado há \d+s · \/team$/.test(l))).toBe(true)
  // Nothing of the table is left in English.
  expect(open.filter(l => /\b(member|state|idle|busy|turns|left|ago|updated|active|removed)\b/.test(l))).toEqual([])
  expect(await teamCommand($)).toMatchObject({ text: 'hub do rein: fechado.' })
  expect((await drawn()).find(l => l.endsWith('│ /team'))).toMatch(/^equipe forge │ \d\/6 ativos · \d ocupados? · 1 saiu │ /)
}))

test('the commands of a team in Portuguese are described in Portuguese, and in English when its record cannot be read', async ($, on) => withFiles({ [`${STATE}/rein-forge-01.json`]: JSON.stringify(inPortuguese) }, async () => {
  const told: (string | undefined)[] = []
  world(on, TEAM_ENV, { told })
  const start = () => $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  await start()
  expect(told.splice(0)).toEqual([PT.commands.team, PT.commands.pause])
  UNREADABLE.add(`${STATE}/rein-forge-01.json`)
  try {
    await start()
  } finally {
    UNREADABLE.clear()
  }
  expect(told).toEqual([W.commands.team, W.commands.pause])
}))

test('in Portuguese the table fits every width, with the columns that English has at 80', () => {
  const states: Partial<HubRow>[] = [{ state: 'busy' }, { state: 'starting' }, { state: 'waiting', program: 'opencode', waitingFor: 'rate-limit', retryAt: NOW + 40_000 }, { state: 'waiting', program: 'opencode', waitingFor: 'person', stateSince: NOW - 3_900_000 }]
  const rows = teamRows().map((row, i) => ({ ...row, ...states[i] }))
  for (const width of [158, 120, 100, 80, 60]) {
    const text = [table(rows, NOW, width, PT)].flatMap(t => [t.header, ...t.lines]).map(l => l.map(s => s.text).join(''))
    expect(Math.max(...text.map(l => [...l].length))).toBeLessThanOrEqual(width)
    // No state and no header is cut.
    expect(text.join('\n')).not.toContain('…')
    expect(text[0]).toMatch(/ turnos$/)
    expect(text[3]).toContain('limitado · 40s')
    expect(text[4]).toContain('pergunta 1h05m')
  }
  // A team as most are, on Claude Code alone: the wider words push no column out.
  const usual = teamRows().map(({ branch: _branch, ...row }) => ({ ...row, compactions: 0 }))
  expect(table(usual, NOW, 80, PT).shown).toEqual(table(usual, NOW, 80, W).shown)
})

test('the other lines of the hub are in Portuguese too', () => {
  const state = { level: 'stopped', windows: { '5h': { level: 'stopped', limit: 80, margins: [10, 5, 2], pct: 81, resetsAt: NOW + 3_900_000 } } }
  expect(joined(quotaLine(quotaOf(withQuota({ limits: { '5h': 80 } }, state)), NOW, PT))).toBe('equipe 5h 81/80% · nível de parada · renova em 1h05m')
  expect(joined(callsLine([{ name: 'dev-01', at: NOW, paused: false }, { name: 'dev-02', at: NOW, paused: true }], PT))).toBe('chamadas ao modelo dev-01 passou da parada · dev-02 em pausa')
})

test('a language the hub has no words for shows English, and any Portuguese shows Portuguese', () => {
  expect(wordsFor('fr')).toBe(W)
  expect(wordsFor(undefined)).toBe(W)
  expect(wordsFor('pt')).toBe(PT)
})

// ------------------------------------------------------------------ /restart (ADR 0033, section 5)

const RUN_DIR = `${HOME}/.local/state/rein/teams/rein-forge-01`
const WAITING = `${RUN_DIR}/waiting/4242`

const restart = ($: Parameters<TestBody>[0], kind: 'composer' | 'bridge' = 'composer') =>
  $.command.run({ command: 'restart', origin: { kind }, presentation: { isFullscreen: false, columns: 120 }, args: '' })

/** The programs `/restart` runs: the rein 4242 that waits, and the client of pid 500 that it started. */
const programs =
  ({ isUp = true, parent = '4242', client = '1 500 /dev/pts/7' } = {}) =>
  (args: readonly string[]) => {
    if (args[0] === '-0') return isUp ? '' : undefined
    if (args[0] === '-o') return args[3] === '500' ? `  ${parent}\n` : '1\n'
    if (args[0] === '/FI') return isUp ? '"node.exe","4242","Console","1","10 K"\n' : 'INFO: No tasks are running.\n'
    return args[0] === 'display-message' ? `${client}\n` : ''
  }

/** A world with a rein waiting for the lead, where `place` says it runs. */
async function waited($: Parameters<TestBody>[0], on: On, place: 'own' | 'terminal', opts: World & { waits?: boolean; env?: Record<string, string> } = {}) {
  const got = { ran: [] as string[][], wrote: [] as NonNullable<World['wrote']>, exits: 0 }
  if (opts.waits !== false) FILES[WAITING] = ''
  const clock = world(on, { ...TEAM_ENV, REIN_LEAD_PLACE: place, ...opts.env }, { tmux: programs(), ...opts, ran: got.ran, wrote: got.wrote })
  on('command.run', { command: 'exit' }, () => {
    got.exits += 1
    return { text: '' }
  })
  await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
  return { ...got, got, clock }
}

const requests = (wrote: { path: string; isRemoval?: true }[]) => wrote.filter(w => !w.isRemoval && w.path.endsWith('/restart-request')).map(w => w.path)

test('/restart is the lead\'s, waits for its turn, and in rein\'s tmux writes the request and detaches the client', async ($, on) => {
  const registered: { name: string; immediate?: boolean }[] = []
  try {
    const w = await waited($, on, 'own', { registered })
    expect(registered.find(c => c.name === 'restart')).toMatchObject({ isTerminalOnly: true })
    expect(registered.find(c => c.name === 'restart')?.immediate).not.toBe(true)
    expect(await restart($)).toEqual({ text: 'rein: answer in your terminal: it asks what waits, then opens the lead again.' })
    expect(requests(w.wrote)).toEqual([`${RUN_DIR}/restart-request`])
    // Whatever was there is removed first, and nothing is written through a link.
    expect(w.wrote.filter(one => one.path.endsWith('/restart-request')).map(one => (one.isRemoval ? 'removed' : one.ifVersion))).toEqual(['removed', 0])
    expect(w.ran.filter(call => call[1] === 'detach-client')).toEqual([['tmux', 'detach-client', '-t', '/dev/pts/7', 'cwd=/']])
  } finally {
    Reflect.deleteProperty(FILES, WAITING)
  }
})

for (const [what, opts] of [
  ['no rein waits', { waits: false }],
  ['the rein that waited is gone', { tmux: programs({ isUp: false }) }],
  // A `tmux attach` of the person's own, beside a rein that waits in another terminal.
  ['this client is none of a waiting rein', { tmux: programs({ parent: '99' }) }],
  ['nobody is on the lead\'s session', { tmux: programs({ client: '0 500 /dev/pts/9' }) }],
] as const) {
  test(`when ${what}, /restart says so and ends nothing`, async ($, on) => {
    try {
      const w = await waited($, on, 'own', opts)
      expect(await restart($)).toEqual({ text: 'rein: no rein waits in this terminal, so nothing ended. Leave with /leave and run rein team attach: it asks there.' })
      expect(requests(w.wrote)).toEqual([])
      expect(w.ran.filter(call => call[1] === 'detach-client')).toEqual([])
    } finally {
      Reflect.deleteProperty(FILES, WAITING)
    }
  })
}

test('in a plain terminal /restart writes the request and ends the session itself', async ($, on) => {
  try {
    const w = await waited($, on, 'terminal')
    expect(await restart($)).toEqual({ text: 'rein: closing this session to open the lead again with the same conversation.' })
    expect(requests(w.wrote)).toEqual([`${RUN_DIR}/restart-request`])
    expect(w.got.exits).toBe(0)
    await w.clock.advance(100)
    expect(w.got.exits).toBe(1)
  } finally {
    Reflect.deleteProperty(FILES, WAITING)
  }
})

test('in a plain terminal with no rein waiting, /restart ends nothing', async ($, on) => {
  const w = await waited($, on, 'terminal', { waits: false })
  expect(await restart($)).toEqual({ text: 'rein: no rein waits for this lead, so nothing ended. Type /exit, then: rein team resume rein-forge-01.' })
  await w.clock.advance(1000)
  expect([requests(w.wrote), w.got.exits]).toEqual([[], 0])
})

test('on native Windows the waiting rein is asked for by tasklist, and any that waits serves', async ($, on) => {
  try {
    const w = await waited($, on, 'own', { env: { OS: 'Windows_NT' } })
    expect((await restart($)).text).toMatch(/^rein: answer in your terminal/)
    expect(w.ran.some(call => call[0] === 'tasklist' && call.includes('PID eq 4242'))).toBe(true)
    expect(w.ran.some(call => call[0] === 'ps' || call[0] === 'kill')).toBe(false)
  } finally {
    Reflect.deleteProperty(FILES, WAITING)
  }
})

test('/restart from a phone ends nothing', async ($, on) => {
  try {
    const w = await waited($, on, 'terminal')
    expect(await restart($, 'bridge')).toEqual({ text: 'rein: /restart works only when you type it in the terminal.' })
    expect(requests(w.wrote)).toEqual([])
  } finally {
    Reflect.deleteProperty(FILES, WAITING)
  }
})

const MEMORY_FILE = '/home/u/.config/rein/projects/shop-1/review/progress.json'
const ended = (left: number) => JSON.stringify({ startedAt: NOW - 80_000, at: NOW, stage: 'done', endedAt: NOW - 1000, items: 6, dealt: 6, usd: 0.21, result: { facts: 3, discarded: 2, left } })

for (const [waiting, said] of [
  [1, 'memory   1 waits for your yes · rein memory · 3 added · 2 discarded · $0.21'],
  [0, 'memory   3 added · 2 discarded · $0.21'],
] as const) {
  test(`the memory has its line under the members, after a blank one: ${waiting} waiting`, async ($, on) => {
    await withFiles({ [MEMORY_FILE]: ended(waiting) }, async () => {
      world(on, { ...TEAM_ENV, REIN_HUB_MEMORY: MEMORY_FILE })
      await $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
      for (const bodyColumns of [80, 130]) {
        const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, bodyColumns }, surface: 'terminal' })
        const { lines } = await tableLines(ui)
        const at = lines.indexOf(said)
        expect(at).toBeGreaterThan(lines.findIndex(l => /sdd-01/.test(l)))
        const box = (await ui.findAll({ type: 'Box' })).filter(b => b.text.startsWith('memory   ')).at(0)
        expect(box?.props.marginTop).toBe(1)
        const coloured = (await ui.findAll({ type: 'Text' })).filter(t => t.props.color === 'warning' && t.text.includes('for your yes'))
        expect(coloured.map(t => t.text)).toEqual(waiting ? ['1 waits for your yes · rein memory'] : [])
        await ui.unmount()
      }
      // Short of room the blank lines go first.
      const ui = await $.ui.mount({ ...TABLE, props: { ...TABLE.props, maxRows: 7 }, surface: 'terminal' })
      const box = (await ui.findAll({ type: 'Box' })).filter(b => b.text.startsWith('memory   ')).at(0)
      expect(box?.props.marginTop).toBe(0)
      expect((await tableLines(ui)).height).toBeLessThanOrEqual(7)
      await ui.unmount()
    })
  })
}
