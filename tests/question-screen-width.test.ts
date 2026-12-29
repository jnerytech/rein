/**
 * No line of a quote may be broken again after rein broke it (ADR 0026, section 5): rein never measures a character
 * narrower than clack does, which wraps the question, nor a spacing mark as nothing, which a terminal gives a column.
 */
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { askOnScreen, widthOf } from '../src/question-screen.js';
import { terminal } from './fakes/terminal.js';

/** The measure clack uses, which rein does not depend on by name. */
const { default: clackWidth } = (await import(createRequire(import.meta.resolve('@clack/core')).resolve('fast-string-width'))) as { default: (text: string) => number };

const narrower = (texts: string[]): string[] =>
  texts.filter((text) => [...text].reduce((sum, char) => sum + widthOf(char), 0) < clackWidth(text)).map((text) => [...text].map((char) => char.codePointAt(0)!.toString(16)).join(' '));

describe('the width of a character on a screen', () => {
  const assigned: string[] = [];
  for (let code = 0x20; code <= 0x10ffff; code++) {
    const char = String.fromCodePoint(code);
    if (!/[\p{Cn}\p{Cs}\p{Co}\p{Cc}]/u.test(char)) assigned.push(char);
  }

  it('is never less than clack’s, of any character', () => {
    expect(narrower(assigned)).toEqual([]);
  });

  it('is never less than clack’s, of a character that another turns into an emoji', () => {
    expect(narrower(assigned.flatMap((char) => (/\p{Emoji}/u.test(char) ? [`${char}\ufe0f`, `${char}\ufe0f\u20e3`] : [])))).toEqual([]);
  });

  it('is at least one column for a spacing mark', () => {
    expect(assigned.filter((char) => /\p{Mc}/u.test(char) && widthOf(char) < 1)).toEqual([]);
  });
});

describe('the height of a question', () => {
  const { rows, columns } = process.stderr;
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(process.stderr, 'rows', { value: rows, configurable: true });
    Object.defineProperty(process.stderr, 'columns', { value: columns, configurable: true });
  });

  // Lines that clack breaks at their spaces into more rows than their length says, and answers of two rows.
  it('counts what clack wraps, so that no answer is left out at any height that has room', async () => {
    const long = ['x', 'y', 'z'].map((char) => char.repeat(50)).join(' ');
    const lines = Array.from({ length: 12 }, (_, i) => `> line ${i}`);
    const options = ['first', 'second', 'third', 'fourth'].map((value) => ({ value, label: `${value} ${'word '.repeat(18)}end-of-${value}` }));
    Object.defineProperty(process.stderr, 'columns', { value: 80, configurable: true });
    for (let height = 18; height <= 32; height++) {
      Object.defineProperty(process.stderr, 'rows', { value: height, configurable: true });
      const shown = terminal();
      const answer = askOnScreen({ about: 'bring', parts: ['Which one?', long, { lines, above: 'The lines are above.' }], options, initialValue: 'first', keys: MENU_TEXTS.en.keys });
      await shown.type('\r');
      expect(await answer).toBe('first');
      const drawn = shown.screen().slice(shown.screen().indexOf('◆'), shown.screen().indexOf('Enter:'));
      for (const { value } of options) expect(drawn, `${height} rows`).toContain(`end-of-${value}`);
      vi.restoreAllMocks();
    }
  });
});
