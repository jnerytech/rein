/** A terminal for the screens of `rein memory`: keys written one by one, and what was drawn. */
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { expect, vi } from 'vitest';

/** As Node makes one: it stops reading on the tick after it is paused. `vi.restoreAllMocks` takes it away. */
export function terminal() {
  const input = new PassThrough() as PassThrough & { setRawMode: (raw: boolean) => void };
  const done: string[] = [];
  input.setRawMode = (raw) => void done.push(raw ? 'raw' : 'cooked');
  input.on('pause', () => process.nextTick(() => done.push('stopped')));
  let drawn = '';
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(input as unknown as typeof process.stdin);
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    drawn += String(chunk);
    return true;
  });
  const screen = (): string => stripVTControlCharacters(drawn);
  /** Types `keys`, one write each, once the question is on the screen. */
  const type = async (...keys: string[]): Promise<void> => {
    await vi.waitFor(() => expect(screen()).toContain('○'));
    for (const key of keys) input.write(key);
  };
  return { input, done, screen, type };
}
