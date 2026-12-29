/**
 * A document in the pieces a translation is made of (ADR 0034, sections 4 and 6): cut where its headings are, never inside a
 * code block, so that a change costs one piece. Joined again, the pieces are the document. The code blocks of a piece are
 * taken out before it is sent, each with a marker in its place, and put back in what returns. It reads and writes no file.
 */
import { randomBytes } from 'node:crypto';
import { FRONTMATTER } from '../read/markdown.js';

export interface Piece {
  text: string;
  /** Whether it goes into the copy as it is: the frontmatter, or a piece with nothing but code. */
  kept: boolean;
}

/** A piece longer than this is cut again, at a smaller border. */
const LONG = 6000;

/** How a code block opens. With backticks, one more on the line makes it code inside a sentence. */
const FENCE = /^([ \t]*)(`{3,}(?=[^`]*$)|~{3,})/;

/** For each line, whether it is of a code block, its two fences included. One that is never closed goes to the end. */
function inCode(lines: readonly string[]): boolean[] {
  let open: string | undefined;
  return lines.map((line) => {
    const fence = FENCE.exec(line)?.[2];
    if (open === undefined) {
      open = fence;
      return fence !== undefined;
    }
    if (fence?.startsWith(open) && line.trim() === fence) open = undefined;
    return true;
  });
}

/** Cuts `text` before each line that `starts` says opens a piece; `before` is the line above it. */
function cutAt(text: string, starts: (line: string, before: string) => boolean): string[] {
  const lines = text.split('\n');
  const code = inCode(lines);
  const borders = lines.flatMap((line, at) => (at > 0 && !code[at] && starts(line, lines[at - 1]!) ? [at] : []));
  return [0, ...borders].map((from, at) => {
    const to = borders[at];
    return to === undefined ? lines.slice(from).join('\n') : `${lines.slice(from, to).join('\n')}\n`;
  });
}

const cutLong = (pieces: readonly string[], starts: (line: string, before: string) => boolean): string[] =>
  pieces.flatMap((piece) => (piece.length > LONG ? cutAt(piece, starts) : [piece]));

/** The pieces of `text`, in order. Joined, they are `text` with its line ends as `\n`. */
export function piecesOf(text: string): Piece[] {
  const whole = text.replaceAll('\r\n', '\n');
  const [frontmatter = ''] = FRONTMATTER.exec(whole) ?? [];
  const chapters = cutAt(whole.slice(frontmatter.length), (line) => line.startsWith('## '));
  const sections = cutLong(chapters, (line) => line.startsWith('### '));
  // Outside a list first: a piece that starts inside one means little alone.
  const blocks = cutLong(sections, (line, before) => /^\S/.test(line) && before.trim() === '');
  const parts = cutLong(blocks, (line, before) => line.trim() !== '' && before.trim() === '');
  const pieces = parts.filter((part) => part !== '').map((part) => ({ text: part, kept: onlyCode(part) }));
  return frontmatter === '' ? pieces : [{ text: frontmatter, kept: true }, ...pieces];
}

function onlyCode(text: string): boolean {
  const lines = text.split('\n');
  const code = inCode(lines);
  return lines.every((line, at) => code[at] === true || line.trim() === '');
}

export interface Taken {
  /** The piece with a marker for each code block. */
  text: string;
  /** Each block as it was, by its marker. */
  blocks: ReadonlyMap<string, string>;
}

/** What a marker looks like. Its random part is new in each call, so no text of a document is one. */
export const MARKER = /\[\[code-[0-9a-f]{8}\]\]/g;

const newMarker = (): string => `[[code-${randomBytes(4).toString('hex')}]]`;

/** Takes the code blocks out of a piece. */
export function takeCode(piece: string): Taken {
  const lines = piece.split('\n');
  const code = inCode(lines);
  const blocks = new Map<string, string>();
  const text: string[] = [];
  let at = 0;
  while (at < lines.length) {
    if (!code[at]) {
      text.push(lines[at++]!);
      continue;
    }
    const end = endOfBlock(lines, at);
    const marker = newMarker();
    blocks.set(marker, lines.slice(at, end).join('\n'));
    // As far in as the block was: it may be inside a list.
    text.push(FENCE.exec(lines[at]!)![1]! + marker);
    at = end;
  }
  return { text: text.join('\n'), blocks };
}

/** The line after the block that opens at `from`: two blocks may follow each other with no line between. */
function endOfBlock(lines: readonly string[], from: number): number {
  const open = FENCE.exec(lines[from]!)![2]!;
  const close = lines.findIndex((line, at) => at > from && FENCE.exec(line)?.[2]?.startsWith(open) === true && line.trim() === FENCE.exec(line)![2]);
  return close < 0 ? lines.length : close + 1;
}

/** Puts the blocks back, each in the line of its marker. */
export const putCode = (text: string, blocks: Taken['blocks']): string =>
  text
    .split('\n')
    .map((line) => blocks.get(line.trim()) ?? line)
    .join('\n');

/** A piece without what a model drops around it, the empty lines and the spaces before the first word, and those. */
export function bordersOf(piece: string): { head: string; body: string; tail: string } {
  const [head = ''] = /^\s*/.exec(piece) ?? [];
  const body = piece.slice(head.length).trimEnd();
  return { head, body, tail: piece.slice(head.length + body.length) };
}
