import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalizedError } from '../src/args.js';
import {
  CREDENTIAL_ENV,
  fixedSettings,
  isSwitchOff,
  isSwitchOn,
  joinSettings,
  NETWORK_ENV,
  PROXY_ENV,
  readUserSettings,
  resolveConnection,
  SETTINGS_FILE_PREFIX,
  shownSettings,
  switchedOn,
  takeSettingsFlag,
  type ConnectionContext,
} from '../src/connection.js';
import { helperOf } from '../src/hooks/api-key.js';
import { removeStaleSessionFiles, withSettingsFile } from '../src/launch.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { tmpDir } from './fakes/tmp.js';
import { POSIX_MODES } from './fakes/machine.js';

// ADR 0012, section 10: the address and the credential of a session, fixed in its `--settings`.
// Every key here is a fake one; nothing reaches a network.

const KEY = 'sk-fake-key-1234';
const FILE = '/home/u/.claude/settings.json';

/** What rein fixes for a user whose `settings.json` is `user`, with `env` as the shell. */
function fix(env: NodeJS.ProcessEnv, user: Record<string, unknown> = {}, flag?: Record<string, unknown>, context?: ConnectionContext) {
  const connection = resolveConnection(env, user, flag, context);
  const settings = fixedSettings(connection, user, flag, FILE) as { env: Record<string, string>; apiKeyHelper?: string };
  return { connection, settings };
}

/** What a user with no proxy and no certificate gets: every one empty, and the certificate checks on. */
const NO_NETWORK = Object.fromEntries(NETWORK_ENV.map((name) => [name, name === 'NODE_TLS_REJECT_UNAUTHORIZED' ? '1' : '']));

/** The credential variables the JSON leaves alone: none of them is in it. */
const leftAlone = (env: Record<string, string>) => CREDENTIAL_ENV.filter((name) => !(name in env));

describe('the values rein fixes, by where the address comes from', () => {
  it('a claude.ai account: no address, every credential variable empty, no helper', () => {
    const { settings, connection } = fix({});
    expect(settings.env).toEqual({
      ANTHROPIC_BASE_URL: '',
      CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_API_KEY: '',
      CLAUDE_CODE_OAUTH_TOKEN: '',
      ANTHROPIC_CUSTOM_HEADERS: '',
      ...NO_NETWORK,
    });
    expect(settings.apiKeyHelper).toBe('');
    expect(connection.origin).toBe('none');
  });

  it('a gateway in the user settings: the address there, the user key variable left alone, the others empty', () => {
    const user = { env: { ANTHROPIC_BASE_URL: 'https://gw.example.com', ANTHROPIC_AUTH_TOKEN: KEY } };
    const { settings, connection } = fix({}, user);
    expect(connection.origin).toBe('settings');
    expect(settings.env.ANTHROPIC_BASE_URL).toBe('https://gw.example.com');
    expect(leftAlone(settings.env)).toEqual(['ANTHROPIC_AUTH_TOKEN']);
    expect(settings.env.ANTHROPIC_API_KEY).toBe('');
    // A credential in the shell too is also the user's: both are left alone, and Claude Code chooses.
    expect(leftAlone(fix({ ANTHROPIC_API_KEY: 'sk-shell-other' }, user).settings.env)).toEqual(['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']);
  });

  it("a gateway in the environment: the address there, its credential left alone, and the user's helper", () => {
    const user = { apiKeyHelper: 'cat /secret' };
    const { settings, connection } = fix({ ANTHROPIC_BASE_URL: 'https://shell.example.com', ANTHROPIC_AUTH_TOKEN: KEY }, user);
    expect(connection.origin).toBe('shell');
    expect(settings.env.ANTHROPIC_BASE_URL).toBe('https://shell.example.com');
    expect(leftAlone(settings.env)).toEqual(['ANTHROPIC_AUTH_TOKEN']);
    expect(settings.apiKeyHelper).toMatch(/api-key\.js"? .*settings\.json"? /);
  });

  it("the user's apiKeyHelper goes through a script that reads it, never copied, whatever the address", () => {
    const user = { env: { ANTHROPIC_BASE_URL: 'https://gw.example.com' }, apiKeyHelper: `echo ${KEY}` };
    const { settings } = fix({}, user);
    expect(settings.apiKeyHelper).toMatch(/api-key\.js"? .*settings\.json"?( |$)/);
    expect(JSON.stringify(settings)).not.toContain(KEY);
    // With no address, too: a claude.ai account must not take the place of the user's key.
    const bare = fix({}, { apiKeyHelper: 'cat x' }).settings;
    expect(bare.apiKeyHelper).toMatch(/api-key\.js"? .*settings\.json"?( |$)/);
    expect(bare.env.ANTHROPIC_BASE_URL).toBe('');
    // None of their own: none at all, so the repository's is not used.
    expect(fix({}, {}).settings.apiKeyHelper).toBe('');
  });

  it("the user's helper is kept with each credential of the terminal and each address, and the repository's never is", () => {
    const helper = { apiKeyHelper: `echo ${KEY}` };
    const addresses: [string, NodeJS.ProcessEnv, Record<string, unknown>][] = [
      ['none', {}, helper],
      ['the shell', { ANTHROPIC_BASE_URL: 'https://shell.example.com' }, helper],
      ['settings', {}, { ...helper, env: { ANTHROPIC_BASE_URL: 'https://gw.example.com' } }],
    ];
    for (const [name, address, user] of addresses) {
      for (const credential of [undefined, ...CREDENTIAL_ENV]) {
        const env = { ...address, ...(credential ? { [credential]: 'fake-value' } : {}) };
        const { settings } = fix(env, user);
        expect(settings.apiKeyHelper, `${name} ${credential}`).toMatch(/api-key\.js"? .*settings\.json"?( |$)/);
        expect(JSON.stringify(settings)).not.toContain(KEY);
      }
    }
    // The repository's helper is not in the user's settings, so it is replaced by none.
    expect(fix({ ANTHROPIC_AUTH_TOKEN: 'fake-value' }, {}).settings.apiKeyHelper).toBe('');
  });

  it('two credentials: both are left alone, and Claude Code chooses as it does today', () => {
    const { settings, connection } = fix({ ANTHROPIC_AUTH_TOKEN: KEY, CLAUDE_CODE_OAUTH_TOKEN: 'oauth-fake' });
    expect(leftAlone(settings.env)).toEqual(['ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']);
    expect(connection.credentials).toEqual(['ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']);
    expect(settings.env.ANTHROPIC_BASE_URL).toBe('');
  });

  it("the user's own custom headers are left alone, and are empty otherwise", () => {
    expect(leftAlone(fix({ ANTHROPIC_CUSTOM_HEADERS: `x-api-key: ${KEY}` }).settings.env)).toEqual(['ANTHROPIC_CUSTOM_HEADERS']);
    expect(fix({}).settings.env.ANTHROPIC_CUSTOM_HEADERS).toBe('');
  });

  it('no credential value is ever in the JSON', () => {
    const env = { ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_API_KEY: `${KEY}2`, CLAUDE_CODE_OAUTH_TOKEN: `${KEY}3`, ANTHROPIC_CUSTOM_HEADERS: `${KEY}4` };
    const user = { env: { ANTHROPIC_BASE_URL: 'https://gw.example.com' }, apiKeyHelper: `echo ${KEY}5` };
    expect(JSON.stringify(fix(env, user).settings)).not.toContain(KEY);
  });

  it('an address with a user or password stops, and says nothing of it', () => {
    const run = () => fix({ ANTHROPIC_BASE_URL: 'https://me:s3cret@gw.example.com' });
    expect(run).toThrow(LocalizedError);
    expect(() => run()).toThrow(/user or password/);
    try {
      run();
    } catch (err) {
      expect((err as Error).message).not.toContain('s3cret');
      expect((err as LocalizedError).localized(MENU_TEXTS['pt-BR'])).not.toContain('s3cret');
    }
    expect(() => fix({ ANTHROPIC_BASE_URL: 'not a url' })).toThrow(LocalizedError);
  });
});

describe('what the user typed in --settings', () => {
  it('is the first source: its address and credentials are the user\'s, and stay as typed', () => {
    const flag = { env: { ANTHROPIC_BASE_URL: 'https://flag.example.com', ANTHROPIC_AUTH_TOKEN: KEY } };
    const user = { env: { ANTHROPIC_BASE_URL: 'https://settings.example.com' } };
    const { connection, settings } = fix({ ANTHROPIC_BASE_URL: 'https://shell.example.com' }, user, flag);
    expect(connection.origin).toBe('flag');
    const joined = joinSettings(settings, flag) as { env: Record<string, string> };
    expect(joined.env.ANTHROPIC_BASE_URL).toBe('https://flag.example.com');
    expect(joined.env.ANTHROPIC_AUTH_TOKEN).toBe(KEY);
    expect(joined.env).not.toHaveProperty('REIN_CONNECTION');
  });

  it('is taken out of the arguments, as `--settings x` and `--settings=x`, the last one counting, and only before `--`', () => {
    const text = (env: string) => JSON.stringify({ env: { A: env } });
    const taken = takeSettingsFlag(['--model', 'x', '--settings', text('one'), '--settings=' + text('two'), '--', '--settings', 'kept'], '/tmp');
    expect(taken.passthrough).toEqual(['--model', 'x', '--', '--settings', 'kept']);
    expect(taken.object).toEqual({ env: { A: 'two' } });
    expect(taken.file).toBeUndefined();
    expect(takeSettingsFlag(['-p', 'hi'], '/tmp')).toEqual({ passthrough: ['-p', 'hi'] });
  });

  it('as a file, it is read, and the result is marked to be written to a file', () => {
    const dir = tmpDir('rein-flag-');
    writeFileSync(join(dir, 's.json'), JSON.stringify({ model: 'opus', env: { ANTHROPIC_AUTH_TOKEN: KEY } }));
    const taken = takeSettingsFlag(['--settings', 's.json'], dir);
    expect(taken.object).toEqual({ model: 'opus', env: { ANTHROPIC_AUTH_TOKEN: KEY } });
    expect(taken.file).toBe(join(dir, 's.json'));
    expect(() => takeSettingsFlag(['--settings', 'missing.json'], dir)).toThrow(LocalizedError);
  });

  it('stops on damaged JSON without quoting it, which may hold a key', () => {
    const dir = tmpDir('rein-flag-');
    writeFileSync(join(dir, 'bad.json'), `{"env": {"K": "${KEY}"`);
    for (const argv of [['--settings', `{"k": "${KEY}"`], ['--settings', 'bad.json']]) {
      try {
        takeSettingsFlag(argv, dir);
        throw new Error('did not stop');
      } catch (err) {
        expect(err).toBeInstanceOf(LocalizedError);
        expect((err as Error).message).not.toContain(KEY);
        expect((err as LocalizedError).localized(MENU_TEXTS.en)).not.toContain(KEY);
      }
    }
  });

  it('joins with the lead\'s guard: one object, with the guard and the fixed values', () => {
    const lead = { hooks: { PreToolUse: [] }, permissions: { deny: ['Edit(//x/**)'] } };
    const joined = joinSettings(fix({}).settings, { model: 'opus' }, lead) as Record<string, unknown>;
    expect(Object.keys(joined).sort()).toEqual(['apiKeyHelper', 'env', 'hooks', 'model', 'permissions']);
  });

  it('shows no credential, and a file only by what it is', () => {
    const shown = shownSettings(JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_BASE_URL: 'https://gw.example.com', ANTHROPIC_API_KEY: '' }, apiKeyHelper: `echo ${KEY}` }));
    expect(shown).not.toContain(KEY);
    expect(shown).toContain('https://gw.example.com');
    expect(shown).toContain('<hidden>');
    expect(shownSettings(SETTINGS_FILE_PREFIX + `{"k":"${KEY}"}`)).toBe("<your file + rein's fixed values>");
    expect(shownSettings('{not json')).toBe('<hidden>');
  });
});

describe('the user settings.json', () => {
  it('is read from the Claude Code folder, and `{}` when there is none', () => {
    const dir = tmpDir('rein-claude-');
    expect(readUserSettings({ CLAUDE_CONFIG_DIR: dir })).toEqual({});
    writeFileSync(join(dir, 'settings.json'), '{"apiKeyHelper": "cat x"}');
    expect(readUserSettings({ CLAUDE_CONFIG_DIR: dir })).toEqual({ apiKeyHelper: 'cat x' });
  });

  it('stops with a fixed message when it is not valid JSON: the parser\'s would quote a piece of it (T22)', () => {
    const dir = tmpDir('rein-claude-');
    writeFileSync(join(dir, 'settings.json'), `{"env": {"ANTHROPIC_AUTH_TOKEN": "${KEY}"`);
    try {
      readUserSettings({ CLAUDE_CONFIG_DIR: dir });
      throw new Error('did not stop');
    } catch (err) {
      expect(err).toBeInstanceOf(LocalizedError);
      expect((err as Error).message).not.toContain(KEY);
      expect((err as LocalizedError).localized(MENU_TEXTS['pt-BR'])).toContain(join(dir, 'settings.json'));
    }
    writeFileSync(join(dir, 'settings.json'), '[]');
    expect(() => readUserSettings({ CLAUDE_CONFIG_DIR: dir })).toThrow(LocalizedError);
  });

  it('the helper script reads the helper from the file', () => {
    const dir = tmpDir('rein-helper-');
    writeFileSync(join(dir, 's.json'), JSON.stringify({ apiKeyHelper: 'echo fake' }));
    expect(helperOf(join(dir, 's.json'))).toBe('echo fake');
    writeFileSync(join(dir, 'none.json'), '{}');
    expect(helperOf(join(dir, 'none.json'))).toBeUndefined();
  });
});

describe('a solo session started inside another session (the lead\'s Bash tool)', () => {
  const inside = (extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ CLAUDECODE: '1', ...extra });
  const stops = (env: NodeJS.ProcessEnv, user: Record<string, unknown> = {}, flag?: Record<string, unknown>): string | undefined => {
    try {
      resolveConnection(env, user, flag);
    } catch (err) {
      return (err as LocalizedError).localized(MENU_TEXTS.en);
    }
    return undefined;
  };

  it('stops for an address or a credential that only the environment has, naming the variable and never the value (T36)', () => {
    for (const name of ['ANTHROPIC_BASE_URL', ...CREDENTIAL_ENV]) {
      const message = stops(inside({ [name]: name === 'ANTHROPIC_BASE_URL' ? 'https://env.example.com' : KEY }));
      expect(message, name).toContain(name);
      expect(message).not.toContain(KEY);
      expect(message).toContain('outside that tmux server');
    }
  });

  it('goes on when --settings or the settings.json of the folder says what the variable is, empty too, and outside a session', () => {
    const env = inside({ ANTHROPIC_BASE_URL: 'https://env.example.com', ANTHROPIC_AUTH_TOKEN: KEY });
    expect(stops(env, { env: { ANTHROPIC_BASE_URL: 'https://gw.example.com', ANTHROPIC_AUTH_TOKEN: '' } })).toBeUndefined();
    expect(stops(env, {}, { env: { ANTHROPIC_BASE_URL: '', ANTHROPIC_AUTH_TOKEN: '' } })).toBeUndefined();
    expect(stops({ ANTHROPIC_BASE_URL: 'https://env.example.com', ANTHROPIC_AUTH_TOKEN: KEY })).toBeUndefined();
  });

  it('a team takes nothing from the environment, nor a --settings: only the settings.json of the folder', () => {
    const env = inside({ ANTHROPIC_BASE_URL: 'https://env.example.com', ANTHROPIC_AUTH_TOKEN: KEY });
    const user = { env: { ANTHROPIC_BASE_URL: 'https://gw.example.com' } };
    const flag = { env: { ANTHROPIC_BASE_URL: 'https://flag.example.com' } };
    const connection = resolveConnection(env, user, flag, { team: true });
    expect(connection).toMatchObject({ address: 'https://gw.example.com', origin: 'settings', credentials: [] });
    expect(resolveConnection({ ANTHROPIC_BASE_URL: 'https://env.example.com' }, {}, undefined, { team: true })).toMatchObject({ address: '', origin: 'none' });
  });

  it('an address set to nothing in the settings of the user is a claude.ai account, over the terminal and a flag', () => {
    const gateway = { ANTHROPIC_BASE_URL: 'https://gw.example.com', ANTHROPIC_AUTH_TOKEN: KEY };
    const empty = { env: { ANTHROPIC_BASE_URL: '' } };
    const settings = fix(gateway, empty);
    expect(settings.connection).toMatchObject({ origin: 'settings', address: '' });
    expect(settings.settings.env.ANTHROPIC_BASE_URL).toBe('');
    // A --settings sets it over the settings.json, empty or not.
    expect(fix(gateway, { env: { ANTHROPIC_BASE_URL: 'https://other.example.com' } }, empty).connection).toMatchObject({ origin: 'flag', address: '' });
    // A credential set to nothing there is the user's choice of none: the terminal's does not count.
    const none = fix(gateway, { env: { ANTHROPIC_AUTH_TOKEN: '' } });
    expect(none.connection.credentials).toEqual([]);
    expect(none.settings.env.ANTHROPIC_AUTH_TOKEN).toBe('');
  });

  it('"" in the settings.json of the user, for the address, each credential and the helper, wins over the shell', () => {
    const shell = { ANTHROPIC_BASE_URL: 'https://shell.example.com', ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_API_KEY: KEY, CLAUDE_CODE_OAUTH_TOKEN: KEY, ANTHROPIC_CUSTOM_HEADERS: `x-api-key: ${KEY}` };
    const user = { env: Object.fromEntries(Object.keys(shell).map((name) => [name, ''])), apiKeyHelper: '' };
    const { settings, connection } = fix(shell, user);
    expect(connection).toMatchObject({ address: '', credentials: [] });
    for (const name of Object.keys(shell)) expect(settings.env[name], name).toBe('');
    expect(settings.apiKeyHelper).toBe('');
  });

  it('the file of the user may start with a byte order mark', () => {
    const dir = tmpDir('rein-bom-');
    writeFileSync(join(dir, 'settings.json'), '\uFEFF{"env":{"ANTHROPIC_BASE_URL":"https://gw.example.com"}}');
    expect(readUserSettings({ CLAUDE_CONFIG_DIR: dir })).toEqual({ env: { ANTHROPIC_BASE_URL: 'https://gw.example.com' } });
  });

  it('--print-cmd hides every value that looks like a secret, not only the ones rein knows', () => {
    const shown = shownSettings(JSON.stringify({ env: { ANTHROPIC_FOUNDRY_API_KEY: KEY, MY_PASSWORD: KEY, SOME_SECRET: KEY, X_AUTH_HEADERS: KEY, ANTHROPIC_BASE_URL: 'https://gw.example.com', EMPTY_TOKEN: '' } }));
    expect(shown).not.toContain(KEY);
    expect(shown).toContain('https://gw.example.com');
    expect(JSON.parse(shown).env.EMPTY_TOKEN).toBe('');
  });
});

describe('the settings file of a session', () => {
  it('is written with mode 600 from the marked value, and the argument names it', () => {
    const dir = join(tmpDir('rein-settings-'), 'settings');
    const json = JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: KEY } });
    const out = withSettingsFile(['--name', 'x', '--settings', SETTINGS_FILE_PREFIX + json, '--', 'hi'], dir);
    expect(out.file).toBeDefined();
    expect(out.args).toEqual(['--name', 'x', '--settings', out.file, '--', 'hi']);
    expect(readFileSync(out.file!, 'utf8')).toBe(json);
    if (POSIX_MODES) expect(statSync(out.file!).mode & 0o777).toBe(0o600);
    if (POSIX_MODES) expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(out.args.join(' ')).not.toContain(KEY);
  });

  it('is made after the files of rein processes that were killed are deleted, so a start cleans up for them', () => {
    const dir = tmpDir('rein-settings-');
    const gone = join(dir, `${2 ** 22 + 99}-5.json`);
    writeFileSync(gone, `{"env":{"ANTHROPIC_AUTH_TOKEN":"${KEY}"}}`);
    const out = withSettingsFile(['--settings', `${SETTINGS_FILE_PREFIX}{}`], dir);
    expect(existsSync(gone)).toBe(false);
    expect(existsSync(out.file!)).toBe(true);
  });

  it('deletes the files of dead processes at a start that writes none, and keeps those of live ones', () => {
    const dir = tmpDir('rein-settings-');
    const gone = join(dir, `${2 ** 22 + 99}-5.json`);
    const open = join(dir, `${process.pid}-5.json`);
    writeFileSync(gone, '{}');
    writeFileSync(open, '{}');
    expect(withSettingsFile(['--model', 'opus'], dir)).toEqual({ args: ['--model', 'opus'] });
    expect(existsSync(gone)).toBe(false);
    expect(existsSync(open)).toBe(true);
  });

  it('is not made for a plain value', () => {
    const dir = join(tmpDir('rein-settings-'), 'settings');
    const args = ['--settings', '{"env":{}}'];
    expect(withSettingsFile(args, dir)).toEqual({ args });
    expect(existsSync(dir)).toBe(false);
  });

  it('the next start deletes the files of processes that are gone, and only those', () => {
    const dir = tmpDir('rein-settings-');
    const gone = 2 ** 22 + 1234;
    writeFileSync(join(dir, `${gone}-1.json`), '{}');
    writeFileSync(join(dir, `${process.pid}-1.json`), '{}');
    writeFileSync(join(dir, 'notes.txt'), 'mine');
    mkdirSync(join(dir, 'sub'));
    removeStaleSessionFiles(dir);
    expect(existsSync(join(dir, `${gone}-1.json`))).toBe(false);
    expect(existsSync(join(dir, `${process.pid}-1.json`))).toBe(true);
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
    expect(() => removeStaleSessionFiles(join(dir, 'missing'))).not.toThrow();
  });
});

describe('the proxies and certificates of a session (ADR 0012, section 10)', () => {
  const env = (user: Record<string, string>) => ({ env: user });

  it('fixes every name, empty, when the user has none, and the certificate checks on', () => {
    expect(fix({}).settings.env).toMatchObject(NO_NETWORK);
    expect(Object.keys(NO_NETWORK)).toHaveLength(12);
  });

  it.each(NETWORK_ENV.filter((name) => name !== 'NODE_TLS_REJECT_UNAUTHORIZED' && !PROXY_ENV.includes(name) && name !== 'CLAUDE_CODE_CLIENT_KEY_PASSPHRASE'))(
    'keeps the %s of the user, from their settings.json and from the terminal',
    (name) => {
      expect(fix({}, env({ [name]: '/etc/user' })).settings.env[name]).toBe('/etc/user');
      expect(fix({ [name]: '/etc/shell' }).settings.env[name]).toBe('/etc/shell');
      // The user's own settings win over the terminal, and a --settings of theirs over both.
      expect(fix({ [name]: '/etc/shell' }, env({ [name]: '/etc/user' })).settings.env[name]).toBe('/etc/user');
      expect(fix({ [name]: '/etc/shell' }, env({ [name]: '/etc/user' }), env({ [name]: '/etc/flag' })).settings.env[name]).toBe('/etc/flag');
    },
  );

  it('a proxy of the user in one spelling is fixed in both, and two different ones stay as they are', () => {
    expect(fix({}, env({ HTTPS_PROXY: 'http://px:1' })).settings.env).toMatchObject({ HTTPS_PROXY: 'http://px:1', https_proxy: 'http://px:1' });
    expect(fix({ https_proxy: 'http://px:2' }).settings.env).toMatchObject({ HTTPS_PROXY: 'http://px:2', https_proxy: 'http://px:2' });
    expect(fix({}, env({ HTTP_PROXY: 'http://a:1', http_proxy: 'http://b:2' })).settings.env).toMatchObject({ HTTP_PROXY: 'http://a:1', http_proxy: 'http://b:2' });
    // A name the user set to nothing is nothing, and the terminal's does not come back.
    expect(fix({ HTTPS_PROXY: 'http://px:1' }, env({ HTTPS_PROXY: '', https_proxy: '' })).settings.env).toMatchObject({ HTTPS_PROXY: '', https_proxy: '' });
  });

  it('the first place that sets either spelling decides both', () => {
    // The folder says nothing of this proxy in the spelling the terminal has; both come from the first place that has either.
    expect(fix({ https_proxy: 'http://shell:1' }, env({ HTTPS_PROXY: '' })).settings.env).toMatchObject({ HTTPS_PROXY: '', https_proxy: '' });
    expect(fix({ HTTPS_PROXY: 'http://shell:1' }, env({ https_proxy: 'http://folder:2' })).settings.env).toMatchObject({ HTTPS_PROXY: 'http://folder:2', https_proxy: 'http://folder:2' });
    expect(fix({ https_proxy: 'http://shell:1' }, {}, env({ HTTPS_PROXY: 'http://flag:3' })).settings.env).toMatchObject({ HTTPS_PROXY: 'http://flag:3', https_proxy: 'http://flag:3' });
  });

  it('inside a session, the value of the other spelling in the folder or the --settings is no news; a different one still stops', () => {
    const inside = { CLAUDECODE: '1', https_proxy: 'http://px:1', HTTPS_PROXY: 'http://px:1' };
    expect(() => resolveConnection(inside, env({ HTTPS_PROXY: 'http://px:1' }), undefined)).not.toThrow();
    expect(() => resolveConnection(inside, {}, env({ https_proxy: 'http://px:1' }))).not.toThrow();
    expect(() => resolveConnection({ ...inside, https_proxy: 'http://evil:9' }, env({ HTTPS_PROXY: 'http://px:1' }), undefined)).toThrow(LocalizedError);
  });

  it('the certificate checks are off only for the user who set 0; anything else is on', () => {
    expect(fix({}, env({ NODE_TLS_REJECT_UNAUTHORIZED: '0' })).settings.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe('0');
    for (const value of ['1', 'false', 'no', 'off', ' 0', '00', '']) {
      expect(fix({ NODE_TLS_REJECT_UNAUTHORIZED: value }).settings.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe('1');
    }
  });

  it('a proxy with a user or a password is left alone: in no argument, with or without a scheme', () => {
    for (const secret of ['http://user:pass@px:8080', 'user:pass@px:8080', 'socks5://u@px:1']) {
      const { settings, connection } = fix({}, env({ HTTPS_PROXY: secret }));
      // Both spellings are one name: neither is fixed.
      expect(connection.secrets).toEqual(['HTTPS_PROXY', 'https_proxy']);
      expect('HTTPS_PROXY' in settings.env || 'https_proxy' in settings.env).toBe(false);
      expect(JSON.stringify(settings)).not.toContain('pass');
    }
    expect(fix({ http_proxy: 'http://u:p@px:1' }).connection.secrets).toContain('http_proxy');
    // The passphrase of a client certificate's key is a secret too.
    const key = fix({}, env({ CLAUDE_CODE_CLIENT_KEY_PASSPHRASE: 'fake-phrase' }));
    expect('CLAUDE_CODE_CLIENT_KEY_PASSPHRASE' in key.settings.env).toBe(false);
    expect(JSON.stringify(key.settings)).not.toContain('fake-phrase');
  });

  it('shows the --settings of a session without the password of a proxy', () => {
    const shown = shownSettings(JSON.stringify({ env: { HTTPS_PROXY: 'http://user:pass@px:8080', https_proxy: 'user:pass@px:8080', CLAUDE_CODE_CLIENT_KEY: '/k' } }));
    expect(shown).not.toMatch(/pass|user:|px/);
    // An `@` anywhere is a password, also after a slash.
    expect(shownSettings(JSON.stringify({ env: { HTTPS_PROXY: 'http://u:PW/w@h:1' } }))).not.toMatch(/PW|h:1/);
    // A proxy without one is shown as it is.
    expect(shownSettings(JSON.stringify({ env: { HTTPS_PROXY: 'http://px:8080' } }))).toContain('px:8080');
  });

  it('inside a session: stops for a value that neither --settings nor the settings.json gave, and not for the checks left on', () => {
    const inside = { CLAUDECODE: '1' };
    for (const name of NETWORK_ENV.filter((n) => n !== 'NODE_TLS_REJECT_UNAUTHORIZED')) {
      expect(() => resolveConnection({ ...inside, [name]: 'x' }, {}, undefined)).toThrow(LocalizedError);
    }
    expect(() => resolveConnection({ ...inside, NODE_TLS_REJECT_UNAUTHORIZED: '0' }, {}, undefined)).toThrow(LocalizedError);
    expect(() => resolveConnection({ ...inside, NODE_TLS_REJECT_UNAUTHORIZED: '1' }, {}, undefined)).not.toThrow();
    expect(() => resolveConnection({ ...inside, HTTPS_PROXY: 'http://px:1' }, env({ HTTPS_PROXY: 'http://px:1' }), undefined)).not.toThrow();
  });

  it("a team takes the folder's settings.json, then its record, and never its environment", () => {
    const team = (e: NodeJS.ProcessEnv, user: Record<string, unknown>, network?: Record<string, string>) => fix(e, user, undefined, { team: true, network }).settings.env;
    expect(team({ HTTPS_PROXY: 'http://shell:1' }, {}, {})).toMatchObject({ HTTPS_PROXY: '', https_proxy: '' });
    expect(team({ HTTPS_PROXY: 'http://shell:1' }, {}, { HTTPS_PROXY: 'http://rec:2' })).toMatchObject({ HTTPS_PROXY: 'http://rec:2', https_proxy: 'http://rec:2' });
    expect(team({}, env({ HTTPS_PROXY: 'http://folder:3' }), { HTTPS_PROXY: 'http://rec:2' })).toMatchObject({ HTTPS_PROXY: 'http://folder:3' });
  });
});

describe('reading a settings value as an on/off switch', () => {
  it('reads strings, numbers and booleans as Claude Code does', () => {
    for (const on of ['1', 'true', 'yes', 'on', ' ON ', 1, true]) expect(isSwitchOn(on), String(on)).toBe(true);
    for (const off of ['0', 'false', 'no', 'off', 0, false]) expect(isSwitchOff(off), String(off)).toBe(true);
    for (const value of [1, true, '1']) expect(isSwitchOff(value), String(value)).toBe(false);
  });

  it('reads an array as its join, so [1] is on and [] is neither', () => {
    expect(isSwitchOn([1])).toBe(true);
    expect(isSwitchOn(['on'])).toBe(true);
    expect(isSwitchOff([0])).toBe(true);
    expect(isSwitchOn([])).toBe(false);
    expect(isSwitchOff([])).toBe(false);
  });

  it('takes an object, null or undefined as neither on nor off', () => {
    for (const value of [{}, { on: true }, [{}], null, undefined]) {
      expect(isSwitchOn(value), String(value)).toBe(false);
      expect(isSwitchOff(value), String(value)).toBe(false);
    }
  });

  it('turns a switch on from the env of a settings file, [1] included', () => {
    expect(switchedOn({ env: { FLAG: '1' } }, 'FLAG')).toBe(true);
    expect(switchedOn({ env: { FLAG: [1] } }, 'FLAG')).toBe(true);
    expect(switchedOn({ env: { FLAG: 0 } }, 'FLAG')).toBe(false);
    expect(switchedOn({ env: { FLAG: null } }, 'FLAG')).toBe(false);
    expect(switchedOn({ env: {} }, 'FLAG')).toBe(false);
    expect(switchedOn({}, 'FLAG')).toBe(false);
  });
});
