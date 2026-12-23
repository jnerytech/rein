import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionHost } from '../../src/team/host.js';
import { FakeHost } from '../fakes/fake-host.js';
import { tmpDir } from '../fakes/tmp.js';
import { TMUX } from '../fakes/machine.js';

// Pass-through spies on the process calls, so a test can see (or replace) what tmux gets.
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, execFileSync: vi.fn(actual.execFileSync), spawnSync: vi.fn(actual.spawnSync) };
});

const { execFileSync, spawn: spawnProcess, spawnSync } = await import('node:child_process');
const { UsageError } = await import('../../src/args.js');
const { hostFor } = await import('../../src/team/host.js');
const { existsError } = await import('../../src/team/plan.js');
const { TmuxHost } = await import('../../src/team/tmux-host.js');
const { hasTmux } = await import('../../src/team/tmux.js');

const exec = vi.mocked(execFileSync);
const spawn = vi.mocked(spawnSync);
const spec = { cwd: '/repos/imgx', argv: ['claude', '--name', 'a b'], env: { REIN_RUN: 'imgx-team-01', EMPTY: '' } };

describe('TmuxHost', () => {
  afterEach(() => {
    // Back to the real calls (the implementation given to vi.fn).
    exec.mockReset();
    spawn.mockReset();
  });

  it('describeStart is exactly the commands start runs', () => {
    exec.mockImplementation(() => '');
    expect(new TmuxHost().start('rein-x', spec)).toBe('started');
    const ran = exec.mock.calls.map(([file, args]) => [file, ...(args as string[])]);
    expect(ran).toEqual(new TmuxHost().describeStart('rein-x', spec));
    expect(ran).toEqual([
      ['tmux', 'new-session', '-d', '-s', 'rein-x', '-c', '/repos/imgx', '-x', '200', '-y', '50',
        '-e', 'REIN_RUN=imgx-team-01', '-e', 'EMPTY=', '--', 'claude', '--name', 'a b'],
      ['tmux', 'set-option', '-t', '=rein-x:', 'remain-on-exit', 'on'],
    ]);
  });

  it('start answers exists on a duplicate session', () => {
    exec.mockImplementationOnce(() => {
      throw Object.assign(new Error('failed'), { stderr: 'duplicate session: rein-x' });
    });
    expect(new TmuxHost().start('rein-x', spec)).toBe('exists');
  });

  it('start tries once more, and only once, when the tmux server exits under it', () => {
    const exiting = () => {
      throw Object.assign(new Error('failed'), { stderr: 'server exited unexpectedly\n' });
    };
    exec.mockImplementation(() => '').mockImplementationOnce(exiting);
    expect(new TmuxHost().start('rein-x', spec)).toBe('started');
    expect(exec.mock.calls.map(([, args]) => (args as string[])[0])).toEqual(['new-session', 'new-session', 'set-option']);
    exec.mockClear().mockImplementation(exiting);
    expect(() => new TmuxHost().start('rein-x', spec)).toThrow('failed');
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it('probe: absent, running or exited from has-session and pane_dead', () => {
    const host = new TmuxHost();
    const has = (status: number) => spawn.mockImplementationOnce(() => ({ status }) as ReturnType<typeof spawnSync>);
    has(1);
    expect(host.probe('rein-x')).toBe('absent');
    has(0);
    exec.mockImplementationOnce(() => '0\n');
    expect(host.probe('rein-x')).toBe('running');
    has(0);
    exec.mockImplementationOnce(() => '1\n');
    expect(host.probe('rein-x')).toBe('exited');
    has(0);
    exec.mockImplementationOnce(() => {
      throw new Error('gone');
    });
    expect(host.probe('rein-x')).toBe('exited');
  });

  it('gives the attach hint and is the host for tmux', () => {
    expect(new TmuxHost().attachHint('rein-x')).toBe('tmux attach -t rein-x');
    expect(hostFor('tmux')).toBeInstanceOf(TmuxHost);
    expect(() => hostFor('termix')).toThrow(UsageError);
  });

  it('stopIfExited is one tmux command: kill-session only while the pane is dead', () => {
    spawn.mockImplementation(() => ({ status: 1 }) as never);
    expect(new TmuxHost().stopIfExited('rein-x')).toBe(false);
    expect(spawn.mock.calls[0]!.slice(0, 2)).toEqual([
      'tmux',
      ['if-shell', '-F', '-t', '=rein-x:', '#{pane_dead}', 'kill-session -t "=rein-x"', 'run-shell "exit 1"'],
    ]);
  });

  it('says how to close a session that is in the way', () => {
    expect(existsError(new TmuxHost(), 'rein-x', 'team x was not started').message).toBe(
      'A tmux session named rein-x already exists, so team x was not started. Close it (tmux kill-session -t =rein-x) and run the command again.',
    );
  });
});

/**
 * Stands in for a tmux server on its way out: it drops the first connection on tmux's socket, as a
 * server that exits before accepting it does. A process of its own, since tmux runs synchronously here.
 */
const EXITING_SERVER = `const s = require('node:net').createServer((c) => { s.close(); c.destroy(); });
s.listen(process.argv[1], () => console.log('ready'));`;

describe('TmuxHost with a real tmux server that is exiting', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it.skipIf(!TMUX || !hasTmux())('start gets past it', async () => {
    const dir = tmpDir('rein-tmux-');
    const socket = join(dir, `tmux-${process.getuid!()}`, 'default');
    mkdirSync(join(socket, '..'), { mode: 0o700 });
    // A socket of its own, also when the tests run inside tmux.
    process.env.TMUX_TMPDIR = dir;
    delete process.env.TMUX;
    const exiting = spawnProcess(process.execPath, ['-e', EXITING_SERVER, socket], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await once(exiting.stdout!, 'data');
      const host = new TmuxHost();
      expect(host.start('rein-x', { cwd: tmpdir(), argv: ['sleep', '30'], env: {} })).toBe('started');
      expect(host.probe('rein-x')).toBe('running');
    } finally {
      // By socket path: never the server the tests run in.
      spawnSync('tmux', ['-S', socket, 'kill-server']);
      exiting.kill();
    }
  });
});

/** Waits (up to 5 s) until the session's command has ended. */
function waitExited(host: SessionHost, id: string): void {
  const until = Date.now() + 5000;
  while (host.probe(id) !== 'exited' && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
}

/**
 * The contract every SessionHost keeps (ADR 0002): one session per id; and `stopIfExited` ends only
 * a session whose command has exited, never one running under the same id. `end` makes a started
 * session's command end: tmux runs a short one, the fake is told.
 */
function hostContract(name: string, make: () => SessionHost, skip = false, end?: (host: SessionHost, id: string) => void) {
  it.skipIf(skip)(`${name}: stopIfExited ends an exited session only, never a running one of the same id`, () => {
    const host = make();
    // A quote and a space: the id reaches the command tmux parses itself. (tmux mangles '$' in names.)
    const id = `rein-test "a b-${process.pid}-${Date.now()}`;
    try {
      expect(host.stopIfExited!(id)).toBe(false);
      host.start(id, { cwd: tmpdir(), argv: ['sleep', '30'], env: {} });
      expect(host.stopIfExited!(id)).toBe(false);
      expect(host.probe(id)).toBe('running');
      host.stop(id);
      host.start(id, { cwd: tmpdir(), argv: end ? ['sleep', '30'] : ['sleep', '0.3'], env: {} });
      end?.(host, id);
      waitExited(host, id);
      expect(host.probe(id)).toBe('exited');
      expect(host.stopIfExited!(id)).toBe(true);
      expect(host.probe(id)).toBe('absent');
    } finally {
      host.stop(id);
    }
  });

  it.skipIf(skip)(`${name}: a second start of the same id answers exists`, () => {
    const host = make();
    const id = `rein-test-${process.pid}-${Date.now()}`;
    const run = { cwd: tmpdir(), argv: ['sleep', '30'], env: {} };
    try {
      expect(host.probe(id)).toBe('absent');
      expect(host.start(id, run)).toBe('started');
      expect(host.start(id, run)).toBe('exists');
      expect(host.probe(id)).toBe('running');
      expect(host.stop(id)).toBe(true);
      expect(host.probe(id)).toBe('absent');
    } finally {
      host.stop(id);
    }
  });
}

describe('SessionHost contract', () => {
  hostContract('FakeHost', () => new FakeHost(), false, (host, id) => (host as FakeHost).exit(id));
  hostContract('TmuxHost', () => new TmuxHost(), !TMUX || !hasTmux());

  it('FakeHost: an ended command is exited until stopped', () => {
    const host = new FakeHost();
    host.start('a', spec);
    host.exit('a');
    expect(host.probe('a')).toBe('exited');
    expect(host.start('a', spec)).toBe('exists');
    expect(host.stop('a')).toBe(true);
    expect(host.stop('a')).toBe(false);
  });

  it('FakeHost: records starts, fails on demand and checks on demand', () => {
    const host = new FakeHost();
    host.failNextStart(new Error('boom'));
    expect(() => host.start('a', spec)).toThrow('boom');
    expect(host.probe('a')).toBe('absent');
    expect(host.start('a', spec)).toBe('started');
    expect(host.starts).toEqual([{ id: 'a', spec }, { id: 'a', spec }]);
    expect(() => host.check()).not.toThrow();
    host.checkError = new UsageError('no host');
    expect(() => host.check()).toThrow(UsageError);
  });
});
