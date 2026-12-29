/**
 * No line of a quote may be broken again after rein broke it (ADR 0026, section 5): rein never measures a character
 * narrower than clack does, which wraps the question, nor a spacing mark as nothing, which a terminal gives a column.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { widthOf } from '../../src/memory/screen.js';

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
