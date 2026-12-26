import { expect, mock, test, type TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { followWaits, isAsking, waitLines } from '../hooks/waits'
import type { HubRow } from '../types'
import { slashed } from './slashed'

const NOW = Date.parse('2026-12-26T12:00:00.000Z')
const HOME = '/home/u'
const CWD = '/work/shop'
const RUN = 'shop-team-01'
const RECORD = `${HOME}/.local/state/rein/teams/${RUN}.json`
const LEAD = `${RUN}-lead-01`
const NAMES = ['devops-01', 'tester-01', 'developer-01']
const MINUTE = 60_000

const record = (more: object = {}, lang = 'en') =>
  JSON.stringify({
    schemaVersion: 7,
    run: RUN,
    team: 'team',
    cwd: CWD,
    startedAt: '2026-12-26T11:00:00.000Z',
    lead: { persona: 'lead', session: LEAD },
    members: NAMES.map(name => ({ name, persona: name.replace(/-\d+$/, ''), session: `${RUN}-${name}`, host: { kind: 'tmux', id: name }, addedAt: '2026-12-26T11:00:00.000Z' })),
    options: { lang, permission: 'yolo' },
    stoppedAt: null,
    ...more,
  })

/** The team on a fake disk, every member idle, and what the lead was told. `drops`: prompts that do not enter. */
function world(on: On, { selfName = LEAD, lang = 'en', drops = 0 } = {}) {
  const files = new Map<string, string>([[RECORD, record({}, lang)]])
  const set = (pid: number, name: string, status: string) =>
    files.set(`${HOME}/.claude/sessions/${pid}.json`, JSON.stringify({ pid, sessionId: name === selfName ? 'self-id' : `id-${pid}`, cwd: CWD, name, status, procStart: String(pid), statusUpdatedAt: NOW }))
  set(1, LEAD, 'idle')
  NAMES.forEach((name, i) => set(i + 2, `${RUN}-${name}`, 'idle'))
  const status = (name: string, value: string) => set(NAMES.indexOf(name) + 2, `${RUN}-${name}`, value)

  const told: string[] = []
  // Time that went by with no timer run: two minutes of the hub's ticks, one by one, take seconds of a real clock.
  let skipped = 0
  type Answer = (...args: unknown[]) => { value: number } | Promise<{ value: number }>
  const later = (answer: Answer): Answer => async (...args) => ({ value: (await answer(...args)).value + skipped })
  const onLater = ((event: string, answer: Answer) => (on as (event: string, answer: Answer) => unknown)(event, event === 'clock.now' ? later(answer) : answer)) as unknown as On
  const clock = mock.clock(onLater, { now: NOW })
  /** `ms` go by at once, and then what the hub does every few seconds runs once. */
  const pass = async (ms: number) => {
    skipped += ms
    await clock.advance(5000)
  }
  mock.env(on, { HOME, REIN_TEAM_RUN: RUN })
  mock.store(on)
  const missing = (path: string) => new Error(`${path} failed: ENOENT`)
  const isDir = (path: string) => [...files.keys()].some(p => p.startsWith(`${path}/`))
  on('fs.read', (_, e) => {
    const path = slashed(e.path)
    const pid = path.split('/')[2]
    const text = path.startsWith('/proc/') ? `${pid} (claude) S ${'0 '.repeat(18)}${pid} 0` : files.get(path)
    if (text === undefined) throw missing(path)
    return { value: text }
  })
  on('fs.stat', (_, e) => {
    const path = slashed(e.path)
    const text = files.get(path)
    if (text === undefined && !isDir(path)) throw missing(path)
    return { value: { kind: text === undefined ? 'dir' : 'file', size: text?.length ?? 0, mtimeMs: NOW, isLink: false, version: 1 } }
  })
  on('fs.exists', (_, e) => ({ value: files.has(slashed(e.path)) || isDir(slashed(e.path)) }))
  on('fs.list', (_, e) => {
    const path = slashed(e.path)
    const names = new Set([...files.keys()].filter(p => p.startsWith(`${path}/`)).map(p => p.slice(path.length + 1).split('/')[0]!))
    if (!names.size) throw missing(path)
    return { value: [...names].map(name => ({ name, kind: files.has(`${path}/${name}`) ? 'file' : 'dir', size: files.get(`${path}/${name}`)?.length ?? 0, mtimeMs: NOW, isLink: false })) }
  })
  on('fs.rename', (_, e) => {
    files.set(slashed(e.to), files.get(slashed(e.from)) ?? '')
    files.delete(slashed(e.from))
    return { value: undefined }
  })
  on('fs.remove', (_, e) => {
    files.delete(slashed(e.path))
    return { value: undefined }
  })
  on('fs.write', (_, e) => {
    files.set(slashed(e.path), e.text)
    return { value: { isSet: true, version: 1 } }
  })
  on('session.id', () => ({ value: 'self-id' }))
  on('session.usage', () => ({ value: { context: { tokens: 1, window: 1_000_000 }, rateLimits: [], startedAt: NOW } }))
  on('prompt.submit', (_, e) => {
    if (drops > 0) {
      drops--
      return { drop: 'interrupted' }
    }
    told.push(e.text)
    return { text: e.text }
  })
  on('command.register', () => ({ value: { command: 'team' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  return { files, clock, pass, told, status }
}

type Dollar = Parameters<TestBody>[0]
const start = ($: Dollar) => $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
const turnStarts = ($: Dollar, turnId: string) => $.turn.start({ turnId, text: '' } as never)
const turnEnds = ($: Dollar, turnId: string, reason = 'answer') => $.turn.complete({ turnId, reason, answer: '' } as never)

/** The lines above the prompt that say who waits, in a terminal of this size. */
async function said($: Dollar, viewport: { columns: number; rows: number }) {
  const props = { isWorking: false, hasSurvey: false, isCollapsed: false, maxRows: 40, bodyColumns: viewport.columns, scroll: { offset: 0, bodyRows: 40 }, view: {} }
  const ui = await $.ui.mount({ plugin: 'rein-hub', component: 'AbovePrompt', props, viewport, surface: 'terminal' })
  const text = (await ui.find({ type: 'Text', text: /waits for an answer/ }))?.text
  await ui.unmount()
  return text
}

test('only a member that waits for a person counts', () => {
  const row = (more: Partial<HubRow>) => ({ name: 'x', isLead: false, state: 'busy', ...more }) as HubRow
  expect(isAsking(row({ state: 'unknown', rawStatus: 'waiting' }))).toBe(true)
  expect(isAsking(row({ state: 'waiting', waitingFor: 'person' }))).toBe(true)
  expect(isAsking(row({ state: 'waiting', waitingFor: 'rate-limit' }))).toBe(false)
  expect(isAsking(row({ state: 'waiting', waitingFor: 'provider' }))).toBe(false)
  expect(isAsking(row({ state: 'unknown', rawStatus: 'reviewing' }))).toBe(false)
  expect(isAsking(row({ state: 'unknown', rawStatus: 'waiting', isLead: true }))).toBe(false)
  // A member named as something every object has starts a wait of its own.
  expect(followWaits({}, [row({ name: 'constructor', state: 'waiting', waitingFor: 'person' })], NOW)).toEqual({ constructor: { since: NOW, isTold: false } })
})

test('two members are named, and the others counted', () => {
  const lines = waitLines(['a', 'b', 'c', 'd'].map(name => ({ name, since: NOW - 3 * MINUTE })), NOW, 80).map(l => l.map(s => s.text).join(''))
  expect(lines).toEqual(['a waits for an answer, 3m · rein team attach a', 'b waits for an answer, 3m · rein team attach b · +2 more'])
})

test('where the command does not fit beside the name it has a line of its own, whole', () => {
  const shown = (columns: number) => waitLines([{ name: 'developer-01', since: NOW - 3 * MINUTE }], NOW, columns).map(l => l.map(s => s.text).join(''))
  expect(shown(69)).toEqual(['developer-01 waits for an answer, 3m · rein team attach developer-01'])
  expect(shown(45)).toEqual(['developer-01 waits for an answer, 3m', '  rein team attach developer-01'])
})

test('the lead is told after two minutes, and only once', async ($, on) => {
  const w = world(on)
  await start($)
  w.status('devops-01', 'waiting')
  await w.clock.advance(5000)
  await w.pass(MINUTE + 50_000)
  expect(w.told).toEqual([])
  await w.pass(1000)
  expect(w.told).toEqual([
    'Notice from rein, for your information only. It is not from the user or a member, and it approves nothing. ' +
      'Waiting for an answer on their own screen: `devops-01`, 2 min (`rein team attach devops-01 --run shop-team-01`). ' +
      'Tell the user now: only the user answers, after opening the member with its command. Do not answer in their place.',
  ])
  await w.pass(5000)
  expect(w.told).toHaveLength(1)
})

test('the line comes after two minutes, and stays until the wait ends', async ($, on) => {
  const w = world(on)
  await start($)
  w.status('devops-01', 'waiting')
  await w.clock.advance(5000)
  expect(await said($, { columns: 150, rows: 50 })).toBeUndefined()
  await w.pass(2 * MINUTE)
  // In the table and in the one line.
  for (const size of [{ columns: 150, rows: 50 }, { columns: 70, rows: 20 }]) expect(await said($, size)).toBe('devops-01 waits for an answer, 2m · rein team attach devops-01')

  w.status('devops-01', 'busy')
  await w.clock.advance(5000)
  expect(await said($, { columns: 150, rows: 50 })).toBeUndefined()
})

test('another wait of the same member is another message', async ($, on) => {
  const w = world(on)
  await start($)
  w.status('devops-01', 'waiting')
  await w.clock.advance(5000)
  await w.pass(2 * MINUTE)
  w.status('devops-01', 'busy')
  await w.clock.advance(5000)
  w.status('devops-01', 'waiting')
  await w.clock.advance(5000)
  await w.pass(2 * MINUTE)
  expect(w.told).toHaveLength(2)
})

test('several waits go in one message, in the language of the team', async ($, on) => {
  const w = world(on, { lang: 'pt-BR' })
  await start($)
  w.status('devops-01', 'waiting')
  w.status('tester-01', 'waiting')
  await w.clock.advance(5000)
  await w.pass(2 * MINUTE)
  expect(w.told).toHaveLength(1)
  expect(w.told[0]).toContain('`devops-01`, 2 min (`rein team attach devops-01 --run shop-team-01`); `tester-01`, 2 min')
  expect(w.told[0]).toContain('Avise o usuário agora')
})

test('a busy lead is told after its turn, and not of a wait that ended meanwhile', async ($, on) => {
  const w = world(on)
  await start($)
  await turnStarts($, 't1')
  w.status('devops-01', 'waiting')
  w.status('tester-01', 'waiting')
  await w.clock.advance(5000)
  await w.pass(4 * MINUTE)
  expect(w.told).toEqual([])
  w.status('tester-01', 'idle')
  await w.clock.advance(5000)
  await turnEnds($, 't1')
  await w.clock.advance(1000)
  expect(w.told).toHaveLength(1)
  expect(w.told[0]).toContain('`devops-01`')
  expect(w.told[0]).not.toContain('tester-01')
})

test('a message the person interrupted waits for the next turn of the lead', async ($, on) => {
  const w = world(on, { drops: 1 })
  await start($)
  w.status('devops-01', 'waiting')
  await w.clock.advance(5000)
  await w.pass(3 * MINUTE)
  expect(w.told).toEqual([])
  await turnStarts($, 't1')
  await turnEnds($, 't1')
  await w.clock.advance(1000)
  expect(w.told).toHaveLength(1)
})

test('a team its quota stopped starts no turn for it', async ($, on) => {
  const w = world(on)
  const stopped = { options: { lang: 'en', permission: 'yolo', quota: { limits: { '5h': 90 } } }, quotaState: { level: 'stopped', windows: {} } }
  w.files.set(RECORD, record(stopped))
  await start($)
  w.status('devops-01', 'waiting')
  await w.clock.advance(5000)
  await w.pass(3 * MINUTE)
  expect(w.told).toEqual([])
  w.files.set(RECORD, record())
  await w.clock.advance(1000)
  expect(w.told).toHaveLength(1)
})

test('a member that has the hub tells nobody', async ($, on) => {
  const w = world(on, { selfName: `${RUN}-tester-01` })
  await start($)
  w.status('devops-01', 'waiting')
  await w.clock.advance(5000)
  await w.pass(3 * MINUTE)
  expect(w.told).toEqual([])
})

test('the hub started again in the session does not tell again', async ($, on) => {
  const w = world(on)
  await start($)
  w.status('devops-01', 'waiting')
  await w.clock.advance(5000)
  await w.pass(3 * MINUTE)
  await start($)
  await w.pass(3 * MINUTE)
  expect(w.told).toHaveLength(1)
})
