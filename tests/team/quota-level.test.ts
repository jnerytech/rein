import { describe, expect, it } from 'vitest';
import {
  cleanState,
  applyQuotaChange,
  loosening,
  normalizeQuota,
  parseLimits,
  parseMargins,
  parseReading,
  QuotaError,
  quotaLevel,
  readingFromStatusLine,
  type QuotaReading,
} from '../../src/shared/quota.js';

// ADR 0013: the pure rules of the quota limit: levels, validation, loosening, readings.

const NOW = 1_800_000_000_000;
const LATER = NOW + 3_600_000;
const reading = (fiveHour?: number, sevenDay?: number, at = NOW): QuotaReading => ({
  at,
  ...(fiveHour !== undefined ? { fiveHour: { pct: fiveHour, resetsAt: LATER } } : {}),
  ...(sevenDay !== undefined ? { sevenDay: { pct: sevenDay, resetsAt: LATER } } : {}),
});

describe('quota levels', () => {
  const options = normalizeQuota({ limits: { '5h': 80 } });

  it('puts the steps 10, 5 and 2 points under the limit', () => {
    const level = (pct: number) => quotaLevel(options, [reading(pct)], NOW).level;
    expect([69, 70, 74, 75, 77, 78, 95].map(level)).toEqual(['ok', 'warn', 'warn', 'checkpoint', 'checkpoint', 'stopped', 'stopped']);
  });

  it('gives each window its own limit and the team the highest level', () => {
    const both = normalizeQuota({ limits: { '5h': 80, '7d': 60 } });
    const state = quotaLevel(both, [reading(10, 52)], NOW);
    expect(state.windows['5h']?.level).toBe('ok');
    expect(state.windows['7d']?.level).toBe('warn');
    expect(state.level).toBe('warn');
  });

  it('takes the highest share of the fresh readings, so a file rewritten to 0 does not hide the others', () => {
    expect(quotaLevel(options, [reading(0), reading(78)], NOW).level).toBe('stopped');
  });

  it('ignores a reading that is old, from the far future or past its reset', () => {
    const old = reading(79, undefined, NOW - 11 * 60_000);
    const future = reading(79, undefined, NOW + 11 * 60_000);
    const passed: QuotaReading = { at: NOW, fiveHour: { pct: 79, resetsAt: NOW - 1 } };
    expect(quotaLevel(options, [old, future, passed], NOW).level).toBe('ok');
  });

  it('holds a level from the checkpoint up: not by an old or low reading, not at a reset, only by a new limit', () => {
    const stopped = quotaLevel(options, [reading(79)], NOW);
    expect(quotaLevel(options, [], NOW + 60_000, stopped).level).toBe('stopped');
    expect(quotaLevel(options, [reading(5, undefined, NOW + 60_000)], NOW + 60_000, stopped).level).toBe('stopped');
    expect(quotaLevel(options, [], LATER + 1, stopped).level).toBe('stopped');
    const raised = normalizeQuota({ limits: { '5h': 90 } });
    expect(quotaLevel(raised, [], NOW + 60_000, stopped).level).toBe('ok');
    const checkpoint = quotaLevel(options, [reading(76)], NOW);
    expect(quotaLevel(options, [reading(1)], NOW + 60_000, checkpoint).level).toBe('checkpoint');
  });

  // A member can write a meter file: an earlier reset time in one must not bring the team's resume forward.
  it('takes the farthest reset the fresh readings name, and keeps a held one', () => {
    const forged: QuotaReading = { at: NOW, fiveHour: { pct: 100, resetsAt: NOW + 5000 } };
    const atOnce = quotaLevel(options, [reading(79), forged], NOW);
    expect(atOnce.level).toBe('stopped');
    expect(atOnce.windows['5h']).toMatchObject({ pct: 100, resetsAt: LATER });
    const held = quotaLevel(options, [reading(79)], NOW);
    expect(quotaLevel(options, [forged], NOW + 1000, held).windows['5h']?.resetsAt).toBe(LATER);
    // Once its reset has passed, a held window keeps that time, whatever the next window says.
    expect(quotaLevel(options, [{ at: LATER + 1, fiveHour: { pct: 3, resetsAt: LATER + 18_000_000 } }], LATER + 1, held).windows['5h']?.resetsAt).toBe(LATER);
  });

  // The first answer of the next window arrives before this clock reaches the reset: a clock a little behind is enough.
  it('does not take the reset of the next window, held or about to be', () => {
    const next: QuotaReading = { at: NOW, fiveHour: { pct: 1, resetsAt: LATER + 18_000_000 } };
    expect(quotaLevel(options, [reading(79), next], NOW).windows['5h']?.resetsAt).toBe(LATER);
    const held = quotaLevel(options, [reading(79)], NOW);
    expect(quotaLevel(options, [reading(79), next], NOW + 1000, held).windows['5h']?.resetsAt).toBe(LATER);
    expect(quotaLevel(options, [next], NOW + 1000, held).windows['5h']?.resetsAt).toBe(LATER);
  });

  it('keeps no reset time farther ahead than the window lasts, and takes the first that can be one', () => {
    const absurd = (pct: number): QuotaReading => ({ at: NOW, fiveHour: { pct, resetsAt: NOW + 9999 * 3_600_000 } });
    expect(quotaLevel(options, [reading(79), absurd(0)], NOW).windows['5h']?.resetsAt).toBe(LATER);
    expect(quotaLevel(options, [reading(79), absurd(100)], NOW).windows['5h']?.resetsAt).toBe(LATER);
    // The share still counts: a clock that is far behind must not turn the limit off.
    const only = quotaLevel(options, [absurd(79)], NOW);
    expect(only.level).toBe('stopped');
    expect(only.windows['5h']).toMatchObject({ pct: 79 });
    expect(only.windows['5h']?.resetsAt).toBeUndefined();
    expect(quotaLevel(options, [reading(79)], NOW + 1000, only).windows['5h']?.resetsAt).toBe(LATER);
  });

  it('lets a warning go down by the numbers', () => {
    const warn = quotaLevel(options, [reading(71)], NOW);
    expect(warn.level).toBe('warn');
    expect(quotaLevel(options, [reading(10)], NOW + 60_000, warn).level).toBe('ok');
    expect(quotaLevel(options, [], NOW + 60_000, warn).level).toBe('ok');
  });

  it('counts a climbing window two minutes ahead, and never counts a falling one below its share', () => {
    // 5 points a minute: 73 now is 83 two minutes on, past the stop line (78).
    expect(quotaLevel(options, [reading(73)], NOW, undefined, { '5h': 5 / 60_000 }).level).toBe('stopped');
    expect(quotaLevel(options, [reading(73)], NOW, undefined, { '5h': -5 / 60_000 }).level).toBe('warn');
    expect(quotaLevel(options, [reading(73)], NOW).level).toBe('warn');
    // The share shown is the real one.
    expect(quotaLevel(options, [reading(73)], NOW, undefined, { '5h': 5 / 60_000 }).windows['5h']?.pct).toBe(73);
  });
});

describe('quota options', () => {
  it('reads one limit for every window, or one per window', () => {
    expect(parseLimits('80')).toEqual({ '5h': 80, '7d': 80 });
    expect(parseLimits('5h=80,7d=60')).toEqual({ '5h': 80, '7d': 60 });
    expect(parseLimits('7d=', true)).toEqual({ '7d': null });
  });

  it('refuses what cannot be a limit', () => {
    for (const bad of ['0', '100', 'abc', '5h=', '1h=50', '5h=50,5h=60', '5h=80=1']) expect(() => parseLimits(bad)).toThrow(QuotaError);
    expect(() => parseMargins('5,10,2')).not.toThrow();
    expect(() => normalizeQuota({ limits: { '5h': 80 }, margins: [5, 10, 2] })).toThrow(QuotaError);
    expect(() => normalizeQuota({ limits: { '5h': 8 } })).toThrow(QuotaError);
    expect(() => normalizeQuota({ limits: {} })).toThrow(QuotaError);
    expect(() => normalizeQuota({ limits: { '5h': 80 }, resume: 'sometimes' })).toThrow(QuotaError);
    expect(() => normalizeQuota({ limits: { '5h': 80 }, maxWaitHours: 1000 })).toThrow(QuotaError);
  });

  it('keeps only the fields it knows, and refuses a window it does not', () => {
    expect(() => normalizeQuota({ limits: { '5h': 80, '1h': 5 } })).toThrow(QuotaError);
    const clean = normalizeQuota({ limits: { '5h': 80 }, extra: 'x', resume: 'manual' });
    expect(clean).toEqual({ limits: { '5h': 80 }, resume: 'manual' });
  });

  // What a saved team's file or a record holds comes to `normalizeQuota` without the command line's checks.
  it('refuses margins that are not three whole numbers from 0 to 99, for the team or for a window', () => {
    for (const margins of ['10,5,2', [10, 5], [10, 5, 2, 1], [10, 5, 2.5], [120, 5, 2], [10, 5, '2']]) {
      expect(() => normalizeQuota({ limits: { '5h': 80 }, margins })).toThrow('three whole numbers');
      expect(() => normalizeQuota({ limits: { '5h': 80 }, windowMargins: { '5h': margins } })).toThrow('three whole numbers');
    }
  });

  it('refuses window margins that name no window, and a quota or its limits that are not an object', () => {
    expect(() => normalizeQuota({ limits: { '5h': 80 }, windowMargins: { '1h': [10, 5, 2] } })).toThrow('"1h" is not a window');
    expect(() => normalizeQuota({ limits: { '5h': 80 }, windowMargins: [[10, 5, 2]] })).toThrow('"windowMargins" is an object');
    expect(() => normalizeQuota({ limits: 80 })).toThrow('no "limits"');
    expect(() => normalizeQuota(80)).toThrow('is an object with "limits"');
  });

  it('reads margins for every window or for one', () => {
    expect(parseMargins('10,5,2')).toEqual({ margins: [10, 5, 2] });
    expect(parseMargins('7d=15,8,3')).toEqual({ window: '7d', margins: [15, 8, 3] });
    expect(() => parseMargins('10,5')).toThrow(QuotaError);
  });

  it('names what loosens a limit and what keeps or tightens it', () => {
    const before = normalizeQuota({ limits: { '5h': 80, '7d': 60 }, resume: 'manual', maxResumes: 2 });
    const after = (change: Parameters<typeof applyQuotaChange>[1]) => loosening(before, applyQuotaChange(before, change));
    expect(after({ off: true })).toBe('off');
    expect(after({ limits: { '7d': null } })).toBe('limit-removed');
    expect(after({ limits: { '5h': 90 } })).toBe('limit');
    expect(after({ margins: [5, 3, 1] })).toBe('margins');
    expect(after({ resume: 'auto' })).toBe('resume');
    expect(after({ maxResumes: 3 })).toBe('max-resumes');
    expect(after({ maxWaitHours: 12 })).toBe('max-wait');
    expect(after({ limits: { '5h': 70 } })).toBeUndefined();
    expect(after({ margins: [20, 10, 5] })).toBeUndefined();
    expect(after({ maxResumes: 1 })).toBeUndefined();
    expect(after({})).toBeUndefined();
  });
});

describe('readings', () => {
  it('turns the status line input into milliseconds and numbers only', () => {
    const got = readingFromStatusLine(
      {
        session_id: 'abc-123',
        rate_limits: { five_hour: { used_percentage: 62.5, resets_at: 1_800_003_600 }, seven_day: { used_percentage: 'x', resets_at: 1 } },
        cost: { total_cost_usd: 1.5 },
        transcript_path: '/secret/place',
      },
      NOW,
    );
    expect(got).toEqual({ at: NOW, session: 'abc-123', fiveHour: { pct: 62.5, resetsAt: 1_800_003_600_000 }, costUsd: 1.5 });
  });

  it('drops a session id that is not plain, and a percentage out of range', () => {
    const got = readingFromStatusLine({ session_id: '../../x', rate_limits: { five_hour: { used_percentage: 140, resets_at: 1_800_003_600 } } }, NOW);
    expect(got).toEqual({ at: NOW });
  });

  it('reads a meter file and refuses what is not one', () => {
    expect(parseReading(JSON.stringify(reading(10, 20)))).toEqual(reading(10, 20));
    for (const bad of ['', '[]', 'null', '{"at":"x"}', '{"at":-1}', '{']) expect(parseReading(bad)).toBeUndefined();
  });
});

describe('cleanState', () => {
  const window = { level: 'warn', limit: 80, margins: [10, 5, 2], pct: 71, resetsAt: 5 };
  it('keeps what rein writes and drops the rest of what a member could put there', () => {
    const input = { level: 'warn', windows: { '5h': { ...window, extra: 'x' } }, since: 1, notified: 'warn', silent: true, pane: { socket: '/s', pane: '%1', more: 1 }, other: '#(x)' };
    expect(cleanState(input)).toEqual({ level: 'warn', windows: { '5h': window }, since: 1, notified: 'warn', silent: true, pane: { socket: '/s', pane: '%1' } });
  });
  it('refuses a state with a level, a window or margins that are not the shape', () => {
    for (const bad of [undefined, null, [], 'x', { level: 'high', windows: {} }, { level: 'ok' }, { level: 'ok', windows: { '5h': { ...window, level: 'x' } } }, { level: 'ok', windows: { '5h': { ...window, margins: [1, 2] } } }, { level: 'ok', windows: { '5h': { ...window, limit: 'x' } } }]) {
      expect(cleanState(bad)).toBeUndefined();
    }
  });
  it('keeps of the members not woken only what rein writes: a member name, a known reason and both times', () => {
    const entry = { reason: 'draft', at: 1, wakeAt: 2 };
    const notWoken = { 'a-01': { ...entry, told: true, more: '#(x)' }, 'b-01': { ...entry, reason: '#(x)' }, 'c-01': { ...entry, at: 'x' }, 'd-01': { reason: 'dead', at: 1 }, 'Not A Name': entry };
    expect(cleanState({ level: 'ok', windows: {}, notWoken })?.notWoken).toEqual({ 'a-01': { ...entry, told: true } });
  });
  it('drops a share out of range and a notified level that is unknown', () => {
    expect(cleanState({ level: 'ok', windows: { '5h': { ...window, pct: 140 } }, notified: 'loud' })).toEqual({ level: 'ok', windows: { '5h': { level: 'warn', limit: 80, margins: [10, 5, 2], resetsAt: 5 } } });
  });
});

describe('a ceiling in dollars', () => {
  const options = normalizeQuota({ usd: 20 });
  const at = (spent: number, previous?: ReturnType<typeof quotaLevel>, now = NOW, quota = options) => quotaLevel(quota, [], now, previous, {}, { spent });

  it('warns, saves and stops at the margins of the ceiling: 18, 19 and 19.60 of 20', () => {
    expect([17.9, 18, 18.9, 19, 19.5, 19.6, 30].map((spent) => at(spent).level)).toEqual(['ok', 'warn', 'warn', 'checkpoint', 'checkpoint', 'stopped', 'stopped']);
    expect(at(19.6).windows.usd).toEqual({ level: 'stopped', limit: 100, margins: [10, 5, 2], pct: 98.00000000000001, spent: 19.6, ceiling: 20, since: NOW });
  });

  it('keeps the time it got to its level, and takes a new one at a new level', () => {
    const warned = at(18);
    const later = at(18.5, warned, NOW + 1000);
    expect(later.windows.usd?.since).toBe(NOW);
    expect(at(19.7, later, NOW + 2000).windows.usd?.since).toBe(NOW + 2000);
  });

  it('holds a level whatever the files say now, until the ceiling or the margins change', () => {
    const stopped = at(20);
    expect(at(0, stopped, LATER).level).toBe('stopped');
    expect(at(20, stopped, NOW, normalizeQuota({ usd: 40 })).level).toBe('ok');
    expect(at(19, stopped, NOW, normalizeQuota({ usd: 20, margins: [3, 2, 1] })).level).toBe('ok');
  });

  it('stands beside the windows, and the team takes the highest level', () => {
    const both = normalizeQuota({ limits: { '5h': 80 }, usd: 20 });
    expect(quotaLevel(both, [reading(10)], NOW, undefined, {}, { spent: 19 }).level).toBe('checkpoint');
    expect(quotaLevel(both, [reading(79)], NOW, undefined, {}, { spent: 0 }).level).toBe('stopped');
    expect(quotaLevel(normalizeQuota({ limits: { '5h': 80 } }), [], NOW, undefined, {}, { spent: 19 }).windows).not.toHaveProperty('usd');
  });

  it('counts a climbing sum ahead', () => {
    // 5% of the ceiling in two minutes.
    expect(quotaLevel(options, [], NOW, undefined, { usd: 5 / 120_000 }, { spent: 18 }).level).toBe('checkpoint');
  });

  it('says that some of the team is not counted for as long as the look does', () => {
    const some = quotaLevel(options, [], NOW, undefined, {}, { spent: 18, partial: true });
    expect(some.windows.usd?.partial).toBe(true);
    expect(cleanState(some)).toEqual(some);
    expect(quotaLevel(options, [], NOW, some, {}, { spent: 18 }).windows.usd).not.toHaveProperty('partial');
    expect(cleanState({ level: 'ok', windows: { usd: { ...some.windows.usd, partial: 'yes' } } })?.windows.usd).not.toHaveProperty('partial');
  });

  it('is read back from a record only in its shape', () => {
    const state = at(19);
    expect(cleanState(state)).toEqual(state);
    expect(cleanState({ level: 'ok', windows: { usd: { ...state.windows.usd, ceiling: 0 } } })).toBeUndefined();
    expect(cleanState({ level: 'ok', windows: { usd: { ...state.windows.usd, since: 'x', spent: -1 } } })?.windows.usd).not.toHaveProperty('spent');
  });

  it('may be the only limit of a record, and is kept by a change', () => {
    expect(options).toEqual({ limits: {}, usd: 20 });
    expect(normalizeQuota({ limits: {}, usd: 20, margins: [30, 20, 10] })).toEqual({ limits: {}, usd: 20, margins: [30, 20, 10] });
    expect(() => normalizeQuota({ limits: { '5h': 999 }, usd: 20 })).toThrow(QuotaError);
    expect(() => normalizeQuota({ limits: { week: 1 }, usd: 20 })).toThrow(QuotaError);
    expect(normalizeQuota({ usd: 20 })).toEqual({ limits: {}, usd: 20 });
    expect(() => normalizeQuota({})).toThrow(QuotaError);
    expect(applyQuotaChange(options, { continue: true })).toEqual(options);
    expect(applyQuotaChange(normalizeQuota({ limits: { '5h': 80 }, usd: 20 }), { limits: { '5h': null } })).toEqual({ limits: {}, usd: 20 });
    expect(applyQuotaChange(options, { off: true })).toBeUndefined();
  });
});
