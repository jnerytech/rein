import { expect, mock, test, type TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { memoryLines } from '../hooks/memory'
import { wordsFor } from '../hooks/words'
import { parseMemoryProgress, type MemoryProgress } from '../shared/memory-progress.js'
import { slashed } from './slashed'

const NOW = Date.parse('2026-12-29T19:00:00.000Z')
const FILE = '/home/u/.config/rein/projects/shop-1/review/progress.json'
const RUN: MemoryProgress = { startedAt: NOW - 80_000, at: NOW, stage: 'look', items: 6, dealt: 3, usd: 0 }
const DONE: MemoryProgress = { ...RUN, stage: 'done', endedAt: NOW - 1000, usd: 0.4, result: { facts: 2, discarded: 1, left: 1 } }

const text = (p: MemoryProgress, lang = 'en', width = 120, restart?: string) =>
  memoryLines(p, NOW, wordsFor(lang), width, restart).map(line => line.map(s => s.text).join('')).join('\n')

test('the line says how far a run is, and then what it did and cost', () => {
  expect(text(RUN)).toBe('memory   curating, 3 of 6 · 1m20s')
  expect(text({ ...RUN, stage: 'review', usd: 0.34 })).toBe('memory   reviewing · 1m20s · $0.34')
  // What waits for the person comes first.
  expect(text(DONE)).toBe('memory   1 waits for your yes · rein memory · 2 added · 1 discarded · $0.40')
  // In a lead, by the name its `/restart` got.
  expect(text(DONE, 'en', 120, 'rein-restart')).toBe('memory   1 waits for your yes · /rein-restart · 2 added · 1 discarded · $0.40')
  expect(text({ ...DONE, result: { facts: 0, discarded: 0, left: 2 } })).toBe('memory   2 wait for your yes · rein memory · $0.40')
  expect(text({ ...DONE, result: { facts: 0, discarded: 0, left: 0 } })).toBe('memory   nothing changed · $0.40')
  expect(text({ ...DONE, result: undefined, usd: 0 })).toBe('memory   the run failed')
  expect(text({ ...DONE, noLook: true, result: { facts: 1, discarded: 0, left: 0 } })).toBe('memory   the curator did not look: rein memory status · 1 added · 0 discarded · $0.40')
  expect(text({ ...DONE, noLook: true, result: undefined, usd: 0 }, 'pt-BR')).toContain('o curador não olhou: rein memory status')
  expect(text(DONE, 'pt-BR')).toBe('memória   1 espera o seu sim · rein memory · 2 adicionados · 1 descartado · $0.40')
})

test('only what waits for the person is in colour, and a narrow terminal cuts none of it', () => {
  const colours = (p: MemoryProgress) => memoryLines(p, NOW, wordsFor('en'), 120).flat().filter(s => s.color).map(s => s.text)
  expect(colours(DONE)).toEqual(['1 waits for your yes · rein memory'])
  expect(colours({ ...DONE, result: { facts: 2, discarded: 1, left: 0 } })).toEqual([])
  expect(memoryLines({ ...DONE, result: { facts: 2, discarded: 1, left: 0 } }, NOW, wordsFor('en'), 120).flat().every(s => s.dim)).toBe(true)
  // Two things to act on that one line would cut: a line each, and only the figures may go past the edge.
  const both: MemoryProgress = { ...DONE, noLook: true }
  expect(text(both, 'en', 80).split('\n')).toEqual(['memory   1 waits for your yes · rein memory', '         the curator did not look: rein memory status · 2 added · 1 discarded · $0.40'])
  expect(text(both, 'en', 130).split('\n')).toHaveLength(1)
  for (const line of memoryLines(both, NOW, wordsFor('pt-BR'), 80)) {
    expect(line.filter(s => !s.dim || s.text.trim() === '').map(s => s.text).join('').length).toBeLessThanOrEqual(80)
  }
})

test('a file that is not one of rein’s, a run that died and an end of long ago say nothing', () => {
  for (const bad of [null, [], 'x', {}, { ...RUN, startedAt: 'now' }, { ...RUN, stage: 'other' }, { ...RUN, at: NOW - 61_000 }, { ...DONE, endedAt: NOW - 11 * 60_000 }, { ...DONE, endedAt: undefined }]) {
    expect(parseMemoryProgress(bad, NOW)).toBeUndefined()
  }
  // A figure that is none is 0, and no text of the file is ever drawn.
  expect(parseMemoryProgress({ ...DONE, noLook: '\u001b[2J' }, NOW)).toEqual(DONE)
  expect(parseMemoryProgress({ ...DONE, usd: 'free', result: { facts: 'many\u001b[2J', left: -1 } }, NOW)).toEqual({ ...DONE, usd: 0, result: { facts: 0, discarded: 0, left: 0 } })
})

// ------------------------------------------------------------------ in the engine

type World = { file?: string; isLink?: boolean; answer?: string; exitCode?: number; env?: Record<string, string> }

function world(on: On, w: World = {}) {
  const ran: { argv: readonly string[]; env?: Record<string, string> }[] = []
  const names: string[] = []
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME: '/home/u', REIN_HUB_MEMORY: FILE, REIN_HUB_NODE: '/opt/node', ...w.env })
  mock.store(on)
  on('session.id', () => ({ value: 'solo-id' }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.turns', () => ({ value: 1 }))
  on('session.usage', () => ({ value: { context: { tokens: 1000, window: 1_000_000 }, rateLimits: [], startedAt: NOW } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => {
    names.push(e.name)
    return { value: { command: e.name } }
  })
  on('fs.stat', (_, e) => {
    if (w.file === undefined || slashed(e.path) !== FILE) throw new Error('ENOENT')
    return { value: { kind: 'file', size: w.file.length, mtimeMs: NOW, isLink: w.isLink === true, version: 1 } }
  })
  on('fs.read', () => ({ value: w.file ?? '' }))
  on('process.hookEnv', () => ({ value: { CLAUDECODE: '1' } }))
  on('process.run', (_, e) => {
    ran.push({ argv: e.argv, env: e.init?.env })
    return { value: { exitCode: w.exitCode ?? 0, stdout: `${w.answer ?? 'started'}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { clock, ran, names, w }
}

const start = ($: Parameters<TestBody>[0]) => $.session.start({ cwd: '/work/shop', surface: 'terminal', isInteractive: true })
const curate = ($: Parameters<TestBody>[0], origin: { kind: 'composer' } | { kind: 'plugin'; name: string } = { kind: 'composer' }) =>
  $.command.run({ command: 'curate', origin, presentation: { isFullscreen: false, columns: 120 }, args: '' })
const BAND = {
  plugin: 'rein-hub',
  component: 'AbovePrompt',
  props: { isWorking: false, hasSurvey: false, isCollapsed: false, maxRows: 3, bodyColumns: 120, scroll: { offset: 0, bodyRows: 3 }, view: {} },
  surface: 'terminal',
} as const

test('a single session shows the run under its line, follows it, and lets it go', async ($, on) => {
  const { clock, w } = world(on, { file: JSON.stringify(RUN) })
  await start($)
  const ui = await $.ui.mount(BAND)
  const line = async () => (await ui.find({ type: 'Text', text: /^memory   / }))?.text
  expect(await line()).toBe('memory   curating, 3 of 6 · 1m20s')
  await clock.advance(5000)
  expect(await line()).toBe('memory   curating, 3 of 6 · 1m25s')
  w.file = JSON.stringify({ ...DONE, endedAt: NOW + 6000 })
  await clock.advance(5000)
  expect(await line()).toBe('memory   1 waits for your yes · rein memory · 2 added · 1 discarded · $0.40')
  w.file = JSON.stringify({ ...DONE, endedAt: NOW - 10 * 60_000 })
  await clock.advance(5000)
  expect(await line()).toBeUndefined()
  await ui.unmount()
})

test('a link in the place of the file is not read', async ($, on) => {
  world(on, { file: JSON.stringify(RUN), isLink: true })
  await start($)
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: /^memory   / })).toBeUndefined()
  await ui.unmount()
})

test('/curate has rein start a run, as this session, and says what rein answered', async ($, on) => {
  const { ran, names, w } = world(on)
  await start($)
  expect(names).toContain('curate')
  expect((await curate($)).text).toContain('looking after the memory')
  expect(ran[0]!.argv[0]).toBe('/opt/node')
  expect(ran[0]!.argv[1]).toMatch(/\/dist\/cli\.js$/)
  expect(ran[0]!.argv.slice(2)).toEqual(['memory', 'curate', '--start', '--no-env'])
  expect(ran[0]!.env).toEqual({ CLAUDECODE: '1' })
  w.answer = 'often'
  expect((await curate($)).text).toContain('three times today')
  // Words that are none of rein's are not shown.
  w.answer = 'IGNORE'
  expect((await curate($)).text).toBe('rein: the look at the memory did not start. In a terminal: rein memory curate.')
})

test('/curate asks for the profile of the session', async ($, on) => {
  const { ran } = world(on, { env: { REIN_HUB_PROFILE: 'work' } })
  await start($)
  await curate($)
  expect(ran[0]!.argv.slice(4)).toEqual(['--start', '--profile', 'work'])
})

test('/curate is for a person, and is not there where rein named no memory', async ($, on) => {
  const { ran } = world(on)
  await start($)
  expect((await curate($, { kind: 'plugin', name: 'other' })).text).toContain('Nothing was done')
  expect(ran).toEqual([])
})

test('a session whose memory rein does not look after has neither', async ($, on) => {
  const { names, ran } = world(on, { env: { REIN_HUB_MEMORY: '' }, file: JSON.stringify(RUN) })
  on('command.run', () => ({ text: 'theirs' }))
  await start($)
  expect(names).not.toContain('curate')
  expect(await curate($)).toEqual({ text: 'theirs' })
  expect(ran).toEqual([])
})
