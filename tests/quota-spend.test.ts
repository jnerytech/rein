import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { meter, meterArgs } from '../src/hooks/quota-meter.js';
import { addClaudeReading, addProgramReading, MAX_SPEND_BYTES, parseSpend, sumSpend, usdOf, type Spend } from '../src/shared/quota.js';
import { updateSpend } from '../src/spend-file.js';
import { readSpend } from '../src/team/quota-files.js';
import { FILE_LINKS, POSIX_MODES } from './fakes/machine.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0013, note of 2026-12-26: what each session of a team has cost, kept for a ceiling in dollars.

/** What a Claude session says at one reading. */
type Reading = [usd: number, window?: boolean];

const claude = (readings: Reading[], { session = 's1', priced = true, spend = new Map() as Spend } = {}): Spend => {
  for (const [usd, window = false] of readings) addClaudeReading(spend, session, usd, { window, priced });
  return spend;
};
const total = (spend: Spend) => sumSpend([{ member: 'developer-01', spend }]);

describe('what a Claude session cost', () => {
  it('counts, whole, only once its amount rose and the reading after that shows no window', () => {
    expect(claude([[0]]).get('s1')).toEqual({ usd: 0, first: 0, mark: 'unknown' });
    expect(claude([[0], [0.5]]).get('s1')).toEqual({ usd: 0.5, first: 0, mark: 'unknown' });
    expect(total(claude([[0], [0.5], [0.5]]))).toEqual({ usd: 0.5, left: [] });
  });

  it('starts again from zero after /clear, and keeps what the old session cost', () => {
    const spend = claude([[0], [2], [2]]);
    claude([[0], [0.25], [0.25]], { session: 's2', spend });
    expect(total(spend)).toEqual({ usd: 2.25, left: [] });
  });

  it('is never counted when a resumed session shows its old amount and gets its windows only after an answer', () => {
    const spend = claude([[3], [3]]);
    expect(total(spend)).toEqual({ usd: 0, left: [{ member: 'developer-01', why: 'unknown' }] });
    claude([[3.5, true], [3.5]], { spend });
    expect(total(spend)).toEqual({ usd: 0, left: [{ member: 'developer-01', why: 'subscription' }] });
  });

  it('takes a session out for good once a window is seen, also after it counted', () => {
    const spend = claude([[0], [1], [1]]);
    expect(total(spend).usd).toBe(1);
    claude([[1, true], [2], [3]], { spend });
    expect(total(spend)).toEqual({ usd: 0, left: [{ member: 'developer-01', why: 'subscription' }] });
  });

  it('does not count a session whose price is not known', () => {
    expect(total(claude([[0], [4], [4]], { priced: false }))).toEqual({ usd: 0, left: [{ member: 'developer-01', why: 'unpriced' }] });
  });

  it('never lowers an amount', () => {
    expect(total(claude([[0], [4], [1], [0]])).usd).toBe(4);
  });
});

describe('what a session of another program cost', () => {
  const read = (readings: [usd: number, used: boolean][]): Spend => {
    const spend: Spend = new Map();
    for (const [usd, used] of readings) addProgramReading(spend, 'ses_1', usd, used);
    return spend;
  };

  it('counts what the program says, and never lowers it', () => {
    expect(total(read([[0, false], [1.5, true], [0, true]]))).toEqual({ usd: 1.5, left: [] });
  });

  it('has no price with tokens used and nothing spent', () => {
    expect(total(read([[0, true]]))).toEqual({ usd: 0, left: [{ member: 'developer-01', why: 'unpriced' }] });
    expect(total(read([[0, false]]))).toEqual({ usd: 0, left: [] });
  });
});

describe('the sum of a team', () => {
  const one = (usd: number, mark?: 'subscription' | 'unknown'): Spend => new Map([['s1', { usd, first: 0, ...(mark ? { mark } : {}) }]]);

  it('counts one session id once, at its highest', () => {
    expect(sumSpend([{ member: 'a', spend: one(2) }, { member: 'b', spend: one(3, 'unknown') }])).toEqual({ usd: 3, left: [] });
  });

  it('takes a session out when either file saw a window for it, and names both members', () => {
    expect(sumSpend([{ member: 'a', spend: one(2) }, { member: 'b', spend: one(3, 'subscription') }])).toEqual({
      usd: 0,
      left: [{ member: 'a', why: 'subscription' }, { member: 'b', why: 'subscription' }],
    });
  });

  it('keeps of a file only the sessions that can be read', () => {
    expect(parseSpend('[]')).toBeUndefined();
    expect(parseSpend('{')).toBeUndefined();
    expect([...parseSpend('{"ok":{"usd":1,"first":0,"mark":"x"},"../no":{"usd":1,"first":0},"neg":{"usd":-1,"first":0},"text":{"usd":"1","first":0}}')!]).toEqual([['ok', { usd: 1, first: 0 }]]);
  });

  it('takes as a ceiling only a number of dollars', () => {
    expect(usdOf({ usd: 5 })).toBe(5);
    for (const quota of [undefined, {}, { usd: 0 }, { usd: -1 }, { usd: '5' }, { usd: 1e9 }, { usd: Infinity }]) expect(usdOf(quota)).toBeUndefined();
  });
});

describe('the spend files', () => {
  let quota: string;
  beforeEach(() => {
    quota = join(realpathSync(tmpDir('rein-spend-')), 'quota');
  });
  const file = (member: string) => join(quota, 'spend', `${member}.json`);
  const keep = (member: string, session: string, usd: number) => updateSpend(quota, member, (spend) => addProgramReading(spend, session, usd, true));

  it('are one per member, private, and add up, a removed member included', () => {
    expect(keep('developer-01', 's1', 1)).toBe(true);
    keep('developer-02', 's2', 2);
    expect(readSpend(quota)).toEqual({ usd: 3, left: [], problems: [] });
    expect(readdirSync(join(quota, 'spend'))).toEqual(['developer-01.json', 'developer-02.json']);
    if (POSIX_MODES) expect(statSync(file('developer-01')).mode & 0o777).toBe(0o600);
  });

  it('get the running session back at the next reading once deleted', () => {
    keep('developer-01', 's1', 1);
    rmSync(file('developer-01'));
    keep('developer-01', 's1', 1);
    expect(readSpend(quota).usd).toBe(1);
  });

  it('are left as they are when they cannot be opened for a moment', () => {
    keep('developer-01', 's1', 5);
    const before = readFileSync(file('developer-01'), 'utf8');
    for (const code of ['EACCES', 'EBUSY', 'EPERM', 'EMFILE']) {
      const open = () => {
        throw Object.assign(new Error(code), { code });
      };
      expect(updateSpend(quota, 'developer-01', (spend) => addProgramReading(spend, 's2', 2, true), { open })).toBe(false);
    }
    expect(readFileSync(file('developer-01'), 'utf8')).toBe(before);
    keep('developer-01', 's2', 2);
    expect(readSpend(quota).usd).toBe(7);
  });

  it('are listed when one is damaged or too large, and written again', () => {
    keep('developer-01', 's1', 1);
    writeFileSync(file('developer-02'), '{');
    writeFileSync(file('developer-03'), ' '.repeat(MAX_SPEND_BYTES + 1));
    expect(readSpend(quota)).toEqual({ usd: 1, left: [], problems: [{ file: 'developer-02.json', why: 'invalid' }, { file: 'developer-03.json', why: 'too-big' }] });
    keep('developer-02', 's2', 2);
    expect(readSpend(quota).usd).toBe(3);
  });

  it.skipIf(!FILE_LINKS)('never read or write through a link', () => {
    const target = join(quota, '..', 'target');
    mkdirSync(join(quota, 'spend'), { recursive: true });
    writeFileSync(target, '{"s9":{"usd":99,"first":0}}');
    symlinkSync(target, file('developer-01'));
    expect(readSpend(quota)).toEqual({ usd: 0, left: [], problems: [{ file: 'developer-01.json', why: 'link' }] });
    keep('developer-01', 's1', 1);
    expect(readFileSync(target, 'utf8')).toContain('99');
    expect(readSpend(quota).usd).toBe(1);
  });

  it('are not looked for behind a link in the place of their folder', () => {
    const elsewhere = join(quota, '..', 'elsewhere');
    mkdirSync(elsewhere, { recursive: true });
    mkdirSync(quota);
    symlinkSync(elsewhere, join(quota, 'spend'), 'junction');
    expect(keep('developer-01', 's1', 1)).toBe(false);
    expect(readdirSync(elsewhere)).toEqual([]);
    expect(readSpend(quota).problems).toMatchObject([{ why: 'not-a-file' }]);
  });

  describe('written by the meter', () => {
    const line = (usd: number, windows = false) =>
      JSON.stringify({ session_id: 'sess-1', cost: { total_cost_usd: usd }, ...(windows ? { rate_limits: { five_hour: { used_percentage: 1, resets_at: Math.floor(Date.now() / 1000) + 60 } } } : {}) });
    const run = async (spend: string[], ...lines: string[]) => {
      for (const stdin of lines) await meter([quota, 'developer-01', '5h=80', '', '', ...spend], stdin);
    };

    it('only for a team with a ceiling in dollars', async () => {
      await run([], line(0), line(1), line(1));
      expect(existsSync(join(quota, 'spend'))).toBe(false);
      expect(meterArgs([quota, 'developer-01', '5h=80'])).not.toHaveProperty('spend');
    });

    it('counts a session on a key, not one with a window or with no price', async () => {
      await run(['usd'], line(0), line(1), line(1));
      expect(readSpend(quota)).toEqual({ usd: 1, left: [], problems: [] });
      await run(['usd'], line(1, true));
      expect(readSpend(quota).left).toEqual([{ member: 'developer-01', why: 'subscription' }]);
      rmSync(file('developer-01'));
      await run(['unpriced'], line(0), line(1), line(1));
      expect(readSpend(quota).left).toEqual([{ member: 'developer-01', why: 'unpriced' }]);
    });
  });
});
