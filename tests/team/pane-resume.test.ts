import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AFTER_MS, CHECK_MS, modeOf, readTerminalMode, resumeSuspended, type TerminalMode } from '../../src/team/pane-resume.js';
import { WINDOWS } from '../fakes/machine.js';
import { fakeProgram } from '../fakes/program.js';
import { tmpDir } from '../fakes/tmp.js';

describe('modeOf', () => {
  it('reads line or raw mode from `stty -a`, of Linux and of macOS', () => {
    expect(modeOf('isig icanon iexten echo echoe')).toBe('line');
    expect(modeOf('-isig -icanon -iexten -echo')).toBe('raw');
    expect(modeOf('lflags: icanon isig iexten echo')).toBe('line');
    expect(modeOf('lflags: -icanon -isig')).toBe('raw');
    expect(modeOf('speed 38400 baud; rows 50;')).toBeUndefined();
  });
});

// native Windows has no `stty`, and no job control to need one.
describe.skipIf(WINDOWS)('readTerminalMode', () => {
  /** A folder with an `stty` that runs `body`. */
  const stty = (body: string): string => {
    const dir = tmpDir();
    fakeProgram(join(dir, 'stty'), `#!${process.execPath}\n${body}\n`);
    return dir;
  };

  it('gives the mode the program prints, and nothing where it fails or is missing', async () => {
    expect(await readTerminalMode({ PATH: stty("console.log('-isig -icanon');") })).toBe('raw');
    expect(await readTerminalMode({ PATH: stty("console.log('icanon'); process.exit(1);") })).toBeUndefined();
    expect(await readTerminalMode({ PATH: tmpDir() })).toBeUndefined();
  });

  it('starts no `stty` of a folder `PATH` does not name in full', async () => {
    const dir = stty("console.log('icanon');");
    expect(await readTerminalMode({ PATH: relative(process.cwd(), dir) })).toBeUndefined();
  });
});

describe('resumeSuspended', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** A claude whose terminal has `mode`, and the signals it got. */
  function watch() {
    const t = { mode: 'line' as TerminalMode | undefined, signals: [] as unknown[], looks: 0, stop: () => {} };
    t.stop = resumeSuspended({ kill: (signal) => t.signals.push(signal) > 0 }, async () => (t.looks++, t.mode));
    return t;
  }
  const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('leaves a claude that has not taken the terminal yet', async () => {
    const t = watch();
    await after(CHECK_MS * 10);
    expect(t.signals).toEqual([]);
  });

  it('sends one SIGCONT after two looks in a row find line mode', async () => {
    const t = watch();
    t.mode = 'raw';
    await after(CHECK_MS);
    t.mode = 'line';
    await after(CHECK_MS);
    expect(t.signals).toEqual([]);
    await after(CHECK_MS);
    expect(t.signals).toEqual(['SIGCONT']);
    // Still in line mode: not suspended Claude Code, or not one a signal brings back.
    await after(CHECK_MS * 10);
    expect(t.signals).toEqual(['SIGCONT']);
  });

  it('counts again after raw mode, and sends for each time it is suspended', async () => {
    const t = watch();
    for (const mode of ['raw', 'line', 'raw', 'line'] as const) {
      t.mode = mode;
      await after(CHECK_MS);
    }
    expect(t.signals).toEqual([]);
    await after(CHECK_MS);
    expect(t.signals).toEqual(['SIGCONT']);
    // It took the terminal again, and is suspended again.
    t.mode = 'raw';
    await after(AFTER_MS);
    t.mode = 'line';
    await after(CHECK_MS * 2);
    expect(t.signals).toEqual(['SIGCONT', 'SIGCONT']);
  });

  it('stops looking when told to, and where the terminal cannot be read', async () => {
    const stopped = watch();
    stopped.stop();
    const blind = watch();
    blind.mode = undefined;
    await after(CHECK_MS * 10);
    expect([stopped.looks, blind.looks]).toEqual([0, 1]);
  });
});
