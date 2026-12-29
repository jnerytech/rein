/**
 * An application's `.env` as the programs that use it read it, for the passwords a session uses without seeing them
 * (ADR 0037). Not `parseDotenv`: that reads rein's own profile files, and here a value rein reads short, long or not at
 * all is one it would hand over wrong or let through. So quotes may span lines, a comment may follow a value, and each
 * other way a reader may take a line is kept too, to be hidden. Imports nothing.
 */

export interface EnvEntry {
  name: string;
  /** What a command is given: as Docker Compose and Node read the line. */
  value: string;
  /** What other readers make of the same line; hidden as well. */
  also: string[];
  /** 1-based, where the name is. */
  line: number;
}

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=(.*)$/;
const ESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t' };

/** A value in quotes that starts at `lines[at]`; undefined when no line closes the quote. */
function quoted(lines: readonly string[], at: number, start: string): { inner: string; last: number } | undefined {
  const quote = start[0]!;
  const close = quote === '"' ? /^((?:\\[\s\S]|[^"\\])*)"/ : new RegExp(`^([^${quote}]*)${quote}`);
  let text = start.slice(1);
  for (let last = at; last < lines.length; last++) {
    if (last > at) text += `\n${lines[last]}`;
    const found = close.exec(text);
    if (found) return { inner: found[1]!, last };
  }
  return undefined;
}

/** An unquoted private key goes on to its END line: its lines are no names. */
function pem(lines: readonly string[], at: number, start: string): { value: string; last: number } | undefined {
  if (!start.startsWith('-----BEGIN') || start.includes('-----END')) return undefined;
  const last = lines.findIndex((line, i) => i > at && line.includes('-----END'));
  return last < 0 ? undefined : { value: [start, ...lines.slice(at + 1, last + 1)].join('\n').trimEnd(), last };
}

/** The value of the line `lines[at]`, whose text after `=` is `rest`, and the last line it takes. */
function valueAt(lines: readonly string[], at: number, rest: string): { value: string; also: string[]; last: number } {
  const start = rest.trimStart();
  const inQuotes = /^["'`]/.test(start) ? quoted(lines, at, start) : undefined;
  if (inQuotes) {
    const { inner, last } = inQuotes;
    // Only double quotes have escapes. Node's dotenv reads `\n` and `\r`, Compose and shells more.
    if (!start.startsWith('"')) return { value: inner, also: [], last };
    const value = inner.replaceAll(/\\([nr])/g, (_, c: string) => ESCAPES[c]!);
    return { value, also: [inner, inner.replaceAll(/\\([\s\S])/g, (_, c: string) => ESCAPES[c] ?? c)], last };
  }
  const key = pem(lines, at, start.trimEnd());
  if (key) return { value: key.value, also: [], last: key.last };
  const whole = start.trimEnd();
  // A `#` after a space starts a comment; Node's dotenv takes any `#` for one.
  const comment = /\s#/.exec(whole)?.index ?? whole.length;
  const value = whole.startsWith('#') ? '' : whole.slice(0, comment).trimEnd();
  return { value, also: [whole, whole.split('#')[0]!.trimEnd()], last: at };
}

/** The entries of `text` in file order; a name set twice is there twice, and the last one counts. */
export function parseEnv(text: string): EnvEntry[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const entries: EnvEntry[] = [];
  const known = new Map<string, string>();
  for (let i = 0; i < lines.length; i++) {
    const found = ASSIGNMENT.exec(lines[i]!);
    if (!found) continue;
    const [, name = '', rest = ''] = found;
    const read = { first: i, ...valueAt(lines, i, rest) };
    let { value } = read;
    const also = new Set(read.also);
    // `${NAME}` of an earlier line, as Compose expands it: given to a command as it is written, it would break it.
    if (!rest.trimStart().startsWith("'")) {
      const expanded = value.replaceAll(/\$\{([A-Za-z_]\w*)\}/g, (as, other: string) => known.get(other) ?? as);
      if (expanded !== value) also.add(value);
      value = expanded;
    }
    also.delete(value);
    also.delete('');
    i = read.last;
    // No program takes a NUL in its environment, and Node's refusal of one repeats the value.
    if (value.includes('\0')) continue;
    known.set(name, value);
    entries.push({ name, value, also: [...also], line: read.first + 1 });
  }
  return entries;
}

/**
 * The line that names `name` in any form a reader may take, so that it is never written a second time; 0 with none.
 * `name` goes into a pattern as it is: it holds capital letters, digits and `_` only.
 */
export function lineNaming(text: string, name: string): number {
  const named = new RegExp(String.raw`^\s*(?:export\s+)?${name}\s*(?:[=:]|$)`);
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).findIndex((line) => named.test(line)) + 1;
}

/** Names that say their value is a secret. */
export const SECRET_WORD = /pass|pwd|secret|token|key|cred|auth|private|salt|dsn|conn|(?:^|_)pw(?:_|$)/i;

/** The password of an address such as `postgres://user:password@host`, as it is written there. */
function addressPassword(value: string): string | undefined {
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\s]*)/i.exec(value)?.[1] ?? '';
  const at = authority.lastIndexOf('@');
  const colon = authority.indexOf(':');
  return at < 0 || colon < 0 || colon > at ? undefined : authority.slice(colon + 1, at);
}

/** The password of an address, as the address spells it and plain; none with no password. */
export function passwordForms(value: string): string[] {
  const password = addressPassword(value);
  if (!password) return [];
  try {
    return [password, decodeURIComponent(password)];
  } catch {
    // A `%` that starts no code: the password is as written.
    return [password];
  }
}

/**
 * What is hidden of a value: itself, each line of one of many lines, and the password of an address, plain and as the
 * address spells it.
 */
export function secretParts(value: string): string[] {
  const parts = [value];
  if (value.includes('\n')) parts.push(...value.split('\n').map((line) => line.trim()).filter((line) => line.length >= 8 && !line.startsWith('-----')));
  parts.push(...passwordForms(value));
  return [...new Set(parts)];
}
