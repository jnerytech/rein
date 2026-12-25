/**
 * What the tmux of native Windows cannot pass on (ADR 0005, section 9). Apart from tmux.ts, which runs tmux:
 * the command line of a member is checked while it is built.
 */
import { LocalizedError } from '../errors.js';
import { plain } from '../fs-util.js';

/**
 * tmux on Windows garbles what is not plain ASCII (measured with arndawg.tmux-windows 3.6a): it cannot open a
 * session in such a folder, and the command and the environment of a session arrive changed.
 */
export const garbled = (text: string): boolean => process.platform === 'win32' && /[^\x00-\x7f]/.test(text);

/** Refuses what a member's session would not receive whole. */
export function requirePassable(values: readonly (string | undefined)[]): void {
  const value = values.find((v) => v !== undefined && garbled(v));
  if (value === undefined) return;
  const shown = plain(value);
  throw new LocalizedError(`tmux on Windows garbles accented and other non-ASCII letters, so a member cannot start with ${shown}.`, (t) => t.place.garbled(shown));
}
