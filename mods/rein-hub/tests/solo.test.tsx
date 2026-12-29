import { expect, mock, test, type TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { soloBand, soloLines } from '../hooks/solo-view'
import type { Segment } from '../hooks/table'
import type { SoloSnapshot } from '../types'
import { wordsFor } from '../hooks/words'

const W = wordsFor('en')

const NOW = Date.parse('2026-12-10T19:00:00.000Z')
const joined = (segs: readonly Segment[]): string => segs.map(s => s.text).join('')

const SNAP: SoloSnapshot = {
  model: 'claude-opus-5-5',
  effort: 'medium',
  contextTokens: 83_000,
  window: 1_000_000,
  compactAt: 230_000,
  compact: 'on',
  costUsd: 1.234,
  turns: 14,
  rateLimits: [
    { kind: 'five_hour', percentUsed: 44, resetsAt: NOW + 2 * 3_600_000 + 10 * 60_000 },
    { kind: 'seven_day', percentUsed: 96, resetsAt: NOW + 3 * 86_400_000 },
  ],
  at: NOW,
}

test('the band says model, context, cost, turns and limits with their renewals on one line', () => {
  expect(joined(soloBand(SNAP, NOW))).toBe(
    'rein · opus-5-5 · medium │ ctx 83k/230k 36% · 147k left │ $1.23 est. · 14 turns │ 5h 44% (2h10m) · 7d 96% (3d) │ /hub',
  )
})

test('a short line drops pieces, lowest first, and never wraps', () => {
  const at = (columns: number) => joined(soloBand(SNAP, NOW, columns))
  const full = at(Infinity)
  expect(at(full.length)).toBe(full)
  // The model goes first, then the turns, then `/hub`, the name, the cost and the limits; the context stays.
  expect(at(full.length - 1)).toBe('rein │ ctx 83k/230k 36% · 147k left │ $1.23 est. · 14 turns │ 5h 44% (2h10m) · 7d 96% (3d) │ /hub')
  expect(at(80)).toBe('rein │ ctx 83k/230k 36% · 147k left │ $1.23 est. │ 5h 44% (2h10m) · 7d 96% (3d)')
  expect(at(60)).toBe('ctx 83k/230k 36% · 147k left │ 5h 44% (2h10m) · 7d 96% (3d)')
  expect(at(20)).toBe('ctx 83k/230k 36% · 147k left')
  for (const n of [20, 40, 60, 80, 100, 160]) expect([...at(n)].length).toBeLessThanOrEqual(Math.max(n, 28))
})

test('an old reading shows how old, from a minute on', () => {
  expect(joined(soloBand(SNAP, NOW, Infinity, 2 * 60_000)).endsWith(' /hub · 2m')).toBe(true)
  expect(joined(soloBand(SNAP, NOW))).not.toMatch(/ · \d+[ms]$/)
})

test('the details have a line per thing, the limits with when they renew, and past 95% a limit is red', () => {
  const lines = soloLines(SNAP, NOW, 60)
  expect(lines.map(joined)).toEqual([
    'rein · opus-5-5 · medium',
    'ctx 83k/230k 36% · 147k left',
    expect.stringMatching(/^━+─+$/),
    '$1.23 est. · 14 turns',
    '5h 44% (2h10m) · 7d 96% (3d)',
  ])
  expect(lines[4]!.find(s => s.text === '96%')?.color).toBe('error')
})

test('context turns yellow then red as it nears the compact point, and warns when little is left', () => {
  const colorOf = (tokens: number) => soloBand({ ...SNAP, contextTokens: tokens }, NOW).find(s => s.text.includes('k/230k'))?.color
  expect([colorOf(80_000), colorOf(150_000), colorOf(210_000)]).toEqual(['success', 'warning', 'error'])
  const near = soloBand({ ...SNAP, contextTokens: 215_000 }, NOW).find(s => s.text.endsWith(W.left))
  expect(near?.color).toBe('warning')
})

test('with auto-compact off the context is against the window, and says so', () => {
  const s = { ...SNAP, compact: 'off' as const, compactAt: undefined }
  expect(joined(soloBand(s, NOW))).toContain('ctx 83k/1M 8% · compact off')
})

test('an account with no limits, no cost and one turn shows only what it has', () => {
  const s = { ...SNAP, rateLimits: [], costUsd: undefined, turns: 1, effort: undefined }
  expect(joined(soloBand(s, NOW))).toBe('rein · opus-5-5 │ ctx 83k/230k 36% · 147k left │ 1 turn │ /hub')
})

// ------------------------------------------------------------------ in the engine

const BAND = {
  plugin: 'rein-hub',
  component: 'AbovePrompt',
  props: { isWorking: false, hasSurvey: false, isCollapsed: false, maxRows: 3, bodyColumns: 120, scroll: { offset: 0, bodyRows: 3 }, view: {} },
} as const

/** The session's own nouns beneath the plugin. `opens` counts the panes asked for: the hub asks for none. */
function solo(on: On, env: Record<string, string>, failing = { is: false }, taken: string[] = []) {
  const opens: object[] = []
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, env)
  mock.store(on)
  on('session.id', () => ({ value: 'solo-id' }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.turns', () => ({ value: 14 }))
  on('session.usage', (_, e) => {
    if (failing.is) throw new Error('no reading')
    return {
    value: {
      context: {
        tokens: 83_000,
        window: 1_000_000,
        ...(e?.breakdown ? { breakdown: { isAutoCompactEnabled: true, autoCompactThreshold: 230_000 } as never } : {}),
      },
      cost: { usd: 1.234 },
      rateLimits: [{ kind: 'five_hour', percentUsed: 44, resetsAt: new Date(NOW + 2 * 3_600_000).toISOString() }],
      startedAt: NOW - 60_000,
    },
    }
  })
  const told: (string | undefined)[] = []
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('command.register', (_, e) => {
    if (taken.includes(e.name)) throw new Error(`/${e.name} is taken`)
    told.push(e.description)
    return { value: { command: 'hub' } }
  })
  on('ui.open', (_, e) => {
    opens.push(e)
    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return { clock, failing, opens, told, toasts }
}

const start = ($: Parameters<TestBody>[0]) => $.session.start({ cwd: '/work/rein', surface: 'terminal', isInteractive: true })
const hub = ($: Parameters<TestBody>[0]) => $.command.run({ command: 'hub', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 }, args: '' })

/** The line that stands above the prompt, or the first line of what stands there instead. */
async function above($: Parameters<TestBody>[0]) {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  return texts
}

const LINE = 'rein · opus-5-5 │ ctx 83k/230k 36% · 147k left │ $1.23 est. · 14 turns │ 5h 44% (2h00m) │ /hub'

test('a session with no team starts on the one line; /hub puts the details in its place, and the next /hub back', async ($, on) => {
  const { opens } = solo(on, { HOME: '/home/u' })
  await start($)
  expect(await above($)).toContain(LINE)
  expect(await hub($)).toEqual(expect.objectContaining({ text: W.opened }))
  const open = await above($)
  expect(open).toContain('rein · opus-5-5')
  expect(open).toContain('ctx 83k/230k 36% · 147k left')
  expect(open.at(-1)).toBe('updated 0s · /hub')
  // The line is not said twice.
  expect(open).not.toContain(LINE)
  expect(await hub($)).toEqual(expect.objectContaining({ text: W.closed }))
  expect(await above($)).toContain(LINE)
  // Never the engine's pane, which it would draw in a box.
  expect(opens).toEqual([])
})

test('the band fits the width it is given', async ($, on) => {
  solo(on, { HOME: '/home/u' })
  await start($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 60 }, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /^ctx/ }))?.text).toBe('ctx 83k/230k 36% · 147k left │ $1.23 est. │ 5h 44% (2h00m)')
  await band.unmount()
})

test('the details draw the figures', async ($, on) => {
  solo(on, { HOME: '/home/u', REIN_EFFORT: 'high' })
  await start($)
  await hub($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^rein · / }))?.text).toBe('rein · opus-5-5 · high')
  expect((await ui.find({ type: 'Text', text: /^\$1/ }))?.text).toBe('$1.23 est. · 14 turns')
  await ui.unmount()
})

test('the details and the line say the account rein gave, and only its characters', async ($, on) => {
  solo(on, { HOME: '/home/u', REIN_EFFORT: 'high', REIN_ACCOUNT: 'acme (gateway.example.com:443)\u001b[31m' })
  await start($)
  await hub($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^rein · / }))?.text).toBe('rein · opus-5-5 · high · acme (gateway.example.com:443)[31m')
  await ui.unmount()
  await hub($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /^rein ·/ }))?.text).toContain('acme (gateway.example.com:443)')
  await band.unmount()
})

// ADR 0025, section 5.
test("the user's own claude.ai login is not said, in the line or in the details", async ($, on) => {
  solo(on, { HOME: '/home/u', REIN_EFFORT: 'high', REIN_ACCOUNT: 'claude.ai' })
  await start($)
  await hub($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^rein · / }))?.text).toBe('rein · opus-5-5 · high')
  await ui.unmount()
  await hub($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /^rein ·/ }))?.text).not.toContain('claude.ai')
  await band.unmount()
})

test('the age mark counts from the last good reading, not from the last change of a figure', async ($, on) => {
  const { clock, failing } = solo(on, { HOME: '/home/u' })
  await start($)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'terminal' })
  const mark = async () => ((await band.find({ type: 'Text', text: /^rein ·/ }))?.text ?? '').match(/ · (\d+m)$/)?.[1]
  // Five minutes of good readings with the same figures: no mark.
  await clock.advance(5 * 60_000)
  expect(await mark()).toBeUndefined()
  // One failed reading right after a good one: still no mark.
  failing.is = true
  await clock.advance(5000)
  expect(await mark()).toBeUndefined()
  // A minute of failures: the mark shows.
  await clock.advance(60_000)
  expect(await mark()).toBe('1m')
  // The first good reading takes it away.
  failing.is = false
  await clock.advance(5000)
  expect(await mark()).toBeUndefined()
  await band.unmount()
})

test('a team lead keeps the team hub: no solo line', async ($, on) => {
  solo(on, { HOME: '/home/u', REIN_TEAM_RUN: 'rein-forge-01' })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await start($)
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text' }))?.text).toBe('engine')
  await band.unmount()
})

async function costLine($: Parameters<TestBody>[0], on: On, env: Record<string, string>): Promise<string | undefined> {
  solo(on, { HOME: '/home/u', ...env })
  await start($)
  await hub($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const text = (await ui.find({ type: 'Text', text: /turns$/ }))?.text
  await ui.unmount()
  return text
}

test('REIN_COST=unknown shows a dash in the place of the cost', async ($, on) => {
  expect(await costLine($, on, { REIN_COST: 'unknown' })).toBe('— · 14 turns')
})

test('any other REIN_COST, or none, shows the cost as before', async ($, on) => {
  expect(await costLine($, on, { REIN_COST: 'other' })).toBe('$1.23 est. · 14 turns')
})

test('a session rein started in Portuguese has its line, its details and its answers in Portuguese', async ($, on) => {
  const { told } = solo(on, { HOME: '/home/u', REIN_HUB_LANG: 'pt-BR' })
  await start($)
  expect(told).toEqual([wordsFor('pt').commands.team, wordsFor('pt').commands.pause, wordsFor('pt').commands.hub])
  expect(await above($)).toContain('rein · opus-5-5 │ ctx 83k/230k 36% · 147k livre │ $1.23 est. · 14 turnos │ 5h 44% (2h00m) │ /hub')
  expect(await hub($)).toEqual(expect.objectContaining({ text: 'hub do rein: aberto.' }))
  expect((await above($)).at(-1)).toBe('atualizado há 0s · /hub')
})

test("where the person has a /hub, theirs runs, and rein's is /rein-hub, named in the line and said once", async ($, on) => {
  const world = solo(on, { REIN_SOLO_PERSONA: 'developer' }, { is: false }, ['hub'])
  on('command.run', () => ({ text: 'theirs' }))
  await start($)
  expect(await hub($)).toEqual({ text: 'theirs' })
  expect(world.toasts).toEqual(["rein: you have your own /hub. rein's is /rein-hub."])
  expect((await above($)).join('')).toMatch(/ \/rein-hub$/)
  const run = await $.command.run({ command: 'rein-hub', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 }, args: '' })
  expect(run).toEqual({ text: 'rein hub: opened.' })
})
