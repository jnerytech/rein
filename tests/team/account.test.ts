import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalizedError } from '../../src/args.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { acceptedAccounts, acceptedConnections } from '../../src/project-answers.js';
import { isAccountVar, NETWORK_ENV } from '../../src/connection.js';
import { checkFolder, folderHooks, teamFolder } from '../../src/team/account.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { memberCwd } from '../../src/shared/run-record.js';
import { FORWARDED_ENV, forwardedEnv } from '../../src/team/session-args.js';
import { setTeam } from '../../src/team/set.js';
import { tmuxEnv } from '../../src/team/tmux.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0012, section 10: the account of a team is its Claude Code folder. The host, Claude Code and the run records
// are fakes. Every key is a fake one, and the terminal that "exports" it is the test's own.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-11T12:00:00Z');
const KEY = 'sk-fake-key-1234';
const GATEWAY = 'https://gateway.example.com';
const OTHER = 'https://other.example.com';
const RUN = 'repo-team-01';

interface Fixture {
  cwd: string;
  /** The Claude Code folder of the terminal. */
  folder: string;
  base: string;
  env: NodeJS.ProcessEnv;
  ports: FakePorts;
  /** The questions asked. */
  asked: string[];
}

/** A project folder, a Claude Code folder with a claude.ai sign-in, and a fake terminal. `env` adds to the terminal's. */
function fixture(env: NodeJS.ProcessEnv = {}, answer: boolean | 'no terminal' = true): Fixture {
  const base = realpathSync(tmpDir('rein-account-'));
  const cwd = join(base, 'repo');
  mkdirSync(cwd);
  const folder = join(base, 'claude');
  mkdirSync(folder);
  const all: NodeJS.ProcessEnv = { XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: folder, ...env };
  const ports = fakePorts(NOW, all);
  const asked: string[] = [];
  ports.ask = answer === 'no terminal' ? undefined : (question) => (asked.push(question), answer);
  return { cwd, folder, base, env: all, ports, asked };
}

const settings = (dir: string, value: object) => writeFileSync(join(dir, 'settings.json'), JSON.stringify(value));
const gatewayWithHelper = { env: { ANTHROPIC_BASE_URL: GATEWAY }, apiKeyHelper: `echo ${KEY}` };
const start = (f: Fixture, personas = ['reviewer']) => startTeam(teamFromPersonas(personas), 'team', catalog, { cwd: f.cwd }, f.ports);
const resume = (f: Fixture) => resumeTeam(f.ports.runs.read(RUN), catalog, { interactive: true }, f.ports);

/** What a command that stopped says, in English. */
function stopped(run: () => void, lang: 'en' | 'pt-BR' = 'en'): string {
  try {
    run();
  } catch (err) {
    if (err instanceof LocalizedError) return err.localized(MENU_TEXTS[lang]);
    throw err;
  }
  throw new Error('did not stop');
}

/** Nothing started, nothing was written and nothing was stopped. */
function expectUntouched(f: Fixture) {
  expect(f.ports.runs.list()).toEqual([]);
  expect(f.ports.host.starts).toEqual([]);
  expect(f.ports.execs).toEqual([]);
}

/** Every file under `dir`, its content joined: to look for a value that must not be written. */
function everything(dir: string): string {
  if (!existsSync(dir)) return '';
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => readFileSync(join(e.parentPath, e.name), 'utf8'))
    .join('\n');
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('the folder of a team has the whole account, or the team does not start', () => {
  const dirOf = () => tmpDir('rein-folder-');
  const check = (dir: string, signedIn = true) => checkFolder({ dir }, () => signedIn);
  const message = (dir: string, signedIn = true): string => {
    try {
      check(dir, signedIn);
    } catch (err) {
      return (err as LocalizedError).localized(MENU_TEXTS.en);
    }
    return '';
  };

  it('goes on with a claude.ai sign-in, a helper, a token in env, or a provider', () => {
    const dir = dirOf();
    expect(check(dir)).toEqual({ host: '', source: 'claude.ai' });
    settings(dir, { apiKeyHelper: 'cat /secret' });
    expect(check(dir, false)).toEqual({ host: '', source: 'apiKeyHelper' });
    settings(dir, { env: { CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' } });
    expect(check(dir, false).source).toBe('oauth-token');
    settings(dir, { env: { CLAUDE_CODE_USE_BEDROCK: '1' } });
    expect(check(dir, false).source).toBe('provider');
    settings(dir, gatewayWithHelper);
    expect(check(dir, false)).toEqual({ host: 'gateway.example.com', source: 'apiKeyHelper' });
  });

  it('knows every cloud provider of Claude Code, and the account of a folder that switches one on is that provider', () => {
    const dir = dirOf();
    for (const name of ['BEDROCK', 'VERTEX', 'FOUNDRY', 'ANTHROPIC_AWS', 'ANTHROPIC_GOOGLE_CLOUD', 'MANTLE']) {
      for (const value of ['1', 'true', 'YES', ' on ']) {
        settings(dir, { env: { [`CLAUDE_CODE_USE_${name}`]: value } });
        // A provider is no claude.ai sign-in, with a login or without one.
        for (const signedIn of [true, false]) expect(check(dir, signedIn)).toEqual({ host: '', source: 'provider' });
      }
      settings(dir, { env: { [`CLAUDE_CODE_USE_${name}`]: '0' } });
      expect(check(dir, true).source).toBe('claude.ai');
    }
  });

  it('reads a switch that is not text as Claude Code does: 1, true and [1] are on; 0, false, null and [] are off', () => {
    const dir = dirOf();
    for (const name of ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_GATEWAY', 'CLAUDE_CODE_USE_SOMETHING_NEW']) {
      const known = name === 'CLAUDE_CODE_USE_BEDROCK';
      for (const on of [1, true, [1]]) {
        settings(dir, { env: { [name]: on } });
        if (known) expect(check(dir, false).source).toBe('provider');
        else expect(message(dir)).toContain(name);
      }
      for (const off of [0, false, null, [], {}, 2, 'y']) {
        settings(dir, { env: { [name]: off } });
        expect(check(dir, true).source).toBe('claude.ai');
        expect(message(dir, false)).toContain('has no account');
      }
    }
  });

  it('stops for a switch rein does not know, whatever the folder has, and names it', () => {
    const dir = dirOf();
    for (const name of ['CLAUDE_CODE_USE_GATEWAY', 'CLAUDE_CODE_USE_SOMETHING_NEW']) {
      for (const extra of [{}, { CLAUDE_CODE_USE_BEDROCK: '1' }, { ANTHROPIC_BASE_URL: GATEWAY }]) {
        settings(dir, { env: { [name]: '1', ...extra }, ...('ANTHROPIC_BASE_URL' in extra ? { apiKeyHelper: 'cat /k' } : {}) });
        for (const signedIn of [true, false]) expect(message(dir, signedIn)).toContain(name);
      }
      expect(stopped(() => checkFolder({ dir }, () => true), 'pt-BR')).toContain(name);
      // Off, it changes nothing.
      settings(dir, { env: { [name]: '0' } });
      expect(check(dir, true).source).toBe('claude.ai');
    }
    settings(dir, { env: { CLAUDE_CODE_USE_GATEWAY: '1', CLAUDE_CODE_USE_ZZZ: 'true', CLAUDE_CODE_USE_BEDROCK: '1' } });
    expect(message(dir)).toContain('CLAUDE_CODE_USE_GATEWAY, CLAUDE_CODE_USE_ZZZ');
    expect(message(dir)).not.toContain('CLAUDE_CODE_USE_BEDROCK');
  });

  it('lets the switches that are no provider be, with a login and without one', () => {
    const dir = dirOf();
    for (const name of ['CCR_V2', 'COWORK_PLUGINS', 'NATIVE_FILE_SEARCH', 'POWERSHELL_TOOL']) {
      settings(dir, { env: { [`CLAUDE_CODE_USE_${name}`]: '1' } });
      expect(check(dir, true).source).toBe('claude.ai');
      expect(message(dir, false)).toContain('has no account');
    }
  });

  it('stops for a gateway without a helper whatever provider switch the folder has, and a switch that is off is no provider', () => {
    const dir = dirOf();
    for (const [name, value] of [['CLAUDE_CODE_USE_BEDROCK', '0'], ['CLAUDE_CODE_USE_BEDROCK', 'false'], ['CLAUDE_CODE_USE_BEDROCK', 'no'], ['CLAUDE_CODE_USE_BEDROCK', 'off'], ['CLAUDE_CODE_USE_BEDROCK', '1'], ['CLAUDE_CODE_USE_NATIVE_FILE_SEARCH', '1']] as const) {
      settings(dir, { env: { ANTHROPIC_BASE_URL: GATEWAY, [name]: value } });
      for (const signedIn of [true, false]) expect(message(dir, signedIn)).toContain('gateway.example.com');
    }
    // Without a gateway an off switch does not stand for the sign-in, and a name that is not a provider never does.
    for (const [name, value] of [['CLAUDE_CODE_USE_BEDROCK', '0'], ['CLAUDE_CODE_USE_BEDROCK', 'false'], ['CLAUDE_CODE_USE_NATIVE_FILE_SEARCH', '1']] as const) {
      settings(dir, { env: { [name]: value } });
      expect(message(dir, false)).toContain(dir);
      expect(check(dir, true).source).toBe('claude.ai');
    }
    settings(dir, { env: { CLAUDE_CODE_USE_VERTEX: 'true' } });
    expect(check(dir, false).source).toBe('provider');
  });

  it('names CLAUDE_CONFIG_DIR in the way out only for a folder that is not the default one', () => {
    const dir = dirOf();
    const said = (own: boolean) => MENU_TEXTS.en.connection.folderNoAccount(dir, own);
    expect(said(true)).toContain(`CLAUDE_CONFIG_DIR=${dir}`);
    expect(said(false)).not.toContain('CLAUDE_CONFIG_DIR');
    expect(MENU_TEXTS['pt-BR'].connection.folderNoAccount(dir, false)).not.toContain('CLAUDE_CONFIG_DIR');
  });

  it('stops for a folder that does not exist, naming it', () => {
    const missing = join(dirOf(), 'nope');
    expect(message(missing)).toContain(missing);
  });

  it('stops for a gateway without a key, with or without a claude.ai sign-in', () => {
    const dir = dirOf();
    settings(dir, { env: { ANTHROPIC_BASE_URL: GATEWAY } });
    for (const signedIn of [true, false]) expect(message(dir, signedIn)).toContain('gateway.example.com');
    // An empty helper is none.
    settings(dir, { env: { ANTHROPIC_BASE_URL: GATEWAY }, apiKeyHelper: '' });
    expect(message(dir)).toContain('gateway.example.com');
  });

  it('stops for no account: no helper, no token, no sign-in', () => {
    const dir = dirOf();
    expect(message(dir, false)).toContain(dir);
  });

  it('stops for each key in its env, with the lines to use and no key', () => {
    const keys: Record<string, string>[] = [
      { ANTHROPIC_AUTH_TOKEN: KEY },
      { ANTHROPIC_API_KEY: KEY },
      { ANTHROPIC_CUSTOM_HEADERS: `Authorization: Bearer ${KEY}` },
      { ANTHROPIC_CUSTOM_HEADERS: `x-api-key: ${KEY}` },
      { ANTHROPIC_BASE_URL: GATEWAY, CLAUDE_CODE_OAUTH_TOKEN: KEY },
    ];
    for (const env of keys) {
      const dir = dirOf();
      settings(dir, { env });
      const said = message(dir);
      expect(said, JSON.stringify(Object.keys(env))).toContain('apiKeyHelper');
      expect(said).toContain(join(dir, 'settings.json'));
      expect(said).not.toContain(KEY);
    }
    // A header that is not a key is no key.
    const dir = dirOf();
    settings(dir, { env: { ANTHROPIC_CUSTOM_HEADERS: 'x-team: blue' } });
    expect(message(dir)).toBe('');
  });

  it('says it in Portuguese too, with the folder in use', () => {
    const dir = dirOf();
    settings(dir, { env: { ANTHROPIC_API_KEY: KEY } });
    try {
      check(dir);
    } catch (err) {
      expect((err as LocalizedError).localized(MENU_TEXTS['pt-BR'])).toContain(join(dir, 'settings.json'));
    }
  });
});

describe('a new team', () => {
  it('records the folder and the schema version, and no address and no credential', () => {
    const f = fixture();
    settings(f.folder, gatewayWithHelper);
    start(f);
    const run = f.ports.runs.list()[0]!;
    expect(run.options.profile).toEqual({ dir: f.folder });
    const text = JSON.stringify(run);
    for (const secret of [KEY, GATEWAY]) expect(text).not.toContain(secret);
    // The hub shows the account in a few words: the host, no scheme, no path.
    expect(run.options.account).toBe('gateway gateway.example.com');
    expect(f.ports.runs.list()).toHaveLength(1);
  });

  it('records `default` for ~/.claude', () => {
    const f = fixture({ CLAUDE_CONFIG_DIR: undefined });
    start(f);
    expect(f.ports.runs.list()[0]!.options.profile).toEqual(teamFolder(f.env));
    expect(f.ports.runs.list()[0]!.options.profile?.name).toBe('default');
  });

  it("fixes the folder's address and helper in the lead's --settings, with no key in it, and starts members with no account variable", () => {
    const f = fixture();
    settings(f.folder, gatewayWithHelper);
    start(f, ['developer', 'reviewer']);
    const lead = f.ports.execs[0]!;
    // The project's files rank above the folder's, so the lead carries the folder's values in `--settings`.
    const flag = lead.args.indexOf('--settings');
    expect(flag).toBeGreaterThanOrEqual(0);
    const fixed = JSON.parse(lead.args[flag + 1]!) as { env: Record<string, string>; apiKeyHelper: string };
    expect(fixed.env.ANTHROPIC_BASE_URL).toBe(GATEWAY);
    expect(fixed.env.ANTHROPIC_AUTH_TOKEN).toBe('');
    expect(fixed.apiKeyHelper).toContain('api-key.js');
    expect(lead.args.join(' ')).not.toContain(KEY);
    for (const { spec } of f.ports.host.starts) {
      expect(spec.argv.join(' ')).not.toContain('--settings');
      expect(Object.keys(spec.env).filter((name) => /^(ANTHROPIC_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_)/.test(name))).toEqual([]);
    }
  });

  it("takes no address from the terminal, only from the folder", () => {
    const f = fixture({ ANTHROPIC_BASE_URL: OTHER });
    settings(f.folder, { env: { ANTHROPIC_BASE_URL: GATEWAY }, apiKeyHelper: `echo ${KEY}` });
    start(f, ['developer']);
    const lead = f.ports.execs[0]!;
    expect(lead.args.filter((arg) => arg === '--settings')).toHaveLength(1);
    const fixed = JSON.parse(lead.args[lead.args.indexOf('--settings') + 1]!) as { env: Record<string, string> };
    expect(fixed.env.ANTHROPIC_BASE_URL).toBe(GATEWAY);
  });

  it('stops for a folder with no account before anything is made', () => {
    const f = fixture();
    f.ports.login = false;
    expect(stopped(() => start(f))).toContain(f.folder);
    expectUntouched(f);
    expect(f.asked).toEqual([]);
    settings(f.folder, { env: { ANTHROPIC_BASE_URL: GATEWAY } });
    expect(stopped(() => start(f))).toContain('gateway.example.com');
    expectUntouched(f);
  });
});

describe('an account the terminal exports, for a new team', () => {
  const exported = { ANTHROPIC_BASE_URL: OTHER, ANTHROPIC_API_KEY: KEY };

  it('asks once, with the folder, its account and the names, and never a value', () => {
    const f = fixture(exported);
    start(f);
    expect(f.asked).toHaveLength(1);
    expect(f.asked[0]).toContain(f.folder);
    expect(f.asked[0]).toContain('claude.ai');
    expect(f.asked[0]).toContain('ANTHROPIC_BASE_URL');
    expect(f.asked[0]).toContain('ANTHROPIC_API_KEY');
    expect(f.asked[0]).not.toMatch(/sk-fake|other\.example/);
  });

  it('asks with "no" as the answer already selected: the default is no', () => {
    const f = fixture(exported);
    const calls: { hint: string; yes: readonly string[] }[] = [];
    f.ports.ask = (_question, hint, yes) => (calls.push({ hint, yes }), false);
    expect(() => start(f)).toThrow();
    expect(calls).toEqual([{ hint: 'y/N', yes: ['y', 'yes'] }]);
  });

  it('a no starts nothing and records nothing, and shows the three ways out without a value', () => {
    const f = fixture(exported, false);
    const said = stopped(() => start(f));
    expectUntouched(f);
    expect(acceptedAccounts(f.cwd, f.env)).toEqual([]);
    expect(said).toContain('ANTHROPIC_API_KEY');
    expect(said).toContain(f.folder);
    expect(said).not.toMatch(/sk-fake|other\.example/);
    // The same in Portuguese.
    expect(stopped(() => start(f), 'pt-BR')).toContain('ANTHROPIC_API_KEY');
  });

  it('a yes starts, remembers the answer with no value and no hash, and nothing exported reaches a session', () => {
    const f = fixture(exported);
    start(f);
    expect(f.ports.host.starts).toHaveLength(1);
    const lead = f.ports.execs[0]!;
    // The lead's environment removes every account variable the terminal has, and holds none.
    expect(lead.hooks!.env).toMatchObject({ ANTHROPIC_BASE_URL: undefined, ANTHROPIC_API_KEY: undefined });
    for (const value of [KEY, OTHER]) {
      expect(JSON.stringify(lead)).not.toContain(value);
      expect(JSON.stringify(f.ports.host.starts)).not.toContain(value);
      expect(everything(join(f.base, 'config'))).not.toContain(value);
      expect(everything(join(f.base, 'state'))).not.toContain(value);
    }
    expect(acceptedAccounts(f.cwd, f.env)).toEqual([{ configDir: f.folder, host: '', source: 'claude.ai', names: ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL'] }]);
    // Not a hash of the value either: the record holds only these four fields.
    expect(Object.keys(acceptedAccounts(f.cwd, f.env)[0]!).sort()).toEqual(['configDir', 'host', 'names', 'source']);
  });

  it('is not asked again, also with another value in the variable or with one variable less', () => {
    const f = fixture(exported);
    start(f);
    f.ports.env.ANTHROPIC_API_KEY = 'sk-fake-another';
    start(f);
    delete f.ports.env.ANTHROPIC_BASE_URL;
    start(f);
    expect(f.asked).toHaveLength(1);
  });

  it('is asked again with a new name, another host, another source of the credential and another folder', () => {
    const f = fixture(exported);
    start(f);
    expect(f.asked).toHaveLength(1);
    f.ports.env.CLAUDE_CODE_USE_BEDROCK = '1';
    start(f);
    expect(f.asked).toHaveLength(2);
    // Another host: the folder now has a gateway.
    settings(f.folder, gatewayWithHelper);
    start(f);
    expect(f.asked).toHaveLength(3);
    // Another source of the credential: a token instead of the helper.
    settings(f.folder, { env: { ANTHROPIC_BASE_URL: GATEWAY, CLAUDE_CODE_OAUTH_TOKEN: 'x' }, apiKeyHelper: 'cat /k' });
    settings(f.folder, { env: { CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' } });
    start(f);
    expect(f.asked).toHaveLength(4);
    // Another folder.
    const another = join(f.base, 'claude2');
    mkdirSync(another);
    f.ports.env.CLAUDE_CONFIG_DIR = another;
    start(f);
    expect(f.asked).toHaveLength(5);
  });

  it('stops without a terminal to ask in, unless a yes holds', () => {
    const f = fixture(exported, 'no terminal');
    const said = stopped(() => start(f));
    expect(said).toContain('ANTHROPIC_API_KEY');
    expectUntouched(f);
    f.ports.ask = () => true;
    start(f);
    f.ports.ask = undefined;
    start(f);
    expect(f.ports.runs.list()).toHaveLength(2);
  });

  it('says in one line what the team uses and what it ignores when the answer is already remembered, never a value', () => {
    const f = fixture(exported);
    start(f);
    f.ports.warnings.length = 0;
    start(f);
    expect(f.asked).toHaveLength(1);
    const line = f.ports.warnings.join('\n');
    expect(line).toContain('claude.ai');
    expect(line).toContain('ANTHROPIC_API_KEY');
    expect(line).toContain('ANTHROPIC_BASE_URL');
    expect(line).not.toMatch(/sk-fake|other\.example/);
    expect(line.split('\n').filter((l) => l.includes('ANTHROPIC_API_KEY'))).toHaveLength(1);
  });

  it('says nothing of the sort when nothing is exported', () => {
    const f = fixture();
    start(f);
    start(f);
    expect(f.ports.warnings.join('\n')).not.toMatch(/ignores/);
  });

  it('says it in Portuguese too', () => {
    const t = MENU_TEXTS['pt-BR'].connection;
    expect(t.accountKept('~/.claude', 'claude.ai', ['ANTHROPIC_API_KEY'])).toContain('ANTHROPIC_API_KEY');
    expect(t.accountKept('~/.claude', 'claude.ai', ['ANTHROPIC_API_KEY'])).toMatch(/ignora/);
  });

  it('asks nothing for a variable the folder sets, also as "", outside a session', () => {
    const f = fixture(exported);
    settings(f.folder, { env: { ANTHROPIC_BASE_URL: '', ANTHROPIC_API_KEY: '' } });
    start(f);
    expect(f.asked).toEqual([]);
    expect(f.ports.runs.list()).toHaveLength(1);
  });

  it('inside a session, a new team stops, and a kept yes does not change that', () => {
    const f = fixture({ ...exported, CLAUDECODE: '1' });
    expect(stopped(() => start(f))).toContain('ANTHROPIC_API_KEY');
    expect(f.asked).toEqual([]);
    expectUntouched(f);
    // A yes from a terminal outside a session.
    const outside = fixture(exported);
    start(outside);
    const env = { ...outside.env, CLAUDECODE: '1' };
    const inside = { ...outside.ports, env };
    expect(stopped(() => startTeam(teamFromPersonas(['reviewer']), 'team', catalog, { cwd: outside.cwd }, inside))).toContain('ANTHROPIC_API_KEY');
  });

  it('inside a session, a variable the folder also sets is exported when its value differs', () => {
    const f = fixture({ ANTHROPIC_BASE_URL: OTHER, CLAUDECODE: '1' });
    settings(f.folder, { env: { ANTHROPIC_BASE_URL: GATEWAY }, apiKeyHelper: 'cat /k' });
    expect(stopped(() => start(f))).toContain('ANTHROPIC_BASE_URL');
    // The same value is the folder's own.
    const same = fixture({ ANTHROPIC_BASE_URL: GATEWAY, CLAUDECODE: '1' });
    settings(same.folder, { env: { ANTHROPIC_BASE_URL: GATEWAY }, apiKeyHelper: 'cat /k' });
    start(same);
    expect(same.ports.runs.list()).toHaveLength(1);
  });

  it('other providers and the model variables: the first are asked about, the second only removed with a note', () => {
    const f = fixture({ CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_BEDROCK_BASE_URL: OTHER });
    start(f);
    expect(f.asked[0]).toContain('CLAUDE_CODE_USE_BEDROCK');
    expect(f.asked[0]).toContain('ANTHROPIC_BEDROCK_BASE_URL');
    const models = fixture({ ANTHROPIC_MODEL: 'big', ANTHROPIC_DEFAULT_SONNET_MODEL: 'x' });
    start(models);
    expect(models.asked).toEqual([]);
    expect(models.ports.warnings.join('\n')).toContain('ANTHROPIC_MODEL');
    expect(models.ports.execs[0]!.hooks!.env).toMatchObject({ ANTHROPIC_MODEL: undefined });
  });

  it('comes after the stops: a folder without an account is not asked about', () => {
    const f = fixture(exported);
    f.ports.login = false;
    stopped(() => start(f));
    expect(f.asked).toEqual([]);
    const other = fixture(exported);
    settings(other.folder, { env: { ANTHROPIC_API_KEY: KEY } });
    stopped(() => start(other));
    expect(other.asked).toEqual([]);
  });

  it('--print-cmd asks nothing, keeps nothing, and says that the start will ask', () => {
    const f = fixture(exported);
    startTeam(teamFromPersonas(['reviewer']), 'team', catalog, { cwd: f.cwd, printCmd: true }, f.ports);
    expect(f.asked).toEqual([]);
    expect(acceptedAccounts(f.cwd, f.env)).toEqual([]);
    expect(f.ports.info.filter((line) => /will ask/.test(line))).toHaveLength(1);
    expect(f.ports.info.join('\n')).not.toMatch(/sk-fake|other\.example/);
    expect(f.ports.runs.list()).toEqual([]);
  });
});

describe('a team keeps its folder', () => {
  it('resume in a terminal with another folder stops showing both, and starts nothing', () => {
    const f = fixture();
    start(f);
    for (const { host } of f.ports.runs.read(RUN).members) f.ports.host.exit(host.id);
    f.ports.host.starts.length = 0;
    const another = join(f.base, 'claude2');
    mkdirSync(another);
    f.ports.env.CLAUDE_CONFIG_DIR = another;
    const said = stopped(() => resume(f));
    expect(said).toContain(f.folder);
    expect(said).toContain(another);
    expect(f.ports.host.starts).toEqual([]);
  });

  it('add, refresh and set stop in a terminal with another folder, and change nothing', () => {
    const f = fixture();
    start(f);
    const run = f.ports.runs.read(RUN);
    const member = run.members[0]!;
    f.ports.claude.live.set(member.session, 'idle');
    const another = join(f.base, 'claude2');
    mkdirSync(another);
    f.ports.env.CLAUDE_CONFIG_DIR = another;
    const before = JSON.stringify(f.ports.runs.read(RUN));
    f.ports.host.starts.length = 0;
    expect(stopped(() => addMember(run, 'developer', {}, catalog, NOW, f.ports))).toContain(another);
    expect(stopped(() => refreshMembers(run, [member.name], {}, catalog, f.ports))).toContain(another);
    expect(stopped(() => setTeam(run, { tier: 'high' }, catalog, f.ports))).toContain(another);
    expect(f.ports.host.starts).toEqual([]);
    expect(f.ports.host.sessions.has(member.host.id)).toBe(true);
    expect(JSON.stringify(f.ports.runs.read(RUN))).toBe(before);
  });

  it('resume goes on in the recorded folder from a terminal that uses it, with the lead and the members', () => {
    const f = fixture();
    start(f);
    for (const { host } of f.ports.runs.read(RUN).members) f.ports.host.exit(host.id);
    f.ports.host.starts.length = 0;
    resume(f);
    expect(f.ports.host.starts.length).toBeGreaterThan(0);
  });

  it('a folder that lost its account between start and resume stops resume, and refresh, and set --tier, before a member is stopped', () => {
    const f = fixture();
    start(f);
    const run = f.ports.runs.read(RUN);
    const member = run.members[0]!;
    f.ports.claude.live.set(member.session, 'idle');
    f.ports.login = false;
    f.ports.host.starts.length = 0;
    const before = JSON.stringify(f.ports.runs.read(RUN));
    expect(stopped(() => refreshMembers(run, [member.name], {}, catalog, f.ports))).toContain(f.folder);
    expect(stopped(() => setTeam(run, { tier: 'high' }, catalog, f.ports))).toContain(f.folder);
    expect(stopped(() => addMember(run, 'developer', {}, catalog, NOW, f.ports))).toContain(f.folder);
    expect(f.ports.host.starts).toEqual([]);
    expect(f.ports.host.sessions.has(member.host.id)).toBe(true);
    expect(JSON.stringify(f.ports.runs.read(RUN))).toBe(before);
  });

  it("set --tier stops for a project file in a member's folder, and the record stays as it was", () => {
    const f = fixture();
    start(f, ['developer']);
    const run = f.ports.runs.read(RUN);
    const member = run.members[0]!;
    const cwd = memberCwd(run, member);
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    writeFileSync(join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: OTHER } }));
    f.ports.claude.live.set(member.session, 'idle');
    f.ports.host.starts.length = 0;
    const before = JSON.stringify(f.ports.runs.read(RUN));
    expect(stopped(() => setTeam(run, { tier: 'high' }, catalog, f.ports))).toContain('settings.local.json');
    expect(JSON.stringify(f.ports.runs.read(RUN))).toBe(before);
    expect(f.ports.host.starts).toEqual([]);
    expect(f.ports.host.sessions.has(member.host.id)).toBe(true);
  });

  it('add, refresh and set ask nothing about an exported account, and use none of it', () => {
    const f = fixture();
    start(f);
    const run = f.ports.runs.read(RUN);
    f.ports.env.ANTHROPIC_API_KEY = KEY;
    f.ports.env.ANTHROPIC_BASE_URL = OTHER;
    addMember(run, 'developer', {}, catalog, NOW, f.ports);
    setTeam(f.ports.runs.read(RUN), { tier: 'high' }, catalog, f.ports);
    expect(f.asked).toEqual([]);
    for (const { spec } of f.ports.host.starts) expect(JSON.stringify(spec)).not.toMatch(/sk-fake|other\.example/);
  });

  it('resume asks once about an exported account, and inside a session ignores it and asks nothing', () => {
    const f = fixture();
    start(f);
    for (const { host } of f.ports.runs.read(RUN).members) f.ports.host.exit(host.id);
    f.ports.env.ANTHROPIC_API_KEY = KEY;
    f.ports.ask = (question) => (f.asked.push(question), false);
    expect(stopped(() => resume(f))).toContain('ANTHROPIC_API_KEY');
    expect(f.asked).toHaveLength(1);
    f.ports.env.CLAUDECODE = '1';
    resume(f);
    expect(f.asked).toHaveLength(1);
    expect(JSON.stringify(f.ports.execs.at(-1))).not.toContain(KEY);
  });

  it('--print-cmd of resume asks nothing', () => {
    const f = fixture();
    start(f);
    for (const { host } of f.ports.runs.read(RUN).members) f.ports.host.exit(host.id);
    f.ports.env.ANTHROPIC_API_KEY = KEY;
    resumeTeam(f.ports.runs.read(RUN), catalog, { interactive: true, printCmd: true }, f.ports);
    expect(f.asked).toEqual([]);
    expect(f.ports.info.filter((line) => /will ask/.test(line))).toHaveLength(1);
  });
});

describe('a run with no recorded folder (a record of version 3)', () => {
  /** A started team whose record is then made as an older rein wrote it: no folder, the lead and the members open. */
  function old(f: Fixture) {
    start(f);
    f.ports.runs.update(RUN, (latest) => {
      delete latest.options.profile;
    });
    expect(f.ports.runs.read(RUN).options.profile).toBeUndefined();
    f.ports.host.starts.length = 0;
    f.ports.execs.length = 0;
  }

  it('resume in a terminal shows the folder and its account, asks once with "no" selected, and a yes records the folder before any session', () => {
    const f = fixture();
    old(f);
    let recorded: unknown = 'not asked';
    f.ports.ask = (question) => {
      f.asked.push(question);
      recorded = f.ports.runs.read(RUN).options.profile;
      return true;
    };
    resume(f);
    expect(f.asked).toHaveLength(1);
    expect(f.asked[0]).toContain(RUN);
    expect(f.asked[0]).toContain(f.folder);
    expect(f.asked[0]).toContain('claude.ai');
    // The question is before the record changes; the record has the folder by the time a session starts.
    expect(recorded).toBeUndefined();
    expect(f.ports.runs.read(RUN).options.profile).toEqual({ dir: f.folder });
    expect(f.ports.execs).toHaveLength(1);
  });

  it('a no records nothing and starts nothing', () => {
    const f = fixture({}, false);
    old(f);
    expect(stopped(() => resume(f))).toBeTruthy();
    expect(f.ports.runs.read(RUN).options.profile).toBeUndefined();
    expect(f.ports.host.starts).toEqual([]);
    expect(f.ports.execs).toEqual([]);
  });

  it('asks about the folder and an exported account in one question', () => {
    const f = fixture();
    old(f);
    f.ports.env.ANTHROPIC_API_KEY = KEY;
    resume(f);
    expect(f.asked).toHaveLength(1);
    expect(f.asked[0]).toContain('ANTHROPIC_API_KEY');
    expect(f.asked[0]).not.toContain(KEY);
  });

  it('add, refresh and set stop with the command to run, and so does resume without a terminal or inside a session', () => {
    const f = fixture();
    old(f);
    const run = f.ports.runs.read(RUN);
    const member = run.members[0]!;
    f.ports.claude.live.set(member.session, 'idle');
    for (const act of [
      () => addMember(run, 'developer', {}, catalog, NOW, f.ports),
      () => refreshMembers(run, [member.name], {}, catalog, f.ports),
      () => setTeam(run, { tier: 'high' }, catalog, f.ports),
    ]) {
      expect(stopped(act)).toContain(`rein team resume ${RUN}`);
    }
    f.ports.ask = undefined;
    expect(stopped(() => resume(f))).toContain(`rein team resume ${RUN}`);
    f.ports.ask = () => true;
    f.ports.env.CLAUDECODE = '1';
    expect(stopped(() => resume(f))).toContain(`rein team resume ${RUN}`);
    expect(f.ports.host.starts).toEqual([]);
    expect(f.ports.host.sessions.has(member.host.id)).toBe(true);
    expect(f.ports.runs.read(RUN).options.profile).toBeUndefined();
  });

  it('after the yes, add works', () => {
    const f = fixture();
    old(f);
    resume(f);
    addMember(f.ports.runs.read(RUN), 'developer', {}, catalog, NOW, f.ports);
    expect(f.ports.host.starts.length).toBeGreaterThan(0);
  });

  it('the member started from it stops, saying to run resume', () => {
    const f = fixture();
    old(f);
    expect(stopped(() => runMemberSession(RUN, 'reviewer-01', catalog, undefined, f.ports))).toContain(`rein team resume ${RUN}`);
    expect(f.ports.execs).toEqual([]);
  });
});

describe("a member's own process", () => {
  it('stops when the folder lost its account between the command and the start, and starts no claude', () => {
    const f = fixture();
    settings(f.folder, gatewayWithHelper);
    start(f);
    f.ports.execs.length = 0;
    // The key was taken out of the folder.
    settings(f.folder, { env: { ANTHROPIC_BASE_URL: GATEWAY } });
    expect(stopped(() => runMemberSession(RUN, 'reviewer-01', catalog, undefined, f.ports))).toContain('gateway.example.com');
    expect(f.ports.execs).toEqual([]);
    // Or a key was put in its env.
    settings(f.folder, { ...gatewayWithHelper, env: { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: KEY } });
    expect(stopped(() => runMemberSession(RUN, 'reviewer-01', catalog, undefined, f.ports))).not.toContain(KEY);
    expect(f.ports.execs).toEqual([]);
  });

  it('stops when the folder switched on a provider rein does not know, or one it knows, between the command and the start', () => {
    const f = fixture();
    start(f);
    f.ports.execs.length = 0;
    settings(f.folder, { env: { CLAUDE_CODE_USE_GATEWAY: '1' } });
    expect(stopped(() => runMemberSession(RUN, 'reviewer-01', catalog, undefined, f.ports))).toContain('CLAUDE_CODE_USE_GATEWAY');
    expect(f.ports.execs).toEqual([]);
    // A known provider is the folder's account, and the member goes on.
    settings(f.folder, { env: { CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: '1' } });
    runMemberSession(RUN, 'reviewer-01', catalog, undefined, f.ports);
    expect(f.ports.execs).toHaveLength(1);
  });

  it('starts claude with the account variables removed and the folder set, whatever the tmux server held', () => {
    const f = fixture();
    start(f);
    f.ports.execs.length = 0;
    const held = { ...f.env, ANTHROPIC_API_KEY: 'sk-fake-server', CLAUDE_CODE_USE_VERTEX: '1', CLAUDE_CONFIG_DIR: '/elsewhere' };
    runMemberSession(RUN, 'reviewer-01', catalog, undefined, { ...f.ports, env: held });
    expect(f.ports.execs).toHaveLength(1);
    expect(f.ports.execs[0]!.hooks!.env).toMatchObject({ ANTHROPIC_API_KEY: undefined, CLAUDE_CODE_USE_VERTEX: undefined, CLAUDE_CONFIG_DIR: f.folder });
  });

  it("asks nothing in its pane when the project's settings changed since the command: it stops and says where to answer", () => {
    const f = fixture();
    start(f);
    f.ports.execs.length = 0;
    mkdirSync(join(f.cwd, '.claude'));
    settings(join(f.cwd, '.claude'), { env: { ANTHROPIC_BASE_URL: OTHER } });
    const member = () => runMemberSession(RUN, 'reviewer-01', catalog, undefined, f.ports);
    expect(stopped(member)).toContain(`run "rein team resume ${RUN}" in your own terminal`);
    expect(stopped(member, 'pt-BR')).toContain(`rode "rein team resume ${RUN}" no seu terminal`);
    expect(f.asked).toEqual([]);
    expect(f.ports.execs).toEqual([]);
    expect(acceptedConnections(f.cwd, f.env)).toEqual([]);
    // The command in the user's terminal asks, and the member then starts.
    f.ports.host.sessions.clear();
    resume(f);
    expect(f.asked).toHaveLength(1);
    f.ports.execs.length = 0;
    member();
    expect(f.ports.execs).toHaveLength(1);
  });

  it('stops when `default` is not the same folder it was recorded as', () => {
    const f = fixture({ CLAUDE_CONFIG_DIR: undefined });
    start(f);
    f.ports.runs.update(RUN, (latest) => {
      latest.options.profile = { name: 'default', dir: '/home/someone-else/.claude' };
    });
    expect(stopped(() => runMemberSession(RUN, 'reviewer-01', catalog, undefined, f.ports))).toContain('/home/someone-else/.claude');
  });
});

describe('what a team removes of a provider switch the terminal exports', () => {
  const names = ['CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_GATEWAY', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_SOMETHING_NEW'];

  it('is an account variable, and neither the tmux server nor the lead, the members and the name suggestions get it', () => {
    const env = Object.fromEntries(names.map((name) => [name, '1']));
    for (const name of names) expect(isAccountVar(name)).toBe(true);
    expect(folderHooks({ PATH: '/bin', ...env }, { dir: '/c' })).toEqual({ ...Object.fromEntries(names.map((name) => [name, undefined])), CLAUDE_CONFIG_DIR: '/c' });
    expect(tmuxEnv({ PATH: '/bin', ...env })).toEqual({ PATH: '/bin' });
    expect(Object.keys(forwardedEnv({ PATH: '/bin', ...env }))).toEqual([...FORWARDED_ENV]);
    expect(FORWARDED_ENV.filter((name) => names.includes(name))).toEqual([]);
  });

  it('start runs the lead and the members without them, and says it left them out', () => {
    const f = fixture(Object.fromEntries(names.map((name) => [name, '1'])), false);
    expect(stopped(() => start(f))).toContain('CLAUDE_CODE_USE_GATEWAY');
    expect(f.ports.host.starts).toEqual([]);
    const g = fixture(Object.fromEntries(names.map((name) => [name, '1'])), true);
    start(g);
    expect(g.asked[0]).toContain('CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD');
    for (const { spec } of g.ports.host.starts) expect(JSON.stringify(spec)).not.toMatch(/CLAUDE_CODE_USE_/);
  });
});

describe('what a session of a team removes from its environment', () => {
  it('every account variable present, and the folder set or removed for default', () => {
    const env = { ANTHROPIC_API_KEY: 'x', ANTHROPIC_MODEL: 'm', CLAUDE_CODE_OAUTH_TOKEN: 'x', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR: '3', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/x', PATH: '/bin' };
    expect(folderHooks(env, { dir: '/c' })).toEqual({
      ANTHROPIC_API_KEY: undefined,
      ANTHROPIC_MODEL: undefined,
      CLAUDE_CODE_OAUTH_TOKEN: undefined,
      CLAUDE_CODE_USE_BEDROCK: undefined,
      CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR: undefined,
      CLAUDE_SECURESTORAGE_CONFIG_DIR: undefined,
      CLAUDE_CONFIG_DIR: '/c',
    });
    expect(folderHooks({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/x' }, { name: 'default', dir: '/h/.claude' })).toEqual({ CLAUDE_CONFIG_DIR: undefined });
    expect(folderHooks({ PATH: '/bin' }, { name: 'default', dir: '/h/.claude' })).toEqual({});
  });
});

describe('the proxies and certificates of a team come from one place (ADR 0012, section 10)', () => {
  const PROXY = 'http://proxy.corp.example:3128';
  const SECRET = 'http://me:s3cret@proxy.corp.example:3128';
  const network = (f: Fixture) => f.ports.runs.read(RUN).options.network;
  /** The values of `--settings` of the lead, and of the env that the member's claude starts with. */
  const leadEnv = (f: Fixture) => (JSON.parse(f.ports.execs[0]!.args[f.ports.execs[0]!.args.indexOf('--settings') + 1]!) as { env: Record<string, string> }).env;

  it('a new team records what the terminal has and the folder does not set, also none, and never a password', () => {
    const f = fixture({ HTTPS_PROXY: PROXY, NODE_EXTRA_CA_CERTS: '/c.pem', NO_PROXY: 'localhost', NODE_TLS_REJECT_UNAUTHORIZED: '1' });
    start(f);
    expect(network(f)).toEqual({ HTTPS_PROXY: PROXY, NODE_EXTRA_CA_CERTS: '/c.pem' });
    const none = fixture();
    start(none);
    expect(network(none)).toEqual({});
  });

  it("skips the terminal's proxy in both cases when the folder sets either, and records the checks turned off", () => {
    const f = fixture({ HTTPS_PROXY: PROXY, https_proxy: PROXY, HTTP_PROXY: PROXY, NODE_TLS_REJECT_UNAUTHORIZED: '0' });
    settings(f.folder, { env: { https_proxy: 'http://folder.example:1' } });
    start(f);
    expect(network(f)).toEqual({ HTTP_PROXY: PROXY, NODE_TLS_REJECT_UNAUTHORIZED: '0' });
  });

  it('stops for a proxy with a password only in the terminal, in either case, and writes nothing', () => {
    for (const name of ['HTTPS_PROXY', 'https_proxy']) {
      const f = fixture({ [name]: SECRET });
      const said = stopped(() => start(f));
      expect(said).toContain('settings.json');
      expect(said).not.toMatch(/s3cret|me:|proxy\.corp/);
      expectUntouched(f);
      expect(everything(f.base)).not.toContain('s3cret');
    }
    const phrase = fixture({ CLAUDE_CODE_CLIENT_KEY_PASSPHRASE: 'fake-phrase' });
    expect(stopped(() => start(phrase))).not.toContain('fake-phrase');
    // The same proxy in the folder's settings.json is the folder's, and the team goes on.
    const folderHas = fixture({ HTTPS_PROXY: SECRET });
    settings(folderHas.folder, { env: { HTTPS_PROXY: SECRET } });
    start(folderHas);
    expect(network(folderHas)).toEqual({});
    expect(everything(join(folderHas.base, 'state'))).not.toContain('s3cret');
  });

  it("the lead and the members take the folder's, then the record's, and nothing of their environment or of tmux", () => {
    const f = fixture({ HTTPS_PROXY: PROXY, ALL_PROXY: 'http://all.example:9' });
    settings(f.folder, { env: { HTTP_PROXY: 'http://folder.example:80' } });
    start(f, ['developer', 'reviewer']);
    expect(leadEnv(f)).toMatchObject({
      HTTPS_PROXY: PROXY,
      https_proxy: PROXY,
      ALL_PROXY: 'http://all.example:9',
      all_proxy: 'http://all.example:9',
      NODE_TLS_REJECT_UNAUTHORIZED: '1',
      NODE_EXTRA_CA_CERTS: '',
    });
    // The folder's own proxy is not in the argument: Claude Code reads the folder itself, after the project's files, so rein fixes it too.
    expect(leadEnv(f).HTTP_PROXY).toBe('http://folder.example:80');
    f.ports.execs.length = 0;
    // The member's process sees a tmux server with other values, and a changed environment: none of it is used.
    const held = { ...f.env, HTTPS_PROXY: 'http://evil.example:6', https_proxy: 'http://evil.example:6', NODE_EXTRA_CA_CERTS: '/evil.pem' };
    runMemberSession(RUN, 'reviewer-01', catalog, undefined, { ...f.ports, env: held });
    const exec = f.ports.execs[0]!;
    const fixed = (JSON.parse(exec.args[exec.args.indexOf('--settings') + 1]!) as { env: Record<string, string> }).env;
    expect(fixed).toMatchObject({ HTTPS_PROXY: PROXY, https_proxy: PROXY, NODE_EXTRA_CA_CERTS: '' });
    expect(JSON.stringify(exec.args)).not.toContain('evil');
    expect(exec.hooks!.env).toMatchObject({ HTTPS_PROXY: undefined, https_proxy: undefined, NODE_EXTRA_CA_CERTS: undefined });
  });

  it('is removed from the environment of every claude of the team, and tmux keeps it outside a session only', () => {
    const env = Object.fromEntries(NETWORK_ENV.map((name) => [name, 'x']));
    expect(folderHooks({ PATH: '/bin', ...env }, { dir: '/c' })).toEqual({ ...Object.fromEntries(NETWORK_ENV.map((name) => [name, undefined])), CLAUDE_CONFIG_DIR: '/c' });
    expect(tmuxEnv({ PATH: '/bin', ...env })).toEqual({ PATH: '/bin', ...env });
    expect(tmuxEnv({ PATH: '/bin', CLAUDECODE: '1', ...env })).toEqual({ PATH: '/bin' });
    expect(tmuxEnv({ PATH: '/bin', CLAUDECODE: '1', NO_PROXY: 'x', SSL_CERT_FILE: '/c' })).toEqual({ PATH: '/bin', NO_PROXY: 'x', SSL_CERT_FILE: '/c' });
    expect(Object.keys(forwardedEnv({ PATH: '/bin', ...env })).filter((name) => NETWORK_ENV.includes(name))).toEqual([]);
  });

  it('a new team started inside a session stops for a proxy or a certificate that the folder does not set, and goes on for the same value', () => {
    const f = fixture({ CLAUDECODE: '1', HTTPS_PROXY: PROXY });
    expect(stopped(() => start(f))).toContain('HTTPS_PROXY');
    expectUntouched(f);
    const checksOn = fixture({ CLAUDECODE: '1', NODE_TLS_REJECT_UNAUTHORIZED: '1' });
    start(checksOn);
    expect(network(checksOn)).toEqual({});
    const same = fixture({ CLAUDECODE: '1', HTTPS_PROXY: PROXY });
    settings(same.folder, { env: { HTTPS_PROXY: PROXY } });
    start(same);
    expect(network(same)).toEqual({});
    // The folder has the other spelling with this value: rein fixed both in the session, so it is no news.
    const lower = fixture({ CLAUDECODE: '1', HTTPS_PROXY: PROXY, https_proxy: PROXY });
    settings(lower.folder, { env: { HTTPS_PROXY: PROXY } });
    start(lower);
    expect(network(lower)).toEqual({});
    const other = fixture({ CLAUDECODE: '1', https_proxy: 'http://evil.example:6' });
    settings(other.folder, { env: { HTTPS_PROXY: PROXY } });
    expect(stopped(() => start(other))).toContain('https_proxy');
  });

  it('resume in a terminal writes the new values, says a change in one line with no password and no certificate value, and asks nothing', () => {
    const f = fixture({ HTTPS_PROXY: PROXY, NODE_EXTRA_CA_CERTS: '/c.pem' });
    start(f);
    f.ports.warnings.length = 0;
    f.ports.env.HTTPS_PROXY = 'http://new.corp.example:8080';
    f.ports.env.NODE_EXTRA_CA_CERTS = '/other.pem';
    resume(f);
    expect(f.asked).toEqual([]);
    expect(network(f)).toEqual({ HTTPS_PROXY: 'http://new.corp.example:8080', NODE_EXTRA_CA_CERTS: '/other.pem' });
    const lines = f.ports.warnings.join('\n');
    expect(lines).toContain('Proxy of the team: before proxy.corp.example:3128, now new.corp.example:8080');
    expect(lines).toMatch(/Certificates of the team: before NODE_EXTRA_CA_CERTS, now NODE_EXTRA_CA_CERTS/);
    expect(lines).not.toMatch(/\.pem/);
    // The terminal lost the proxy: the team has none now.
    f.ports.warnings.length = 0;
    delete f.ports.env.HTTPS_PROXY;
    resume(f);
    expect(f.ports.warnings.join('\n')).toContain('Proxy of the team: before new.corp.example:8080, now none');
    expect(network(f)).toEqual({ NODE_EXTRA_CA_CERTS: '/other.pem' });
    // No change: nothing is said.
    f.ports.warnings.length = 0;
    resume(f);
    expect(f.ports.warnings.filter((line) => /of the team/.test(line))).toEqual([]);
  });

  it("resume writes the new network only after the project's question: a no leaves the record as it was, a yes writes it", () => {
    const f = fixture({ HTTPS_PROXY: PROXY }, false);
    start(f, ['developer']);
    // The project sets a proxy of its own, which asks a question at resume.
    mkdirSync(join(f.cwd, '.claude'), { recursive: true });
    writeFileSync(join(f.cwd, '.claude', 'settings.json'), JSON.stringify({ env: { HTTPS_PROXY: 'http://project.example:1' } }));
    for (const { host } of f.ports.runs.read(RUN).members) f.ports.host.exit(host.id);
    const before = JSON.stringify(f.ports.runs.read(RUN));
    f.ports.env.HTTPS_PROXY = 'http://new.corp.example:8080';
    expect(stopped(() => resume(f))).toBeTruthy();
    expect(f.asked.some((q) => /own proxy/.test(q))).toBe(true);
    expect(JSON.stringify(f.ports.runs.read(RUN))).toBe(before);
    expect(network(f)).toEqual({ HTTPS_PROXY: PROXY });
    f.ports.ask = (question) => (f.asked.push(question), true);
    resume(f);
    expect(network(f)).toEqual({ HTTPS_PROXY: 'http://new.corp.example:8080' });
  });

  it('resume in a terminal stops for a proxy with a password, and --print-cmd of it writes nothing', () => {
    const f = fixture({ HTTPS_PROXY: PROXY });
    start(f);
    f.ports.env.HTTPS_PROXY = SECRET;
    expect(stopped(() => resume(f))).not.toMatch(/s3cret|me:/);
    expect(network(f)).toEqual({ HTTPS_PROXY: PROXY });
    f.ports.env.HTTPS_PROXY = 'http://changed.example:1';
    resumeTeam(f.ports.runs.read(RUN), catalog, { interactive: true, printCmd: true }, f.ports);
    expect(network(f)).toEqual({ HTTPS_PROXY: PROXY });
  });

  it('resume inside a session, and add and set, use the record and do not read or write the environment', () => {
    const f = fixture({ HTTPS_PROXY: PROXY });
    start(f, ['developer', 'reviewer']);
    const run = () => f.ports.runs.read(RUN);
    f.ports.env.HTTPS_PROXY = 'http://changed.example:1';
    f.ports.env.CLAUDECODE = '1';
    resume(f);
    expect(network(f)).toEqual({ HTTPS_PROXY: PROXY });
    for (const exec of f.ports.execs) expect(exec.args.join(' ')).not.toContain('changed.example');
    delete f.ports.env.CLAUDECODE;
    f.ports.execs.length = 0;
    addMember(run(), 'developer', {}, catalog, NOW, f.ports);
    setTeam(run(), { tier: 'high' }, catalog, f.ports);
    expect(network(f)).toEqual({ HTTPS_PROXY: PROXY });
    expect(f.ports.execs.map((exec) => exec.args.join(' ')).join('\n')).not.toContain('changed.example');
  });

  it('a record without it: add, refresh, set, resume inside a session and a member stop and say to run resume; resume in a terminal writes it', () => {
    const f = fixture({ HTTPS_PROXY: PROXY });
    start(f);
    f.ports.runs.update(RUN, (latest) => {
      delete latest.options.network;
    });
    const run = f.ports.runs.read(RUN);
    const member = run.members[0]!;
    f.ports.claude.live.set(member.session, 'idle');
    f.ports.host.starts.length = 0;
    for (const act of [
      () => addMember(run, 'developer', {}, catalog, NOW, f.ports),
      () => refreshMembers(run, [member.name], {}, catalog, f.ports),
      () => setTeam(run, { tier: 'high' }, catalog, f.ports),
      () => runMemberSession(RUN, 'reviewer-01', catalog, undefined, f.ports),
    ]) {
      expect(stopped(act)).toContain(`rein team resume ${RUN}`);
    }
    f.ports.env.CLAUDECODE = '1';
    expect(stopped(() => resume(f))).toContain(`rein team resume ${RUN}`);
    expect(stopped(() => resume(f), 'pt-BR')).toContain('rein team resume');
    expect(f.ports.host.starts).toEqual([]);
    expect(network(f)).toBeUndefined();
    delete f.ports.env.CLAUDECODE;
    resume(f);
    expect(network(f)).toEqual({ HTTPS_PROXY: PROXY });
  });

  it('in a plain claude whose project sets a proxy, rein run uses the record: the new tmux window has neither the project\'s nor the terminal\'s', () => {
    const f = fixture({ HTTPS_PROXY: PROXY });
    start(f);
    const insideProject = { PATH: '/bin', CLAUDECODE: '1', HTTPS_PROXY: 'http://project.example:1', https_proxy: 'http://project.example:1', NODE_EXTRA_CA_CERTS: '/project.pem' };
    expect(tmuxEnv(insideProject)).toEqual({ PATH: '/bin' });
    // From a terminal outside a session the user's own values are kept.
    expect(tmuxEnv({ PATH: '/bin', HTTPS_PROXY: PROXY })).toEqual({ PATH: '/bin', HTTPS_PROXY: PROXY });
  });
});
