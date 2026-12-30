/**
 * A message of rein in its parts, and the one place that lays them out (ADR 0032): the result, one row for each member,
 * team or file, what it means, and what to type. A command is alone on its line and is never cut or wrapped.
 */
import { styleText } from 'node:util';
import { plain } from './fs-util.js';
import { wrapWords } from './wrap.js';

/** What a person reads in a terminal and, where that leaves a fact out or says it in other words, what a pipe gets: an agent or a script reads it there. */
export type Words = string | { shown: string; piped: string };

export interface Message {
  /** `attention` and `failed` go to stderr; `done`, or none, to stdout. */
  mark?: 'done' | 'attention' | 'failed';
  /** The result, one sentence. */
  title: Words;
  /** One per member, team or file. */
  rows?: readonly Row[];
  /** What it means, a sentence each; an empty one is left out. */
  text?: readonly Words[];
  /** What to type: a line that says what for, and the commands under it, the likeliest first. */
  next?: readonly { say: string; commands: readonly string[] }[];
}

export interface Row {
  cells: readonly Words[];
  /** Cells added after those for an output that is not a terminal: a session name, a full path. */
  piped?: readonly string[];
}

export interface View {
  /** The columns of the terminal; `undefined` for an output that is not one: no marks, colour or wrapping. */
  width: number | undefined;
  colour: boolean;
  unicode: boolean;
}

/** Each mark: with Unicode, without it, and its colour. */
const MARKS = { done: ['✓', '+', 'green'], attention: ['!', '!', 'yellow'], failed: ['✗', 'x', 'red'] } as const;
/** No line of a sentence is wider than this, however wide the terminal is. */
const WIDEST = 80;
/** Under this, the cells of a row go under its name. */
const NARROW = 60;
/** The least room a last cell wraps in beside the others; with less, the cells go under the name. */
const LEAST_CELL = 20;
/** A title that starts with rein's name is not given it a second time. */
const NAMED = /^(?:[Oo] )?rein /;

type Paint = (style: Parameters<typeof styleText>[0], text: string) => string;

/** What `words` say in this output, with no control character. */
function wordsFor(words: Words, width: number | undefined): string {
  if (typeof words === 'string') return plain(words);
  return plain(width === undefined ? words.piped : words.shown);
}

const length = (text: string): number => [...text].length;

/** A warning of one sentence, and what it means. */
export const attention = (title: Words, ...text: Words[]): Message => ({ mark: 'attention', title, text });

/** Whether the message says something is wrong: its stream is stderr. */
export const isProblem = (message: Message): boolean => message.mark === 'attention' || message.mark === 'failed';

/** `text` wrapped at `width`, each line after `indent`; a command in it stays in the sentence, with its punctuation. */
const sentence = (text: string, width: number | undefined, indent: string, first = indent): string[] =>
  width === undefined ? [`${first}${text}`] : wrapWords(text, width, indent, first, true);

function titleLines(message: Message, view: View, paint: Paint): string[] {
  const title = wordsFor(message.title, view.width);
  if (view.width === undefined) return [isProblem(message) && !NAMED.test(title) ? `rein: ${title}` : title];
  const width = Math.min(view.width, WIDEST);
  if (!message.mark) return sentence(title, width, '').map((line) => paint('bold', line));
  const [unicode, ascii, colour] = MARKS[message.mark];
  const mark = view.unicode ? unicode : ascii;
  // Painted after the wrapping: the codes of a colour take no column.
  return sentence(title, width, '  ', `${mark} `).map((line, i) => {
    const text = paint('bold', line.slice(2));
    return i ? `  ${text}` : `${paint(colour, mark)} ${text}`;
  });
}

/** The rows, 4 spaces in, their columns aligned; the last cell of one wraps inside its column. */
function rowLines(rows: readonly Row[], width: number | undefined): string[] {
  const all = rows.map((row) => (width === undefined ? [...row.cells, ...(row.piped ?? [])] : row.cells).map((cell) => wordsFor(cell, width)));
  // A column is as wide as its widest cell with another after it: a last cell takes what it needs.
  const columns: number[] = [];
  for (const cells of all) for (let i = 0; i < cells.length - 1; i++) columns[i] = Math.max(columns[i] ?? 0, length(cells[i]!));
  const room = width === undefined ? undefined : Math.min(width, WIDEST);
  return all.flatMap((cells) => {
    const before = cells.slice(0, -1).map((cell, i) => `${cell}${' '.repeat(columns[i]! - length(cell))}  `);
    const head = `    ${before.join('')}`;
    const last = cells.at(-1) ?? '';
    if (room === undefined) return [`${head}${last}`.trimEnd()];
    if (cells.length < 2 || (room >= NARROW && length(head) <= room - LEAST_CELL)) return sentence(last, room, ' '.repeat(length(head)), head).map((line) => line.trimEnd());
    return [`    ${cells[0]!}`, ...cells.slice(1).flatMap((cell) => sentence(cell, room, '      '))];
  });
}

/** What a command is for, and the commands, each alone on its line, with less indent where that is what it takes to fit. */
function nextLines({ say, commands }: NonNullable<Message['next']>[number], view: View, paint: Paint): string[] {
  const width = view.width === undefined ? undefined : Math.min(view.width, WIDEST);
  const shown = commands.map(plain).map((command) => {
    if (view.width === undefined) return `    ${command}`;
    return `${' '.repeat(Math.max(0, Math.min(4, view.width - length(command))))}${paint('cyan', command)}`;
  });
  return [...sentence(plain(say), width, '  '), ...shown];
}

/** The lines of `message` for `view`, without a line before or after them. */
export function messageLines(message: Message, view: View): string[] {
  const paint: Paint = view.colour && view.width !== undefined ? (style, text) => styleText(style, text, { validateStream: false }) : (_, text) => text;
  const width = view.width === undefined ? undefined : Math.min(view.width, WIDEST);
  const parts = [
    titleLines(message, view, paint),
    rowLines(message.rows ?? [], view.width),
    (message.text ?? []).map((text) => wordsFor(text, view.width)).filter(Boolean).flatMap((text) => sentence(text, width, '  ')),
    ...(message.next ?? []).map((next) => nextLines(next, view, paint)),
  ];
  return parts.filter((part) => part.length > 0).flatMap((part, i) => (i ? ['', ...part] : part));
}

/** `messages` as one plain text, for a screen that draws its own frame. */
export const messagesText = (messages: readonly Message[]): string =>
  messages.map((message) => messageLines(message, { width: undefined, colour: false, unicode: false }).join('\n')).join('\n\n');
