/**
 * An MCP server of the person's as it can go in the repository's `.mcp.json` (ADR 0036, section 3): every value of `env` and `headers`
 * is a `${NAME}` that each person sets, whatever it looks like, and so is what looks like a secret in the arguments and the address.
 * No check by looks finds every secret, so the person sees the result before it is written.
 */
import { KEYS } from './fs-util.js';
import { SECRET_WORD } from './secret-env.js';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

export interface WithoutValues {
  definition: Json;
  /** The names to set, in the order they appear. */
  variables: string[];
  /** Fields left out, since rein does not know what may be in them. */
  left: string[];
  /** What was taken out and is long enough to look for elsewhere. */
  values: string[];
}

const KNOWN = new Set(['type', 'command', 'args', 'env', 'url', 'headers']);
/** Already a variable, alone or after the scheme of an `Authorization` header. With a default it is not: that could be the secret. */
const PLACEHOLDER = /^(?:(?:bearer|basic|token)\s+)?\$\{([a-z_]\w*)\}$/i;
const EACH_NAME = /\$\{([A-Za-z_]\w*)\}/g;
/** Shorter ones, such as `true`, are in too many texts. */
const LEAST_TO_SEEK = 6;

/** A long word of letters and digits that no person would type: a token, or an id that works as one. */
const isToken = (word: string): boolean => /^[\w~+=-]{20,}$/.test(word) && /[a-z]/i.test(word) && word.replaceAll(/\D/g, '').length >= 3;
const isSecret = (word: string): boolean => isToken(word) || KEYS.some((key) => key.test(word));

/** Words, a part in quotes whole, and what is between them. */
const WORDS = new RegExp([String.raw`(?:"[^"]*"|'[^']*'|[^\s;])+`, String.raw`[\s;]+`].join('|'), 'g');

const isJson = (text: string): boolean => {
  try {
    return /^\s*[[{]/.test(text) && typeof JSON.parse(text) === 'object';
  } catch {
    return false;
  }
};

const asName = (text: string): string => text.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).join('_').replace(/^(?=\d|$)/, '_');

export function withoutValues(server: string, original: unknown): WithoutValues {
  const from = isRecord(original) ? original : {};
  const names = new Map<string, string>();
  const secrets = new Set<string>();
  /** Those the person's definition has already: another value never goes by one of them. */
  const taken = new Set([...JSON.stringify(from).matchAll(EACH_NAME)].map(([, name]) => name!));

  /** `value` as a variable; the same value has one name everywhere. */
  const hide = (value: string, wanted: string): string => {
    const known = PLACEHOLDER.exec(value);
    if (known) return value;
    const had = [...names].find(([, other]) => other === value)?.[0];
    let name = had ?? wanted;
    let next = 2;
    while (had === undefined && (names.has(name) || taken.has(name))) name = `${wanted}_${next++}`;
    names.set(name, value);
    if (value.length >= LEAST_TO_SEEK) secrets.add(value);
    return `\${${name}}`;
  };
  const nameOf = (...parts: string[]): string => asName([server, ...parts].join('_'));

  /** The user and password, the secrets of the query and any token in the path of an address. */
  const address = (text: string): string => {
    const start = text.indexOf('://');
    if (start < 1 || !/^[a-z][a-z0-9+.-]*$/i.test(text.slice(0, start))) return text;
    const after = text.slice(start + 3);
    const length = after.search(/[/?#]/);
    const [authority, rest] = length < 0 ? [after, ''] : [after.slice(0, length), after.slice(length)];
    const at = authority.lastIndexOf('@');
    const host = at < 0 ? authority : `${hide(authority.slice(0, at), nameOf('login'))}${authority.slice(at)}`;
    const tail = rest.split(/([/?&#])/).map((part) => {
      const equals = part.indexOf('=');
      const [name, value] = equals < 0 ? ['', part] : [part.slice(0, equals), part.slice(equals + 1)];
      if (value === '' || !(SECRET_WORD.test(name) || isSecret(value))) return part;
      return equals < 0 ? hide(value, nameOf('token')) : `${name}=${hide(value, nameOf(name))}`;
    });
    return `${text.slice(0, start + 3)}${host}${tail.join('')}`;
  };

  /** One word of an argument, after `before`. */
  const word = (text: string, before: string): string => {
    if (PLACEHOLDER.test(text)) return text;
    const [, name, value] = /^(-{0,2}[A-Za-z_][\w.-]*)=([\s\S]+)$/.exec(text) ?? [];
    if (value !== undefined) return `${name}=${SECRET_WORD.test(name!) ? hide(value, nameOf(name!)) : word(value, '')}`;
    if (before.startsWith('-') && !before.includes('=') && SECRET_WORD.test(before) && !text.startsWith('-')) return hide(text, nameOf(before));
    const plain = address(text);
    return plain === text && isSecret(text) ? hide(text, nameOf('token')) : plain;
  };
  const argument = (text: string, before: string): string => {
    const [, flag, given] = /^(--?[A-Za-z][\w.-]*)=(.+)$/s.exec(text) ?? [];
    if (given !== undefined) return `${flag}=${SECRET_WORD.test(flag!) ? hide(given, nameOf(flag!)) : argument(given, flag!)}`;
    // Any key of it may be one rein does not know.
    if (isJson(text)) return hide(text, nameOf(before || 'config'));
    // A header given as an argument: `Authorization: Bearer …`.
    const [name = '', ...rest] = text.split(':');
    const value = rest.join(':').trim();
    if (value !== '' && !value.startsWith('//') && /^[a-z][\w-]*$/i.test(name) && SECRET_WORD.test(name)) return `${name}: ${hide(value, nameOf(name))}`;
    if (!/[\s;]/.test(text)) return word(text, before);
    let last = '';
    // Words of a shell's line, or the fields of a connection: what is in quotes stays whole.
    return (text.match(WORDS) ?? []).map((part) => {
      if (!/[^\s;]/.test(part)) return part;
      const shown = word(part, last);
      last = part;
      return shown;
    }).join('');
  };
  const each = (values: unknown, name: (key: string) => string): Json =>
    Object.fromEntries(Object.entries(isRecord(values) ? values : {}).map(([key, value]) => [key, hide(typeof value === 'string' ? value : JSON.stringify(value), name(key))]));
  /** What `env` or `headers` holds may be said again in an argument. */
  const again = (text: string): string =>
    [...secrets].toSorted((a, b) => b.length - a.length).reduce((now, value) => now.replaceAll(value, () => hide(value, nameOf('value'))), text);

  const env = from.env === undefined ? {} : { env: each(from.env, asName) };
  const headers = from.headers === undefined ? {} : { headers: each(from.headers, (key) => nameOf(key)) };
  const args = Array.isArray(from.args) ? from.args.map(String) : [];
  const definition: Json = {
    ...(typeof from.type === 'string' ? { type: from.type } : {}),
    ...(typeof from.command === 'string' ? { command: word(again(from.command), '') } : {}),
    ...(Array.isArray(from.args) ? { args: args.map((text, at) => argument(again(text), args[at - 1] ?? '')) } : {}),
    ...env,
    ...(typeof from.url === 'string' ? { url: address(again(from.url)) } : {}),
    ...headers,
  };
  return {
    definition,
    variables: [...new Set([...JSON.stringify(definition).matchAll(EACH_NAME)].map(([, name]) => name!))],
    left: Object.keys(from).filter((key) => !KNOWN.has(key)),
    values: [...secrets],
  };
}

/** Whether `edited` still has a value where a variable belongs. Fields rein does not know are the person's to add. */
export function hasValues(server: string, edited: Json): boolean {
  const { definition, left } = withoutValues(server, edited);
  const kept = Object.entries(edited).filter(([key]) => !left.includes(key));
  return kept.length !== Object.keys(definition).length || kept.some(([key, value]) => JSON.stringify(value) !== JSON.stringify(definition[key]));
}
