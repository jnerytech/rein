/**
 * The width of rein's text output: fits lines to a terminal, and leaves them alone when the output is
 * not one (a pipe, a file, a test), so scripts see the same text everywhere.
 */

import { homedir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';

/** What this module needs from a stream; `process.stdout` and `process.stderr` have it. */
export interface TextStream {
  isTTY?: boolean;
  columns?: number;
  write(text: string): unknown;
}

/** The columns of a terminal stream (`COLUMNS` when the stream does not say, else 80); `undefined` when it is not a terminal. */
export function terminalWidth(stream: TextStream = process.stdout, env: NodeJS.ProcessEnv = process.env): number | undefined {
  if (!stream.isTTY) return undefined;
  const fromEnv = Number(env.COLUMNS);
  return stream.columns || (Number.isInteger(fromEnv) && fromEnv > 0 ? fromEnv : 80);
}

/** The text cut to `width` characters, with `…` where it was cut. */
export function truncate(text: string, width: number): string {
  const chars = [...text];
  if (chars.length <= width) return text;
  return width <= 1 ? chars.slice(0, Math.max(width, 0)).join('') : `${chars.slice(0, width - 1).join('')}…`;
}

/** A flag stays with the word before it, so a break never splits `rein project store --no-gitignore`. */
function words(text: string): string[] {
  const out: string[] = [];
  for (const word of text.split(' ').filter(Boolean)) {
    if (out.length && /^--?[A-Za-z]/.test(word)) out[out.length - 1] += ` ${word}`;
    else out.push(word);
  }
  return out;
}

/**
 * The text broken at spaces into lines of at most `width` characters, the first starting with `first` and
 * the others with `indent`; a word longer than the room stays whole (it is never cut in the middle).
 */
export function wrapWords(text: string, width: number, indent = '', first = ''): string[] {
  const lines: string[] = [];
  let line = first;
  let isEmpty = true;
  for (const word of words(text)) {
    if (!isEmpty && [...line].length + 1 + [...word].length > width) {
      lines.push(line);
      line = indent;
      isEmpty = true;
    }
    line += (isEmpty ? '' : ' ') + word;
    isEmpty = false;
  }
  if (!isEmpty) lines.push(line);
  return lines;
}

/** A line still wider than `width` has one long word (a path): that word loses its start, as `…/rein/context/x.md`. */
function shrink(line: string, width: number): string {
  if ([...line].length <= width) return line;
  const longest = line.split(' ').reduce((a, b) => ([...b].length > [...a].length ? b : a), '');
  const room = width - ([...line].length - [...longest].length) - 1;
  if (room < 8) return truncate(line, width);
  return line.replace(longest, `…${[...longest].slice(-room).join('')}`);
}

const indentOf = (line: string): number => /^ */.exec(line)![0].length;

/** One entry of a text, as it fits `width`: a line and the lines indented under it. */
function fitBlock(block: readonly string[], width: number): string[] {
  if (block.every((line) => [...line].length <= width)) return [...block];
  const [head = '', ...rest] = block;
  const lead = ' '.repeat(indentOf(head));
  // A name and its description in two columns, the description on the same line: it wraps in its own column.
  const columns = /^( *\S.*?\S {2,})(\S.*)$/.exec(head);
  if (columns && [...columns[1]!].length <= 32 && [...columns[1]!].length < width / 2) {
    const column = ' '.repeat([...columns[1]!].length);
    return wrapWords([columns[2]!, ...rest.map((line) => line.trim())].join(' '), width, column, columns[1]!);
  }
  // A command with its description on the lines under it: the description takes a column of its own.
  if (rest.length && indentOf(rest[0]!) >= 8) {
    const column = ' '.repeat(width >= 70 ? indentOf(rest[0]!) : 6);
    return [
      ...wrapWords(head.trim(), width, `${lead}    `, lead),
      ...wrapWords(rest.map((line) => line.trim()).join(' '), width, column, column),
    ];
  }
  const hanging = head.startsWith('rein: ') ? '      ' : lead + (lead.length < 6 ? '  ' : '');
  return wrapWords([head.trim(), ...rest.map((line) => line.trim())].join(' '), width, hanging, lead);
}

/**
 * A text fitted to `width`: an entry whose lines fit stays as it is; one that does not is broken at spaces,
 * each line after the first indented under where its text started (`rein: ` lines, a command's description,
 * a column of descriptions); a path too long for the room loses its start. The lines under a line that are
 * indented more than it (and, if it is indented 0, more than 2) belong to it.
 * With `width` `undefined` (not a terminal) the text comes back as it is.
 */
export function fitText(text: string, width: number | undefined): string[] {
  const lines = text.split('\n');
  if (width === undefined) return lines;
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    let end = i + 1;
    while (end < lines.length && lines[end]!.trim() && indentOf(lines[end]!) > indentOf(lines[i]!) + 2) end++;
    out.push(...fitBlock(lines.slice(i, end), width).map((line) => shrink(line, width)));
    i = end;
  }
  return out;
}

/**
 * Prints a text with `console.log`, fitted to the terminal; as it is, in one call, when stdout is not one.
 * `console.log` and not `stdout.write`: tests that watch the console keep working.
 */
export function printOut(text: string): void {
  const width = terminalWidth(process.stdout);
  if (width === undefined) console.log(text);
  else for (const line of fitText(text, width)) console.log(line);
}

/** `printOut` for stderr, with `console.error`. */
export function printErr(text: string): void {
  const width = terminalWidth(process.stderr);
  if (width === undefined) console.error(text);
  else for (const line of fitText(text, width)) console.error(line);
}

/** A path as short as it can be told: relative to the folder when it is inside it, with `~` for the home folder, else as it is. */
export function shortPath(path: string, base: string = process.cwd(), home: string = homedir()): string {
  if (!isAbsolute(path)) return path;
  const inside = (root: string) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
  if (inside(base)) return relative(base, path) || '.';
  if (home && inside(home)) return `~${path.slice(home.length)}`;
  return path;
}
