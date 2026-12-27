/**
 * Lines of a text, picked, compared and drawn: a command's lines of a help (ADR 0009), what a terminal draws with no
 * surprise, the characters a context file may not carry, and the line diff the guided review shows (ADR 0015). The reading copies of prompts check the same characters
 * (`prompt-copy.ts`).
 */

/** The lines of a text: `\r\n` is a line feed, and the line feed that ends the last line does not start another. */
export function splitLines(text: string): string[] {
  const body = text.replaceAll('\r\n', '\n').replace(/\n$/, '');
  return body === '' && text === '' ? [] : body.split('\n');
}

/** The lines of `command` in the `whole` text of a help: each of its signatures, with the description under it. */
export function commandLines(whole: string, command: string): string[] {
  const part: string[] = [];
  let inside = false;
  for (const line of whole.split('\n')) {
    // A signature starts at two spaces, and what belongs to it is further in.
    if (!line.startsWith('   ')) inside = line.startsWith(`  rein ${command} `);
    if (inside) part.push(line);
  }
  return part;
}

/** A character the file may not carry: control, format, separator, variation selectors. A newline, a tab and a plain space are allowed. */
const HARD = /[\p{C}\p{Z}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]/u;
const allowed = (char: string): boolean => char === '\n' || char === '\t' || char === ' ';

/** The characters of `line` that the hard set refuses, written as escapes. */
export function hardChars(line: string): string[] {
  return [...line].filter((char) => HARD.test(char) && !allowed(char)).map(escapeChar);
}

/**
 * The characters of `line` that a reading copy may not carry. The copy is never sent to a model, so it may hold what the
 * writing of its language needs: a no-break space (U+00A0), a narrow no-break space (U+202F), and a zero-width non-joiner
 * (U+200C) between two letters. Every other character of the hard set is refused.
 */
export function copyHardChars(line: string): string[] {
  const chars = [...line];
  return chars
    .filter((char, i) => {
      if (!HARD.test(char) || allowed(char) || char === '\u00a0' || char === '\u202f') return false;
      return !(char === '\u200c' && i > 0 && i < chars.length - 1 && /[\p{L}\p{M}]/u.test(chars[i - 1]!) && /\p{L}/u.test(chars[i + 1]!));
    })
    .map(escapeChar);
}

function escapeChar(char: string): string {
  return String.raw`\u{${char.codePointAt(0)!.toString(16)}}`;
}

/**
 * `text` as a terminal draws it with no surprise: printable ASCII and the accented letters of Latin-1 and Latin Extended-A
 * as they are, every other character as an escape, so what the user sees is what is in the file.
 */
export function escaped(text: string): string {
  return [...text]
    .map((char) => {
      const code = char.codePointAt(0)!;
      return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0x17f && /\p{L}/u.test(char)) ? char : escapeChar(char);
    })
    .join('');
}

export interface Op {
  t: ' ' | '+' | '-';
  line: string;
  /** Line number in the new text, for ' ' and '+'. */
  at?: number;
}

/** The length of the longest common subsequence of `a` from `i` and `b` from `j`, at `i * (b.length + 1) + j`. */
function commonTable(a: readonly string[], b: readonly string[]): Int32Array {
  const width = b.length + 1;
  const lcs = new Int32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + j + 1]! + 1 : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
    }
  }
  return lcs;
}

/** The diff of the lines between the common start and end; `start` is the number of lines before them. */
function diffMiddle(a: readonly string[], b: readonly string[], start: number): Op[] {
  // Too big to match line by line: all of it counts as changed.
  if (a.length * b.length > 4_000_000) return [...a.map((line): Op => ({ t: '-', line })), ...b.map((line, i): Op => ({ t: '+', line, at: start + i + 1 }))];
  const width = b.length + 1;
  const lcs = commonTable(a, b);
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      ops.push({ t: ' ', line: a[i]!, at: start + j + 1 });
      i++;
      j++;
    } else if (i < a.length && (j === b.length || lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!)) {
      ops.push({ t: '-', line: a[i]! });
      i++;
    } else {
      ops.push({ t: '+', line: b[j]!, at: start + j + 1 });
      j++;
    }
  }
  return ops;
}

/** The line diff of `before` to `after`: the common start and end are cut, the rest is a longest common subsequence. */
export function diffLines(before: string[], after: string[]): Op[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endB = before.length;
  let endA = after.length;
  while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
    endB--;
    endA--;
  }
  return [
    ...before.slice(0, start).map((line, i): Op => ({ t: ' ', line, at: i + 1 })),
    ...diffMiddle(before.slice(start, endB), after.slice(start, endA), start),
    ...before.slice(endB).map((line, i): Op => ({ t: ' ', line, at: endA + i + 1 })),
  ];
}
