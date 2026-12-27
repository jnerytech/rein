import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chain, meter, LINE_WORDS, meterArgs, shortLine, userStatusLine, writeReading } from '../../src/hooks/quota-meter.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS, POSIX_MODES, SH, WINDOWS } from '../fakes/machine.js';

// ADR 0013, decision 2: the status line that measures. Its file holds numbers only, and it never prints its input.

let home: string;
let dir: string;
let profile: string;
let samples: string;

beforeEach(() => {
  home = realpathSync(tmpDir('rein-meter-'));
  dir = join(home, 'run', 'quota');
  profile = join(home, 'profile');
  samples = join(home, 'samples.jsonl');
  mkdirSync(profile, { recursive: true });
});

const resetsAt = Math.floor(Date.now() / 1000) + 3600;
const input = (extra: object = {}) =>
  JSON.stringify({
    session_id: 'sess-1',
    rate_limits: { five_hour: { used_percentage: 62, resets_at: resetsAt }, seven_day: { used_percentage: 31, resets_at: resetsAt } },
    cost: { total_cost_usd: 2.5 },
    transcript_path: '/home/someone/secret.jsonl',
    workspace: { current_dir: '/home/someone/project' },
    ...extra,
  });

// A slow Windows machine takes over the meter's 2 seconds to start `sh`: the tests of its output wait longer. The
// limit itself is tested through `chain`.
const run = (stdin: string, args: string[] = [dir, 'developer-01', '5h=80,7d=60', profile, samples]) => meter(args, stdin, 60_000);

afterEach(() => vi.unstubAllEnvs());

describe('quota meter', () => {
  it('keeps numbers only in the member file and returns the short line', async () => {
    expect(await run(input())).toBe('quota 5h 62/80 · 7d 31/60');
    const text = readFileSync(join(dir, 'developer-01.json'), 'utf8');
    expect(JSON.parse(text)).toMatchObject({ session: 'sess-1', fiveHour: { pct: 62, resetsAt: resetsAt * 1000 }, sevenDay: { pct: 31 }, costUsd: 2.5 });
    expect(text).not.toMatch(/someone|secret|transcript/);
    if (POSIX_MODES) expect(statSync(join(dir, 'developer-01.json')).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(['developer-01.json']);
  });

  it('returns a fixed text for input that is not a status line, and never echoes it', async () => {
    expect(await run('not json with a secret-key-1234')).toBe(LINE_WORDS.en.none);
    expect(existsSync(join(dir, 'developer-01.json'))).toBe(false);
  });

  it('writes nothing for a member name that is not plain, or a folder that is a link', async () => {
    expect(meterArgs([dir, '../x', '5h=80'])).toBeUndefined();
    expect(meterArgs(['relative', 'a', '5h=80'])).toBeUndefined();
    expect(await run(input(), [dir, '../escape', '5h=80', profile, samples])).toBe(LINE_WORDS.en.none);
    const real = join(home, 'elsewhere');
    mkdirSync(real);
    symlinkSync(real, join(home, 'linked'), 'junction');
    expect(writeReading(join(home, 'linked'), 'a', { at: 1 })).toBe(false);
    expect(readdirSync(real)).toEqual([]);
  });

  it('records a sample once per change of share, numbers only', async () => {
    await run(input());
    await run(input());
    await run(input({ rate_limits: { five_hour: { used_percentage: 64, resets_at: resetsAt } } }));
    const lines = readFileSync(samples, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => [l.window, l.pct])).toEqual([['5h', 62], ['7d', 31], ['5h', 64]]);
    expect(lines[0]).toEqual({ t: expect.any(Number), window: '5h', pct: 62, resetsAt: resetsAt * 1000, usd: 2.5 });
  });

  it('keeps the file of a reading under ten minutes old when an input brings no window, with its own time', async () => {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'developer-01.json');
    const old = { at: Date.now() - 5 * 60_000, fiveHour: { pct: 62, resetsAt: resetsAt * 1000 } };
    writeFileSync(file, JSON.stringify(old));
    expect(await run('{}')).toBe('quota 5h 62/80 · 7d –/60');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(old);
  });

  it('does not keep the windows of a reading older than ten minutes, or one from 1970: the new reading has none', async () => {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'developer-01.json');
    for (const at of [Date.now() - 11 * 60_000, 1000]) {
      writeFileSync(file, JSON.stringify({ at, fiveHour: { pct: 90, resetsAt: resetsAt * 1000 } }));
      expect(await run('{}')).toBe('quota 5h –/80 · 7d –/60');
      const written = JSON.parse(readFileSync(file, 'utf8'));
      expect(written.fiveHour).toBeUndefined();
      expect(written.at).toBeGreaterThan(Date.now() - 10_000);
    }
  });

  it.skipIf(!FILE_LINKS)('does not follow a link at the temporary name or at the samples file', async () => {
    mkdirSync(dir, { recursive: true });
    const target = join(home, 'target');
    writeFileSync(target, 'keep');
    symlinkSync(target, join(dir, `.developer-01.${process.pid}.tmp`));
    symlinkSync(target, samples);
    await run(input());
    expect(readFileSync(target, 'utf8')).toBe('keep');
    expect(JSON.parse(readFileSync(join(dir, 'developer-01.json'), 'utf8')).session).toBe('sess-1');
  });

  it("shows the output of the user's own status line, read from the team's profile only", async () => {
    // The meter runs it in `sh`, which is on the PATH of the Git Bash that Claude Code runs a status line in.
    if (WINDOWS) vi.stubEnv('PATH', `${dirname(SH)}${delimiter}${process.env.PATH}`);
    writeFileSync(join(profile, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'echo mine' } }));
    expect(userStatusLine(profile)).toBe('echo mine');
    expect(await run(input())).toBe('mine');
  });

  it("never runs a project's status line: the meter reads no project file", async () => {
    const project = join(home, 'project', '.claude');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: `touch ${join(home, 'ran')}` } }));
    const before = process.cwd();
    process.chdir(join(home, 'project'));
    try {
      expect(await run(input(), [dir, 'developer-01', '5h=80', profile, samples])).toBe('quota 5h 62/80');
    } finally {
      process.chdir(before);
    }
    expect(existsSync(join(home, 'ran'))).toBe(false);
  });

  it('stops a status line that does not answer in 2 seconds, with what it started', async () => {
    const marker = join(home, 'child-alive');
    const started = Date.now();
    const out = await chain(`(sleep 2.8; touch ${marker}) & sleep 30`, '{}');
    expect(out).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(5000);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(existsSync(marker)).toBe(false);
  });

  it('shows nothing of its own with a ceiling in dollars alone: there is no window to show', async () => {
    const money = [dir, 'developer-01', '', profile, samples, 'usd'];
    expect(await run(input(), money)).toBe('');
    expect(await run('not json', money)).toBe('');
    if (WINDOWS) vi.stubEnv('PATH', `${dirname(SH)}${delimiter}${process.env.PATH}`);
    writeFileSync(join(profile, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'echo mine' } }));
    expect(await run(input(), money)).toBe('mine');
  });

  it('is in Portuguese for a team in it, with a ceiling in dollars or not', async () => {
    for (const spend of ['', '-', 'usd']) {
      const words = [dir, 'developer-01', '5h=80', profile, samples, spend, 'pt-BR'];
      expect(await run(input(), words)).toBe('cota 5h 62/80');
      expect(await run('not json', words)).toBe('cota: ainda sem leitura');
    }
    expect(await run(input(), [dir, 'developer-01', '5h=80', profile, samples, '', 'fr'])).toBe('quota 5h 62/80');
  });

  it('uses the short line when the status line of the user fails or has no output', async () => {
    expect(await chain('exit 3', '{}')).toBeUndefined();
    expect(await chain('true', '{}')).toBeUndefined();
    expect(shortLine({ at: 1 }, { '5h': 80 })).toBe('quota 5h –/80');
    expect(userStatusLine(join(home, 'nowhere'))).toBeUndefined();
  });
});
