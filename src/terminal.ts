/**
 * The width of rein's text output: fits lines to a terminal, and leaves them alone when the output is
 * not one (a pipe, a file, a test), so scripts see the same text everywhere.
 */

import { homedir } from 'node:os';
import { isAbsolute, relative } from 'node:path';
import { styleText } from 'node:util';
import { isUnder, tildePath } from './file-place.js';
import { plain } from './fs-util.js';
import { isProblem, messageLines, type Message, type Words } from './message.js';
import { wrapWords } from './wrap.js';

export { wrapWords } from './wrap.js';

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

/** A line rein says of itself: named `rein: ` in a pipe, and not in a terminal, where the person just typed `rein` (ADR 0032). */
export function asRein(line: string, stream: TextStream = process.stderr): string {
  const bare = line.replace(/^rein: /, '');
  return stream.isTTY ? bare : `rein: ${bare}`;
}

/** A line that may start with `rein: `, as a terminal shows it: without the name, and starting with a capital (ADR 0032). */
export function unnamed(line: string, stream: TextStream = process.stdout): string {
  return stream.isTTY ? line.replace(/^rein: (.)/, (_, first: string) => first.toUpperCase()) : line;
}

/** The text cut to `width` characters, with `…` where it was cut. */
export function truncate(text: string, width: number): string {
  const chars = [...text];
  if (chars.length <= width) return text;
  return width <= 1 ? chars.slice(0, Math.max(width, 0)).join('') : `${chars.slice(0, width - 1).join('')}…`;
}

const length = (text: string): number => [...text].length;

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

/** Writes `text` over the line the cursor is on, and leaves it there: the progress of a work. An empty text takes the line away. */
export function printOver(text: string): void {
  const width = terminalWidth(process.stdout) ?? 80;
  process.stdout.write(`\r\u001b[K${visible(text).slice(0, width - 1)}`);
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

/** Whether this process has shown a message, so that the next one is set apart from it. */
let hasShown = false;

/** Whether the terminal draws Unicode, as clack tells it for the menus: this file does not load clack, which a single session has no use for. */
export function drawsUnicode(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'win32') return env.TERM !== 'linux';
  if (env.CI || env.WT_SESSION || env.TERMINUS_SUBLIME || env.ConEmuTask === '{cmd::Cmder}') return true;
  return ['Terminus-Sublime', 'vscode'].includes(env.TERM_PROGRAM ?? '') || ['xterm-256color', 'alacritty'].includes(env.TERM ?? '') || env.TERMINAL_EMULATOR === 'JetBrains-JediTerm';
}

/**
 * A message on its stream (ADR 0032), laid out for the terminal, or as it is for a pipe. Not through `printOut`, which
 * would take the colour out.
 */
export function showMessage(message: Message, env: NodeJS.ProcessEnv = process.env): void {
  showOn(isProblem(message), message, env);
}

/** The same for what rein says as it starts a session, always on stderr: with a pipe on stdout, Claude Code answers there and leaves. */
export const showAside = (message: Message): void => showOn(true, message, process.env);

function showOn(isStderr: boolean, message: Message, env: NodeJS.ProcessEnv): void {
  const stream = isStderr ? process.stderr : process.stdout;
  const print = isStderr ? console.error : console.log;
  const width = terminalWidth(stream, env);
  // Off with NO_COLOR or TERM=dumb, which `styleText` knows when it is given the stream.
  const colour = width !== undefined && styleText('red', 'x', { stream }) !== 'x';
  print([...(hasShown ? [''] : []), ...messageLines(message, { width, colour, unicode: drawsUnicode(env) })].join('\n'));
  hasShown = true;
}

/** A line of a printed command that a shell skips: on one line, since a line break would end the comment and run what follows. */
export const comment = (text: string): string => `# ${plain(text)}`;

/** A path as short as it can be told: relative to the folder when it is inside it, with `~` for the home folder, else as it is. */
export function shortPath(path: string, base: string = process.cwd(), home: string = homedir()): string {
  if (!isAbsolute(path)) return path;
  if (isUnder(base, path)) return relative(base, path) || '.';
  return tildePath(path, home);
}

/** A path for a terminal: `~` for the home folder. */
export const homePath = (path: string): string => tildePath(path, homedir());

/** A sentence with a path in it: `~` for the home folder in a terminal, the whole path in a pipe. */
export const withPath = (say: (path: string) => string, path: string): Words => ({ shown: say(homePath(path)), piped: say(path) });

/** `shortPath` when `stream` is a terminal, the path as it is when not: a pipe or a script gets paths it can use from anywhere. */
export function shownPath(path: string, base: string = process.cwd(), stream: TextStream = process.stdout): string {
  return terminalWidth(stream) === undefined ? path : shortPath(path, base);
}
