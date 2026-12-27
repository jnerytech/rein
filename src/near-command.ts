/**
 * The command a mistyped word stands for. `rein` hands what it does not know to claude, so `rein tema` would open a session
 * with permissions skipped and "tema" as its first prompt; the same word is told apart here before anything starts.
 */

/** Letters that differ between two words: one put in, left out or changed, or two neighbours swapped, counts as one. */
function distance(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1);
    }
    before = last;
    last = row;
  }
  return last[b.length]!;
}

/**
 * The one of `commands` nearest to `word`, when it is a slip of the keyboard away: one letter for a command of up to four
 * letters (`test` is a prompt, not `team`), two for a longer one. Only for a word of letters and hyphens.
 */
export function nearCommand(word: string, commands: Iterable<string>): string | undefined {
  if (!/^[a-z-]+$/i.test(word)) return undefined;
  const near = [...commands].map((command) => ({ command, off: distance(word.toLowerCase(), command) })).filter(({ command, off }) => off <= (command.length <= 4 ? 1 : 2));
  return near.toSorted((a, b) => a.off - b.off)[0]?.command;
}

/**
 * The one of `commands` that `word`, of four letters or more, is a slip of: a letter left out of its middle or typed twice,
 * or two neighbours swapped. Stricter than `nearCommand`, since words of `rein team` are one letter from real words
 * (`lint` and `list`, `step` and `stop`): a letter in the place of another does not count, nor one missing at either end.
 */
export function slippedWord(word: string, commands: Iterable<string>): string | undefined {
  const typed = word.toLowerCase();
  if (typed.length < 4) return undefined;
  return [...commands].find((command) =>
    [...command].some((letter, i) => {
      const before = command.slice(0, i);
      const after = command.slice(i + 1);
      if (typed === before + letter + letter + after) return true;
      if (i > 0 && after && typed === before + after) return true;
      return after !== '' && after[0] !== letter && typed === before + after[0] + letter + after.slice(1);
    }),
  );
}

/**
 * Whether `words`, after a word of `rein team`, are what a command takes rather than the rest of a sentence: options and
 * their values, `lead`, personas and the names of runs, which end in their number. Anything may follow a member (`tell`).
 */
export function readsAsArguments(words: readonly string[], personas: ReadonlySet<string>): boolean {
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (word.startsWith('-')) {
      if (!word.includes('=') && words[i + 1]?.startsWith('-') === false) i++;
      continue;
    }
    const numbered = /^(.+)-\d{2,}$/.exec(word)?.[1];
    if (numbered !== undefined && personas.has(numbered)) return true;
    // A run is `<project>-<team>-NN`: two words or more before its number, so `utf-16` is not one.
    if (word !== 'lead' && !personas.has(word) && !numbered?.includes('-')) return false;
  }
  return true;
}
