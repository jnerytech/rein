/**
 * The files of a folder that a pattern names, by the rules of bash or PowerShell (ADR 0037), so that `.e?v` is refused
 * where it reads `.env`. It reads one level for each part with a `*`, `?` or `[`, up to a ceiling, and matches with no
 * regular expression, which a long pattern could stall.
 */
import { existsSync, readdirSync } from 'node:fs';

/** Past these a pattern is not followed: folders read, names kept, and the length of one part. */
const MOST_FOLDERS = 64;
const MOST_NAMES = 256;
const LONGEST_PART = 256;

type One = (char: string) => boolean;

/** `[…]` at `from`: what it matches and where it closes, or undefined when it never does and the `[` is itself. */
function set(part: string, from: number): { one: One; close: number } | undefined {
  const not = part[from + 1] === '!' || part[from + 1] === '^';
  const start = from + (not ? 2 : 1);
  // A `]` that stands first is one of the set.
  const close = part.indexOf(']', start + 1);
  if (close < 0) return undefined;
  const body = part.slice(start, close);
  // A named class such as `[[:alpha:]]` is taken for any character.
  if (body.startsWith('[:')) return { one: () => true, close: part[close + 1] === ']' ? close + 1 : close };
  const one: One = (char) => {
    let within = false;
    for (let i = 0; i < body.length && !within; i++) {
      if (body[i + 1] === '-' && i + 2 < body.length) {
        within = char >= body[i]! && char <= body[i + 2]!;
        i += 2;
      } else within = char === body[i];
    }
    return within !== not;
  };
  return { one, close };
}

/** One part of a pattern as a list: `'*'`, or what one character of a name has to be. */
function compiled(part: string): (One | '*')[] {
  const found: (One | '*')[] = [];
  for (let i = 0; i < part.length; i++) {
    const c = part[i]!;
    const group = c === '[' ? set(part, i) : undefined;
    if (group) {
      found.push(group.one);
      i = group.close;
    } else if (c === '*') found.push('*');
    else found.push(c === '?' ? () => true : (char) => char === c);
  }
  return found;
}

/** Whether `name` is matched; on a miss it goes back to the last `*` only, so the time stays the product of the two. */
function matches(list: readonly (One | '*')[], name: string): boolean {
  let at = 0;
  let star = -1;
  let taken = 0;
  for (let i = 0; i < name.length; ) {
    const now = list[at];
    if (now === '*') {
      star = at++;
      taken = i;
    } else if (now?.(name[i]!)) {
      at++;
      i++;
    } else if (star >= 0) {
      at = star + 1;
      i = ++taken;
    } else return false;
  }
  while (list[at] === '*') at++;
  return at === list.length;
}

/** The names in `folder` that `part` matches; none where it cannot be read. */
function namesIn(folder: string, part: string, powershell: boolean): string[] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return [];
  }
  // PowerShell takes no notice of case, and its `*` takes a leading dot; bash's does neither.
  const list = compiled(powershell ? part.toLowerCase() : part);
  return names.filter((name) => (powershell || part.startsWith('.') || !name.startsWith('.')) && matches(list, powershell ? name.toLowerCase() : name));
}

/**
 * The files `pattern` names from `folder`, which `join` takes a name from. None when nothing matches, and none past a
 * ceiling.
 */
export function matched(pattern: string, powershell: boolean, join: (folder: string, name: string) => string, folder: string): string[] {
  const parts = pattern.split(powershell ? /[/\\]/ : '/');
  const first = parts.findIndex((part) => /[*?[]/.test(part));
  if (first < 0 || parts.some((part) => part.length > LONGEST_PART)) return [];
  const head = parts.slice(0, first).join('/');
  let found = [join(folder, first === 0 ? '.' : `${head}/`)];
  let read = 0;
  for (const part of parts.slice(first)) {
    if (!/[*?[]/.test(part)) found = found.map((one) => join(one, part));
    else if ((read += found.length) > MOST_FOLDERS) return [];
    else found = found.flatMap((one) => namesIn(one, part, powershell).map((name) => join(one, name)));
    if (found.length > MOST_NAMES) return [];
  }
  // As the shell does: a name written after a `*` is there only where the file is.
  return found.filter((one) => existsSync(one));
}
