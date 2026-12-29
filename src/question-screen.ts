/**
 * A question on a screen of its own, answered with the arrows: those of `rein memory` (ADR 0026, sections 2, 3 and 5)
 * and of the review after a guided session (ADR 0015, section 4). What comes from a file or from a model is quoted, a mark on every line that no line of rein's has, so no text can draw
 * rein's own lines; what does not fit above the answers is printed first.
 */
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { bolded, SELECT_INSTRUCTIONS, selectUnlogged } from './clack.js';
import { logEvent } from './log.js';
import type { MenuTexts } from './menu-texts.js';
import { wordKeyHints } from './prompts.js';
import { visible } from './terminal.js';
import { stopReading } from './typed-input.js';

/** How long what is typed is thrown away before a question shows: a second Enter must not answer the next one. */
const SETTLE_MS = 100;

/** A line of rein's own, or quoted lines that can be printed above the question, with what the question then says. */
export type Part = string | { lines: readonly string[]; above: string };

export interface Question<T> {
  /** The first is the question itself. */
  parts: readonly Part[];
  /** Lines of rein's in `parts` that are drawn bold: the titles of its groups. */
  headings?: readonly string[];
  options: readonly { value: T; label: string; hint?: string }[];
  /** Where the choice starts: Enter alone takes it. */
  initialValue: T;
  keys: MenuTexts['keys'];
  /** Which question this is, for the log (ADR 0035). */
  about: 'preference' | 'fact' | 'judge' | 'review' | 'setup' | 'restart' | 'translate' | 'claude' | 'bring';
}

const columns = (): number => process.stderr.columns || 80;

/**
 * How many columns a character takes, never fewer than a terminal or clack gives it: too wide only breaks a line early,
 * too narrow lets one be broken again, and the rest of it starts with no mark.
 */
export function widthOf(char: string): number {
  const code = char.codePointAt(0)!;
  // It makes a symbol before it an emoji, which is two columns wide.
  if (code === 0xfe0f) return 1;
  // The marks that take no column of their own; a spacing mark takes one.
  if (/[\p{Mn}\p{Me}]/u.test(char)) return 0;
  // Letters and plain punctuation are one column. Whatever else may be a symbol, an emoji or East Asian counts as two.
  return code < 0x1100 || (code >= 0x2010 && code <= 0x2027) || (code >= 0x2030 && code <= 0x205e) ? 1 : 2;
}

const textWidth = (text: string): number => [...text].reduce((sum, char) => sum + widthOf(char), 0);

/** `line` in pieces of at most `room` columns, cut at a space where there is one. */
function pieces(line: string, room: number): string[] {
  const out: string[] = [];
  let chars = [...line];
  while (textWidth(chars.join('')) > room) {
    let fits = 0;
    for (let used = 0; used + widthOf(chars[fits]!) <= room; fits++) used += widthOf(chars[fits]!);
    const space = chars.lastIndexOf(' ', fits);
    const cut = space > 0 ? space : Math.max(1, fits);
    out.push(chars.slice(0, cut).join(''));
    chars = chars.slice(chars[cut] === ' ' ? cut + 1 : cut);
  }
  out.push(chars.join(''));
  return out;
}

/**
 * A line of rein's own in pieces that fit, the ones after the first set in: a name in it cannot put a piece of itself
 * where a line of rein's starts.
 */
export const wrapped = (line: string): string[] => pieces(line, Math.max(8, columns() - 7)).map((piece, i) => (i ? `  ${piece}` : piece));

/** Nothing to read on it: spaces, or the blank of Braille, which is not one. */
const isEmpty = (line: string): boolean => /^[\s\u2800]*$/u.test(line);

/**
 * `text` as quoted lines that fit the question: each starts with `> `, or `>! ` for a line of `marked` (counted from 1),
 * and three or more empty ones become rein's line `empties`, which has no mark.
 */
export function quoted(text: string, empties: (count: number) => string, marked: ReadonlySet<number> = new Set()): string[] {
  // Under clack's bar, the mark and a column to spare: clack never breaks one of these lines again.
  const room = Math.max(8, columns() - 7);
  const lines = text.split('\n');
  // The line breaks at the end are no lines of the text.
  while (lines.length > 1 && !lines.at(-1)) lines.pop();
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    let end = i;
    while (end < lines.length && isEmpty(lines[end]!)) end++;
    if (end - i >= 3) {
      out.push(empties(end - i));
      i = end;
      continue;
    }
    const mark = marked.has(i + 1) ? '>! ' : '> ';
    out.push(...pieces(visible(lines[i]!).replaceAll('\t', ' '), room).map((piece) => `${mark}${piece}`));
    i++;
  }
  return out;
}

/** Where `word` leaves the last row, `used` columns into it, and how many rows it adds: clack breaks only one longer than a row. */
function placed(word: string, used: number, room: number): { added: number; used: number } {
  const wide = textWidth(word);
  if (wide <= room) return used > 0 && wide > 0 && used + wide > room ? { added: 1, used: wide } : { added: 0, used: used + wide };
  // It starts on a row of its own where that takes fewer.
  const own = Math.floor((wide - 1) / room) < 1 + Math.floor((wide - (room - used) - 1) / room);
  let added = own ? 1 : 0;
  let at = own ? 0 : used;
  for (const char of word) {
    if (at + widthOf(char) > room) {
      added++;
      at = 0;
    }
    at += widthOf(char);
  }
  return { added, used: at };
}

/** The rows `line` takes in `room` columns as clack wraps it: at the spaces, which stay. */
export function rowsOf(line: string, room: number): number {
  let rows = 1;
  let used = 0;
  for (const [i, word] of line.split(' ').entries()) {
    if (i > 0) {
      if (used >= room) {
        rows++;
        used = 0;
      }
      used++;
    }
    const after = placed(word, used, room);
    rows += after.added;
    used = after.used;
  }
  return rows;
}

/**
 * The rows the answers take, the marked one with its hint. clack wraps them narrower than the question: it takes the codes
 * that colour its bar for 10 more columns of it.
 */
function answerRows(options: Question<unknown>['options']): number {
  const room = Math.max(1, columns() - 13);
  const rows = options.map(({ label, hint }) => {
    const bare = rowsOf(`● ${label}`, room);
    return { bare, more: hint ? rowsOf(`● ${label} (${hint})`, room) - bare : 0 };
  });
  return rows.reduce((sum, one) => sum + one.bare, 0) + Math.max(0, ...rows.map((one) => one.more));
}

/**
 * The rows a terminal needs for clack to show every answer: the message, the answers, the line of the keys and clack's
 * frame of 4. With one row less it shows `...` in place of some.
 */
function height(parts: readonly Part[], below: number): number {
  const room = Math.max(1, columns() - 3);
  return parts.reduce<number>((sum, part) => sum + (typeof part === 'string' ? rowsOf(part, room) : part.lines.reduce((all, line) => all + rowsOf(line, room), 0)), below + 4);
}

/** How many lines more than `parts` and their answers the screen holds. */
export const roomLeft = (parts: readonly Part[], answers: number): number => (process.stderr.rows || 24) - height(parts, answers) - 2;

/** `parts` with what does not fit the terminal printed above, the longest quoted part first, until the question fits. */
function fitted(parts: readonly Part[], below: number, headings: ReadonlySet<string>): string[] {
  const rows = process.stderr.rows || 24;
  const shown = [...parts];
  const moved = new Set<readonly string[]>();
  // One of a single line would gain nothing above.
  const long = parts.flatMap((part, i) => (typeof part === 'string' || part.lines.length < 2 ? [] : [{ i, part }])).sort((a, b) => b.part.lines.length - a.part.lines.length);
  for (const { i, part } of long) {
    if (height(shown, below) <= rows) break;
    moved.add(part.lines);
    shown[i] = part.above;
  }
  // Printed in the order the question has them.
  for (const part of parts) {
    if (typeof part === 'string' || !moved.has(part.lines)) continue;
    // A group with a title is set apart from the one before it.
    process.stderr.write(`${headings.has(part.lines[0]!) ? '\n' : ''}${bolded(visible(part.lines.join('\n')), headings)}\n`);
  }
  return shown.flatMap((part) => (typeof part === 'string' ? [part] : part.lines));
}

/** Answers that each say beside them what they do, in a column: all of it is read before one is chosen. */
export function explained<T extends string>(options: readonly { value: T; label: string; hint: string }[]): { value: T; label: string }[] {
  const wide = Math.max(...options.map((option) => option.label.length)) + 3;
  return options.map(({ value, label, hint }) => ({ value, label: `${label.padEnd(wide)}${hint}` }));
}

/**
 * Asks one question. The terminal stays in raw mode all along and clack reads a copy of its keys, so clack never changes
 * the mode while a read runs (see `stopReading`). `leave` for Esc, Ctrl+D and the end of the input, `cancel` for Ctrl+C.
 */
export async function askOnScreen<T extends string>({ about, ...question }: Question<T>): Promise<T | 'leave' | 'cancel'> {
  const asked = Date.now();
  const answer = await askOne(question);
  const plain = answer === 'cancel' || answer === 'yes' || answer === 'no' ? answer : 'choice';
  const word = answer === 'leave' ? 'left' : plain;
  logEvent('question', { how: 'screen', q: about, answer: word, ms: Date.now() - asked });
  return answer;
}

async function askOne<T extends string>({ parts, headings, options, initialValue, keys: words }: Omit<Question<T>, 'about'>): Promise<T | 'leave' | 'cancel'> {
  const input = process.stdin;
  const keys = new PassThrough();
  let live = false;
  let cancelled = false;
  const forward = (chunk: Buffer | string): void => {
    const typed = String(chunk);
    cancelled ||= typed.includes('\u0003');
    // Ctrl+C is never dropped; it waits for clack, which reads once the question is drawn.
    if (!live && !typed.includes('\u0003')) return;
    // Ctrl+D closes clack's reader, and the question would wait for ever: it leaves as Esc does.
    if (!live) keys.write('\u0003');
    else keys.write(typed.includes('\u0004') ? '\u001b' : typed);
  };
  const ended = (): void => {
    keys.write('\u001b');
  };
  const bold = new Set(headings);
  const hints = [...SELECT_INSTRUCTIONS];
  wordKeyHints({ keys: words }, true);
  const keyRows = rowsOf(stripVTControlCharacters(SELECT_INSTRUCTIONS.join(' • ')), Math.max(1, columns() - 3));
  const message = fitted(parts, answerRows(options) + keyRows, bold).join('\n');
  if (typeof input.setRawMode === 'function') input.setRawMode(true);
  input.on('data', forward).once('end', ended);
  input.resume();
  try {
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    live = true;
    // Where the rest of what rein says of the memory goes.
    const answer = await selectUnlogged<T>({ message, options: [...options] as never, initialValue, input: keys, output: process.stderr }, bold);
    // The one thing that is not a choice is clack's mark of a question that was left.
    if (typeof answer === 'string') return answer as T;
    return cancelled ? 'cancel' : 'leave';
  } finally {
    input.off('data', forward).off('end', ended);
    SELECT_INSTRUCTIONS.splice(0, SELECT_INSTRUCTIONS.length, ...hints);
    await stopReading();
  }
}
