/** How the tests compare a help of rein in its two languages. */
import { expect } from 'vitest';

/** The command and option each line starts with: what stands before its description. */
export const signatures = (text: string): string[] => text.split('\n').filter((line) => /^ {2}(rein|-)|^ {21}\[--/.test(line)).map((line) => line.trim().split(/ {2,}| (?=[A-ZÀ-Ú][a-zà-ú])/)[0]!);
const named = (text: string, pattern: RegExp): string[] => [...new Set(text.match(pattern))].sort();
const wide = (text: string): number[] => text.split('\n').map((line) => line.length).filter((length) => length > 80);

/** Both languages of a help name the same things, and the Portuguese one is no wider than the English one. */
export function expectSameHelp(english: string, portuguese: string): void {
  expect(portuguese).not.toBe(english);
  expect(signatures(portuguese)).toEqual(signatures(english));
  for (const pattern of [/(?<![\w-])--[a-z][a-z-]*/g, /\bREIN_[A-Z_]+\b/g, /\brein (?:team|context|project|persona|memory|profile|mcp|opencode|note)\b/g]) {
    expect(named(portuguese, pattern)).toEqual(named(english, pattern));
  }
  expect(Math.max(...wide(portuguese))).toBeLessThanOrEqual(Math.max(...wide(english)));
  expect(wide(portuguese).length).toBeLessThanOrEqual(wide(english).length);
}
