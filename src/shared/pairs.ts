/**
 * The entries of a list of `name=value` typed on a command line, separated by commas, or by spaces: PowerShell hands on
 * an unquoted `a=1,b=2` as `a=1 b=2`. A word starts an entry only with a name before its `=`, so `a= 1`, `a =1` and
 * `a = 1` are each one entry. Split
 * word by word, in time that grows with the text alone. An empty entry is kept: the caller says what is wrong with it.
 */
export function pairs(text: string): string[] {
  return text.split(',').flatMap((part) => {
    const entries: string[] = [];
    for (const word of part.trim().split(/\s+/)) {
      if (entries.length && word.indexOf('=') <= 0) entries[entries.length - 1] += ` ${word}`;
      else entries.push(word);
    }
    return entries;
  });
}
