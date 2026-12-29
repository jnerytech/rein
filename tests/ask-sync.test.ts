import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalAsk } from '../src/ask-sync.js';
import { InputClosed, MenuCancelled } from '../src/prompts.js';

// The yes or no question of a start: what is typed comes from the test, byte by byte, and then the input ends.

let typed = '';
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  readSync: (_fd: number, into: Buffer) => {
    if (!typed) return 0;
    into[0] = typed.charCodeAt(0);
    typed = typed.slice(1);
    return 1;
  },
}));

const wasTTY = [process.stdin.isTTY, process.stdout.isTTY] as const;
beforeEach(() => {
  process.stdin.isTTY = process.stdout.isTTY = true;
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});
afterEach(() => {
  [process.stdin.isTTY, process.stdout.isTTY] = wasTTY;
  vi.restoreAllMocks();
});

const answer = (input: string, yes: readonly string[] = ['y']): boolean => {
  typed = input;
  return terminalAsk()!('Go on?', 'y/N', yes);
};

describe('a yes or no question', () => {
  it('takes the line typed, and no for an empty one', () => {
    expect(answer('y\n')).toBe(true);
    expect(answer('\n')).toBe(false);
    // Ctrl+D after what was typed ends the input with no line break.
    expect(answer('y')).toBe(true);
  });

  it('is cancelled, not answered "no", when the input ends with nothing typed (Ctrl+D)', () => {
    expect(() => answer('')).toThrow(InputClosed);
    expect(() => answer('')).toThrow(MenuCancelled);
  });

  it('says how to answer on a line of its own', () => {
    typed = 'y\n';
    terminalAsk()!('Go on?', 'Type y and press Enter. Enter alone means no.', ['y']);
    expect(process.stdout.write).toHaveBeenCalledWith('Go on?\n  Type y and press Enter. Enter alone means no. ');
  });

  it('only waits where there is no yes to give', () => {
    expect(answer('', [])).toBe(false);
  });
});
