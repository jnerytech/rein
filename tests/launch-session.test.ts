import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { launch, runSession } from '../src/launch.js';
import { WINDOWS } from './fakes/machine.js';
import { tmpDir } from './fakes/tmp.js';

// A full path to an .exe, which rein tries to start on every system.
const missing = join(tmpDir('rein-missing-'), 'claude-bin.exe');

const node = process.execPath;

describe('runSession (ADR 0015)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('resolves with the exit code of claude, and rein does not exit', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    expect(await runSession(node, ['-e', 'process.exit(3)'])).toEqual({ code: 3 });
    expect(await runSession(node, ['-e', ''])).toEqual({ code: 0 });
    expect(exit).not.toHaveBeenCalled();
  });

  // Windows has no signals: a killed process ends with a code.
  it.skipIf(WINDOWS)('resolves with the signal that ended claude', async () => {
    expect(await runSession(node, ['-e', "process.kill(process.pid, 'SIGTERM')"])).toEqual({ signal: 'SIGTERM' });
  });

  it('says that claude is missing and resolves with 127', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await runSession(missing, [])).toEqual({ code: 127 });
    expect(error).toHaveBeenCalledWith(expect.stringContaining(`rein: "${missing}" not found. Install Claude Code (npm install -g @anthropic-ai/claude-code`));
  });

  it('runs onExit once and leaves no signal handler of its own behind', async () => {
    const before = ['SIGINT', 'SIGTERM', 'SIGHUP'].map((s) => process.listenerCount(s));
    const onExit = vi.fn();
    await runSession(node, ['-e', ''], { onExit });
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(['SIGINT', 'SIGTERM', 'SIGHUP'].map((s) => process.listenerCount(s))).toEqual(before);
  });

  it('says that claude never ran, and only then', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onNotStarted = vi.fn();
    await runSession(node, ['-e', 'process.exit(1)'], { onNotStarted });
    expect(onNotStarted).not.toHaveBeenCalled();

    await runSession(missing, [], { onNotStarted });
    expect(onNotStarted).toHaveBeenCalledTimes(1);
    // A command line no system takes: spawn throws.
    await expect(runSession(node, ['x'.repeat(2 * 1024 * 1024)], { onNotStarted })).rejects.toThrow();
    expect(onNotStarted).toHaveBeenCalledTimes(2);
    await expect(runSession(node, [], { onNotStarted, before: () => Promise.reject(new Error('no translator')) })).rejects.toThrow('no translator');
    expect(onNotStarted).toHaveBeenCalledTimes(3);
  });

  it('passes the environment of the hooks to claude', async () => {
    const end = await runSession(node, ['-e', 'process.exit(process.env.REIN_TEST_X === "1" ? 0 : 9)'], { env: { REIN_TEST_X: '1' } });
    expect(end).toEqual({ code: 0 });
  });
});

describe('what runs beside claude', () => {
  it('gets its process, and is stopped when it ends', async () => {
    const calls: unknown[] = [];
    await runSession(node, ['-e', ''], { beside: (claude) => (calls.push(claude.pid), () => calls.push('stopped')) });
    expect(calls).toEqual([expect.any(Number), 'stopped']);
  });
});

// Windows has no signal that stops a process, and only Linux says in a file that one is stopped.
describe.runIf(process.platform === 'linux')('a session whose claude is stopped by a signal', () => {
  it.each(['SIGHUP', 'SIGTERM'] as const)('ends when rein gets %s', async (signal) => {
    const ready = join(tmpDir(), 'pid');
    const ended = runSession(node, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(ready)}, String(process.pid)); setInterval(() => {}, 1000);`]);
    await vi.waitFor(() => expect(existsSync(ready) && readFileSync(ready, 'utf8')).toBeTruthy());
    const pid = Number(readFileSync(ready, 'utf8'));
    let over = false;
    try {
      process.kill(pid, 'SIGSTOP');
      // Until it is stopped: a signal of a lower number that is pending with SIGSTOP would be taken first, and end it.
      await vi.waitFor(() => expect(readFileSync(`/proc/${pid}/stat`, 'utf8')).toContain(') T '));
      // What the process gets from its own terminal or from `rein team stop`: only rein's handlers hear it.
      process.emit(signal, signal);
      void ended.then(() => (over = true));
      await vi.waitFor(() => expect(over).toBe(true));
      expect(await ended).toEqual({ signal });
    } finally {
      if (!over) process.kill(pid, 'SIGKILL');
    }
  });
});

describe('launch', () => {
  afterEach(() => vi.restoreAllMocks());

  it('exits with the code of claude', async () => {
    const exited = new Promise<number>((resolve) => {
      vi.spyOn(process, 'exit').mockImplementation(((code?: number) => resolve(code ?? -1)) as never);
    });
    launch(node, ['-e', 'process.exit(5)']);
    expect(await exited).toBe(5);
  });

  it.skipIf(WINDOWS)('ends rein by the same signal that ended claude', async () => {
    // Only rein's own kill is caught: the test runner may signal other processes while this one waits.
    const real = process.kill.bind(process);
    const killed = new Promise<[number, string | number | undefined]>((resolve) => {
      vi.spyOn(process, 'kill').mockImplementation(((pid: number, signal?: string | number) => (pid === process.pid && signal === 'SIGTERM' ? resolve([pid, signal]) : real(pid, signal as never))) as never);
    });
    launch(node, ['-e', "process.kill(process.pid, 'SIGTERM')"]);
    expect(await killed).toEqual([process.pid, 'SIGTERM']);
  });
});
