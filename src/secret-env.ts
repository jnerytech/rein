/**
 * An application's `.env` as the programs that use it read it, for the passwords a session uses without seeing them
 * (ADR 0037). Not `parseDotenv`: that reads rein's own profile files, and here a value rein reads short, long or not at
 * all is one it would hand over wrong or let through. So quotes may span lines, a comment may follow a value, and each
 * other way a reader may take a line is kept too, to be hidden. Imports only the text cleaner.
 */
import { clean } from './shared/clean-text.js';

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
  let next: number;
  for (let i = 0; i < lines.length; i = next) {
    next = i + 1;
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
    next = read.last + 1;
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

/** A part of a name, between `_`, that ends like one of these says the value is a secret; `AUTHOR` and `KEYCLOAK` do not. */
const SECRET_ENDS = ['pass', 'password', 'passwd', 'pwd', 'secret', 'token', 'key', 'cred', 'creds', 'credential', 'credentials', 'auth', 'salt', 'dsn', 'conn', 'connection'];
/** A name whose last part is one of these says what its value is, not that it is secret. */
const SAYS_WHAT = new Set('user username name email mail domain host hostname server url uri endpoint realm id issuer audience region port path file dir type mode scope prefix algorithm'.split(' '));
/** A word such as `postgres`, also where it is a password of development: never looked for. */
const PLAIN_WORD = /^[a-z]+$/i;
/** A plain word, a path, an address with no password, an e-mail address or a host name: a message says these. */
const ORDINARY = [PLAIN_WORD, /^(?:\.{0,2}|~)\//, /^[a-z][a-z0-9+.-]{0,20}:\/\/[^@]*$/i, /^[^\s@]+@[\w-]+(?:\.[\w-]+)+$/, /^(?:[a-z\d-]+\.)+[a-z]{2,24}(?::\d+)?$/i];

function saysSecret(name: string): boolean {
  const parts = name.toLowerCase().split('_');
  if (SAYS_WHAT.has(parts.at(-1)!)) return false;
  // `PGPASS2` ends like `pass`.
  return parts.map((part) => part.replace(/\d{1,9}$/, '')).some((part) => part === 'pw' || SECRET_ENDS.some((end) => part.endsWith(end)));
}

/**
 * A value that looks made by a machine, whatever its name: 16 or more letters and digits with nothing between them, both
 * cases, and digits in more than one place. A region, a model, an id of a tenant or an ordinary name is none of this.
 */
const madeByMachine = (value: string): boolean =>
  value.length >= 16 && /^[A-Za-z\d+=]+$/.test(value) && /[a-z]/.test(value) && /[A-Z]/.test(value) && (value.match(/\d+/g)?.length ?? 0) > 1;

/**
 * What of a value is looked for, from 8 characters: the password of an address, a key of a known form, a value made by a
 * machine, and the value of a name that says it is secret, unless it is one a message says anyway (a plain word, a path,
 * an address with no password, an e-mail address or a host name). `development` and `localhost` are never looked for.
 */
export function soughtIn(name: string, value: string, keys: readonly RegExp[]): string[] {
  const inAddress = new Set(passwordForms(value));
  const known = secretParts(value).filter((part) => inAddress.has(part) || madeByMachine(part) || keys.some((key) => key.test(part)));
  const named = saysSecret(name) && !ORDINARY.some((pattern) => pattern.test(value));
  return [...known, ...(named ? secretParts(value) : [])].filter((part) => [...part].length >= 8 && !PLAIN_WORD.test(part));
}

/**
 * Whether one of `values` is split across the lines of `text`: present once the lines are joined, but on no single line
 * (a value whole on a line is left to the per-line check). Whole occurrences are blanked out first, so a value sitting
 * on one line cannot look split; the remaining fragments are then joined with nothing between them and, separately, with
 * each line trimmed, so a break with or without indentation is caught. `values` are the parts `soughtIn` returns, with
 * their URL-encoded forms. A false join of unrelated fragments can only drop more, never let a value through.
 */
export const splitsEnvValue = (text: string, values: readonly string[]): boolean => {
  if (!values.length) return false;
  const fragments = clean(text)
    .split('\n')
    .map((line) => values.reduce((rest, value) => rest.replaceAll(value, ''), line));
  const joined = fragments.join('');
  const trimmed = fragments.map((line) => line.trim()).join('');
  return values.some((value) => joined.includes(value) || trimmed.includes(value));
};

/**
 * Whether `text` holds one of `values` (the parts of a project's `.env` that `soughtIn` returns, already with their
 * URL-encoded forms), as it is, once what does not show is taken out (as a key check is), or once a line break that
 * splits it is removed; false when there are none.
 */
export const holdsEnvValue = (text: string, values: readonly string[]): boolean => {
  if (!values.length) return false;
  const cleaned = clean(text);
  return values.some((value) => text.includes(value) || cleaned.includes(value)) || splitsEnvValue(text, values);
};
