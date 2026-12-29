/**
 * The files of a folder that a pattern names, by the rules of bash or PowerShell (ADR 0037), so that `.e?v` is refused
 * where it reads `.env`. It reads one level for each part with a `*`, `?` or `[`, up to a ceiling, and matches with no
 * regular expression, which a long pattern could stall. It also says which files a glob of the Grep tool reaches, by
 * ripgrep's rules: at any depth, with `*` taking a leading dot.
 */
import { existsSync, readdirSync, type Dirent } from 'node:fs';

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

/** How a name is taken from a folder, and which names are looked for. */
export interface Search {
  join: (folder: string, name: string) => string;
  wanted: (name: string) => boolean;
}

/**
 * The files of a `wanted` name that `pattern` names from `folder`: none where it matches others only, and undefined where
 * it matches nothing or is past a ceiling.
 */
export function matched(pattern: string, powershell: boolean, folder: string, { join, wanted }: Search): string[] | undefined {
  const parts = pattern.split(powershell ? /[/\\]/ : '/');
  const first = parts.findIndex((part) => /[*?[]/.test(part));
  if (first < 0 || parts.some((part) => part.length > LONGEST_PART)) return undefined;
  const head = parts.slice(0, first).join('/');
  let found = [join(folder, first === 0 ? '.' : `${head}/`)];
  let read = 0;
  let others = false;
  for (let i = first; i < parts.length; i++) {
    const part = parts[i]!;
    if (!/[*?[]/.test(part)) found = found.map((one) => join(one, part));
    else if ((read += found.length) > MOST_FOLDERS) return undefined;
    else {
      found = found.flatMap((one) => {
        const names = namesIn(one, part, powershell);
        // Of the last part only the names looked for are kept, so a folder of very many hides none of them.
        if (i < parts.length - 1) return names.map((name) => join(one, name));
        others ||= names.length > 0;
        return names.filter(wanted).map((name) => join(one, name));
      });
    }
    if (found.length > MOST_NAMES) return undefined;
  }
  // As the shell does: a name written after a `*` is there only where the file is.
  const there = found.filter((one) => existsSync(one));
  if (there.length === 0) return others ? [] : undefined;
  return there.filter((one) => wanted(one.split(/[/\\]/).at(-1)!));
}

/** Whether `name` alone is one `pattern` matches, its `*` taking a leading dot. */
export const nameMatches = (pattern: string, name: string): boolean => matches(compiled(pattern), name);

/** Whether a glob of ripgrep matches `path`, a file's parts: the positions reached so far, one glob part at a time. */
function reaches(glob: readonly string[], path: readonly string[]): boolean {
  let at = [0];
  for (const part of glob) {
    // `**` is any number of folders: every position from the first one reached.
    at = part === '**' ? Array.from({ length: path.length - at[0]! + 1 }, (_, i) => at[0]! + i) : at.filter((i) => i < path.length && nameMatches(part, path[i]!)).map((i) => i + 1);
    if (at.length === 0) return false;
  }
  return at.includes(path.length);
}

/** Folders no search of a `.env` needs to enter, and how many it enters before it stops. */
const SKIPPED = new Set(['.git', 'node_modules']);
const MOST_SEARCHED = 500;

/** The files under `folder`, each as its parts from there, as far as the ceiling of folders lets it go. */
function* filesUnder(folder: string, join: Search['join']): Generator<string[]> {
  const waiting: string[][] = [[]];
  for (let at = 0; at < waiting.length && at < MOST_SEARCHED; at++) {
    const inside = waiting[at]!;
    for (const entry of entriesOf(inside.reduce((base, part) => join(base, part), folder))) {
      const path = [...inside, entry.name];
      if (entry.isFile()) yield path;
      else if (entry.isDirectory() && !SKIPPED.has(entry.name)) waiting.push(path);
    }
  }
}

/**
 * The files under `folder`, of a `wanted` name, that a glob of the Grep tool makes ripgrep search: a glob wins over what
 * git ignores. As `matched`, with what is found before the ceiling.
 */
export function searchedByGlob(glob: string, folder: string, { join, wanted }: Search): string[] | undefined {
  if (glob.length > LONGEST_PART) return undefined;
  const list = glob.split('/').filter((part) => part !== '');
  const found: string[] = [];
  let others = false;
  for (const path of filesUnder(folder, join)) {
    const name = path.at(-1)!;
    if (!reaches(list, glob.includes('/') ? path : [name])) continue;
    if (wanted(name)) found.push(path.reduce((base, part) => join(base, part), folder));
    else others = true;
  }
  return found.length > 0 || others ? found : undefined;
}

function entriesOf(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}
