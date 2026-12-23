import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isAccountVar } from '../../src/connection.js';
import { emptyForwarded, FORWARDED_ENV, forwardedEnv } from '../../src/team/session-args.js';
import { TmuxHost } from '../../src/team/tmux-host.js';
import { hasTmux, tmuxEnv } from '../../src/team/tmux.js';
import { TMUX } from '../fakes/machine.js';
import { tmpDir } from '../fakes/tmp.js';

const KEY = 'sk-fake-key-1234';

// --print-cmd shows the forwarded variables with their values, so none may hold a credential, and none is an
// account variable: a member reads the folder its team recorded (ADR 0012, section 10).
describe('forwardedEnv', () => {
  it('passes the value of no credential on to a member, in any variable', () => {
    const secrets = { ANTHROPIC_API_KEY: `${KEY}1`, CLAUDE_CODE_OAUTH_TOKEN: `${KEY}2`, ANTHROPIC_AUTH_TOKEN: `${KEY}3`, ANTHROPIC_CUSTOM_HEADERS: `x: ${KEY}4`, AWS_SECRET_ACCESS_KEY: 'x', NPM_TOKEN: 'x', GITHUB_TOKEN: 'x' };
    const out = forwardedEnv(secrets);
    expect(JSON.stringify(out)).not.toContain(KEY);
    expect(Object.values(out).filter((value) => value === 'x')).toEqual([]);
    expect(FORWARDED_ENV.filter((name) => /KEY|TOKEN|SECRET|PASSWORD/i.test(name))).toEqual([]);
  });

  it('names no account variable and no Claude Code folder, whatever the terminal has', () => {
    expect(FORWARDED_ENV.filter(isAccountVar)).toEqual([]);
    expect(FORWARDED_ENV).not.toContain('CLAUDE_CONFIG_DIR');
    const out = forwardedEnv({ ANTHROPIC_BASE_URL: 'https://shell.example.com', CLAUDE_CONFIG_DIR: '/somewhere', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_MODEL: 'x' });
    expect(Object.keys(out)).toEqual([...FORWARDED_ENV]);
  });

  it('passes every listed variable, empty when it is unset or empty, and no other', () => {
    const out = forwardedEnv({ REIN_LANG: 'en', PATH: '/bin', HOME: '/home/x', XDG_CONFIG_HOME: '' });
    expect(Object.keys(out)).toEqual([...FORWARDED_ENV]);
    expect(Object.fromEntries(Object.entries(out).filter(([, value]) => value))).toEqual({ REIN_LANG: 'en', PATH: '/bin' });
  });

  it('names the empty ones for the member to remove', () => {
    expect(Object.keys(emptyForwarded({ REIN_LANG: 'en', PATH: '/bin', XDG_CONFIG_HOME: '' }))).toEqual(FORWARDED_ENV.filter((name) => name !== 'REIN_LANG' && name !== 'PATH'));
  });
});

/** An isolated tmux server directory; its socket path, to end it by. Never the server the tests may run in. */
function isolated(): { dir: string; socket: string } {
  const dir = tmpDir('rein-tmux-env-');
  const socket = join(dir, `tmux-${process.getuid!()}`, 'default');
  mkdirSync(join(socket, '..'), { mode: 0o700 });
  process.env.TMUX_TMPDIR = dir;
  delete process.env.TMUX;
  return { dir, socket };
}

/** The value the isolated server holds for `name`; undefined when it holds none. */
function held(name: string): string | undefined {
  const out = spawnSync('tmux', ['show-environment', '-g', name], { encoding: 'utf8' });
  return out.status === 0 ? out.stdout.trim() : undefined;
}

// ADR 0012, section 10: a server that rein starts holds no key, no address and no mark of a session, wherever the
// terminal that runs rein got them. Every key here is fake, and the server is one of the test's own.
describe.skipIf(!TMUX || !hasTmux())('the tmux server rein opens', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('holds no account variable and no mark of a session, from inside a session or not', () => {
    const { socket } = isolated();
    process.env.CLAUDECODE = '1';
    process.env.ANTHROPIC_BASE_URL = 'https://gateway.example.com';
    process.env.ANTHROPIC_API_KEY = 'sk-fake-terminal';
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'oauth-fake';
    process.env.CLAUDE_CODE_USE_BEDROCK = '1';
    process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = '/elsewhere';
    process.env.REIN_PROBE = 'kept';
    try {
      new TmuxHost().start('rein-opened', { cwd: tmpDir('rein-tmux-cwd-'), argv: ['sleep', '30'], env: {} });
      for (const name of ['CLAUDECODE', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_SECURESTORAGE_CONFIG_DIR']) {
        expect(held(name), name).toBeUndefined();
      }
      // The rest of the terminal's environment is still the server's.
      expect(held('REIN_PROBE')).toBe('REIN_PROBE=kept');
    } finally {
      spawnSync('tmux', ['-S', socket, 'kill-server']);
    }
  });

  it('is not given an account variable by a command rein runs against a server that was already open', () => {
    const { dir, socket } = isolated();
    try {
      execFileSync('tmux', ['new-session', '-d', '-s', 'opener', 'sleep', '30'], { env: { ...process.env, ANTHROPIC_API_KEY: 'sk-fake-server' } });
      process.env.ANTHROPIC_API_KEY = 'sk-fake-terminal';
      new TmuxHost().start('rein-later', { cwd: dir, argv: ['sleep', '30'], env: { REIN_LANG: 'en' } });
      // What the other server holds stays there: rein neither reads it nor adds to it.
      expect(held('ANTHROPIC_API_KEY')).toBe('ANTHROPIC_API_KEY=sk-fake-server');
    } finally {
      spawnSync('tmux', ['-S', socket, 'kill-server']);
    }
  });
});

describe('tmuxEnv', () => {
  it('leaves out the mark of a session and every account variable, in a session or not, and keeps the rest', () => {
    const account = { ANTHROPIC_BASE_URL: 'https://gateway.example.com', ANTHROPIC_API_KEY: KEY, ANTHROPIC_MODEL: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-fake', CLAUDE_CODE_USE_VERTEX: '1', CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR: '3', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/x' };
    expect(tmuxEnv({ CLAUDECODE: '1', ...account, PATH: '/bin', CLAUDE_CONFIG_DIR: '/c' })).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/c' });
    expect(tmuxEnv({ ...account, PATH: '/bin' })).toEqual({ PATH: '/bin' });
    expect(tmuxEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin' });
  });
});
