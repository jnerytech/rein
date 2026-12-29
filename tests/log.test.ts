/** rein's own log and `rein report` (ADR 0035). */
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COMMANDS, parseArgs } from '../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { prepare } from '../src/launch.js';
import {
  ALL_BYTES,
  checkedLine,
  claudeLogOn,
  cleanClaudeLogs,
  debugFiles,
  tidyClaudeLogs,
  COMMAND_WORDS,
  commandWords,
  DAY_BYTES,
  DAY_BYTES_FAILED,
  EVENTS,
  errorFields,
  KEPT_DAYS,
  logEvent,
  logFiles,
  logOn,
  logsDir,
  OPTION_NAMES,
  prepareLogs,
  startFields,
} from '../src/log.js';
import { claudeDebugFile, projectLogsDir, setLogSwitch } from '../src/log-place.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { REPORT_DAYS, runLog, runReport } from '../src/report.js';
import { claudeLine, claudeLines } from '../src/report-claude.js';
import { textNameOf } from '../src/say.js';
import { tmpDir } from './fakes/tmp.js';

const NOW = new Date('2026-12-28T12:00:00Z');

/** A machine of its own, with the log on. */
function machine(): NodeJS.ProcessEnv {
  const base = tmpDir('rein-log-');
  return { PATH: process.env.PATH, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
}

const dayFile = (env: NodeJS.ProcessEnv, day = '2026-12-28'): string => join(logsDir(env), day, 'rein.jsonl');
/** Writes a day's file as it is. */
function writeDay(env: NodeJS.ProcessEnv, day: string, text: string): void {
  mkdirSync(join(logsDir(env), day), { recursive: true });
  writeFileSync(dayFile(env, day), text);
}
const days = (env: NodeJS.ProcessEnv): string[] => logFiles(logsDir(env)).map((one) => one.day);
const lines = (env: NodeJS.ProcessEnv): Record<string, unknown>[] =>
  readFileSync(dayFile(env), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);

/** A value each field takes. */
const GOOD: Record<string, Record<string, unknown>> = {
  start: { cmd: ['team', 'resume'], opts: ['--tier'], node: '26.15.0', os: 'linux', arch: 'arm64', tmux: true, term: 'tmux-256color', cols: 80, rows: 24, tty: true, lang: 'pt-BR' },
  end: { code: 2, ms: 1200 },
  error: { text: 'commandErrors.needsValue', kind: 'UsageError', code: 'ENOENT', at: ['team/start.js:12'] },
  session: { do: 'start', role: 'member', tier: 'high', mode: 'yolo', own: true, conn: 'gateway', host: 'tmux', ok: false },
  question: { how: 'screen', q: 'fact', answer: 'left', ms: 90 },
  hook: { hook: 'quota', why: 'stopped' },
};

/** What must never get in, whichever field it is put in. */
const PRIVATE = ['/home/ana/shop', 'ana@example.com', 'sk-ant-api03-abcdefghijklmnop', 'deploy the shop now', 'C:\\Users\\ana', 'https://gateway.example.com/v1'];

describe('the fields of a line', () => {
  it('has a case for every event and every field of it', () => {
    expect(Object.keys(GOOD)).toEqual(Object.keys(EVENTS));
    for (const [event, fields] of Object.entries(EVENTS)) expect(Object.keys(GOOD[event]!)).toEqual(Object.keys(fields));
  });

  it.each(Object.keys(EVENTS))('writes the fields of %s as they are', (event) => {
    const env = machine();
    logEvent(event, GOOD[event]!, env, NOW);
    expect(lines(env)).toEqual([{ t: '2026-12-28T12:00:00Z', v: expect.any(String), id: expect.stringMatching(/^[0-9a-f]{6}$/), pr: expect.stringMatching(/^[0-9a-f]{8}$/), e: event, ...GOOD[event] }]);
  });

  it.each(Object.keys(EVENTS))('keeps nothing private in any field of %s, nor a field it does not know', (event) => {
    for (const value of PRIVATE) {
      const fields = Object.fromEntries(Object.keys(EVENTS[event]!).flatMap((name) => [[name, value]]));
      const listed = Object.fromEntries(Object.keys(EVENTS[event]!).map((name) => [name, [value]]));
      for (const given of [fields, listed, { note: value, path: value }]) {
        const line = checkedLine({ t: '2026-12-28T12:00:00Z', e: event, ...given });
        expect(JSON.stringify(line)).not.toContain(JSON.stringify(value).slice(1, -1));
      }
    }
  });

  it('takes no words of a forger in a version or a code', () => {
    const line = (given: object) => checkedLine({ t: '2026-12-28T12:00:00Z', e: 'start', ...given });
    expect(line({ node: '1.2.3-SECRETSECRET', v: '1.2.3-SECRET' })).toEqual({ t: '2026-12-28T12:00:00Z', e: 'start' });
    expect(checkedLine({ t: '2026-12-28T12:00:00Z', e: 'error', code: 'ESECRET_AKIA123' })).not.toHaveProperty('code');
    expect(errorFields(Object.assign(new Error('x'), { code: 'ESECRET' }), false).code).toBe('ERR_OTHER');
  });

  it('is no line without its event or its time', () => {
    for (const value of [null, 'text', [], {}, { e: 'start' }, { t: '2026-12-28T12:00:00Z', e: 'prompt' }]) expect(checkedLine(value)).toBeUndefined();
  });
});

describe('the command of a run', () => {
  it('knows every command of rein and its words', () => {
    for (const word of [...Object.keys(COMMANDS), ...Object.values(COMMANDS).flat()]) expect(COMMAND_WORDS).toContain(word);
  });

  it('keeps the name of every option that rein reads', () => {
    for (const file of ['args.ts', 'team/args.ts', 'team/quota-flags.ts']) {
      const source = readFileSync(join(import.meta.dirname, '..', 'src', file), 'utf8');
      const names = [...source.matchAll(/'(--[a-z][a-z-]*)[=']/g)].map((found) => found[1]!);
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) expect(OPTION_NAMES, file).toContain(name);
    }
  });

  it.each([
    [[], ['launch']],
    [['--developer'], ['launch']],
    [['--pt', 'team', 'resume', 'shop-team-01'], ['team', 'resume']],
    [['--lang', 'pt-BR', 'project', 'store', 'external'], ['project', 'store']],
    [['team', 'add', 'status'], ['team', 'add']],
    [['fix', 'the', 'status'], ['other']],
    [['read', 'the', 'spec'], ['read']],
    [['developer'], ['other']],
  ])('%j is told apart as %j', (argv, words) => {
    expect(commandWords(argv)).toEqual(words);
  });

  it('keeps the names of the options and none of their values', () => {
    const fields = startFields(['team', '--tier=high', '--developer', '--model', 'secret-model', '--', '--tier'], { TERM: 'xterm', REIN_LANG: 'pt' });
    expect(fields).toMatchObject({ cmd: ['team'], term: 'xterm', lang: 'pt-BR' });
    expect(checkedLine({ t: '2026-12-28T12:00:00Z', e: 'start', ...fields })!.opts).toEqual(['--tier', '--model']);
  });
});

describe('the name of the text of a refusal', () => {
  it('is that of every text of the catalogue, whatever it is called with', () => {
    for (const [group, entries] of Object.entries(MENU_TEXTS.en)) {
      for (const [entry, value] of Object.entries(entries as Record<string, unknown>)) {
        const read = textNameOf((t) => {
          const got = (t as unknown as Record<string, Record<string, unknown>>)[group]![entry] as (...args: unknown[]) => string;
          return typeof value === 'function' ? got('one', 'two') : String(got);
        });
        expect(read).toBe(`${group}.${entry}`);
      }
    }
  });

  it('is none for a text of no catalogue, and never a failure', () => {
    expect(textNameOf(() => 'Usage: rein x')).toBeUndefined();
    expect(textNameOf((t) => (t as unknown as Record<string, Record<string, string>>)['ana']!['shop']!)).toBeUndefined();
    expect(
      textNameOf(() => {
        throw new Error('no');
      }),
    ).toBeUndefined();
    expect(textNameOf((t) => t.commandErrors.needsValue('--x') + t.commandErrors.reviewRunning)).toBe('commandErrors.needsValue');
  });
});

describe('the fields of a failure', () => {
  it('has the class and the code, and no message or path', () => {
    const err = Object.assign(new TypeError('/home/ana/shop is broken'), { code: 'ENOENT' });
    const fields = errorFields(err, true);
    expect(fields).toMatchObject({ kind: 'TypeError', code: 'ENOENT' });
    expect(JSON.stringify(fields)).not.toContain('ana');
    expect(errorFields('text', false)).toEqual({ kind: 'other', code: undefined });
  });
});

describe('the files of the log', () => {
  it('are for their owner alone', () => {
    const env = machine();
    logEvent('end', GOOD.end!, env, NOW);
    if (process.platform !== 'win32') expect([statSync(logsDir(env)).mode & 0o777, statSync(dayFile(env)).mode & 0o777]).toEqual([0o700, 0o600]);
  });

  it('give a project the same code each time, and another project another', () => {
    const env = machine();
    for (let i = 0; i < 2; i++) logEvent('end', GOOD.end!, env, NOW);
    const [a, b] = lines(env);
    expect(a!.pr).toBe(b!.pr);
    const other = machine();
    logEvent('end', GOOD.end!, other, NOW);
    expect(lines(other)[0]!.pr).not.toBe(a!.pr);
  });

  it('are not written with the log off', () => {
    const off = { ...machine(), REIN_LOG: '0' };
    logEvent('end', GOOD.end!, off, NOW);
    expect(existsSync(logsDir(off))).toBe(false);
    for (const config of ['{"log":false}', '{', '[]', '"x"']) {
      const env = machine();
      mkdirSync(join(env.XDG_CONFIG_HOME!, 'rein'), { recursive: true });
      writeFileSync(join(env.XDG_CONFIG_HOME!, 'rein', 'config.json'), config);
      expect([config, logOn(env)]).toEqual([config, false]);
      logEvent('end', GOOD.end!, env, NOW);
      expect(existsSync(logsDir(env))).toBe(false);
    }
  });

  it.skipIf(process.platform === 'win32')('are never written through a link, and a failure says nothing', () => {
    const env = machine();
    const target = join(env.HOME!, 'theirs');
    writeFileSync(target, 'kept');
    mkdirSync(join(logsDir(env), '2026-12-28'), { recursive: true });
    symlinkSync(target, dayFile(env));
    expect(() => logEvent('end', GOOD.end!, env, NOW)).not.toThrow();
    expect(readFileSync(target, 'utf8')).toBe('kept');

    const linked = machine();
    const elsewhere = tmpDir('rein-log-elsewhere-');
    mkdirSync(join(linked.XDG_STATE_HOME!, 'rein'), { recursive: true });
    symlinkSync(elsewhere, logsDir(linked));
    logEvent('end', GOOD.end!, linked, NOW);
    expect(readdirSync(elsewhere).filter((name) => name !== 'key')).toEqual([]);

    const day = machine();
    const other = tmpDir('rein-log-elsewhere-');
    mkdirSync(logsDir(day), { recursive: true });
    symlinkSync(other, join(logsDir(day), '2026-12-28'));
    logEvent('end', GOOD.end!, day, NOW);
    expect(readdirSync(other)).toEqual([]);
  });

  it('keep the errors and failed ends of a day that is full', () => {
    const env = machine();
    writeDay(env, '2026-12-28', `${'x'.repeat(DAY_BYTES)}\n`);
    const size = () => statSync(dayFile(env)).size;
    const full = size();
    logEvent('start', GOOD.start!, env, NOW);
    logEvent('end', { code: 0, ms: 1 }, env, NOW);
    expect(size()).toBe(full);
    logEvent('error', GOOD.error!, env, NOW);
    logEvent('end', { code: 1, ms: 1 }, env, NOW);
    expect(size()).toBeGreaterThan(full);
    writeDay(env, '2026-12-28', 'x'.repeat(DAY_BYTES_FAILED));
    logEvent('error', GOOD.error!, env, NOW);
    expect(size()).toBe(DAY_BYTES_FAILED);
  });

  it('keep 14 days and at most 5 MB, and leave what rein did not put there', () => {
    const env = machine();
    const day = (back: number) => new Date(NOW.getTime() - back * 86_400_000).toISOString().slice(0, 10);
    for (let back = 1; back <= 20; back++) writeDay(env, day(back), 'x\n');
    writeFileSync(join(logsDir(env), day(20), 'mine.txt'), 'not of the log');
    logEvent('end', GOOD.end!, env, NOW);
    expect(days(env)).toEqual(Array.from({ length: KEPT_DAYS }, (_, back) => day(back)).sort());
    expect(readdirSync(join(logsDir(env), day(20)))).toEqual(['mine.txt']);
    expect(existsSync(join(logsDir(env), day(19)))).toBe(false);

    const large = machine();
    for (let back = 1; back <= 8; back++) writeDay(large, day(back), 'x'.repeat(DAY_BYTES));
    logEvent('end', GOOD.end!, large, NOW);
    const total = logFiles(logsDir(large)).reduce((sum, one) => sum + one.size, 0);
    expect(total).toBeLessThanOrEqual(ALL_BYTES - DAY_BYTES_FAILED + 1024);
    expect(days(large)).toContain(day(1));
    expect(days(large)).not.toContain(day(8));
  });
});

describe("the log in a project's .rein/", () => {
  /** A repository with a `.rein/`, and the folder of its log. */
  function project(): { env: NodeJS.ProcessEnv; root: string; dir: string } {
    const env = machine();
    const root = tmpDir('rein-log-project-');
    execFileSync('git', ['init', '-q', root]);
    mkdirSync(join(root, '.rein'));
    const dir = join(root, '.rein', 'logs');
    return { env: { ...env, REIN_LOG_DIR: dir }, root, dir };
  }
  const seen = (root: string): string => execFileSync('git', ['-C', root, 'status', '--porcelain', '-uall'], { encoding: 'utf8' });

  it('is where the project keeps its files, and nothing where it keeps none', () => {
    const { env, root, dir } = project();
    expect(projectLogsDir(root, env)).toBe(join(realpathSync(root), '.rein', 'logs'));
    const bare = tmpDir('rein-log-bare-');
    execFileSync('git', ['init', '-q', bare]);
    expect(projectLogsDir(bare, env)).toBeUndefined();
    expect(existsSync(join(bare, '.rein'))).toBe(false);
    expect(dir).toBeDefined();
  });

  it('is out of git by itself, also where .rein/ is tracked, and looked at before each line', () => {
    const { env, root, dir } = project();
    logEvent('end', GOOD.end!, env, NOW);
    expect(existsSync(dayFile(env))).toBe(true);
    expect(seen(root)).toBe('');
    if (process.platform !== 'win32') expect(statSync(dir).mode & 0o777).toBe(0o700);

    const size = statSync(dayFile(env)).size;
    for (const rules of ['', '# nothing\n', '*\n!*.jsonl\n', ' *\n']) {
      writeFileSync(join(dir, '.gitignore'), rules);
      expect(prepareLogs(dir)).toBe('rules');
      logEvent('end', GOOD.end!, env, NOW);
      expect(statSync(dayFile(env)).size).toBe(size);
    }
  });

  it('keeps none where git tracks a file of it', () => {
    const { env, root, dir } = project();
    mkdirSync(dir);
    writeFileSync(join(dir, 'kept.txt'), 'x');
    execFileSync('git', ['-C', root, 'add', '-f', '.rein/logs/kept.txt']);
    expect(prepareLogs(dir)).toBe('tracked');
    logEvent('end', GOOD.end!, env, NOW);
    expect(readdirSync(dir)).toEqual(['kept.txt']);
  });

  it.skipIf(process.platform === 'win32')('keeps none where .rein or its logs folder is a link', () => {
    for (const linked of ['logs', 'rein']) {
      const { env, root, dir } = project();
      const elsewhere = tmpDir('rein-log-elsewhere-');
      if (linked === 'rein') {
        rmSync(join(root, '.rein'), { recursive: true });
        symlinkSync(elsewhere, join(root, '.rein'));
      } else symlinkSync(elsewhere, dir);
      expect(prepareLogs(dir)).toBe('link');
      logEvent('end', GOOD.end!, env, NOW);
      expect(readdirSync(elsewhere)).toEqual([]);
    }
  });

  it('takes no other folder from the environment', () => {
    const env = machine();
    const own = logsDir(env);
    mkdirSync(join(env.HOME!, '.rein'));
    const config = join(env.XDG_CONFIG_HOME!, 'rein');
    mkdirSync(config, { recursive: true });
    for (const told of ['logs', join(env.HOME!, 'logs'), join(env.HOME!, '.rein', 'other'), `${config}/../../escaped/logs`, `${env.HOME}/x/../.rein/logs`, join(env.HOME!, 'none', '.rein', 'logs'), '']) {
      expect([told, logsDir({ ...env, REIN_LOG_DIR: told })]).toEqual([told, own]);
    }
    expect(logsDir({ ...env, REIN_LOG_DIR: join(env.HOME!, '.rein', 'logs') })).toBe(join(env.HOME!, '.rein', 'logs'));
  });
});

describe('rein report', () => {
  function report(env: NodeJS.ProcessEnv, days = REPORT_DAYS): { said: string[]; text: string } {
    const cwd = tmpDir('rein-report-');
    const said: string[] = [];
    runReport(days, { cwd, env: { ...env, REIN_CLAUDE_BIN: join(cwd, 'none') }, texts: MENU_TEXTS.en.log, out: (line) => said.push(line), now: NOW });
    const [name] = readdirSync(cwd);
    expect(name).toBe('rein-report-20261228-120000.txt');
    if (process.platform !== 'win32') expect(statSync(join(cwd, name!)).mode & 0o777).toBe(0o600);
    return { said, text: readFileSync(join(cwd, name!), 'utf8') };
  }

  it('has the versions and the lines of the last days, each checked again', () => {
    const env = machine();
    logEvent('end', GOOD.end!, env, new Date('2026-12-20T12:00:00Z'));
    logEvent('start', GOOD.start!, env, NOW);
    const forged = { t: '2026-12-28T12:00:00Z', e: 'error', text: 'ana.shop', kind: 'UsageError', note: '/home/ana/shop', at: ['ana/shop.js:1', 'log.js:12'] };
    writeFileSync(dayFile(env), `${JSON.stringify(forged)}\nana@example.com\n{"e":"prompt"}\n`, { flag: 'a' });
    const { said, text } = report(env);
    expect(text).toMatch(/^rein report\nmade: 2026-12-28T12:00:00Z\nrein: \d/);
    expect(text).toContain('"e":"start"');
    expect(text).toContain('lines left out: 2');
    expect(text).toContain('"at":["log.js:12"]');
    expect(text).not.toContain('"e":"end"');
    for (const value of ['ana', env.HOME!]) expect(text).not.toContain(value);
    expect(said.join('\n')).toContain('2 lines of the log: start 1, error 1');
    expect(said).toContain('Read it before you send it. rein sent nothing.');
  });

  it('names the project folder also when the run did not look for it, as with the log off before', () => {
    const env = machine();
    const root = tmpDir('rein-log-project-');
    execFileSync('git', ['init', '-q', root]);
    mkdirSync(join(root, '.rein'));
    const said: string[] = [];
    runLog('on', { cwd: root, env, texts: MENU_TEXTS.en.log, out: (line) => said.push(line) });
    expect(said[0]).toContain(join(realpathSync(root), '.rein', 'logs'));
  });

  it('writes a report with no log at all', () => {
    expect(report(machine()).said.join('\n')).toContain('0 lines of the log');
  });
});

describe('rein log', () => {
  it('says whether the log is on, and turns it off and on, keeping the rest of the file', () => {
    const env = machine();
    const file = join(env.XDG_CONFIG_HOME!, 'rein', 'config.json');
    mkdirSync(join(env.XDG_CONFIG_HOME!, 'rein'), { recursive: true });
    writeFileSync(file, '{"other":1}');
    const said: string[] = [];
    const context = { cwd: env.HOME!, env, texts: MENU_TEXTS.en.log, out: (line: string) => said.push(line) };
    runLog('off', context);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ other: 1, log: false, claudeLog: false });
    expect(said).toContain(MENU_TEXTS.en.log.off);
    runLog('on', context);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ other: 1, log: true, claudeLog: true });
    expect(logOn(env)).toBe(true);
  });
});

describe("Claude Code's debug log", () => {
  // `REIN_LOG=0` in the environment of the tests would turn it off (tests/setup-env.ts).
  let kept: string | undefined;
  beforeEach(() => {
    kept = process.env.REIN_LOG;
    delete process.env.REIN_LOG;
  });
  afterEach(() => {
    process.env.REIN_LOG = kept;
  });

  function project(): { env: NodeJS.ProcessEnv; root: string; dir: string } {
    const env = machine();
    const root = tmpDir('rein-log-project-');
    execFileSync('git', ['init', '-q', root]);
    mkdirSync(join(root, '.rein'));
    return { env, root, dir: join(realpathSync(root), '.rein', 'logs') };
  }
  const builtins = loadPersonas(builtinPersonaDir(), '/nonexistent');
  const debugFlag = (args: string[]): string[] => args.filter((arg, i) => arg === '--debug-file' || args[i - 1] === '--debug-file');
  const session = { persona: 'developer', lang: 'en', permission: 'yolo', session: 'new' } as const;
  const id = '0f3c9a1b-5d2e-4c7f-9a10-000000000001';

  it('is made by rein for its owner alone, one file for a session and day, and given to claude', () => {
    const { env, root, dir } = project();
    const file = claudeDebugFile(root, env, 'developer-01', id, NOW)!;
    expect(file).toBe(join(dir, '2026-12-28', 'developer-01-0f3c9a1b.debug.log'));
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    writeFileSync(file, 'kept');
    expect(claudeDebugFile(root, env, 'developer-01', id, NOW)).toBe(file);
    expect(readFileSync(file, 'utf8')).toBe('kept');
    expect(claudeDebugFile(root, env, '../Ana Maria!', id, NOW)).toBe(join(dir, '2026-12-28', 'ana-maria-0f3c9a1b.debug.log'));
  });

  it('is in the arguments of a session, and the person\'s own --debug or --debug-file wins', () => {
    const { env, root, dir } = project();
    const extras = { cwd: root, env, debugLog: { who: 'developer', session: id } };
    const args = prepare(builtins, { ...session, passthrough: [] }, extras);
    expect(debugFlag(args)).toEqual(['--debug-file', expect.stringContaining(dir)]);
    for (const own of [['--debug'], ['-d'], ['--debug=hooks'], ['--debug-file', 'mine.log'], ['--debug-file=mine.log']]) {
      expect(debugFlag(prepare(builtins, { ...session, passthrough: own }, extras)).join()).not.toContain(dir);
    }
    expect(debugFlag(prepare(builtins, { ...session, passthrough: [] }, { cwd: root, env }))).toEqual([]);
  });

  it('is off by its own switch, by REIN_LOG=0 and in a folder rein may not log in', () => {
    const { env, root, dir } = project();
    setLogSwitch(env, false, 'claude');
    expect([claudeLogOn(env), logOn(env)]).toEqual([false, true]);
    expect(claudeDebugFile(root, env, 'lead', id, NOW)).toBeUndefined();
    setLogSwitch(env, true);
    expect(claudeDebugFile(root, { ...env, REIN_LOG: '0' }, 'lead', id, NOW)).toBeUndefined();
    mkdirSync(dir);
    writeFileSync(join(dir, '.gitignore'), '# mine\n');
    expect(claudeDebugFile(root, env, 'lead', id, NOW)).toBeUndefined();
  });

  it('loses what is older than 3 days and the oldest past 200 MB, never that of a session at work', () => {
    const dir = join(tmpDir('rein-log-debug-'), 'logs');
    const now = NOW.getTime();
    const add = (name: string, minutesAgo: number, megabytes: number): string => {
      const folder = join(dir, new Date(now - minutesAgo * 60_000).toISOString().slice(0, 10));
      mkdirSync(folder, { recursive: true });
      const file = join(folder, name);
      writeFileSync(file, '');
      truncateSync(file, megabytes * 1024 * 1024);
      utimesSync(file, new Date(now - minutesAgo * 60_000), new Date(now - minutesAgo * 60_000));
      return file;
    };
    const day = 24 * 60;
    add('old-1.debug.log', 4 * day, 1);
    add('large-2.debug.log', 2 * day, 150);
    add('newer-3.debug.log', day, 100);
    add('live-4.debug.log', 1, 300);
    const other = add('notes.txt', 4 * day, 1);
    cleanClaudeLogs(dir, now);
    expect(debugFiles(dir).map((one) => one.file.split(/[\\/]/).at(-1))).toEqual(['live-4.debug.log']);
    expect(existsSync(other)).toBe(true);
  });

  it('loses the old ones also with the log off, and the day with them, link and all', () => {
    const { env, root, dir } = project();
    const old = join(dir, '2026-12-19');
    mkdirSync(old, { recursive: true });
    const file = join(old, 'lead-1.debug.log');
    writeFileSync(file, 'x');
    utimesSync(file, new Date('2026-12-19'), new Date('2026-12-19'));
    if (process.platform !== 'win32') symlinkSync(file, join(old, 'latest'));
    setLogSwitch(env, false, 'claude');
    expect(claudeDebugFile(root, env, 'lead', id, NOW)).toBeUndefined();
    expect(existsSync(old)).toBe(false);
  });

  it('makes no file for a session with a debug log of the person, and no folder while it is off', () => {
    const { env, root, dir } = project();
    expect(claudeDebugFile(root, env, undefined, id, NOW)).toBeUndefined();
    setLogSwitch(env, false, 'claude');
    expect(claudeDebugFile(root, env, 'lead', id, NOW)).toBeUndefined();
    expect(existsSync(dir)).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('is cleaned on the timer only where rein may write, and nothing that fails ends the process', () => {
    const elsewhere = tmpDir('rein-log-elsewhere-');
    const theirs = join(elsewhere, '2026-12-19');
    mkdirSync(theirs);
    writeFileSync(join(theirs, 'a-1.debug.log'), 'x');
    utimesSync(join(theirs, 'a-1.debug.log'), new Date('2026-12-19'), new Date('2026-12-19'));
    const { dir } = project();
    symlinkSync(elsewhere, dir);
    tidyClaudeLogs(dir, NOW.getTime());
    expect(existsSync(join(theirs, 'a-1.debug.log'))).toBe(true);

    const other = project().dir;
    for (const day of ['2026-12-18', '2026-12-19']) {
      mkdirSync(join(other, day), { recursive: true });
      writeFileSync(join(other, day, 'a-1.debug.log'), 'x');
      utimesSync(join(other, day, 'a-1.debug.log'), new Date(day), new Date(day));
    }
    chmodSync(join(other, '2026-12-18'), 0o000);
    try {
      expect(() => tidyClaudeLogs(other, NOW.getTime())).not.toThrow();
      expect(existsSync(join(other, '2026-12-19'))).toBe(false);
    } finally {
      chmodSync(join(other, '2026-12-18'), 0o700);
    }
  });

  it('is told apart from the log of rein by rein log, which turns either or both off', () => {
    const { env, root } = project();
    const said: string[] = [];
    const context = { cwd: root, env, texts: MENU_TEXTS.en.log, out: (line: string) => said.push(line) };
    runLog('off', context, 'claude');
    expect([logOn(env), claudeLogOn(env)]).toEqual([true, false]);
    expect(said).toContain(MENU_TEXTS.en.log.claudeOff);
    runLog('off', context);
    expect([logOn(env), claudeLogOn(env)]).toEqual([false, false]);
    runLog('on', context, 'rein');
    expect([logOn(env), claudeLogOn(env)]).toEqual([true, false]);
    expect(parseArgs(['log', 'off', 'claude'], new Set())).toEqual({ action: 'log', word: 'off', which: 'claude' });
    expect(parseArgs(['log', 'the', 'errors'], new Set())).toMatchObject({ action: 'launch' });
  });
});

describe('rein report --claude', () => {
  const at = '2026-12-28T12:00:00.123Z';
  const line = (level: string, message: string): string => `${at} [${level}] ${message}`;
  const SECRET = 'sk-ant-api03-abcdefgh /home/ana/shop ana@example.com';

  it.each([
    [line('ERROR', `API error (attempt 1/11): 529 529 {"error":"${SECRET}"}`), 'api-error status=529 attempt=1'],
    [line('ERROR', `MCP server "rein-team-4c54" Connection failed (ENOENT): ${SECRET}`), 'mcp-failed server=rein code=ENOENT'],
    [line('ERROR', `MCP server "${SECRET}" Connection failed: ${SECRET}`), 'mcp-failed server=other code=other'],
    [line('DEBUG', 'Bash tool error (70ms): code=tool_shell_error type=ShellError errorChars=20'), 'tool-error tool=Bash code=tool_shell_error ms=70'],
    [line('DEBUG', 'mcp__secret__tool tool error (7ms): code=ana_secret type=x'), 'tool-error tool=mcp code=other ms=7'],
    [line('WARN', '[Stall] tool_dispatch_end tool=Bash toolUseId=t2 outcome=error durationMs=70'), 'stall at=tool_dispatch_end ms=70'],
    [line('DEBUG', 'Bash tool permission denied'), 'permission-denied tool=Bash'],
    [line('ERROR', `Something of mine: ${SECRET}`), 'error'],
  ])('says of %j only its kind', (raw, said) => {
    expect(claudeLine(raw)).toBe(`2026-12-28T12:00:00Z ${said}`);
  });

  it('takes no line of no known kind, and none of a hook or a rule', () => {
    for (const raw of [line('DEBUG', `Hook SessionStart success: ${SECRET}`), line('WARN', SECRET), SECRET, `  ${line('ERROR', 'x')}`, '']) expect(claudeLine(raw)).toBeUndefined();
  });

  it('takes the lines of the days asked for, also of a session that started before them', () => {
    const folder = join(tmpDir('rein-log-debug-'), '2026-12-20');
    mkdirSync(folder);
    const file = join(folder, 'lead-1.debug.log');
    writeFileSync(file, ['2026-12-21T09:00:00.000Z [ERROR] old', '2026-12-28T09:00:00.000Z [ERROR] new'].join('\n'));
    utimesSync(file, NOW, NOW);
    expect(claudeLines(dirname(folder), '2026-12-26')).toEqual({ lines: ['session 1:', '2026-12-28T09:00:00Z error'], sessions: 1, count: 1 });
  });

  it.skipIf(process.platform === 'win32')('reads the other days of rein\'s log past one it cannot read', () => {
    const dir = tmpDir('rein-log-days-');
    for (const day of ['2026-12-27', '2026-12-28']) {
      mkdirSync(join(dir, day));
      writeFileSync(join(dir, day, 'rein.jsonl'), '{}\n');
    }
    chmodSync(join(dir, '2026-12-27'), 0o000);
    try {
      expect(logFiles(dir).map((one) => one.day)).toEqual(['2026-12-28']);
    } finally {
      chmodSync(join(dir, '2026-12-27'), 0o700);
    }
  });

  it('adds the known lines of the sessions under numbers, with no name of a file', () => {
    const env = machine();
    const root = tmpDir('rein-log-project-');
    execFileSync('git', ['init', '-q', root]);
    const folder = join(root, '.rein', 'logs', '2026-12-28');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'ana-0f3c9a1b.debug.log'), [line('ERROR', `API error (attempt 1/11): 401 ${SECRET}`), line('DEBUG', SECRET)].join('\n'));
    const said: string[] = [];
    runReport(REPORT_DAYS, { cwd: root, env: { ...env, REIN_CLAUDE_BIN: join(root, 'none') }, texts: MENU_TEXTS.en.log, out: (one) => said.push(one), now: NOW }, true);
    const text = readFileSync(join(root, 'rein-report-20261228-120000.txt'), 'utf8');
    expect(text).toContain('session 1:\n2026-12-28T12:00:00Z api-error status=401 attempt=1\n');
    for (const value of ['ana', 'sk-ant', 'shop']) expect(text).not.toContain(value);
    expect(said).toContain(MENU_TEXTS.en.log.claudeTaken(1, 1));
    expect(parseArgs(['report', '--claude', '--days', '2'], new Set())).toEqual({ action: 'report', claude: true, days: 2 });
  });
});

const cli = join(import.meta.dirname, '..', 'dist', 'cli.js');

describe.skipIf(!existsSync(cli))('a run of rein', () => {
  const run = (args: string[], env: NodeJS.ProcessEnv, cwd = env.HOME) => spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8', timeout: 60_000 });
  const written = (env: NodeJS.ProcessEnv, dir = logsDir(env)): Record<string, unknown>[] =>
    logFiles(dir)
      .flatMap((one) => readFileSync(one.file, 'utf8').trim().split('\n'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);

  it('writes its start, a refusal by name and its end', () => {
    const env = machine();
    const done = run(['report', '--days', '99'], env);
    expect(done.status).toBe(2);
    expect(written(env)).toMatchObject([
      { e: 'start', cmd: ['report'], opts: ['--days'] },
      { e: 'error', kind: 'UsageError', text: 'commandErrors.unknownOption' },
      { e: 'end', code: 2 },
    ]);
  });

  it("writes in the project's .rein/logs, and makes no .rein/ where there is none", () => {
    const env = machine();
    const root = tmpDir('rein-log-project-');
    execFileSync('git', ['init', '-q', root]);
    run(['report', '--days', '99'], env, root);
    expect(existsSync(join(root, '.rein'))).toBe(false);
    mkdirSync(join(root, '.rein'));
    run(['report', '--days', '99'], env, root);
    expect(written(env, join(root, '.rein', 'logs')).map((line) => line.e)).toEqual(['start', 'error', 'end']);
  });

  it('writes nothing for --version, and does the same with the log off', () => {
    const env = machine();
    run(['--version'], env);
    expect(existsSync(logsDir(env))).toBe(false);
    const on = run(['report', '--days', '99'], env);
    const off = run(['report', '--days', '99'], { ...machine(), REIN_LOG: '0' });
    expect([off.status, off.stdout, off.stderr]).toEqual([on.status, on.stdout, on.stderr]);
  });
});
