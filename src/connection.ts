/**
 * The address and the credential of a Claude Code session (ADR 0012, section 10): rein works them
 * out from what the user chose, outside the repository, and passes them in `--settings`, which Claude
 * Code puts above the repository's files, at the start and during the session. A credential is never
 * in the JSON, since arguments are visible to other processes: its variable is left alone.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalizedError } from './args.js';
import { claudeConfigDir } from './claude-store.js';

export const ADDRESS_VAR = 'ANTHROPIC_BASE_URL';
/** The variables that hold a credential: a session leaves the ones the user has alone, and fixes the others as empty (ADR 0012, section 10). */
export const CREDENTIAL_ENV = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS'];

/**
 * An account variable: one that can change the address, the credential or the account of a session.
 * A team's sessions run without any of them from the terminal (ADR 0012, section 10).
 */
export function isAccountVar(name: string): boolean {
  return /^(ANTHROPIC_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_)/.test(name) || name === 'CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR' || name === 'CLAUDE_SECURESTORAGE_CONFIG_DIR';
}

/** A model name (`ANTHROPIC_MODEL` and the like): an account variable that is removed from a team without a stop. */
export function isModelVar(name: string): boolean {
  return name.startsWith('ANTHROPIC_') && name.includes('_MODEL');
}

/** Where the address of a session came from: a `--settings` the user typed, their `settings.json`, the terminal, or nowhere (a claude.ai account). */
export type AddressOrigin = 'flag' | 'settings' | 'shell' | 'none';

type Json = Record<string, unknown>;

/** The folder's `settings.json`: where the user's own address, credential and `apiKeyHelper` are. */
export function userSettingsFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(claudeConfigDir(env), 'settings.json');
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * What a value of an `env` block that is not text becomes: Claude Code turns a list or a number into text
 * and uses it, so it counts as set, and as nothing the user wrote.
 */
export const NOT_TEXT = '\u0000not-text';

/**
 * The `env` of a settings file, as the file's author wrote it. A variable the file sets to `""` is in it,
 * since Claude Code takes that as set: the first place that sets a variable decides it, even to nothing.
 */
export function settingsEnv(settings: Json | undefined): Record<string, string> {
  const env = settings?.env;
  if (!isObject(env)) return {};
  return Object.fromEntries(Object.entries(env).map(([name, value]) => [name, typeof value === 'string' ? value : NOT_TEXT]));
}

/**
 * `file` as JSON. A damaged file stops rein with a fixed message: the parser's own would quote a
 * piece of the file, which could be a key (ADR 0012, T22). Undefined when there is no such file.
 */
export function readSettingsFile(file: string): Json | undefined {
  let text: string;
  try {
    // A byte order mark at the start is part of the file for Claude Code, which reads it as JSON all the same.
    text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw new LocalizedError(`Could not read ${file}.`, (t) => t.connection.unreadable(file));
  }
  try {
    const data: unknown = JSON.parse(text);
    if (isObject(data)) return data;
  } catch {
    // The message of a parse error is left out on purpose.
  }
  throw new LocalizedError(`${file} is not valid JSON.`, (t) => t.connection.invalidJson(file));
}

/** The user's `settings.json`, `{}` when there is none. */
export function readUserSettings(env: NodeJS.ProcessEnv = process.env): Json {
  return readSettingsFile(userSettingsFile(env)) ?? {};
}

/** The `--settings` the user typed, taken out of the arguments before any `--`. */
export interface SettingsFlag {
  /** The arguments without it. */
  passthrough: string[];
  /** What it holds; undefined when the user gave none. */
  object?: Json;
  /** Whether it was a file, so the result goes in a file too (it may hold a key). */
  file?: string;
}

/** The last `--settings` of `passthrough` (before any `--`), as `--settings x` or `--settings=x`; every one is taken out. */
export function takeSettingsFlag(passthrough: string[], cwd: string = process.cwd()): SettingsFlag {
  const kept: string[] = [];
  let value: string | undefined;
  for (let i = 0; i < passthrough.length; i++) {
    const arg = passthrough[i]!;
    if (arg === '--') {
      kept.push(...passthrough.slice(i));
      break;
    }
    if (arg === '--settings') {
      value = passthrough[++i] ?? '';
    } else if (arg.startsWith('--settings=')) {
      value = arg.slice('--settings='.length);
    } else {
      kept.push(arg);
    }
  }
  if (value === undefined) return { passthrough: kept };
  if (value.trimStart().startsWith('{')) {
    try {
      const data: unknown = JSON.parse(value);
      if (isObject(data)) return { passthrough: kept, object: data };
    } catch {
      // Not quoted: the text may hold a key.
    }
    throw new LocalizedError('The --settings you gave is not valid JSON.', (t) => t.connection.flagInvalid);
  }
  const file = resolve(cwd, value);
  const object = readSettingsFile(file);
  if (!object) throw new LocalizedError(`Could not read ${file}.`, (t) => t.connection.unreadable(file));
  return { passthrough: kept, object, file };
}

/**
 * What the account of a session is, worked out once: the address, and which credential variables the
 * user has.
 */
export interface Connection {
  address: string;
  origin: AddressOrigin;
  /** The credential variables the user has, wherever they are set: left alone. */
  credentials: string[];
}

export interface ConnectionContext {
  /**
   * The session is a team's: it takes only the `settings.json` of its Claude Code folder, no `--settings` of the user and nothing from the
   * environment (ADR 0012, section 10).
   */
  team?: boolean;
}

/** The host of an address, to show: no user, password or control characters. Empty when it has none. */
export function hostOf(address: string): string {
  try {
    return new URL(address).host.replace(/[^\x21-\x7e]/g, '');
  } catch {
    return '';
  }
}

function checkAddress(address: string): void {
  let url: URL | undefined;
  try {
    url = new URL(address);
  } catch {
    // Not an address.
  }
  if (!url) throw new LocalizedError('The gateway address is not a URL.', (t) => t.connection.badAddress);
  if (url.username || url.password) {
    throw new LocalizedError('The gateway address has a user or password in it.', (t) => t.connection.addressSecret);
  }
}

/** True inside a Claude Code session: its `Bash` tool and what a hook runs have `CLAUDECODE`. */
export function insideSession(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.CLAUDECODE);
}

/**
 * Which address and credentials the user chose. For each variable, the first that has it: the
 * `--settings` the user typed, the `settings.json` of the Claude Code folder, rein's own environment
 * (Claude Code's order without the repository). A team's session takes only the folder's `settings.json`.
 * Started inside another session, rein takes nothing from the environment either: a value there that neither of the
 * other two gave may be the project's, so rein stops (ADR 0012, section 10).
 */
export function resolveConnection(env: NodeJS.ProcessEnv, user: Json, flag: Json | undefined, context: ConnectionContext = {}): Connection {
  const team = context.team === true;
  const flagEnv = team ? {} : settingsEnv(flag);
  const userEnv = settingsEnv(user);
  const shell = team ? {} : env;
  if (!team && insideSession(env)) {
    for (const name of [ADDRESS_VAR, ...CREDENTIAL_ENV]) {
      if (env[name] && flagEnv[name] === undefined && userEnv[name] === undefined) {
        throw new LocalizedError(`This session's environment has ${name}, which neither --settings nor your settings.json set.`, (t) => t.connection.onlyInEnvironment(name));
      }
    }
  }

  let origin: AddressOrigin = 'none';
  let address = '';
  // The first place that sets the address decides it, an empty one too: it is how a claude.ai account is chosen.
  if (flagEnv[ADDRESS_VAR] !== undefined) {
    ({ origin, address } = { origin: 'flag', address: flagEnv[ADDRESS_VAR] });
  } else if (userEnv[ADDRESS_VAR] !== undefined) {
    ({ origin, address } = { origin: 'settings', address: userEnv[ADDRESS_VAR] });
  } else if (shell[ADDRESS_VAR]) {
    ({ origin, address } = { origin: 'shell', address: shell[ADDRESS_VAR]! });
  }
  if (address) checkAddress(address);

  const credentials: string[] = [];
  for (const name of CREDENTIAL_ENV) {
    const written = flagEnv[name] ?? userEnv[name];
    // Set to nothing in the user's own settings: the user has none, and the terminal's does not count.
    if (written !== undefined) {
      if (written !== '') credentials.push(name);
    } else if (shell[name]) {
      credentials.push(name);
    }
  }
  return { address, origin, credentials };
}

/**
 * The command that runs the user's `apiKeyHelper` from their `settings.json`, without copying the helper (it may hold the key in its text).
 * `address` is the one that file had when the session started: the session's address is fixed, so a key from a file that now has another is
 * not given (ADR 0012, section 10).
 */
export function apiKeyCommand(file: string, address: string, node: string = process.execPath, script: string = fileURLToPath(new URL('./hooks/api-key.js', import.meta.url))): string {
  const word = (text: string): string => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`);
  return [node, script, file, address].map(word).join(' ');
}

/**
 * The values rein fixes in a session's `--settings` (ADR 0012, section 10): the address, `""` for every
 * credential variable the user does not have, and the user's `apiKeyHelper` (if they have one) through a script, or `""`.
 * No credential is in it. Writes nothing.
 */
export function fixedSettings(connection: Connection, user: Json, flag: Json | undefined, file: string): Json {
  const env: Record<string, string> = { [ADDRESS_VAR]: connection.address };
  for (const name of CREDENTIAL_ENV) if (!connection.credentials.includes(name)) env[name] = '';
    const settings: Json = { env };
  // The user's own helper stays whatever the address is: without it a claude.ai account would take the place of their key.
  const helper = typeof user.apiKeyHelper === 'string' && user.apiKeyHelper !== '';
  if (typeof flag?.apiKeyHelper !== 'string') settings.apiKeyHelper = helper ? apiKeyCommand(file, settingsEnv(user)[ADDRESS_VAR] ?? '') : '';
  return settings;
}

/**
 * One `--settings` for a session: the user's own (`flag`), then `extra` (the lead's guard), then the
 * fixed values, which add to their `env` and win only where the user typed none of their own.
 */
export function joinSettings(fixed: Json, flag?: Json, extra?: Json): Json {
  const env = { ...(isObject(flag?.env) ? flag.env : {}), ...(isObject(extra?.env) ? extra.env : {}), ...(fixed.env as Json) };
  return { ...flag, ...extra, ...fixed, env, ...(typeof flag?.apiKeyHelper === 'string' ? { apiKeyHelper: flag.apiKeyHelper } : {}) };
}

/** The value of `--settings` when the user gave a file: it is written to a file of mode 600 when the session starts, not passed as text. */
export const SETTINGS_FILE_PREFIX = 'rein-settings-file:';

/** The names of variables whose value is never shown in a command line: a key, a token, a secret, a password or headers. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|HEADERS/i;

/** What a command line shows of a `--settings` value: no credential, and no file's content. */
export function shownSettings(value: string): string {
  if (value.startsWith(SETTINGS_FILE_PREFIX)) return "<your file + rein's fixed values>";
  try {
    const data: unknown = JSON.parse(value);
    if (!isObject(data)) return value;
    const env = isObject(data.env) ? Object.fromEntries(Object.entries(data.env).map(([name, text]) => [name, SECRET_NAME.test(name) && text !== '' ? '<hidden>' : text])) : data.env;
    const helper = typeof data.apiKeyHelper === 'string' && data.apiKeyHelper !== '' && !data.apiKeyHelper.includes('api-key.js') ? '<hidden>' : data.apiKeyHelper;
    return JSON.stringify({ ...data, ...(env === undefined ? {} : { env }), ...(helper === undefined ? {} : { apiKeyHelper: helper }) });
  } catch {
    return '<hidden>';
  }
}
