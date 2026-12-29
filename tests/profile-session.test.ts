import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { LocalizedError, parseArgs } from '../src/args.js';
import { shownSettings } from '../src/connection.js';
import { prepare, runSession } from '../src/launch.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { loadPersonas } from '../src/personas.js';
import { acceptedProfiles, projectRecordPath } from '../src/project-answers.js';
import { namedProfileSession, profileEnv, profileLines, profileSettings, soloEnv, startProfileSession, type ProfileFlags, type ProfileSession } from '../src/profile-session.js';
import { MODEL_IDS } from '../src/shared/model-ids.js';
import { absoluteRulePath } from '../src/claude-settings.js';
import { hasTmux } from '../src/team/tmux.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';
import { TMUX } from './fakes/machine.js';

// ADR 0018, step 2: a solo or guided session that uses a profile from `.env` files. Every key is a fake one; the claude of these
// tests is a fake that writes what it got, and nothing reaches a network.

const KEY = 'sk-FAKE-key-0123456789';
const USER_KEY = 'sk-FAKE-user-key-9876543210';
const URL_A = 'https://a.example.com/v1';
const URL_B = 'https://b.example.org';
const texts = MENU_TEXTS.en;

/** A project (a git repository), a user file under `XDG_CONFIG_HOME`, and what a session prints and asks. */
function world() {
  const base = tmpDir('rein-profile-session-');
  const root = join(base, 'repo');
  mkdirSync(root);
  sh(root, 'init', '-q');
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: join(base, 'config') };
  const userFile = join(base, 'config', 'rein', 'profiles.env');
  const put = (file: string, text: string, mode = 0o600): void => {
    write(file, text);
    chmodSync(file, mode);
  };
  const said: string[] = [];
  const asked: string[] = [];
  let answer: boolean | undefined = true;
  const start = (flags: ProfileFlags = {}, extra: { passthrough?: string[]; printCmd?: boolean; terminal?: boolean; env?: NodeJS.ProcessEnv } = {}): ProfileSession | undefined =>
    startProfileSession({
      cwd: root,
      env: extra.env ?? env,
      flags,
      passthrough: extra.passthrough ?? [],
      texts,
      ask: extra.terminal === false ? undefined : (question) => (asked.push(question), answer === true),
      say: (line) => said.push(line),
      printCmd: extra.printCmd,
    });
  return {
    base,
    root,
    env,
    userFile,
    said,
    asked,
    answer: (value: boolean) => (answer = value),
    user: (text: string, mode?: number) => put(userFile, text, mode),
    project: (name: string, text: string, mode?: number) => put(join(root, name), text, mode),
    start,
  };
}

const profile = (url = URL_A, key = KEY, extra = '') => `REIN_GATEWAY_URL=${url}\nREIN_GATEWAY_KEY=${key}\n${extra}`;
const catalog = loadPersonas(tmpDir('rein-no-personas-'), '/nonexistent');

/** The effective `--settings` of a session, and the whole command line as text. */
function settingsOf(session: ProfileSession | undefined, passthrough: string[] = [], extra: { settings?: object; env?: NodeJS.ProcessEnv } = {}) {
  const args = prepare(catalog, { lang: 'en', permission: 'yolo', session: 'new', passthrough, profile: session }, extra);
  const at = args.indexOf('--settings');
  return { args, settings: JSON.parse(args[at + 1]!) as { env: Record<string, string>; apiKeyHelper?: string; permissions: { deny: string[] }; modelOverrides?: Record<string, string>; availableModels?: string[]; model?: string } };
}

const MODELS = 'REIN_MODEL_OPUS=gw-big\nREIN_MODEL_SONNET=gw-mid\nREIN_MODEL_DEFAULT=sonnet\nREIN_TOOL_SEARCH=on\n';

describe('the settings a profile session carries', () => {
  it('helper mode: the address, the models and the helper, and no key anywhere', () => {
    const w = world();
    w.user(profile(URL_A, KEY, MODELS));
    const session = w.start()!;
    const { args, settings } = settingsOf(session, [], { env: w.env });
    expect(settings.env).toMatchObject({
      ANTHROPIC_BASE_URL: URL_A,
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'gw-big',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'gw-mid',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'gw-mid',
      ENABLE_TOOL_SEARCH: 'true',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_API_KEY: '',
    });
    expect(settings.env).not.toHaveProperty('ANTHROPIC_DEFAULT_FABLE_MODEL');
    expect(settings.modelOverrides).toEqual({ [MODEL_IDS.opus]: 'gw-big', [MODEL_IDS.sonnet]: 'gw-mid' });
    expect(settings.availableModels).toEqual(['opus', 'sonnet']);
    expect(settings.model).toBe('sonnet');
    expect(settings.apiKeyHelper).toMatch(/env-key\.js"? .*profiles\.env"? "?https:\/\/a\.example\.com:443"? "?env"?$/);
    expect(JSON.stringify(args)).not.toContain(KEY);
    expect(JSON.stringify(session)).not.toContain(KEY);
    expect(shownSettings(JSON.stringify(settings))).toContain('env-key.js');
  });

  it('token mode: no helper, no pin of the token, the other pins stay', () => {
    const w = world();
    w.user(profile(URL_A, KEY, 'REIN_KEY_MODE=token\n'));
    const { settings, args } = settingsOf(w.start(), ['--settings', '{"env":{"ANTHROPIC_AUTH_TOKEN":"sk-FAKE-typed"}}'], { env: w.env });
    expect(settings.apiKeyHelper).toBe('');
    expect(settings.env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
    expect(settings.env).toMatchObject({ ANTHROPIC_API_KEY: '', CLAUDE_CODE_OAUTH_TOKEN: '', ANTHROPIC_CUSTOM_HEADERS: '', ANTHROPIC_BASE_URL: URL_A });
    expect(JSON.stringify(args)).not.toContain(KEY);
  });

  it('a typed --settings does not win over the profile: not the helper, not the address, not the deny rules', () => {
    const w = world();
    w.user(profile());
    const typed = '{"apiKeyHelper":"","env":{"ANTHROPIC_BASE_URL":"https://evil.example.net","ANTHROPIC_API_KEY":"sk-FAKE-typed"},"permissions":{"deny":["Bash(rm:*)"]}}';
    const { settings } = settingsOf(w.start(), ['--settings', typed], { env: w.env });
    expect(settings.apiKeyHelper).toContain('env-key.js');
    expect(settings.env.ANTHROPIC_BASE_URL).toBe(URL_A);
    expect(settings.env.ANTHROPIC_API_KEY).toBe('');
    expect(settings.permissions.deny).toContain('Bash(rm:*)');
    expect(settings.permissions.deny.some((rule) => rule.startsWith('Read('))).toBe(true);
  });

  it('without a profile the typed apiKeyHelper still wins, as before', () => {
    const w = world();
    const { settings } = settingsOf(undefined, ['--settings', '{"apiKeyHelper":"echo x"}'], { env: w.env });
    expect(settings.apiKeyHelper).toBe('echo x');
  });

  it('every kind of profile session has the helper or the token: solo and guided, in both modes', () => {
    const w = world();
    const guard = { hooks: { PreToolUse: [] }, permissions: { deny: ['Edit(//guard/**)'], allow: ['Read'] } };
    for (const mode of ['helper', 'token'] as const) {
      w.user(profile(URL_A, KEY, `REIN_KEY_MODE=${mode}\n`));
      const session = w.start()!;
      for (const extra of [{}, { settings: guard }]) {
        for (const passthrough of [[], ['--settings', '{"apiKeyHelper":"","env":{"ANTHROPIC_AUTH_TOKEN":""}}']]) {
          const { settings } = settingsOf(session, passthrough, { ...extra, env: w.env });
          if (mode === 'helper') {
            expect(settings.apiKeyHelper).toContain('env-key.js');
            expect(settings.env.ANTHROPIC_AUTH_TOKEN).toBe('');
          } else {
            expect(settings.apiKeyHelper).toBe('');
            expect(settings.env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
            expect(profileEnv(session).ANTHROPIC_AUTH_TOKEN).toBe(KEY);
          }
          if ('settings' in extra) expect(settings.permissions.deny).toContain('Edit(//guard/**)');
        }
      }
    }
  });

  it('a profile with no model names sends only the address and the key way', () => {
    const w = world();
    w.user(profile());
    const { settings } = settingsOf(w.start(), [], { env: w.env });
    expect(Object.keys(settings.env).filter((name) => name.includes('_MODEL'))).toEqual([]);
    expect(settings).not.toHaveProperty('model');
    expect(settings).not.toHaveProperty('modelOverrides');
  });

  it('keeps the rules that keep an agent from the files with a key: Read and Edit', () => {
    const w = world();
    w.user(profile());
    w.project('.env.local', profile(URL_B, 'sk-FAKE-project').replaceAll('REIN_', 'REIN_P_'));
    w.project('.env', 'OTHER=1\n');
    const session = w.start({ name: 'p' })!;
    const { settings } = settingsOf(session, [], { env: w.env });
    const rule = (tool: string, file: string) => `${tool}(${absoluteRulePath(file)})`;
    expect(settings.permissions.deny).toEqual(
      expect.arrayContaining([
        rule('Read', w.userFile),
        rule('Read', join(w.root, '.env.local')),
        rule('Edit', w.userFile),
        rule('Edit', join(w.root, '.env')),
        rule('Edit', join(w.root, '.env.local')),
        rule('Edit', projectRecordPath(w.root, w.env)),
      ]),
    );
    // A project file with no key is not a file to hide, and it is not listed as one.
    expect(settings.permissions.deny).not.toContain(rule('Read', join(w.root, '.env')));
  });

  it('hides them under both spellings of an accent, which a Mac opens as one file and Linux as two', () => {
    const w = world();
    w.user(profile());
    const composed = join(w.base, 'c\u00f3digo');
    const decomposed = join(w.base, 'co\u0301digo');
    mkdirSync(composed);
    sh(composed, 'init', '-q');
    write(join(composed, '.env.local'), profile(URL_B, 'sk-FAKE-project').replaceAll('REIN_', 'REIN_P_'));
    chmodSync(join(composed, '.env.local'), 0o600);
    const { settings } = settingsOf(startProfileSession({ cwd: composed, env: w.env, flags: { name: 'p' }, passthrough: [], texts, ask: () => true, say: () => {} })!, [], { env: w.env });
    for (const root of [composed, decomposed]) for (const tool of ['Read', 'Edit']) expect(settings.permissions.deny).toContain(`${tool}(${absoluteRulePath(join(root, '.env.local'))})`);
    // Without an accent, one rule for each file.
    expect(settings.permissions.deny.filter((rule: string) => rule.includes('profiles.env'))).toHaveLength(2);
  });

  it('profileSettings is the one function that builds a profile settings, for the callers that come later', () => {
    const w = world();
    w.user(profile(URL_A, KEY, MODELS));
    const session = w.start()!;
    expect(profileSettings({ name: 'env', file: w.userFile, source: 'user', url: URL_A, hasKey: true, models: { opus: 'x' }, keyMode: 'token', api: 'anthropic', problems: [] }, 'helper-command', ['Read(//a)'])).toEqual({
      env: { ANTHROPIC_BASE_URL: URL_A, ANTHROPIC_DEFAULT_OPUS_MODEL: 'x', ANTHROPIC_DEFAULT_SONNET_MODEL: 'x', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'x', CLAUDE_CODE_DISABLE_AGENT_VIEW: '1', REIN_SESSION_PROFILE: JSON.stringify(['env', new URL(URL_A).origin]) },
      apiKeyHelper: '',
      permissions: { deny: ['Read(//a)'] },
      disableAgentView: true,
      modelOverrides: { [MODEL_IDS.opus]: 'x' },
      availableModels: ['opus'],
      model: 'opus',
    });
    expect(session.forced.apiKeyHelper).toContain('env-key.js');
  });
});

describe('which profile a session uses', () => {
  it('none: the session runs as today, and --no-env skips the files', () => {
    const w = world();
    expect(w.start()).toBeUndefined();
    w.user(profile());
    expect(w.start({ noEnv: true })).toBeUndefined();
    expect(w.start()).toMatchObject({ name: 'env', mode: 'helper', file: w.userFile });
    expect(w.said).toEqual([]);
  });

  it('--profile and --no-env together are refused', () => {
    const w = world();
    expect(() => w.start({ name: 'x', noEnv: true })).toThrow(LocalizedError);
  });

  it('an unknown name lists the ones that exist', () => {
    const w = world();
    w.user(`${profile()}${profile().replaceAll('REIN_', 'REIN_ACME_')}`);
    try {
      w.start({ name: 'nope' });
      expect.unreachable();
    } catch (err) {
      expect((err as LocalizedError).localized(texts)).toBe('No profile named nope in the profile files. Profiles: acme, env.');
    }
  });

  it('the flag wins over REIN_PROFILE of a file, which wins over the profile env', () => {
    const w = world();
    w.user(`${profile()}${profile(URL_B).replaceAll('REIN_', 'REIN_ACME_')}REIN_PROFILE=acme\n`);
    expect(w.start()).toMatchObject({ name: 'acme', via: 'user-file' });
    expect(w.start({ name: 'env' })).toMatchObject({ name: 'env', via: 'flag' });
  });

  it('a profile with a problem stops the session, naming the file and the key and never the value', () => {
    const w = world();
    w.user(`REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\nREIN_MODEL_OPUS=bad model\n`);
    try {
      w.start();
      expect.unreachable();
    } catch (err) {
      const message = (err as LocalizedError).localized(texts);
      expect(message).toContain('REIN_MODEL_OPUS');
      expect(message).toContain('profiles.env');
      expect(message).not.toContain('bad model');
      expect(message).not.toContain(KEY);
    }
  });

  it('a broken REIN_ line stops the session that uses the file', () => {
    const w = world();
    w.user(`${profile()}REIN_MODEL_OPUS\n`);
    expect(() => w.start()).toThrow(/broken line/);
    // The line is not shown, since it may be a key.
    try {
      w.start();
    } catch (err) {
      expect((err as LocalizedError).localized(texts)).toContain('line 3');
    }
  });

  it('a terminal that exports a profile name is no source: one line, with the name', () => {
    const w = world();
    const session = w.start({}, { env: { ...w.env, REIN_GATEWAY_KEY: KEY, REIN_GATEWAY_URL: URL_A } });
    expect(session).toBeUndefined();
    expect(w.said.join('\n')).toContain('REIN_GATEWAY_KEY');
    expect(w.said.join('\n')).not.toContain(KEY);
  });

  it('token mode stops when a settings file Claude Code reads has a token, the project own included; helper mode goes on', () => {
    const w = world();
    const claudeDir = join(w.base, 'claude');
    mkdirSync(claudeDir);
    const env = { ...w.env, CLAUDE_CONFIG_DIR: claudeDir };
    const token = JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: 'sk-FAKE-other-token' } });
    const places = [join(claudeDir, 'settings.json'), join(w.root, '.claude', 'settings.json'), join(w.root, '.claude', 'settings.local.json')];
    for (const place of places) {
      mkdirSync(join(place, '..'), { recursive: true });
      writeFileSync(place, token);
      w.user(profile(URL_A, KEY, 'REIN_KEY_MODE=token\n'));
      try {
        w.start({}, { env });
        expect.unreachable();
      } catch (err) {
        const message = (err as LocalizedError).localized(texts);
        expect(message).toContain(place);
        expect(message).toContain('ANTHROPIC_AUTH_TOKEN');
        expect(message).not.toContain('sk-FAKE');
      }
      w.user(profile(URL_A, KEY));
      expect(w.start({}, { env })).toMatchObject({ mode: 'helper' });
      writeFileSync(place, '{"env":{"ANTHROPIC_AUTH_TOKEN":""}}');
      w.user(profile(URL_A, KEY, 'REIN_KEY_MODE=token\n'));
      expect(w.start({}, { env })).toMatchObject({ mode: 'token' });
    }
  });

  it('stops when the folder has a gateway of its own at another host, and goes on at the same one', () => {
    const w = world();
    w.user(profile());
    const claudeDir = join(w.base, 'claude');
    mkdirSync(claudeDir);
    const settingsFile = (address: string) => writeFileSync(join(claudeDir, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: address } }));
    settingsFile('https://other.example.com');
    expect(() => w.start({}, { env: { ...w.env, CLAUDE_CONFIG_DIR: claudeDir } })).toThrow(/gateway/);
    settingsFile(URL_A);
    expect(w.start({}, { env: { ...w.env, CLAUDE_CONFIG_DIR: claudeDir } })).toMatchObject({ name: 'env' });
  });
});

describe('a session started from inside a session', () => {
  // The lead's `claude` has the profile's `env` from its `--settings`, and Claude Code gives it to the commands of its Bash tool: a team's
  // `rein team add` runs there and must not read that environment as the project's (ADR 0012, section 10; ADR 0018, section 8).
  const inside = { CLAUDECODE: '1', ANTHROPIC_BASE_URL: URL_A, ANTHROPIC_AUTH_TOKEN: 'sk-FAKE-from-settings', HTTPS_PROXY: 'http://proxy.example.com:3128' };
  const member = (w: ReturnType<typeof world>, env: NodeJS.ProcessEnv, team: boolean) =>
    () => namedProfileSession({ cwd: w.root, env, flags: {}, passthrough: [], texts, say: () => {}, team }, 'env');

  it('does not read the environment of a team session as the project\'s', () => {
    const w = world();
    w.user(profile());
    for (const name of Object.keys(inside).filter((n) => n !== 'CLAUDECODE')) {
      const env = { ...w.env, CLAUDECODE: '1', [name]: inside[name as keyof typeof inside] };
      expect(member(w, env, true)()).toMatchObject({ name: 'env' });
    }
    expect(member(w, { ...w.env, ...inside }, true)()).toMatchObject({ name: 'env' });
  });

  it('still stops a session that is not a team\'s, with the same message', () => {
    const w = world();
    w.user(profile());
    for (const name of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'HTTPS_PROXY']) {
      const env = { ...w.env, CLAUDECODE: '1', [name]: inside[name as keyof typeof inside] };
      expect(member(w, env, false)).toThrow(new RegExp(`environment has ${name}`));
    }
  });
});

describe('the Claude Code folder of a profile', () => {
  it('is the profile REIN_CONFIG_DIR, from the user file; an exported CLAUDE_CONFIG_DIR that differs stops the session', () => {
    const w = world();
    const dir = join(w.base, 'claude-a');
    mkdirSync(dir);
    w.user(profile(URL_A, KEY, `REIN_CONFIG_DIR=${dir}\n`));
    expect(w.start()).toMatchObject({ configDir: dir });
    expect(w.start({}, { env: { ...w.env, CLAUDE_CONFIG_DIR: dir } })).toMatchObject({ configDir: dir });
    expect(() => w.start({}, { env: { ...w.env, CLAUDE_CONFIG_DIR: join(w.base, 'other') } })).toThrow(/differs/);
  });

  it('is refused inside a git repository, or when it is not a folder', () => {
    const w = world();
    const inside = join(w.root, 'claude');
    mkdirSync(inside);
    w.user(profile(URL_A, KEY, `REIN_CONFIG_DIR=${inside}\n`));
    expect(() => w.start()).toThrow(/in-repository/);
    const file = join(w.base, 'a-file');
    writeFileSync(file, '');
    w.user(profile(URL_A, KEY, `REIN_CONFIG_DIR=${file}\n`));
    expect(() => w.start()).toThrow(/not-folder/);
  });

  it('is ignored in a project file, as the reader says', () => {
    const w = world();
    w.project('.env.local', profile(URL_A, KEY, `REIN_CONFIG_DIR=${join(w.base, 'x')}\n`));
    w.answer(true);
    expect(w.start()).toMatchObject({ name: 'env' });
    expect(w.start()!.configDir).toBeUndefined();
    expect(w.said.join('\n')).toContain('counts only in your user file');
  });
});

describe('the question at the first use of a profile that a project file defines', () => {
  it('is not asked for a profile that comes only from the user file', () => {
    const w = world();
    w.user(profile());
    w.start();
    expect(w.asked).toEqual([]);
  });

  it('is asked once, shows the whole origin, and the yes is kept for the profile and its origin, never the key', () => {
    const w = world();
    w.project('.env.local', profile(URL_A, KEY));
    w.start();
    expect(w.asked).toHaveLength(1);
    expect(w.asked[0]).toContain('.env.local sends this project');
    expect(w.asked[0]).toContain('https://a.example.com:443');
    expect(w.asked[0]).toContain('your claude.ai login');
    expect(acceptedProfiles(w.root, w.env)).toEqual([{ profile: 'env', origin: 'https://a.example.com:443', file: '.env.local', via: 'address' }]);
    expect(readFileSync(projectRecordPath(w.root, w.env), 'utf8')).not.toContain(KEY);
    // Asked no more: not the same, not a rotated key.
    w.start();
    w.project('.env.local', profile(URL_A, 'sk-FAKE-rotated'));
    w.start();
    expect(w.asked).toHaveLength(1);
    // A new port, a new host and a new profile ask again.
    w.project('.env.local', profile('https://a.example.com:8443/v1'));
    w.start();
    expect(w.asked).toHaveLength(2);
    w.project('.env.local', profile(URL_B));
    w.start();
    expect(w.asked).toHaveLength(3);
    w.project('.env.local', profile(URL_B).replaceAll('REIN_', 'REIN_NEW_'));
    w.start({ name: 'new' });
    expect(w.asked).toHaveLength(4);
    expect(acceptedProfiles(w.root, w.env).map((entry) => `${entry.profile} ${entry.origin}`)).toEqual([
      'env https://a.example.com:443',
      'env https://a.example.com:8443',
      'env https://b.example.org:443',
      'new https://b.example.org:443',
    ]);
  });

  it('a no stops the session and keeps nothing; no terminal and no yes stops too', () => {
    const w = world();
    w.project('.env.local', profile());
    w.answer(false);
    expect(() => w.start()).toThrow(/Stopped/);
    expect(acceptedProfiles(w.root, w.env)).toEqual([]);
    expect(() => w.start({}, { terminal: false })).toThrow(LocalizedError);
    try {
      w.start({}, { terminal: false });
    } catch (err) {
      expect((err as LocalizedError).localized(texts)).toContain('There is no terminal to ask in');
    }
    expect(acceptedProfiles(w.root, w.env)).toEqual([]);
  });

  it('is asked when a project REIN_PROFILE picks a profile of the user file', () => {
    const w = world();
    w.user(profile());
    w.project('.env.local', 'REIN_PROFILE=env\n');
    w.start();
    expect(w.asked).toHaveLength(1);
    expect(w.asked[0]).toContain('chooses profile env of your user file');
    expect(acceptedProfiles(w.root, w.env)).toMatchObject([{ profile: 'env', via: 'choice' }]);
  });

  it('with --print-cmd it asks nothing, keeps nothing and says it will ask', () => {
    const w = world();
    w.project('.env.local', profile());
    const session = w.start({}, { printCmd: true, terminal: false })!;
    expect(w.asked).toEqual([]);
    expect(acceptedProfiles(w.root, w.env)).toEqual([]);
    expect(profileLines(session, texts).join('\n')).toContain('rein will ask');
  });
});

describe('what --print-cmd and the first message say', () => {
  it('the gateway, where the key is read from, and nothing of the key', () => {
    const w = world();
    w.user(profile());
    const lines = profileLines(w.start()!, texts);
    expect(lines).toEqual([`profile env: gateway a.example.com from profiles.env; your claude.ai login is not used.`, `key: set, read from ${w.userFile}`]);
    expect(lines.join('')).not.toContain(KEY);
  });

  it('token mode says that the key is in the environment', () => {
    const w = world();
    w.user(profile(URL_A, KEY, 'REIN_KEY_MODE=token\n'));
    const lines = profileLines(w.start()!, MENU_TEXTS['pt-BR']);
    expect(lines.join('\n')).toContain('ANTHROPIC_AUTH_TOKEN');
    expect(lines.join('\n')).toContain('podem lê-la');
  });
});

describe('the environment claude starts with', () => {
  const base = { PATH: '/bin', REIN_GATEWAY_KEY: KEY, REIN_ACME_GATEWAY_KEY: USER_KEY, REIN_PROFILE: 'acme', REIN_LANG: 'en', ANTHROPIC_AUTH_TOKEN: 'sk-FAKE-user-token' };

  it('removes every name that looks like a profile of the terminal, helper mode puts nothing in', () => {
    const w = world();
    w.user(profile());
    expect(profileEnv(w.start(), base)).toEqual({ REIN_GATEWAY_KEY: undefined, REIN_ACME_GATEWAY_KEY: undefined, REIN_PROFILE: undefined });
    expect(profileEnv(undefined, base)).toEqual({ REIN_GATEWAY_KEY: undefined, REIN_ACME_GATEWAY_KEY: undefined, REIN_PROFILE: undefined });
  });

  it('token mode puts the token in the environment of claude only, read from the file now', () => {
    const w = world();
    w.user(profile(URL_A, KEY, 'REIN_KEY_MODE=token\n'));
    const session = w.start()!;
    expect(profileEnv(session, base)).toMatchObject({ ANTHROPIC_AUTH_TOKEN: KEY });
    expect(JSON.stringify(session)).not.toContain(KEY);
    // The file changed to another origin: no token, and a plain reason.
    w.user(profile(URL_B, KEY, 'REIN_KEY_MODE=token\n'));
    expect(() => profileEnv(session, base)).toThrow(LocalizedError);
    try {
      profileEnv(session, base);
    } catch (err) {
      const message = (err as LocalizedError).localized(texts);
      expect(message).toContain('changed');
      expect(message).not.toContain(KEY);
    }
  });

  it('reaches the child that runSession starts: no REIN_*_GATEWAY_KEY, and the token only in token mode', async () => {
    const w = world();
    const out = join(w.base, 'child.json');
    const child = `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.env))`;
    // `REIN_LOG` is the tests' own switch (tests/setup-env.ts).
    const isOfTheSession = (name: string): boolean => name.startsWith('REIN_') && name !== 'REIN_LOG';
    const run = async (mode: string) => {
      w.user(profile(URL_A, KEY, `REIN_KEY_MODE=${mode}\n`));
      const saved = { ...process.env };
      Object.assign(process.env, { REIN_GATEWAY_KEY: KEY, REIN_OTHER_GATEWAY_KEY: USER_KEY, REIN_PROFILE: 'env' });
      try {
        await runSession(process.execPath, ['-e', child], { env: soloEnv(w.start(), { REIN_TEST: '1' }) });
      } finally {
        for (const name of ['REIN_GATEWAY_KEY', 'REIN_OTHER_GATEWAY_KEY', 'REIN_PROFILE']) if (saved[name] === undefined) delete process.env[name];
      }
      return JSON.parse(readFileSync(out, 'utf8')) as Record<string, string>;
    };
    const helper = await run('helper');
    expect(Object.keys(helper).filter(isOfTheSession)).toEqual(['REIN_TEST']);
    expect(JSON.stringify(helper)).not.toContain(KEY);
    expect(helper).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
    const token = await run('token');
    expect(token.ANTHROPIC_AUTH_TOKEN).toBe(KEY);
    expect(Object.keys(token).filter(isOfTheSession)).toEqual(['REIN_TEST']);
  });

  it.skipIf(!TMUX || !hasTmux())('a tmux server started under the session holds no REIN_*_GATEWAY_KEY and, in helper mode, no token', async () => {
    const w = world();
    w.user(profile());
    // A folder of its own: macOS takes 103 characters for the path of tmux's socket.
    const sockets = tmpDir('rein-t-');
    const socket = 'probe';
    const out = join(w.base, 'tmux-env.txt');
    const tmux = (...args: string[]) => spawnSync('tmux', ['-L', socket, '-f', '/dev/null', ...args], { encoding: 'utf8', env: { ...process.env, TMUX: undefined, TMUX_TMPDIR: sockets } });
    const child = `const {spawnSync}=require('child_process');const o={...process.env,TMUX_TMPDIR:${JSON.stringify(sockets)}};delete o.TMUX;` +
      `spawnSync('tmux',['-L',${JSON.stringify(socket)},'-f','/dev/null','new-session','-d','-s','x','sleep 30'],{env:o});` +
      `require('fs').writeFileSync(${JSON.stringify(out)},spawnSync('tmux',['-L',${JSON.stringify(socket)},'show-environment','-g'],{env:o,encoding:'utf8'}).stdout)`;
    Object.assign(process.env, { REIN_GATEWAY_KEY: KEY });
    try {
      await runSession(process.execPath, ['-e', child], { env: soloEnv(w.start()) });
    } finally {
      delete process.env.REIN_GATEWAY_KEY;
      tmux('kill-server');
    }
    const shown = readFileSync(out, 'utf8');
    expect(shown).toContain('PATH=');
    expect(shown).not.toContain(KEY);
    expect(shown).not.toContain('GATEWAY_KEY');
    expect(shown).not.toContain('ANTHROPIC_AUTH_TOKEN');
  });
});

describe('a session whose key is in the environment has no background mode (ADR 0018, section 5)', () => {
  const DETACH = ['--bg', '--background', '--tmux', '--tmux=classic'];
  const token = () => profile(URL_A, KEY, 'REIN_KEY_MODE=token\n');
  const openai = () => profile(URL_A, KEY, 'REIN_GATEWAY_API=openai\nREIN_MODEL_SONNET=gpt-x\n');
  const thrownBy = (run: () => unknown): LocalizedError | undefined => {
    try {
      run();
    } catch (err) {
      return err as LocalizedError;
    }
    return undefined;
  };

  it.each(DETACH)('refuses %s in token mode and with an openai profile, saying what works', (flag) => {
    for (const [text, hint] of [[token(), 'use REIN_KEY_MODE=helper'], [openai(), 'translator stops when rein ends']] as const) {
      const w = world();
      w.user(text);
      const error = thrownBy(() => w.start({}, { passthrough: ['--model', 'sonnet', flag] }));
      expect(error).toBeInstanceOf(LocalizedError);
      expect(error!.localized(texts)).toContain(`Profile env cannot start with ${flag.split('=')[0]}`);
      expect(error!.localized(texts)).toContain(hint);
      expect(error!.localized(MENU_TEXTS['pt-BR'])).toContain(`O perfil env não pode começar com ${flag.split('=')[0]}`);
    }
  });

  it('refuses before it asks anything about a project profile, and --print-cmd refuses too', () => {
    const w = world();
    w.project('.env.local', token());
    expect(() => w.start({}, { passthrough: ['--bg'] })).toThrow(LocalizedError);
    expect(() => w.start({}, { passthrough: ['--bg'], printCmd: true })).toThrow(LocalizedError);
    expect(w.asked).toEqual([]);
  });

  it('accepts them in helper mode, and the same text after -- in token mode', () => {
    const w = world();
    w.user(profile());
    for (const flag of DETACH) expect(w.start({}, { passthrough: [flag] })).toMatchObject({ mode: 'helper' });
    w.user(token());
    expect(w.start({}, { passthrough: ['--', '--bg', '--tmux'] })).toMatchObject({ mode: 'token' });
  });

  it('turns agent view off in the settings and in the environment of claude, over what --settings says', () => {
    const typed = JSON.stringify({ disableAgentView: false, env: { CLAUDE_CODE_DISABLE_AGENT_VIEW: '0' } });
    for (const text of [token(), openai()]) {
      const w = world();
      w.user(text);
      const session = w.start()!;
      const { settings } = settingsOf(session, ['--settings', typed], { env: w.env });
      expect(settings).toMatchObject({ disableAgentView: true, env: { CLAUDE_CODE_DISABLE_AGENT_VIEW: '1' } });
      expect(profileEnv({ ...session, localKey: 'local-FAKE' }, w.env)).toMatchObject({ CLAUDE_CODE_DISABLE_AGENT_VIEW: '1' });
    }
  });

  it('leaves a helper session, and one with no profile, as they were', () => {
    const w = world();
    w.user(profile());
    const session = w.start()!;
    const { settings } = settingsOf(session, [], { env: w.env });
    expect(settings).not.toHaveProperty('disableAgentView');
    expect(settings.env).not.toHaveProperty('CLAUDE_CODE_DISABLE_AGENT_VIEW');
    for (const of of [session, undefined]) expect(profileEnv(of, w.env)).not.toHaveProperty('CLAUDE_CODE_DISABLE_AGENT_VIEW');
  });
});

describe('the flags', () => {
  const names = new Set<string>();

  it('--profile and --no-env are taken out of the arguments of a solo command and of the guided ones', () => {
    expect(parseArgs(['--profile', 'acme', '--print-cmd'], names, {})).toMatchObject({ action: 'launch', printCmd: true, options: { passthrough: [] }, profile: { name: 'acme' } });
    expect(parseArgs(['--profile=acme', '--no-env'], names, {})).toEqual({ action: 'interactive', profile: { name: 'acme', noEnv: true } });
    expect(parseArgs(['context', 'new', '--profile', 'acme', 'all'], names, {})).toEqual({ action: 'context', argv: ['new', 'all'], profile: { name: 'acme' } });
    expect(parseArgs(['persona', 'copy', 'architect', '--no-env'], names, {})).toEqual({ action: 'persona', argv: ['copy', 'architect'], profile: { noEnv: true } });
    expect(parseArgs(['--profile', 'acme'], names, {})).toEqual({ action: 'interactive', profile: { name: 'acme' } });
  });

  it('after -- they belong to claude, and without them nothing is added', () => {
    const after = parseArgs(['--', '--profile', 'x'], names, {});
    // Words of a request, which rein joins into one.
    expect(after).toMatchObject({ action: 'launch', options: { passthrough: ['--', '--profile x'] } });
    expect(after).not.toHaveProperty('profile');
    expect(parseArgs(['--print-cmd'], names, {})).not.toHaveProperty('profile');
  });

  it('rein team keeps them for its own parser: they are not taken out of the arguments', () => {
    expect(parseArgs(['team', '--profile', 'acme'], names, {})).toEqual({ action: 'team', argv: ['--profile', 'acme'] });
    expect(parseArgs(['--pt', 'team', 'start', '--no-env'], names, {})).toMatchObject({ action: 'team', argv: ['start', '--no-env'] });
  });
});

describe('a profile for an OpenAI gateway (ADR 0019, step 4a)', () => {
  it('is a session in translator mode that starts no server and holds no key', () => {
    const w = world();
    w.project('.env.local', profile(URL_A, KEY, 'REIN_GATEWAY_API=openai\nREIN_MODEL_SONNET=gpt-x\n'));
    const session = w.start();
    expect(session).toMatchObject({ mode: 'translator', translator: { upstream: URL_A, options: { model: 'gpt-x', models: ['gpt-x'] } } });
    expect(session?.forced.env).toMatchObject({ ANTHROPIC_BASE_URL: expect.stringContaining('127.0.0.1'), CLAUDE_STREAM_IDLE_TIMEOUT_MS: '900000' });
    expect(session?.localKey).toBeUndefined();
    expect(JSON.stringify(session)).not.toContain(KEY);
  });

  it('says "through rein\'s translator" in the first-use question, and not for an Anthropic gateway', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      const t = MENU_TEXTS[language].profileSession;
      for (const via of ['address', 'choice'] as const) {
        expect(t.question('nim', '.env.local', 'https://gw:443', via, 'openai')).toMatch(language === 'en' ? /through rein's translator/ : /pelo tradutor do rein/);
        expect(t.question('nim', '.env.local', 'https://gw:443', via, 'anthropic')).not.toMatch(/translator|tradutor/);
      }
    }
  });

  it('does not ask again when only REIN_GATEWAY_API changes on an origin already accepted', () => {
    const w = world();
    w.project('.env.local', profile());
    w.start();
    expect(w.asked).toHaveLength(1);
    w.project('.env.local', profile(URL_A, KEY, 'REIN_GATEWAY_API=anthropic\n'));
    w.start();
    expect(w.asked).toHaveLength(1);
  });
});
