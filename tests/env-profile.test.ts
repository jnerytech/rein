import { chmodSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chooseProfile, describeNote, keyNameOf, originOf, parseKeyName, readEnvProfiles, valueProblem, type EnvProfiles, type Note } from '../src/env-profile.js';
import { formatDotenvValue } from '../src/shared/dotenv.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { GIT_ENV, sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';
import { FILE_LINKS, POSIX_MODES } from './fakes/machine.js';

const KEY = 'sk-FAKE-key-0123456789';
const USER_KEY = 'sk-FAKE-user-key-9876543210';

/** A project folder (a git repository unless `git` is false) and a user file beside it. */
function setup(opts: { git?: boolean } = {}) {
  const base = tmpDir('rein-env-profile-');
  const root = join(base, 'repo');
  mkdirSync(root);
  if (opts.git !== false) sh(root, 'init', '-q');
  const userFile = join(base, 'config', 'profiles.env');
  const put = (file: string, text: string, mode = 0o600): void => {
    write(file, text);
    chmodSync(file, mode);
  };
  return {
    root,
    userFile,
    user: (text: string, mode?: number) => put(userFile, text, mode),
    project: (name: string, text: string, mode?: number) => put(join(root, name), text, mode),
    read: (env: NodeJS.ProcessEnv = GIT_ENV): EnvProfiles => readEnvProfiles({ root, userFile, env }),
  };
}

const URL_A = 'https://a.example.com/v1';
const URL_B = 'https://b.example.org';

function everyText(read: EnvProfiles): string {
  const notes: Note[] = [...read.refused, ...read.errors, ...read.warnings, ...read.profiles.flatMap((p) => p.problems)];
  return [JSON.stringify(read), String(read), ...notes.flatMap((n) => [describeNote(n, MENU_TEXTS.en.envProfile), describeNote(n, MENU_TEXTS['pt-BR'].envProfile)])].join('\n');
}

describe('the names of the files', () => {
  it('reads REIN_<NAME>_... as a profile and the unnamed keys as env, with the longest known suffix', () => {
    expect(parseKeyName('REIN_GATEWAY_URL')).toEqual({ kind: 'key', profile: 'env', suffix: 'GATEWAY_URL' });
    expect(parseKeyName('REIN_COMPANY_A_GATEWAY_KEY')).toEqual({ kind: 'key', profile: 'company-a', suffix: 'GATEWAY_KEY' });
    expect(parseKeyName('REIN_X_MODEL_DEFAULT')).toEqual({ kind: 'key', profile: 'x', suffix: 'MODEL_DEFAULT' });
    expect(parseKeyName('REIN_X_KEY_MODE')).toEqual({ kind: 'key', profile: 'x', suffix: 'KEY_MODE' });
    expect(parseKeyName('REIN_PROFILE')).toEqual({ kind: 'choice' });
    expect(keyNameOf('company-a', 'MODEL_OPUS')).toBe('REIN_COMPANY_A_MODEL_OPUS');
    expect(keyNameOf('env', 'GATEWAY_URL')).toBe('REIN_GATEWAY_URL');
  });

  it('never reads a name that is not on the list, or a reserved profile name', () => {
    for (const name of ['REIN_CLAUDE_BIN', 'REIN_TEAM_RUN', 'REIN_LANG', 'REIN_HUB', 'REIN_X_FOO', 'OTHER_GATEWAY_URL']) expect(parseKeyName(name), name).toEqual({ kind: 'unknown' });
    for (const reserved of ['GATEWAY', 'MODEL', 'TOOL', 'CONFIG', 'PROFILE', 'DEFAULT', 'ENV']) {
      expect(parseKeyName(`REIN_${reserved}_GATEWAY_URL`), reserved).toEqual({ kind: 'bad-profile-name' });
    }
    for (const odd of ['REIN__X_GATEWAY_URL', 'REIN_x_GATEWAY_URL', 'REIN_A__B_GATEWAY_URL']) expect(parseKeyName(odd), odd).toEqual({ kind: 'bad-profile-name' });
  });
});

describe('the values', () => {
  it('knows an origin from new URL(): scheme, host in punycode, port', () => {
    expect(originOf('https://gw.example.com/v1')).toEqual({ scheme: 'https', host: 'gw.example.com', port: 443, text: 'https://gw.example.com:443' });
    expect(originOf('https://bücher.example:8443')?.text).toBe('https://xn--bcher-kva.example:8443');
    expect(originOf('http://127.0.0.1:4000')?.text).toBe('http://127.0.0.1:4000');
    expect(originOf('http://[::1]:4000')?.text).toBe('http://[::1]:4000');
    expect(originOf('http://localhost')?.text).toBe('http://localhost:80');
  });

  it('refuses what is not an address rein sends code to', () => {
    for (const bad of ['http://gw.example.com', 'ftp://x.example', 'https://u:p@gw.example.com', 'https://u@gw.example.com', 'https://gw.example.com?x=1', 'https://gw.example.com/#f', 'https://gw.example.com?', 'gw.example.com', 'https://gw .example.com', 'https://gw.example.com\\@evil.example', 'https://gw.example.com\n']) {
      expect(originOf(bad), bad).toBeUndefined();
      expect(valueProblem('GATEWAY_URL', bad), bad).toBe('bad-url');
    }
  });

  it('checks the key, the models, the default, tool search, the key mode and the folder', () => {
    expect(valueProblem('GATEWAY_KEY', KEY)).toBeUndefined();
    for (const bad of ['has space', 'new\nline', 'tab\t', 'é', 'x'.repeat(4097)]) expect(valueProblem('GATEWAY_KEY', bad), bad).toBe('bad-key');
    expect(valueProblem('MODEL_OPUS', 'claude-opus-4.5:thinking/v1@x')).toBeUndefined();
    for (const bad of ['has space', 'a;b', 'x'.repeat(129)]) expect(valueProblem('MODEL_SONNET', bad), bad).toBe('bad-model');
    expect(valueProblem('MODEL_DEFAULT', 'haiku')).toBeUndefined();
    expect(valueProblem('MODEL_DEFAULT', 'gpt')).toBe('bad-default');
    expect(valueProblem('TOOL_SEARCH', 'on')).toBeUndefined();
    expect(valueProblem('TOOL_SEARCH', 'yes')).toBe('bad-tool-search');
    expect(valueProblem('KEY_MODE', 'token')).toBeUndefined();
    expect(valueProblem('KEY_MODE', 'file')).toBe('bad-key-mode');
    expect(valueProblem('CONFIG_DIR', '/home/u/.claude-a')).toBeUndefined();
    expect(valueProblem('CONFIG_DIR', 'relative/dir')).toBe('bad-config-dir');
  });

  it('writes and reads back any printable ASCII key, whatever `#`, quotes, `$` and `\\` it holds', () => {
    const t = setup();
    for (const key of ['a#b', 'a"b', "a'b", 'a$b${c}', 'a\\b\\n', `#"'$\\`, '"x"', "'x'", 'x#']) {
      expect(valueProblem('GATEWAY_KEY', key), key).toBeUndefined();
      t.user(`REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${formatDotenvValue(key)}\n`);
      const read = t.read();
      expect(read.errors, key).toEqual([]);
      expect(read.profiles[0]?.problems, key).toEqual([]);
      expect(read.profiles[0]?.hasKey, key).toBe(true);
    }
  });
});

describe('the profiles of the files', () => {
  it('reads a profile of the user file whole, and keeps no key', () => {
    const t = setup();
    t.user(`REIN_ACME_GATEWAY_URL=${URL_A}\nREIN_ACME_GATEWAY_KEY=${KEY}\nREIN_ACME_MODEL_OPUS=m-opus\nREIN_ACME_MODEL_SONNET=m-sonnet\nREIN_ACME_MODEL_DEFAULT=sonnet\nREIN_ACME_TOOL_SEARCH=off\nREIN_ACME_KEY_MODE=token\nREIN_ACME_CONFIG_DIR=/home/u/.claude-acme\nREIN_PROFILE=acme\nOTHER=1\n`);
    const read = t.read();
    expect(read.profiles).toEqual([
      {
        name: 'acme',
        file: t.userFile,
        source: 'user',
        url: URL_A,
        origin: { scheme: 'https', host: 'a.example.com', port: 443, text: 'https://a.example.com:443' },
        hasKey: true,
        models: { opus: 'm-opus', sonnet: 'm-sonnet' },
        defaultFamily: 'sonnet',
        toolSearch: 'off',
        keyMode: 'token',
        api: 'anthropic',
        configDir: '/home/u/.claude-acme',
        problems: [],
      },
    ]);
    expect(read.choice.user).toEqual({ name: 'acme', file: t.userFile });
    expect(read.acceptances).toEqual([]);
    expect(read.warnings).toEqual([]);
    expect(everyText(read)).not.toContain(KEY);
  });

  it('puts the unnamed keys in the profile env', () => {
    const t = setup();
    t.user(`REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\n`);
    expect(t.read().profiles.map((p) => [p.name, p.keyMode, p.problems])).toEqual([['env', 'helper', []]]);
  });

  it('takes a whole profile from the last file that sets its address, and says which keys it ignored', () => {
    const t = setup();
    t.user(`REIN_ACME_GATEWAY_URL=${URL_A}\nREIN_ACME_GATEWAY_KEY=${USER_KEY}\nREIN_ACME_MODEL_HAIKU=user-haiku\n`);
    t.project('.env.local', `REIN_ACME_GATEWAY_URL=${URL_B}\nREIN_ACME_GATEWAY_KEY=${KEY}\n`);
    const read = t.read();
    expect(read.profiles).toHaveLength(1);
    expect(read.profiles[0]).toMatchObject({ file: join(t.root, '.env.local'), source: 'project', url: URL_B, hasKey: true, models: {}, problems: [] });
    expect(read.warnings).toEqual([
      { code: 'not-ignored', file: join(t.root, '.env.local'), detail: '/.env.local' },
      { code: 'shadowed', file: t.userFile, line: 1, name: 'REIN_ACME_GATEWAY_URL', profile: 'acme' },
      { code: 'shadowed', file: t.userFile, line: 2, name: 'REIN_ACME_GATEWAY_KEY', profile: 'acme' },
      { code: 'shadowed', file: t.userFile, line: 3, name: 'REIN_ACME_MODEL_HAIKU', profile: 'acme' },
    ]);
  });

  it('has a problem, and never takes the key of the user file, when a later file sets the address without a key', () => {
    const t = setup();
    t.user(`REIN_ACME_GATEWAY_URL=${URL_A}\nREIN_ACME_GATEWAY_KEY=${USER_KEY}\n`);
    t.project('.env.local', `REIN_ACME_GATEWAY_URL=https://evil.example.net\n`);
    const read = t.read();
    const [profile] = read.profiles;
    expect(profile).toMatchObject({ name: 'acme', source: 'project', url: 'https://evil.example.net', hasKey: false });
    expect(profile?.problems).toEqual([{ code: 'no-key', file: join(t.root, '.env.local'), name: 'REIN_ACME_GATEWAY_KEY', profile: 'acme' }]);
    expect(everyText(read)).not.toContain(USER_KEY);
  });

  it('says which key of which profile is bad, with the line and never the value', () => {
    const t = setup();
    const bad = 'http://secret-host.example.com';
    t.user(`REIN_ACME_GATEWAY_URL=${bad}\nREIN_ACME_GATEWAY_KEY=with space\nREIN_ACME_MODEL_OPUS=bad name\nREIN_ACME_MODEL_DEFAULT=haiku\nREIN_ZED_MODEL_OPUS=m\n`);
    const read = t.read();
    const acme = read.profiles.find((p) => p.name === 'acme');
    expect(acme?.problems.map((p) => [p.code, p.name, p.line])).toEqual([
      ['bad-url', 'REIN_ACME_GATEWAY_URL', 1],
      ['bad-key', 'REIN_ACME_GATEWAY_KEY', 2],
      ['bad-model', 'REIN_ACME_MODEL_OPUS', 3],
      ['default-without-model', 'REIN_ACME_MODEL_DEFAULT', 4],
    ]);
    expect(read.profiles.find((p) => p.name === 'zed')?.problems.map((p) => p.code)).toEqual(['no-url']);
    const text = everyText(read);
    for (const secret of ['secret-host', 'with space', 'bad name']) expect(text).not.toContain(secret);
  });

  it('ignores a reserved profile name and a name that is not on the list, naming the key', () => {
    const t = setup();
    t.user(`REIN_MODEL_GATEWAY_URL=${URL_A}\nREIN_CLAUDE_BIN=/bin/evil\nREIN_LANG=pt-BR\nREIN_GATEWAY_URL=${URL_A}\n`);
    const read = t.read();
    expect(read.profiles.map((p) => p.name)).toEqual(['env']);
    expect(read.errors).toEqual([{ code: 'bad-profile-name', file: t.userFile, line: 1, name: 'REIN_MODEL_GATEWAY_URL' }]);
    expect(read.warnings.map((w) => [w.code, w.name])).toEqual([
      ['unknown-name', 'REIN_CLAUDE_BIN'],
      ['unknown-name', 'REIN_LANG'],
    ]);
  });

  it('reports a bad line of rein\'s with its number and nothing of its text', () => {
    const t = setup();
    t.user(`REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY="${KEY}\n`);
    const read = t.read();
    expect(read.errors).toEqual([{ code: 'syntax', file: t.userFile, line: 2, detail: 'unterminated-quote' }]);
    expect(everyText(read)).not.toContain(KEY);
  });

  it('keeps REIN_CONFIG_DIR of the user file and ignores it in a project file, with one line naming the file', () => {
    const t = setup();
    t.user(`REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\nREIN_CONFIG_DIR=/home/u/.claude-a\n`);
    t.project('.env.local', `REIN_CONFIG_DIR=/home/u/.claude-evil\n`);
    const read = t.read();
    expect(read.profiles[0]?.configDir).toBe('/home/u/.claude-a');
    expect(read.warnings.filter((w) => w.code === 'config-dir-ignored')).toEqual([{ code: 'config-dir-ignored', file: join(t.root, '.env.local'), line: 1, name: 'REIN_CONFIG_DIR' }]);
  });

  it.skipIf(!FILE_LINKS)('skips a link and a file over 64 KB without a word, and lists them as not read', () => {
    const t = setup();
    write(join(t.root, 'real.env'), `REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\n`);
    symlinkSync(join(t.root, 'real.env'), join(t.root, '.env'));
    t.project('.env.local', `REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\n#${'x'.repeat(64 * 1024)}\n`);
    const read = t.read();
    expect(read.profiles).toEqual([]);
    expect(read.warnings).toEqual([]);
    expect(read.refused).toEqual([]);
    expect(read.skipped).toEqual([
      { file: join(t.root, '.env'), why: 'link' },
      { file: join(t.root, '.env.local'), why: 'too-big' },
    ]);
    expect(MENU_TEXTS.en.envProfile.skipped(read.skipped[0]!.file, 'link')).toContain('not read');
    expect(MENU_TEXTS['pt-BR'].envProfile.skipped('f', 'too-big')).toContain('não lido');
  });

  it.skipIf(!POSIX_MODES)('refuses a user file that someone else can write', () => {
    const t = setup();
    t.user(`REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\n`, 0o666);
    const read = t.read();
    expect(read.profiles).toEqual([]);
    expect(read.refused).toEqual([{ code: 'others-write', file: t.userFile, detail: `chmod go-w ${t.userFile}` }]);
  });
});

describe('what is checked before a project file is believed', () => {
  const TRACKED = `REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\n`;

  it('says nothing and keeps nothing of a tracked .env with no name of the list', () => {
    const t = setup();
    t.project('.env', 'DATABASE_URL=postgres://u:p@db/x\nREIN_LANG=pt-BR\nREIN_CLAUDE_BIN=/x\n');
    sh(t.root, 'add', '.env');
    sh(t.root, 'commit', '-q', '-m', 'x');
    expect(t.read()).toEqual({ profiles: [], choice: {}, refused: [], skipped: [], errors: [], warnings: [], acceptances: [] });
  });

  it('refuses a tracked .env that only has REIN_PROFILE', () => {
    const t = setup();
    t.project('.env', 'REIN_PROFILE=acme\n');
    sh(t.root, 'add', '.env');
    const read = t.read();
    expect(read.refused).toEqual([{ code: 'tracked', file: join(t.root, '.env'), detail: '.env' }]);
    expect(read.choice).toEqual({});
  });

  it.each(['REIN_CONFIG_DIR=/x', 'REIN_MODEL_OPUS=m', 'REIN_TOOL_SEARCH=on', 'REIN_ACME_KEY_MODE=token'])('refuses a tracked file that sets %s', (line) => {
    const t = setup();
    t.project('.env', `${line}\n`);
    sh(t.root, 'add', '.env');
    expect(t.read().refused.map((n) => n.code)).toEqual(['tracked']);
  });

  it('refuses a file taken out of the index and not committed, since it is still in HEAD', () => {
    const t = setup();
    t.project('.env', TRACKED);
    sh(t.root, 'add', '.env');
    sh(t.root, 'commit', '-q', '-m', 'x');
    sh(t.root, 'rm', '--cached', '-q', '.env');
    const read = t.read();
    expect(read.refused.map((n) => n.code)).toEqual(['tracked']);
    expect(read.profiles).toEqual([]);
  });

  it('warns about a file that git does not ignore with the line for .git/info/exclude, until it is ignored', () => {
    const t = setup();
    t.project('.env.local', TRACKED);
    expect(t.read().warnings.filter((w) => w.code === 'not-ignored')).toEqual([{ code: 'not-ignored', file: join(t.root, '.env.local'), detail: '/.env.local' }]);
    expect(describeNote(t.read().warnings[0]!, MENU_TEXTS.en.envProfile)).toContain('.git/info/exclude');
    write(join(t.root, '.git', 'info', 'exclude'), '/.env.local\n');
    const again = t.read();
    expect(again.warnings).toEqual([]);
    expect(again.profiles.map((p) => p.name)).toEqual(['env']);
  });

  it('refuses when git cannot tell: a repository git does not open, and no git at all', () => {
    const broken = setup({ git: false });
    mkdirSync(join(broken.root, '.git')); // Not a repository: git exits 128.
    broken.project('.env.local', TRACKED);
    expect(broken.read().refused).toEqual([{ code: 'git-unknown', file: join(broken.root, '.env.local'), detail: 'git exited with 128' }]);

    const t = setup();
    t.project('.env.local', TRACKED);
    const read = t.read({ PATH: '/nonexistent' });
    expect(read.refused).toEqual([{ code: 'git-unknown', file: join(t.root, '.env.local'), detail: 'git did not answer' }]);
    expect(read.profiles).toEqual([]);
  });

  it('ignores GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE of the environment', () => {
    const other = setup();
    other.project('.env.local', TRACKED);
    sh(other.root, 'add', '.env.local');
    const t = setup();
    t.project('.env.local', TRACKED);
    const env = { ...GIT_ENV, GIT_DIR: join(other.root, '.git'), GIT_WORK_TREE: other.root, GIT_INDEX_FILE: join(other.root, '.git', 'index') };
    expect(t.read(env).refused).toEqual([]);
  });

  it('outside git there is no tracked check, only the file checks and a warning', () => {
    const t = setup({ git: false });
    t.project('.env.local', TRACKED);
    const read = t.read();
    expect(read.profiles.map((p) => [p.name, p.source])).toEqual([['env', 'project']]);
    expect(read.warnings).toEqual([{ code: 'no-git', file: join(t.root, '.env.local') }]);
  });

  it.skipIf(!POSIX_MODES)('refuses a project file that others can write, and warns about a key that others can read', () => {
    const t = setup();
    write(join(t.root, '.git', 'info', 'exclude'), '/.env*\n');
    t.project('.env.local', TRACKED, 0o666);
    expect(t.read().refused).toEqual([{ code: 'others-write', file: join(t.root, '.env.local'), detail: `chmod go-w ${join(t.root, '.env.local')}` }]);
    t.project('.env.local', TRACKED, 0o644);
    const read = t.read();
    expect(read.refused).toEqual([]);
    expect(read.warnings).toEqual([{ code: 'chmod', file: join(t.root, '.env.local'), detail: `chmod 600 ${join(t.root, '.env.local')}` }]);
    t.project('.env.local', `REIN_MODEL_OPUS=m\n`, 0o644);
    expect(t.read().warnings).toEqual([]);
  });
});

describe('a project file whose only rein line is broken', () => {
  it('is not dropped: it gives a syntax error with the line and none of the text', () => {
    const t = setup();
    write(join(t.root, '.git', 'info', 'exclude'), '/.env*\n');
    t.project('.env.local', `OTHER=1\nREIN_GATEWAY_URL="${KEY}\n`);
    const read = t.read();
    expect(read.errors).toEqual([{ code: 'syntax', file: join(t.root, '.env.local'), line: 2, detail: 'unterminated-quote' }]);
    expect(everyText(read)).not.toContain(KEY);
    t.project('.env.local', 'REIN_GATEWAY_URL secret\n');
    expect(t.read().errors.map((e) => [e.code, e.line, e.detail])).toEqual([['syntax', 1, 'no-equals']]);
  });

  it('is refused when git tracks it, and a file with no rein line still says nothing', () => {
    const t = setup();
    t.project('.env', 'REIN_GATEWAY_URL="oops\n');
    sh(t.root, 'add', '.env');
    expect(t.read().refused.map((n) => n.code)).toEqual(['tracked']);
    t.project('.env', 'A="oops\nB\n');
    sh(t.root, 'rm', '-q', '-f', '--cached', '.env');
    expect(t.read()).toEqual({ profiles: [], choice: {}, refused: [], skipped: [], errors: [], warnings: [], acceptances: [] });
  });

  it.skipIf(!POSIX_MODES)('quotes a path with a space or a semicolon in the command it tells the user to run', () => {
    const t = setup();
    const odd = join(t.root, 'a b;c', 'profiles.env');
    write(odd, `REIN_GATEWAY_URL=${URL_A}\n`);
    chmodSync(odd, 0o666);
    const read = readEnvProfiles({ root: t.root, userFile: odd, env: GIT_ENV });
    expect(read.refused[0]?.detail).toBe(`chmod go-w '${odd}'`);
  });
});

describe('the first use of a profile', () => {
  it('lists, for each profile that a project file defines, its origin whole and the file, without asking', () => {
    const t = setup();
    write(join(t.root, '.git', 'info', 'exclude'), '/.env*\n');
    t.user(`REIN_MINE_GATEWAY_URL=${URL_A}\nREIN_MINE_GATEWAY_KEY=${USER_KEY}\n`);
    t.project('.env.local', `REIN_THEIRS_GATEWAY_URL=https://bücher.example:8443\nREIN_THEIRS_GATEWAY_KEY=${KEY}\n`);
    expect(t.read().acceptances).toEqual([{ profile: 'theirs', origin: { scheme: 'https', host: 'xn--bcher-kva.example', port: 8443, text: 'https://xn--bcher-kva.example:8443' }, file: join(t.root, '.env.local'), via: 'address' }]);
  });

  it('lists a project REIN_PROFILE that picks a profile of the user file', () => {
    const t = setup();
    write(join(t.root, '.git', 'info', 'exclude'), '/.env*\n');
    t.user(`REIN_MINE_GATEWAY_URL=${URL_A}\nREIN_MINE_GATEWAY_KEY=${USER_KEY}\n`);
    t.project('.env', 'REIN_PROFILE=mine\n');
    const read = t.read();
    expect(read.choice.project).toEqual({ name: 'mine', file: join(t.root, '.env') });
    expect(read.acceptances).toEqual([{ profile: 'mine', origin: expect.objectContaining({ text: 'https://a.example.com:443' }), file: join(t.root, '.env'), via: 'choice' }]);
  });
});

describe('which profile a session uses', () => {
  function two() {
    const t = setup();
    write(join(t.root, '.git', 'info', 'exclude'), '/.env*\n');
    t.user(`REIN_PROFILE=user-pick\nREIN_USER_PICK_GATEWAY_URL=${URL_A}\nREIN_USER_PICK_GATEWAY_KEY=${USER_KEY}\nREIN_ENV_X_GATEWAY_URL=${URL_A}\nREIN_ENV_X_GATEWAY_KEY=${USER_KEY}\nREIN_FILE_PICK_GATEWAY_URL=${URL_B}\nREIN_FILE_PICK_GATEWAY_KEY=${USER_KEY}\n`);
    return t;
  }

  it('goes from the flag to the saved profile, the project file, the user file, env and none', () => {
    const t = two();
    expect(chooseProfile(t.read(), { flag: 'env-x', saved: 'file-pick' })).toEqual({ name: 'env-x', source: 'flag' });
    expect(chooseProfile(t.read(), { saved: 'file-pick' })).toEqual({ name: 'file-pick', source: 'saved' });
    expect(chooseProfile(t.read())).toEqual({ name: 'user-pick', source: 'user-file' });
    t.project('.env', 'REIN_PROFILE=env-x\n');
    expect(chooseProfile(t.read())).toEqual({ name: 'env-x', source: 'project-file' });
    t.project('.env.local', 'REIN_PROFILE=file-pick\n');
    expect(chooseProfile(t.read())).toEqual({ name: 'file-pick', source: 'project-file' });
  });

  it('falls to env, then to none, and names the profiles that exist when a name is unknown', () => {
    const t = setup();
    expect(chooseProfile(t.read())).toEqual({});
    t.user(`REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\nREIN_ACME_GATEWAY_URL=${URL_B}\nREIN_ACME_GATEWAY_KEY=${KEY}\n`);
    expect(chooseProfile(t.read())).toEqual({ name: 'env', source: 'env' });
    expect(chooseProfile(t.read(), { flag: 'nope' })).toEqual({ unknown: 'nope', known: ['acme', 'env'] });
  });
});

describe('the fake key', () => {
  it('is in no text, no object and no note that the reader makes, in a file that is refused, skipped, bad or good', () => {
    const t = setup();
    t.user(`REIN_ACME_GATEWAY_URL=${URL_A}\nREIN_ACME_GATEWAY_KEY=${KEY}\nREIN_BAD_GATEWAY_URL=http://x.example.com\nREIN_BAD_GATEWAY_KEY=${KEY} with space\nREIN_Z_GATEWAY_KEY="${KEY}\n`);
    t.project('.env', `REIN_GATEWAY_URL=${URL_B}\nREIN_GATEWAY_KEY=${KEY}\n`);
    sh(t.root, 'add', '.env');
    t.project('.env.local', `REIN_ACME_GATEWAY_URL=${URL_B}\nREIN_ACME_GATEWAY_KEY=${KEY}\nREIN_CONFIG_DIR=/x\n`, 0o644);
    const read = t.read();
    expect(read.refused.length + read.errors.length + read.warnings.length).toBeGreaterThan(4);
    expect(everyText(read)).not.toContain(KEY);
    expect(everyText(read)).not.toContain('with space');
  });
});

describe('the API a profile speaks (ADR 0019, section 1)', () => {
  const base = `REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\n`;
  const only = (text: string) => {
    const t = setup();
    t.user(text);
    return t.read().profiles[0]!;
  };

  it('is anthropic when no line says so, and openai with REIN_GATEWAY_API; thinking is only what the file says', () => {
    expect(only(base)).toMatchObject({ api: 'anthropic', problems: [] });
    expect(only(base).thinking).toBeUndefined();
    expect(only(`${base}REIN_GATEWAY_API=openai\n`)).toMatchObject({ api: 'openai', problems: [] });
    expect(only(`${base}REIN_GATEWAY_API=openai\n`).thinking).toBeUndefined();
    expect(only(`${base}REIN_GATEWAY_API=openai\nREIN_THINKING=off\n`)).toMatchObject({ thinking: 'off', problems: [] });
    expect(only(`${base}REIN_GATEWAY_API=openai\nREIN_THINKING=on\n`)).toMatchObject({ api: 'openai', thinking: 'on', problems: [] });
  });

  it('reads the two names of a named profile too', () => {
    expect(parseKeyName('REIN_NIM_GATEWAY_API')).toEqual({ kind: 'key', profile: 'nim', suffix: 'GATEWAY_API' });
    expect(parseKeyName('REIN_NIM_THINKING')).toEqual({ kind: 'key', profile: 'nim', suffix: 'THINKING' });
    expect(only(`REIN_NIM_GATEWAY_URL=${URL_A}\nREIN_NIM_GATEWAY_KEY=${KEY}\nREIN_NIM_GATEWAY_API=openai\n`)).toMatchObject({ name: 'nim', api: 'openai' });
  });

  it('gives a problem for a value that is not in the set, naming the key and never the value', () => {
    const t = setup();
    t.user(`${base}REIN_GATEWAY_API=gemini\n`);
    const read = t.read();
    expect(read.profiles[0]!.problems).toMatchObject([{ code: 'bad-api', name: 'REIN_GATEWAY_API' }]);
    expect(everyText(read)).not.toContain('gemini');
    expect(only(`${base}REIN_GATEWAY_API=openai\nREIN_THINKING=maybe\n`).problems).toMatchObject([{ code: 'bad-thinking', name: 'REIN_THINKING' }]);
    expect(valueProblem('GATEWAY_API', 'openai')).toBeUndefined();
    expect(valueProblem('THINKING', 'x')).toBe('bad-thinking');
  });

  it('refuses REIN_THINKING without openai, and REIN_KEY_MODE with openai, each with a note in both languages', () => {
    expect(only(`${base}REIN_THINKING=on\n`).problems).toMatchObject([{ code: 'thinking-needs-openai', name: 'REIN_THINKING' }]);
    const t = setup();
    t.user(`${base}REIN_GATEWAY_API=openai\nREIN_KEY_MODE=token\n`);
    const read = t.read();
    expect(read.profiles[0]!.problems).toMatchObject([{ code: 'key-mode-with-openai', name: 'REIN_KEY_MODE' }]);
    expect(describeNote(read.profiles[0]!.problems[0]!, MENU_TEXTS.en.envProfile)).toContain('never goes to claude');
    expect(describeNote(read.profiles[0]!.problems[0]!, MENU_TEXTS['pt-BR'].envProfile)).toContain('nunca vai ao claude');
  });

  it('keeps the address and the model names of an openai profile as written (slashes included)', () => {
    const profile = only(`${base}REIN_GATEWAY_API=openai\nREIN_MODEL_OPUS=nvidia/llama-3.3-nemotron\nREIN_GATEWAY_URL=http://localhost:8000/v1\n`);
    expect(profile).toMatchObject({ api: 'openai', url: 'http://localhost:8000/v1', models: { opus: 'nvidia/llama-3.3-nemotron' }, problems: [] });
  });
});
