import { expect, mock, test, type TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { addLine, emptyTally } from '../hooks/format'
import { modelChange } from '../hooks/model-choice'
import { clockThatSkips } from './later'
import { slashed } from './slashed'

const NOW = Date.parse('2026-12-26T12:00:00.000Z')
const HOME = '/home/u'
const CWD = '/work/shop'
const RUN = 'shop-team-01'
const RECORD = `${HOME}/.local/state/rein/teams/${RUN}.json`
const LEAD = `${RUN}-lead-01`
const NAMES = ['devops-01', 'tester-01', 'developer-01']
const PROJECT = `${HOME}/.claude/projects/-work-shop`
const AT = new Date(NOW - 60_000).toISOString()

const record = (lang = 'en') =>
  JSON.stringify({
    schemaVersion: 7,
    run: RUN,
    team: 'team',
    cwd: CWD,
    startedAt: '2026-12-26T11:00:00.000Z',
    lead: { persona: 'lead', session: LEAD },
    members: NAMES.map(name => ({ name, persona: name.replace(/-\d+$/, ''), session: `${RUN}-${name}`, host: { kind: 'tmux', id: name }, addedAt: '2026-12-26T11:00:00.000Z' })),
    options: { lang, permission: 'yolo', model: 'opus' },
    stoppedAt: null,
  })

const answer = (id: string, model: string, at = AT) =>
  JSON.stringify({ type: 'assistant', isSidechain: false, timestamp: at, message: { id, model, usage: { input_tokens: 10, output_tokens: 10 }, content: [{ type: 'text' }] } })
/** As Claude Code writes it when a flagged message moves the session. */
const flagged = (from: string, to: string, at = AT) =>
  JSON.stringify({ type: 'system', subtype: 'model_refusal_fallback', isSidechain: false, scope: 'session', trigger: 'refusal', originalModel: from, fallbackModel: to, timestamp: at })
/** As Claude Code writes what `/model` answered. */
const typed = (name: string, at = AT) => JSON.stringify({ type: 'user', isSidechain: false, timestamp: at, message: { role: 'user', content: `<local-command-stdout>Set model to \`${name}\` and saved as your default for new sessions</local-command-stdout>` } })
const lines = (...all: string[]) => `${all.join('\n')}\n`

/** The team on a fake disk, every member idle, and what the lead was told. `drops`: prompts that do not enter. */
function world(on: On, { lang = 'en', drops = 0 } = {}) {
  const selfName = LEAD
  const files = new Map<string, string>([[RECORD, record(lang)]])
  const set = (pid: number, name: string, status: string) =>
    files.set(`${HOME}/.claude/sessions/${pid}.json`, JSON.stringify({ pid, sessionId: name === selfName ? 'self-id' : `id-${pid}`, cwd: CWD, name, status, procStart: String(pid), statusUpdatedAt: NOW }))
  set(1, LEAD, 'idle')
  NAMES.forEach((name, i) => set(i + 2, `${RUN}-${name}`, 'idle'))
  const status = (name: string, value: string) => set(NAMES.indexOf(name) + 2, `${RUN}-${name}`, value)

  /** A transcript only grows, as on disk. */
  const transcript = (name: string, text: string) => {
    const path = `${PROJECT}/id-${NAMES.indexOf(name) + 2}.jsonl`
    files.set(path, (files.get(path) ?? '') + text)
  }

  const told: string[] = []
  const { clock, skip } = clockThatSkips(on, NOW)
  /** `ms` go by at once, and then what the hub does every few seconds runs once. */
  const pass = async (ms: number) => {
    skip(ms)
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
    if (e.as !== 'bytes') return { value: text }
    // A transcript is read in pieces.
    const from = e.offset ?? 0
    const bytes = new TextEncoder().encode(text).subarray(from, from + (e.length ?? text.length * 4))
    return { value: { base64: (bytes as unknown as { toBase64(): string }).toBase64() } }
  })
  on('fs.stat', (_, e) => {
    const path = slashed(e.path)
    const text = files.get(path)
    if (text === undefined && !isDir(path)) throw missing(path)
    // A text written again is a newer file, as on disk.
    return { value: { kind: text === undefined ? 'dir' : 'file', size: new TextEncoder().encode(text ?? '').length, mtimeMs: NOW + (text?.length ?? 0), isLink: false, version: 1 } }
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
  return { files, clock, pass, told, status, transcript }
}

type Dollar = Parameters<TestBody>[0]
const start = ($: Dollar) => $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
const turnStarts = ($: Dollar, turnId: string) => $.turn.start({ turnId, text: '' } as never)
const turnEnds = ($: Dollar, turnId: string, reason = 'answer') => $.turn.complete({ turnId, reason, answer: '' } as never)

/** The line of the table that names the sessions on another model, and the devops row. */
async function drawn($: Dollar) {
  const viewport = { columns: 180, rows: 50 }
  const props = { isWorking: false, hasSurvey: false, isCollapsed: false, maxRows: 40, bodyColumns: viewport.columns, scroll: { offset: 0, bodyRows: 40 }, view: {} }
  const ui = await $.ui.mount({ plugin: 'rein-hub', component: 'AbovePrompt', props, viewport, surface: 'terminal' })
  const all = (await ui.findAll({ type: 'Text' })).map(one => one.text)
  await ui.unmount()
  return all.join('\n')
}

const statusOf = (files: Map<string, string>) => JSON.parse(files.get(`${HOME}/.local/state/rein/teams/${RUN}/hub/status.json`)!).sessions as { name: string; model?: string; chosenModel?: string; byHand?: boolean }[]

test('a session that a flag moved is marked, written for rein team status and told to the lead once', async ($, on) => {
  const w = world(on)
  w.transcript('devops-01', lines(answer('a', 'claude-opus-5-6'), flagged('claude-opus-5-6', 'claude-opus-4-8'), answer('b', 'claude-opus-4-8')))
  w.transcript('tester-01', lines(typed('Sonnet 5.6'), answer('c', 'claude-sonnet-5-6')))
  w.transcript('developer-01', lines(answer('d', 'claude-opus-5-6')))
  await start($)
  await w.pass(1000)
  await w.pass(5000)
  expect(w.told).toHaveLength(1)
  expect(w.told[0]).toContain('`devops-01` answers with claude-opus-4-8, not opus (`/model opus`), `rein team attach devops-01 --run shop-team-01`')
  expect(w.told[0]).not.toContain('tester-01')
  expect(await drawn($)).toContain('≠ not the chosen model: devops-01 (/model there)')
  const by = Object.fromEntries(statusOf(w.files).map(one => [one.name, one]))
  expect(by['devops-01']).toMatchObject({ model: 'claude-opus-4-8', chosenModel: 'opus' })
  expect(by['tester-01']).toMatchObject({ chosenModel: 'opus', byHand: true })
  expect(by['developer-01']!.chosenModel).toBeUndefined()

  // Put back by hand: nothing to mark. A new flag later is another change.
  w.transcript('devops-01', lines(typed('Opus 5.6'), answer('e', 'claude-opus-5-6')))
  await w.pass(5000)
  expect(await drawn($)).not.toContain('devops-01 (/model there)')
  w.transcript('devops-01', lines(flagged('claude-opus-5-6', 'claude-opus-4-8'), answer('f', 'claude-opus-4-8')))
  await w.pass(5000)
  await w.pass(5000)
  expect(w.told).toHaveLength(2)
})

test('the lead is told in the team\'s language, and again after a prompt that did not enter', async ($, on) => {
  const w = world(on, { lang: 'pt-BR', drops: 1 })
  w.transcript('devops-01', lines(answer('a', 'claude-sonnet-5-6')))
  await start($)
  await w.pass(1000)
  expect(w.told).toEqual([])
  await turnStarts($, 't1')
  await turnEnds($, 't1')
  await w.pass(5000)
  expect(w.told).toHaveLength(1)
  expect(w.told[0]).toContain('responde com claude-sonnet-5-6, não opus (`/model opus`)')
})

test('what a session answers with is compared as aliases and ids say it', () => {
  const tally = (...all: string[]) => {
    const t = emptyTally()
    for (const line of all) addLine(t, line)
    return t
  }
  const of = (chosen: string | undefined, running: string, more: Partial<Parameters<typeof modelChange>[0]> = {}) => modelChange({ chosen, isRenamed: false, startedAt: 0, ...more }, tally(answer('a', running)), [])
  for (const [chosen, running] of [['opus', 'claude-opus-5-6'], ['opus[1m]', 'claude-opus-5-6'], ['best', 'claude-opus-5-6'], ['opusplan', 'claude-sonnet-5-6'], ['default', 'claude-haiku-5-5'], ['claude-opus-5-6[1m]', 'us.anthropic.claude-opus-5-6-v1:0'], ['claude-haiku-5-5', 'claude-haiku-5-5-20261001']] as const)
    expect(of(chosen, running)).toBeUndefined()
  expect(of('opus', 'claude-sonnet-5-6')).toEqual({ chosen: 'opus', running: 'claude-sonnet-5-6' })
  expect(of('claude-opus-5', 'claude-opus-5-6')).toEqual({ chosen: 'claude-opus-5', running: 'claude-opus-5-6' })
  // A gateway's own names say nothing, and no flag passed leaves nothing to compare.
  expect(of('opus', 'claude-sonnet-5-6', { isRenamed: true })).toBeUndefined()
  expect(of(undefined, 'claude-sonnet-5-6')).toBeUndefined()
  // An answer from before the session started again says nothing of how it runs now.
  expect(of('opus', 'claude-sonnet-5-6', { startedAt: NOW })).toBeUndefined()

  // A flag shows within a family and with no model chosen, also after a `/clear` started another transcript.
  const moved = tally(flagged('claude-opus-5-6', 'claude-opus-4-8'), answer('b', 'claude-opus-4-8'))
  const after = tally(answer('c', 'claude-opus-4-8'))
  const none = { chosen: undefined, isRenamed: true, startedAt: 0 }
  expect(modelChange(none, moved, [])).toEqual({ chosen: 'claude-opus-5-6', running: 'claude-opus-4-8' })
  expect(modelChange({ ...none, chosen: 'opus' }, after, [moved])).toEqual({ chosen: 'opus', running: 'claude-opus-4-8' })
  // Asked for by id, the model it was moved to is the chosen one.
  expect(modelChange({ ...none, chosen: 'claude-opus-4-8' }, moved, [])).toBeUndefined()
  // What the person chose holds through a `/clear`, which starts a transcript and keeps the model.
  const opus = { chosen: 'opus', isRenamed: false, startedAt: 0 }
  const byHand = { chosen: 'opus', running: 'claude-sonnet-5-6', byHand: true }
  const chose = tally(typed('Sonnet 5.6'), answer('d', 'claude-sonnet-5-6'))
  expect(modelChange(opus, tally(answer('e', 'claude-sonnet-5-6')), [chose])).toEqual(byHand)
  // …also when the `/clear` came before any answer of the model they chose.
  expect(modelChange(opus, tally(answer('e', 'claude-sonnet-5-6')), [tally(typed('Sonnet 5.6'))])).toEqual(byHand)
  // Between a flag and a `/model` of past conversations, the later one holds.
  const later = new Date(NOW - 30_000).toISOString()
  const flaggedAfter = tally(flagged('claude-opus-5-6', 'claude-sonnet-5-6', later), answer('f', 'claude-sonnet-5-6', later))
  expect(modelChange(opus, tally(answer('g', 'claude-sonnet-5-6')), [chose, flaggedAfter])).toEqual({ chosen: 'opus', running: 'claude-sonnet-5-6' })
  // A `/model` with no answer yet: nothing is known of the model, so nothing is said of it.
  expect(modelChange(opus, tally(typed('Sonnet 5.6'), answer('h', 'claude-sonnet-5-6'), typed('Opus 5.6')), [])).toBeUndefined()
  // A message that quotes the command's words is not the command.
  expect(tally(JSON.stringify({ type: 'user', message: { role: 'user', content: 'he wrote <local-command-stdout>Set model to x' } })).hand).toBeUndefined()
})
