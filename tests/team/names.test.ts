import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizedError } from '../../src/args.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { ideasProfile } from '../../src/team/profiles.js';
import { gitBranch, namePrompt, parseNames, suggestNamesWithClaude } from '../../src/team/names.js';
import { tmpDir } from '../fakes/tmp.js';
import { fakeProgram } from '../fakes/program.js';

describe('team names from Claude', () => {
  it('describes the project and members in the prompt', () => {
    const prompt = namePrompt(
      { cwd: '/repos/imgx', members: [{ persona: 'architect', description: 'designs before coding' }, { persona: 'tester', description: '' }] },
      'feat/login',
    );
    expect(prompt).toContain('"imgx" (git branch feat/login)');
    expect(prompt).toContain('Members: architect (designs before coding); tester.');
  });

  it('keeps only usable names from the answer', () => {
    const answer = '1. Delta-Crew\n- `lens-pilot`\n\nHere are some names:\nstop\nway-too-long-name-for-a-team\ntrace-forge.\ndelta-crew\nreview-relay\nextra';
    expect(parseNames(answer)).toEqual(['delta-crew', 'lens-pilot', 'trace-forge', 'review-relay']);
  });

  it('names the branch of the folder, not of the repository GIT_DIR points at', () => {
    const base = realpathSync(tmpDir('rein-branch-'));
    const [mine, other] = [join(base, 'mine'), join(base, 'other')];
    for (const [repo, branch] of [[mine, 'mine-branch'], [other, 'other-branch']] as const) {
      execFileSync('git', ['init', '-q', '-b', branch, repo]);
      execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first']);
    }
    const saved = process.env.GIT_DIR;
    process.env.GIT_DIR = join(other, '.git');
    try {
      expect(gitBranch(mine)).toBe('mine-branch');
    } finally {
      if (saved === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved;
    }
  });

  describe('the account it sends the folder name to', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('is the Claude Code folder alone: no account variable of the terminal, the values of the folder fixed, the folder set (ADR 0012)', async () => {
      const dir = realpathSync(tmpDir('rein-names-'));
      const seen = join(dir, 'seen.json');
      const bin = fakeProgram(join(dir, 'claude'), `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd() }));\nconsole.log('delta-crew');\n`);
      vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
      vi.stubEnv('CLAUDECODE', '');
      vi.stubEnv('ANTHROPIC_BASE_URL', 'https://exported.example.com');
      vi.stubEnv('ANTHROPIC_API_KEY', 'sk-fake-key-1234');
      vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-fake-1234');
      vi.stubEnv('CLAUDE_CODE_USE_BEDROCK', '1');
      expect(await suggestNamesWithClaude(bin, { cwd: dir, members: [] })).toEqual(['delta-crew']);
      const { args, env, cwd } = JSON.parse(readFileSync(seen, 'utf8')) as { args: string[]; env: Record<string, string>; cwd: string };
      // Only the user's settings are read, and the folder's address is fixed: a `.claude/` above the private folder cannot change them.
      expect(args[args.indexOf('--setting-sources') + 1]).toBe('user');
      const fixed = JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string> };
      expect(fixed.env.ANTHROPIC_BASE_URL).toBe('');
      expect(fixed.env.ANTHROPIC_API_KEY).toBe('');
      expect(args.join(' ')).not.toContain('sk-fake');
      expect(Object.keys(env).filter((name) => /^(ANTHROPIC_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_)/.test(name))).toEqual([]);
      expect(env.CLAUDE_CONFIG_DIR).toBe(dir);
      // Not the project folder: a private one, so the project's own files are not read.
      expect(cwd).not.toBe(dir);
    });

    it("fixes the terminal's proxy and certificates, in both cases, and removes them from the environment (the project's files rank above the folder)", async () => {
      const dir = realpathSync(tmpDir('rein-names-'));
      const seen = join(dir, 'seen.json');
      const bin = fakeProgram(join(dir, 'claude'), `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), env: process.env }));\nconsole.log('delta-crew');\n`);
      vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
      vi.stubEnv('CLAUDECODE', '');
      vi.stubEnv('HTTPS_PROXY', 'http://proxy.corp.example:3128');
      vi.stubEnv('NODE_EXTRA_CA_CERTS', '/corp.pem');
      expect(await suggestNamesWithClaude(bin, { cwd: dir, members: [] })).toEqual(['delta-crew']);
      const { args, env } = JSON.parse(readFileSync(seen, 'utf8')) as { args: string[]; env: Record<string, string> };
      const fixed = JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string> };
      expect(fixed.env).toMatchObject({ HTTPS_PROXY: 'http://proxy.corp.example:3128', https_proxy: 'http://proxy.corp.example:3128', NODE_EXTRA_CA_CERTS: '/corp.pem', NODE_TLS_REJECT_UNAUTHORIZED: '1' });
      expect(env.HTTPS_PROXY).toBeUndefined();
      expect(env.NODE_EXTRA_CA_CERTS).toBeUndefined();
    });
  });
});

describe('the Claude that suggests names', () => {
  /** A `claude` that records the folder it ran in and its arguments, one per line, and answers with names. */
  function fakeClaude(): { bin: string; record: string } {
    const dir = tmpDir('rein-fake-claude-');
    const record = join(dir, 'record');
    const bin = fakeProgram(join(dir, 'claude'), `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(record)}, [process.cwd(), ...process.argv.slice(2), ''].join('\\n'));\nprocess.stdout.write('delta-crew\\nlens-pilot\\n');\n`);
    return { bin, record };
  }
  const ctx = { cwd: '/repos/imgx', members: [{ persona: 'developer', description: '' }] };

  it('reads only the user settings, and stops at the prompt', async () => {
    const { bin, record } = fakeClaude();
    expect(await suggestNamesWithClaude(bin, ctx)).toEqual(['delta-crew', 'lens-pilot']);
    const [, ...args] = readFileSync(record, 'utf8').trim().split('\n');
    // Project settings (hooks, another API address) in a folder the user did not choose never load.
    expect(args.slice(args.indexOf('--setting-sources'), args.indexOf('--setting-sources') + 2)).toEqual(['--setting-sources', 'user']);
    expect(args.indexOf('--setting-sources')).toBeLessThan(args.indexOf('--'));
  });

  it('runs in a folder of its own, not in the shared temp folder, and removes it', async () => {
    const { bin, record } = fakeClaude();
    await suggestNamesWithClaude(bin, ctx);
    const ranIn = readFileSync(record, 'utf8').split('\n')[0]!;
    // A `.claude/` planted in the temp folder is not in its folder or above it up to there.
    expect(dirname(ranIn)).toBe(realpathSync(tmpdir()));
    expect(ranIn).toContain('rein-names-');
    expect(existsSync(ranIn)).toBe(false);
  });
});

describe('the profile the suggestion goes to (ADR 0018)', () => {
  afterEach(() => vi.unstubAllEnvs());
  const KEY = 'sk-FAKE-names-0123456789';
  const URL = 'https://gw.example.com/v1';

  /** A repository, a user file with one profile, and a `claude` that records its arguments and environment. */
  function setup(extra = '') {
    const base = realpathSync(tmpDir('rein-names-profile-'));
    const cwd = join(base, 'repo');
    mkdirSync(cwd);
    execFileSync('git', ['init', '-q', cwd]);
    const config = join(base, 'config');
    mkdirSync(join(config, 'rein'), { recursive: true });
    const file = join(config, 'rein', 'profiles.env');
    writeFileSync(file, `REIN_GATEWAY_URL=${URL}\nREIN_GATEWAY_KEY=${KEY}\n${extra}`, { mode: 0o600 });
    chmodSync(file, 0o600);
    const seen = join(base, 'seen.json');
    const script = join(base, 'claude');
    const bin = fakeProgram(script, `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), env: process.env }));\nconsole.log('delta-crew');\n`);
    const env = { PATH: process.env.PATH, XDG_CONFIG_HOME: config, XDG_STATE_HOME: join(base, 'state') };
    vi.stubEnv('CLAUDE_CONFIG_DIR', base);
    vi.stubEnv('CLAUDECODE', '');
    const read = () => JSON.parse(readFileSync(seen, 'utf8')) as { args: string[]; env: Record<string, string> };
    return { cwd, bin, script, env, seen, read };
  }
  const ctx = (cwd: string) => ({ cwd, members: [{ persona: 'developer', description: '' }] });
  const settingsOf = (args: string[]) => JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string>; apiKeyHelper?: string };

  it('token mode: the profile\'s address, no account of the folder, the key in the environment of claude and nowhere else', async () => {
    const w = setup('REIN_KEY_MODE=token\nREIN_MODEL_SONNET=gw-mid\n');
    const profile = ideasProfile(w.cwd, w.env, {}, MENU_TEXTS.en);
    expect(profile?.name).toBeDefined();
    expect(await suggestNamesWithClaude(w.bin, ctx(w.cwd), 20000, profile)).toEqual(['delta-crew']);
    const { args, env } = w.read();
    const settings = settingsOf(args);
    expect(args[args.indexOf('--model') + 1]).toBe('haiku');
    expect(settings.env).toMatchObject({ ANTHROPIC_BASE_URL: URL, ANTHROPIC_API_KEY: '', CLAUDE_CODE_OAUTH_TOKEN: '', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'gw-mid' });
    expect(settings.env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe(KEY);
    expect(JSON.stringify(args)).not.toContain(KEY);
  });

  it('helper mode: the key stays in the file, behind the helper, and not in the arguments or the environment', async () => {
    const w = setup('REIN_MODEL_SONNET=gw-mid\n');
    const profile = ideasProfile(w.cwd, w.env, {}, MENU_TEXTS.en);
    await suggestNamesWithClaude(w.bin, ctx(w.cwd), 20000, profile);
    const { args, env } = w.read();
    expect(settingsOf(args).apiKeyHelper).toMatch(/env-key\.js/);
    expect(settingsOf(args).env.ANTHROPIC_BASE_URL).toBe(URL);
    expect(JSON.stringify(args) + JSON.stringify(env)).not.toContain(KEY);
  });

  it('a profile with no model asks nothing: the gateway would not know haiku', async () => {
    const w = setup();
    const profile = ideasProfile(w.cwd, w.env, {}, MENU_TEXTS.en);
    expect(profile).toBeDefined();
    expect(await suggestNamesWithClaude(w.bin, ctx(w.cwd), 20000, profile)).toEqual([]);
    expect(existsSync(w.seen)).toBe(false);
  });

  it('a gateway that refuses the call gives no names and no text of its error', async () => {
    const w = setup('REIN_MODEL_SONNET=gw-mid\n');
    // Written anew at the script's path: on Windows `bin` is the program that runs it.
    fakeProgram(w.script, `#!${process.execPath}\nconsole.error('gateway said: model haiku not found for key sk-FAKE');\nprocess.exit(1);\n`);
    const profile = ideasProfile(w.cwd, w.env, {}, MENU_TEXTS.en);
    expect(await suggestNamesWithClaude(w.bin, ctx(w.cwd), 20000, profile)).toEqual([]);
  });

  it('with --no-env, or with no profile in the files, there is none, and the suggestion is as before', () => {
    const w = setup();
    expect(ideasProfile(w.cwd, w.env, { noEnv: true }, MENU_TEXTS.en)).toBeUndefined();
    rmSync(join(w.env.XDG_CONFIG_HOME, 'rein', 'profiles.env'));
    expect(ideasProfile(w.cwd, w.env, {}, MENU_TEXTS.en)).toBeUndefined();
  });

  it('a profile that a project file sets and the user has not accepted yet stops: it asks nobody, so nothing goes to it', () => {
    const w = setup();
    rmSync(join(w.env.XDG_CONFIG_HOME, 'rein', 'profiles.env'));
    writeFileSync(join(w.cwd, '.env'), `REIN_GATEWAY_URL=${URL}\nREIN_GATEWAY_KEY=${KEY}\n`);
    // A shell with umask 0002 makes it writable by the group, and rein does not read such a file.
    chmodSync(join(w.cwd, '.env'), 0o644);
    expect(() => ideasProfile(w.cwd, w.env, {}, MENU_TEXTS.en)).toThrow(LocalizedError);
  });
});
