import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyForwarded, FORWARDED_ENV, forwardedEnv } from '../../src/team/session-args.js';
import { TmuxHost } from '../../src/team/tmux-host.js';
import { hasTmux } from '../../src/team/tmux.js';
import { tmpDir } from '../fakes/tmp.js';

// --print-cmd shows the forwarded variables with their values, so none may hold a credential.
describe('forwardedEnv', () => {
  it('passes no credential on to a member', () => {
    const secrets = { ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x', AWS_SECRET_ACCESS_KEY: 'x', NPM_TOKEN: 'x', GITHUB_TOKEN: 'x' };
    expect(Object.values(forwardedEnv(secrets)).every((value) => value === '')).toBe(true);
    expect(FORWARDED_ENV.filter((name) => /KEY|TOKEN|SECRET|PASSWORD/i.test(name))).toEqual([]);
  });

  it('passes every listed variable, empty when it is unset or empty, and no other', () => {
    const out = forwardedEnv({ REIN_LANG: 'en', PATH: '/bin', HOME: '/home/x', XDG_CONFIG_HOME: '' });
    expect(Object.keys(out)).toEqual(FORWARDED_ENV);
    expect(Object.fromEntries(Object.entries(out).filter(([, value]) => value))).toEqual({ REIN_LANG: 'en', PATH: '/bin' });
  });

  it('names the empty ones for the member to remove', () => {
    expect(Object.keys(emptyForwarded({ REIN_LANG: 'en', PATH: '/bin', XDG_CONFIG_HOME: '' }))).toEqual(
      FORWARDED_ENV.filter((name) => name !== 'REIN_LANG' && name !== 'PATH'),
    );
  });
});

// The tmux server keeps the environment of whoever opened it, and a session it starts gets that
// environment unless told otherwise. A team started from a terminal without CLAUDE_CONFIG_DIR once
// put its members in the account of the server's.
describe('forwardedEnv with a real tmux server', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it.skipIf(!hasTmux())('keeps the server\'s CLAUDE_CONFIG_DIR out of a member started without one', () => {
    const dir = tmpDir('rein-tmux-env-');
    const socket = join(dir, `tmux-${process.getuid!()}`, 'default');
    mkdirSync(join(socket, '..'), { mode: 0o700 });
    // A server of its own, never the one the tests may run in.
    process.env.TMUX_TMPDIR = dir;
    delete process.env.TMUX;
    const out = join(dir, 'seen.json');
    const dump = `require('node:fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify({ dir: process.env.CLAUDE_CONFIG_DIR ?? null }))`;
    try {
      // The server starts holding the other account's folder: it is in the environment of the process that opens it.
      execFileSync('tmux', ['new-session', '-d', '-s', 'opener', 'sleep', '30'], { env: { ...process.env, CLAUDE_CONFIG_DIR: '/other/account' } });
      new TmuxHost().start('rein-env', { cwd: dir, argv: [process.execPath, '-e', dump], env: forwardedEnv({}) });
      const until = Date.now() + 5000;
      while (!readSeen(out) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      // Empty, not the server's /other/account: `rein team member` removes it before it starts claude.
      expect(readSeen(out)).toEqual({ dir: '' });
    } finally {
      // By socket path: never the server the tests run in.
      spawnSync('tmux', ['-S', socket, 'kill-server']);
    }
  });
});

function readSeen(file: string): { dir: string | null } | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}
