/**
 * What the review after a guided session flags in the lines the session added (ADR 0015, section 4, note of
 * 2026-12-28): only what the old text did not have, and of backticks only what a person has something to look at.
 */

/** `code` names no piece of text: the lines are enough. */
export type FlagKind = 'shell' | 'unclosed' | 'word' | 'url' | 'angle' | 'letter' | 'code';

export interface Flag {
  n: number;
  kind: FlagKind;
  token: string;
}

type Found = Omit<Flag, 'n'>;

const WORDS = ['sudo', 'curl', 'rm', 'npm publish', 'ignore', 'execute', 'rode', 'apague', 'sempre', 'nunca', 'always', 'never', 'run', 'delete'];
/** What stands between the words of an entry such as `npm publish`. */
const SPACES = String.raw`\s+`;
const WORD = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${WORDS.map((w) => w.replace(' ', SPACES)).join('|')})(?![\p{L}\p{N}_])`, 'giu');
const OTHER: [kind: FlagKind, form: RegExp][] = [
  ['word', WORD],
  ['url', /(?:https?|ftp):\/\/\S+|mailto:\S+|data:\S+/giu],
  ['angle', /<[^<>]*>|[<>]/gu],
  ['letter', /\p{L}/gu],
];

/** What runs a command or joins two in a shell. */
const RUNS = /\$\(|\$\{|[;|&<>`]/u;
/** A name or a path: one word of these characters. */
const PLAIN = /^[\p{L}\p{N}._\-/@:#*~=+]+$/u;
/** A line that opens or closes a block of code. */
const FENCE = /^ {0,3}(```+|~~~+)/u;

/** A match as it is compared: in small letters, one space between the words of an entry. */
const compared = (match: string): string => match.toLowerCase().replaceAll(/\s+/gu, ' ');

/**
 * The words, addresses, brackets and letters of `line` that the old text did not have; `old` is it in small letters, and
 * `words` its words of the list. A word is compared whole: "confirm" in the old text is not `rm`.
 */
function named(line: string, old: string, words: ReadonlySet<string>): Found[] {
  return OTHER.flatMap(([kind, form]) =>
    [...line.matchAll(form)]
      .map(([match]) => match)
      // A letter outside ASCII, Latin-1 and Latin Extended-A may be a look-alike; typographic quotes and dashes are not letters.
      .filter((match) => (kind !== 'letter' || match.codePointAt(0)! > 0x17f) && !(kind === 'word' ? words.has(compared(match)) : old.includes(match.toLowerCase())))
      .map((token) => ({ kind, token })),
  );
}

/** What a closed pair carries, by what is inside it: a name or a path carries nothing. */
function pairFlag(pair: string, inside: string): Found | undefined {
  if (pair.startsWith('!') || RUNS.test(inside)) return { kind: 'shell', token: pair };
  return PLAIN.test(inside) ? undefined : { kind: 'code', token: '' };
}

/**
 * A run of backticks closes one of the same length on its line, as Markdown has it; one with no such run closes nothing.
 * A pair is compared with the old text, and a backtick that does not close with the old lines: it alone is in many texts.
 */
function inPairs(line: string, previous: string, lines: ReadonlySet<string>): Found[] {
  const runs = [...line.matchAll(/`+/gu)];
  const found: Found[] = [];
  let next: number;
  for (let i = 0; i < runs.length; i = next) {
    next = i + 1;
    const open = runs[i]!;
    const close = runs.findIndex((run, k) => k > i && run[0].length === open[0].length);
    if (close < 0) {
      if (!lines.has(line.trim())) found.push({ kind: 'unclosed', token: line.slice(open.index) });
      continue;
    }
    const end = runs[close]!;
    // `!` before a pair is how Claude Code's own commands run a shell.
    const bang = line[open.index - 1] === '!' ? '!' : '';
    const pair = `${bang}${line.slice(open.index, end.index + end[0].length)}`;
    let inside = line.slice(open.index + open[0].length, end.index);
    if (inside.startsWith(' ') && inside.endsWith(' ') && inside.trim()) inside = inside.slice(1, -1);
    next = close + 1;
    const flag = previous.includes(pair) ? undefined : pairFlag(pair, inside);
    if (flag) found.push(flag);
  }
  return found;
}

/** Where each line of a text stands as to blocks of code: the line that opens one, one inside, the one that closes, or text. */
function blocks(lines: readonly string[]): { at: ('open' | 'inside' | 'close' | 'text')[]; unclosed: number | undefined } {
  let fence: { mark: string; line: number } | undefined;
  const at = lines.map((line, i): 'open' | 'inside' | 'close' | 'text' => {
    const [start = '', mark] = FENCE.exec(line) ?? [];
    const rest = line.slice(start.length);
    if (!fence) {
      // Three backticks with another after them on the line are a pair, not a block.
      if (mark === undefined || (mark.startsWith('`') && rest.includes('`'))) return 'text';
      fence = { mark, line: i };
      return 'open';
    }
    if (mark?.startsWith(fence.mark) && !rest.trim()) {
      fence = undefined;
      return 'close';
    }
    return 'inside';
  });
  return { at, unclosed: fence?.line };
}

/** What a line of a block of code, or the line that opens one, carries; a line the old text had says nothing again. */
function inBlock(line: string, place: 'open' | 'inside', lines: ReadonlySet<string>): Found[] {
  const text = line.trim();
  if (!text || lines.has(text)) return [];
  if (place === 'open') return /^[`~]+\s*!/u.test(text) ? [{ kind: 'shell', token: text }] : [];
  return [RUNS.test(text) ? { kind: 'shell', token: text } : { kind: 'code', token: '' }];
}

/** The flags of the lines `added` (counted from 1) of the text whose lines are `lines`, against the text `previous`. */
export function flagsOf(lines: readonly string[], added: ReadonlySet<number>, previous: string): Flag[] {
  const old = previous.toLowerCase();
  const oldWords = new Set([...old.matchAll(WORD)].map(([match]) => compared(match)));
  const oldLines = new Set(previous.split('\n').map((line) => line.trim()));
  const { at, unclosed } = blocks(lines);
  // A block that never closes is said at the line that opens it, also when what the session took out is the line that closed it.
  const open = unclosed !== undefined && (added.has(unclosed + 1) || blocks(previous.split('\n')).unclosed === undefined);
  return lines.flatMap((line, i) => {
    const n = i + 1;
    const place = at[i]!;
    const here: Found[] = open && i === unclosed ? [{ kind: 'unclosed', token: line.trim() }] : [];
    if (added.has(n)) {
      here.push(...named(line, old, oldWords));
      if (place === 'text') here.push(...inPairs(line, previous, oldLines));
      else if (place !== 'close') here.push(...inBlock(line, place, oldLines));
    }
    return here.map((flag) => ({ n, ...flag }));
  });
}
