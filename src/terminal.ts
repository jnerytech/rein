/**
 * The width of rein's text output: fits lines to a terminal, and leaves them alone when the output is
 * not one (a pipe, a file, a test), so scripts see the same text everywhere.
 */

import { homedir } from 'node:os';
import { isAbsolute, relative } from 'node:path';
import { commandWords, without } from './command-words.js';
import { isUnder, tildePath } from './file-place.js';
import { plain } from './fs-util.js';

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

interface Unit {
  text: string;
  /** A command to copy: it takes a line of its own when it does not fit beside the text. */
  alone?: true;
}

/** The pieces a line may break between: a word, or a whole command. A flag stays with the word before it. */
function units(text: string): Unit[] {
  const words = text.split(' ').filter(Boolean);
  const out: Unit[] = [];
  for (let i = 0; i < words.length; i++) {
    const length = commandWords(words, i);
    if (length) {
      const command = words.slice(i, i + length).join(' ');
      // A mention of two words in the middle of a sentence only stays together.
      out.push({ text: command, ...(length > 2 || /[.,;:)"'`]$/.test(command) ? { alone: true as const } : {}) });
      i += length - 1;
    } else if (out.length && /^(-[A-Za-z]|--[A-Za-z0-9])/.test(words[i]!)) out.at(-1)!.text += ` ${words[i]}`;
    else out.push({ text: words[i]! });
  }
  return out;
}

/** A command on a line of its own, without what would be copied with it: the sentence's punctuation and its quotes. */
function bare(command: string): string {
  const text = without(command, '.,;:');
  const quoted = /^(["'`])(.*)\1$/.exec(text);
  if (quoted) return quoted[2]!;
  return /^[^(]*\)$/.test(text) ? text.slice(0, -1) : text.replace(/^\((.*)\)$/, '$1');
}

const length = (text: string): number => [...text].length;

/**
 * The text broken at spaces into lines of at most `width` characters, the first starting with `first` and
 * the others with `indent`; a word longer than the room stays whole (it is never cut in the middle). A command is
 * never broken: one that does not fit beside the text takes a line of its own, and one wider than `width` stays whole
 * for the terminal to show, which copies it as one line.
 */
export function wrapWords(text: string, width: number, indent = '', first = ''): string[] {
  const lines: string[] = [];
  let line = first;
  let isEmpty = true;
  const next = (): void => {
    lines.push(line);
    line = indent;
    isEmpty = true;
  };
  for (const { text: word, alone } of units(text)) {
    const fits = length(line) + (isEmpty ? 0 : 1) + length(word) <= width;
    if (alone && !fits) {
      if (!isEmpty || line.trim()) {
        line = line.trimEnd();
        next();
      }
      const command = bare(word);
      // Under less indent where that is what it takes to fit.
      lines.push(' '.repeat(Math.max(0, Math.min(length(indent), width - length(command)))) + command);
      line = indent;
      isEmpty = true;
      continue;
    }
    if (!isEmpty && !fits) next();
    line += (isEmpty ? '' : ' ') + word;
    isEmpty = false;
  }
  if (!isEmpty) lines.push(line);
  return lines;
}

const indentOf = (line: string): number => /^ */.exec(line)![0].length;

/** One entry of a text, as it fits `width`: a line and the lines indented under it. */
function fitBlock(block: readonly string[], width: number): string[] {
  if (block.every((line) => [...line].length <= width)) return [...block];
  const [head = '', ...rest] = block;
  const lead = ' '.repeat(indentOf(head));
  // A name and its description in two columns, the description on the same line: it wraps in its own column.
  const columns = /^( *\S.*?\S {2,})(\S.*)$/.exec(head);
  if (columns) {
    const described = [columns[2]!, ...rest.map((line) => line.trim())].join(' ');
    if (length(columns[1]!) <= 32 && length(columns[1]!) < width / 2) return wrapWords(described, width, ' '.repeat(length(columns[1]!)), columns[1]!);
    // Too wide for two columns: the description of a command or a flag goes under it.
    const named = columns[1]!.trim();
    if (/^(rein\b|-)/.test(named)) return [...wrapWords(named, width, `${lead}    `, lead), ...wrapWords(described, width, `${lead}    `, `${lead}    `)];
  }
  // A command with its description on the lines under it: the description takes a column of its own.
  if (rest.length && indentOf(rest[0]!) >= 8) {
    const column = ' '.repeat(width >= 70 ? indentOf(rest[0]!) : 6);
    return [
      ...wrapWords(head.trim(), width, `${lead}    `, lead),
      ...wrapWords(rest.map((line) => line.trim()).join(' '), width, column, column),
    ];
  }
  const deeper = lead + (lead.length < 6 ? '  ' : '');
  const hanging = head.startsWith('rein: ') ? '      ' : deeper;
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
    out.push(...fitBlock(lines.slice(i, end), width));
    i = end;
  }
  return out;
}

/**
 * A text as it goes to a terminal: `plain`, with its line breaks and tabs kept. A name or a value from a file of the
 * repository can be anywhere in what rein says, so every text is made safe here, where it is printed, and no message has
 * to remember it. A line break inside a value is not told from rein's own: who builds the message takes it out.
 */
export function visible(text: string): string {
  return text.replaceAll('\r\n', '\n').split(/([\n\t])/).map((part, i) => (i % 2 ? part : plain(part))).join('');
}

/**
 * Prints a text with `console.log`, fitted to the terminal; as it is, in one call, when stdout is not one.
 * `console.log` and not `stdout.write`: tests that watch the console keep working.
 */
export function printOut(text: string): void {
  const said = visible(text);
  const width = terminalWidth(process.stdout);
  if (width === undefined) console.log(said);
  else for (const line of fitText(said, width)) console.log(line);
}

/** `printOut` for what is not to be fitted: a command to copy, or a table that has its width already. */
export function printWhole(text: string): void {
  console.log(visible(text));
}

/** Many messages start with rein's name, and what prints them puts `rein: ` before anything it says. */
const NAMED_TWICE = /^rein: (?=(?:[Oo] )?rein )/;

/** `printOut` for stderr, with `console.error`. A message that starts with rein's name is not given it a second time. */
export function printErr(text: string): void {
  const said = visible(text).replace(NAMED_TWICE, '');
  const width = terminalWidth(process.stderr);
  if (width === undefined) console.error(said);
  else for (const line of fitText(said, width)) console.error(line);
}

/** `printWhole` for stderr. */
export function printErrWhole(text: string): void {
  console.error(visible(text));
}

/** A line of a printed command that a shell skips: on one line, since a line break would end the comment and run what follows. */
export const comment = (text: string): string => `# ${plain(text)}`;

/** A path as short as it can be told: relative to the folder when it is inside it, with `~` for the home folder, else as it is. */
export function shortPath(path: string, base: string = process.cwd(), home: string = homedir()): string {
  if (!isAbsolute(path)) return path;
  if (isUnder(base, path)) return relative(base, path) || '.';
  return tildePath(path, home);
}

/** `shortPath` when `stream` is a terminal, the path as it is when not: a pipe or a script gets paths it can use from anywhere. */
export function shownPath(path: string, base: string = process.cwd(), stream: TextStream = process.stdout): string {
  return terminalWidth(stream) === undefined ? path : shortPath(path, base);
}
