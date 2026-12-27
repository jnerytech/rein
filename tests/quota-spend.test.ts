import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { meter, meterArgs } from '../src/hooks/quota-meter.js';
import { addClaudeReading, addProgramReading, MAX_SPEND_BYTES, MAX_USD, parseSpend, sumSpend, usdOf, type Spend } from '../src/shared/quota.js';
import { updateSpend } from '../src/spend-file.js';
import { noteBatch, secondBatchAt, unreadSince } from '../src/quota-marks.js';
import { spendKeeper } from '../src/team/opencode/spend.js';
import { readSpend, readSpendFiles, sumOf } from '../src/team/quota-files.js';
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

describe('one round over what the sessions of an opencode member cost', () => {
  const session = (id: string, cost: number) => ({ id, cost, tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } } });

  it('has one time limit for all the sessions, and keeps what answered in time', async () => {
    const quota = join(realpathSync(tmpDir('rein-round-')), 'quota');
    const keeper = spendKeeper(quota, 'developer-01', 'ses_a', 100);
    for (const id of ['ses_b', 'ses_c', 'ses_d']) keeper.heard({ type: 'session.step.ended', data: { sessionID: id } });
    const asked: string[] = [];
    const began = Date.now();
    const kept = await keeper.keep((id) => {
      asked.push(id);
      return id === 'ses_a' ? Promise.resolve([session(id, 2)]) : new Promise<unknown[]>(() => {});
    });
    // And it says that not all was read, and marks it for the watchers.
    expect(kept).toBe(false);
    expect(unreadSince(quota, 'developer-01')).toBeGreaterThanOrEqual(began);
    // Not one limit for each of the three that hang.
    expect(Date.now() - began).toBeLessThan(250);
    expect(asked).toEqual(['ses_a', 'ses_b']);
    expect(readSpend(quota).usd).toBe(2);

    // The next round starts past the one that was being read, which holds up no other.
    asked.length = 0;
    await keeper.keep((id) => {
      asked.push(id);
      return id === 'ses_b' ? new Promise<unknown[]>(() => {}) : Promise.resolve([session(id, 2)]);
    });
    expect(asked).toEqual(['ses_c', 'ses_d', 'ses_a', 'ses_b']);

    expect(readSpend(quota).usd).toBe(6);

    // A whole round takes the mark away.
    await keeper.keep((id) => Promise.resolve([session(id, 2)]));
    expect(unreadSince(quota, 'developer-01')).toBeUndefined();
  });
});

describe('a round that fails', () => {
  const quota = () => join(realpathSync(tmpDir('rein-owed-')), 'quota');
  const ok = () => Promise.resolve([{ id: 'ses_a', cost: 1 }]);
  const gone = () => Promise.reject(new Error('fetch failed'));
  const ran = { type: 'session.step.ended', data: { sessionID: 'ses_a' } };

  it('is marked only when a cost was still to be read', async () => {
    const dir = quota();
    const keeper = spendKeeper(dir, 'developer-01', 'ses_a', 100);
    await keeper.keep(ok);
    // As when the pane closes on an idle member: the server is gone, and nothing is missed.
    await keeper.keep(gone);
    expect(unreadSince(dir, 'developer-01')).toBeUndefined();
    keeper.heard(ran);
    await keeper.keep(gone);
    expect(unreadSince(dir, 'developer-01')).toBeDefined();
  });

  it('is marked when the cost came while the last whole round was reading', async () => {
    const dir = quota();
    const keeper = spendKeeper(dir, 'developer-01', 'ses_a', 100);
    await keeper.keep(() => {
      keeper.heard(ran);
      return ok();
    });
    await keeper.keep(gone);
    expect(unreadSince(dir, 'developer-01')).toBeDefined();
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

  it('take no new session near their limit, say so for good, and go on counting the ones they have', () => {
    // As many sessions as fit under what is kept free: ids as long as Claude Code's.
    const id = (n: number) => `s${String(n).padStart(35, '0')}`;
    const one = { usd: 1, first: 1 };
    const each = Buffer.byteLength(JSON.stringify({ [id(0)]: one })) - 1;
    const n = Math.floor((MAX_SPEND_BYTES - 4096 - 1) / each);
    const spend: Spend = new Map(Array.from({ length: n }, (_, i) => [id(i), one]));
    mkdirSync(join(quota, 'spend'), { recursive: true });
    writeFileSync(file('developer-01'), JSON.stringify(Object.fromEntries(spend)));
    expect(readSpend(quota).usd).toBe(n);
    // New sessions until one no longer fits.
    let added = 0;
    while (!parseSpend(readFileSync(file('developer-01'), 'utf8'))!.full) {
      expect(keep('developer-01', `more${added++}`, 1)).toBe(true);
      expect(added).toBeLessThan(10);
    }
    const counted = n + added - 1;
    expect(readSpend(quota)).toEqual({ usd: counted, left: [], problems: [] });
    expect(sumOf(readSpendFiles(quota))).toEqual({ spent: counted, partial: true });
    // A known one still grows, and the mark stays; another new one is refused and writes nothing.
    expect(keep('developer-01', id(0), 3)).toBe(true);
    const after = readFileSync(file('developer-01'), 'utf8');
    expect(readSpend(quota).usd).toBe(counted + 2);
    expect(keep('developer-01', 'last', 5)).toBe(true);
    expect(readFileSync(file('developer-01'), 'utf8')).toBe(after);
    expect(parseSpend(after)!.full).toBe(true);
  });

  it('count no amount above the largest ceiling, however it was written', () => {
    const spend = parseSpend('{"a":{"usd":1e999,"first":200000},"b":{"usd":1e308,"first":0}}')!;
    expect([...spend.values()]).toEqual([
      { usd: MAX_USD, first: MAX_USD },
      { usd: MAX_USD, first: 0 },
    ]);
    addProgramReading(spend, 'c', Number.POSITIVE_INFINITY, true);
    addClaudeReading(spend, 'd', 1e300, { window: false, priced: true });
    expect([spend.get('c')!.usd, spend.get('d')!.usd]).toEqual([MAX_USD, MAX_USD]);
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

describe('the time the meter saved a cost', () => {
  const batches = (quota: string): number | undefined => {
    noteBatch(quota, 'developer-01', 's1', 100);
    noteBatch(quota, 'developer-01', 's1', 200);
    return secondBatchAt(quota, 'developer-01', 's1');
  };
  const reading = JSON.stringify({ session_id: 's1', cost: { total_cost_usd: 2 } });

  it('is kept only when the spend file was written', async () => {
    for (const writable of [true, false]) {
      const quota = join(realpathSync(tmpDir('rein-amount-')), 'quota');
      mkdirSync(quota);
      // A file where the folder goes.
      if (!writable) writeFileSync(join(quota, 'spend'), '');
      await meter([quota, 'developer-01', '', '-', '-', 'usd'], reading);
      expect(batches(quota) !== undefined).toBe(writable);
    }
  });
});
