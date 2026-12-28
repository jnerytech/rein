/** Words broken into lines, with a command kept whole: what `terminal.ts` and `message.ts` fit text with. */
import { commandWords, without } from './command-words.js';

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
 * for the terminal to show, which copies it as one line. With `inSentence`, a command only stays together: it takes no
 * line of its own, and keeps the punctuation around it.
 */
export function wrapWords(text: string, width: number, indent = '', first = '', inSentence = false): string[] {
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
    if (alone && !inSentence && !fits) {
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
