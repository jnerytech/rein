/**
 * The address and the credential of a Claude Code session (ADR 0012, section 10): rein works them
 * out from what the user chose, outside the repository, and passes them in `--settings`, which Claude
 * Code puts above the repository's files, at the start and during the session. A credential is never
 * in the JSON, since arguments are visible to other processes: its variable is left alone.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { byCode } from './by-code.js';
import { LocalizedError } from './errors.js';
import { claudeConfigDir } from './claude-store.js';
import type { MenuTexts } from './menu-texts.js';

export const ADDRESS_VAR = 'ANTHROPIC_BASE_URL';
/** The variables that hold a credential: a session leaves the ones the user has alone, and fixes the others as empty (ADR 0012, section 10). */
export const CREDENTIAL_ENV = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS'];

/** In the settings of a session with a profile: the profile's name and the origin of its gateway, as a JSON pair. */
export const SESSION_PROFILE_ENV = 'REIN_SESSION_PROFILE';

/** The proxies of a session, in both cases: Claude Code reads the lower-case ones too, so fixing only one case does not stop the other. */
export const PROXY_ENV = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'];
/** The certificate variables of a session: a project that sets them can make a false certificate pass, or show its own to a proxy. */
export const CERT_ENV = ['NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS', 'CLAUDE_CODE_CERT_STORE', 'CLAUDE_CODE_CLIENT_CERT', 'CLAUDE_CODE_CLIENT_KEY', 'CLAUDE_CODE_CLIENT_KEY_PASSPHRASE'];
/**
 * The network variables a session fixes (ADR 0012, section 10): at the user's value, or at none. They are the machine's network and not an
 * account, so they are not account variables: the terminal's reach a team's sessions.
 */
export const NETWORK_ENV = [...PROXY_ENV, ...CERT_ENV];

/** What a network variable is when the user has none: certificate checks on (`1`), and nothing for the others. */
export function networkNone(name: string): string {
  return name === 'NODE_TLS_REJECT_UNAUTHORIZED' ? '1' : '';
}

/** Whether `value` is no value for `name`: the check of certificates counts only when it is `0` (rein fixes `1` itself), the others when empty. */
export function isNone(name: string, value: string | undefined): boolean {
  return name === 'NODE_TLS_REJECT_UNAUTHORIZED' ? value !== '0' : value === undefined || value === '';
}

/**
 * Whether a network value is a secret: a proxy with an `@` anywhere in it (a user or a password, with or without a scheme: `user:pass@host:8080`),
 * or the passphrase of the client certificate's key. Such a value is never put in an argument, a record or a message, and its host is not shown.
 */
export function hasSecret(name: string, value: string): boolean {
  return PROXY_ENV.includes(name) ? value.includes('@') : name === 'CLAUDE_CODE_CLIENT_KEY_PASSPHRASE' && value !== '';
}

/**
 * An account variable: one that can change the address, the credential or the account of a session.
 * A team's sessions run without any of them from the terminal (ADR 0012, section 10).
 */
export function isAccountVar(name: string): boolean {
  // This one turns a tool on and chooses no provider; on Windows a person may well export it.
  if (name === 'CLAUDE_CODE_USE_POWERSHELL_TOOL') return false;
  return /^(ANTHROPIC_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_)/.test(name) || name === 'CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR' || name === 'CLAUDE_SECURESTORAGE_CONFIG_DIR';
}

/** The variables, such as a cloud provider's credentials, that say where the model is and how to sign in there, beside the account and network variables. */
export const PROVIDER_ENV = /^(?:AWS_|AZURE_|GOOGLE_|GCLOUD_|CLOUDSDK_|VERTEX_REGION_|CLOUD_ML_REGION$|CLAUDE_CODE_(?:SKIP_\w+_AUTH|API_KEY_HELPER_TTL_MS|SUBAGENT_MODEL)$)/;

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
  /** The network variables (`NETWORK_ENV`) at the user's value, or at none; the ones in `secrets` are not here. */
  network: Record<string, string>;
  /** The proxies of the user that have a user or a password in them: left alone, and never shown. */
  secrets: string[];
}

export interface ConnectionContext {
  /**
   * The session is a team's: it takes only the `settings.json` of its Claude Code folder, no `--settings` of the user and nothing from the
   * environment (ADR 0012, section 10).
   */
  team?: boolean;
  /**
   * A team's proxies and certificates from its record (ADR 0012, section 10): used after the folder's `settings.json`, and in place of the
   * environment. Without it a team takes them from the environment of the process, as the name suggestions do.
   */
  network?: Record<string, string>;
}

/** The host of an address, to show: no user, password or control characters. Empty when it has none. */
export function hostOf(address: string): string {
  try {
    return new URL(address).host.replaceAll(/[^\x21-\x7e]/g, '');
  } catch {
    return '';
  }
}

/** `scheme://host:port` of an address: never its user, password, path or query. `?` for one that is no address. */
export function addressOrigin(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return '?';
  }
  return `${url.protocol}//${url.hostname}:${url.port || (url.protocol === 'http:' ? '80' : '443')}`;
}

/** What `env` sets as the address of its cloud providers, in the order of the names; a Foundry resource by its name, and only by a name. */
export function cloudAddresses(env: NodeJS.ProcessEnv): string {
  return Object.keys(env)
    .filter((name) => /^ANTHROPIC_\w+_(BASE_URL|RESOURCE)$/.test(name) && env[name])
    .toSorted(byCode)
    .map((name) => (name.endsWith('_RESOURCE') && /^[\w-]+$/.test(env[name]!) ? env[name]! : addressOrigin(env[name]!)))
    .join(', ');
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

/** The switches of Claude Code's cloud providers (2.1.347: `claude auth status` says `third_party` for each), and the values that turn one on: `0`, `false` and the like do not. */
export const PROVIDER_SWITCHES = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  'CLAUDE_CODE_USE_MANTLE',
];
/** The other `CLAUDE_CODE_USE_*` switches Claude Code has, which do not change the account. */
export const HARMLESS_SWITCHES = ['CLAUDE_CODE_USE_CCR_V2', 'CLAUDE_CODE_USE_COWORK_PLUGINS', 'CLAUDE_CODE_USE_NATIVE_FILE_SEARCH', 'CLAUDE_CODE_USE_POWERSHELL_TOOL'];
const SWITCH_ON = /^\s*(1|true|yes|on)\s*$/i;
const SWITCH_OFF = /^\s*(0|false|no|off)\s*$/i;
/** The text Claude Code reads a value as: a string as it is, a number or boolean as its digits, an array joined (so `[1]` reads as `1`), anything else (an object, `null`, `undefined`) as nothing. */
const asText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return `${value}`;
  return Array.isArray(value) ? value.map(asText).join(',') : '';
};
/** Whether a value Claude Code reads as text (`1`, `true` are on; `0`, `false` are off) turns a switch on, or off; an object, `null` or `undefined` is neither. */
export const isSwitchOn = (value: unknown): boolean => SWITCH_ON.test(asText(value));
export const isSwitchOff = (value: unknown): boolean => SWITCH_OFF.test(asText(value));
/** Whether the `env` of a settings file turns `name` on: Claude Code reads the value as text (`1`, `true` and `[1]` are on; `0`, `false`, `null` and `[]` are not). */
export function switchedOn(settings: Record<string, unknown>, name: string): boolean {
  const env = settings.env;
  if (typeof env !== 'object' || env === null || Array.isArray(env)) return false;
  return isSwitchOn((env as Record<string, unknown>)[name]);
}

/**
 * True inside an agent's session, where nothing that only a person may do is done: Claude Code's `Bash` tool and what a
 * hook runs have `CLAUDECODE`, and a team's session has the run's id and, on another program, the member's name.
 */
export function insideSession(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.CLAUDECODE || env.REIN_TEAM_MEMBER || env.REIN_TEAM_RUN);
}

/** The other spelling of a proxy variable (`HTTPS_PROXY` and `https_proxy`), which Claude Code and the agents' tools read too. */
export function otherCase(name: string): string {
  return name === name.toUpperCase() ? name.toLowerCase() : name.toUpperCase();
}

/**
 * What the user has for a network variable, as text; its `networkNone` when they have none. The first that has it: the `--settings` they typed
 * (not for a team), their `settings.json`, then the environment of the process that starts the session (a team's: the record's `network`, if it
 * has one; it is the machine's network).
 * A value that is not text counts as none. The two spellings of a proxy are one name: the first place that sets either decides both, so a proxy the
 * user has in one spelling is theirs in both (Python and Node read either one, and fixing the other as empty would take the proxy from the agents'
 * commands). Two different values in one place each stay.
 */
export function userNetworkValue(name: string, env: NodeJS.ProcessEnv, user: Json, flag: Json | undefined, team?: boolean, recorded?: Record<string, string>): string {
  const places: (Record<string, string | undefined> | undefined)[] = [team ? undefined : settingsEnv(flag), settingsEnv(user), team && recorded ? recorded : env];
  const text = (spelling: string, value: string): string => (value === NOT_TEXT || isNone(spelling, value) ? networkNone(spelling) : value);
  for (const place of places) {
    if (!place) continue;
    const written = place[name] ?? (PROXY_ENV.includes(name) ? place[otherCase(name)] : undefined);
    if (written !== undefined) return text(name, written);
  }
  return networkNone(name);
}

/** Inside a session, an address, credential or proxy that only the environment has may be the project's: rein stops. */
function refuseOnlyInEnvironment(env: NodeJS.ProcessEnv, flagEnv: Record<string, string>, userEnv: Record<string, string>): void {
  for (const name of [ADDRESS_VAR, ...CREDENTIAL_ENV, ...NETWORK_ENV]) {
    // A proxy that the other spelling gives with the same value is no news: rein fixes both spellings.
    const same = (place: Record<string, string>): boolean => place[name] !== undefined || (PROXY_ENV.includes(name) && place[otherCase(name)] === env[name]);
    if (env[name] && !isNone(name, env[name]) && !same(flagEnv) && !same(userEnv)) {
      throw new LocalizedError(`This session's environment has ${name}, which neither --settings nor your settings.json set.`, (t) => t.connection.onlyInEnvironment(name));
    }
  }
}

/** The first place that sets the address decides it, an empty one too: it is how a claude.ai account is chosen. */
function addressOf(flagEnv: Record<string, string>, userEnv: Record<string, string>, shell: NodeJS.ProcessEnv): { origin: AddressOrigin; address: string } {
  if (flagEnv[ADDRESS_VAR] !== undefined) return { origin: 'flag', address: flagEnv[ADDRESS_VAR] };
  if (userEnv[ADDRESS_VAR] !== undefined) return { origin: 'settings', address: userEnv[ADDRESS_VAR] };
  if (shell[ADDRESS_VAR]) return { origin: 'shell', address: shell[ADDRESS_VAR]! };
  return { origin: 'none', address: '' };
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
  if (!team && insideSession(env)) refuseOnlyInEnvironment(env, flagEnv, userEnv);
  const { origin, address } = addressOf(flagEnv, userEnv, shell);
  if (address) checkAddress(address);

  // Set to nothing in the user's own settings: the user has none, and the terminal's does not count.
  const credentials = CREDENTIAL_ENV.filter((name) => {
    const written = flagEnv[name] ?? userEnv[name];
    return written === undefined ? Boolean(shell[name]) : written !== '';
  });
  const network: Record<string, string> = {};
  const secrets: string[] = [];
  for (const name of NETWORK_ENV) {
    const value = userNetworkValue(name, env, user, flag, team, context.network);
    if (hasSecret(name, value)) secrets.push(name);
    else network[name] = value;
  }
  return { address, origin, credentials, network, secrets };
}

/** What stands for a quote inside single quotes, for a POSIX shell. */
const ESCAPED_QUOTE = String.raw`'\''`;

/** A word for `sh`, quoted only when it needs to be: the helpers' commands pass through tmux and `sh`. */
function shellWord(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", ESCAPED_QUOTE)}'`;
}

/**
 * The command of a key helper of rein's, for the shell Claude Code runs `apiKeyHelper` in: `sh`, or `cmd.exe` on native
 * Windows. Double quotes do not keep every character from `cmd.exe` (`%NAME%` is still expanded), so a word with one of
 * those stops the start instead of being escaped. `address` says how to name that word: its value may carry a credential.
 */
function helperCommand(words: readonly string[], platform: NodeJS.Platform, address: { at: number; what: (texts: MenuTexts) => string }): string {
  if (platform !== 'win32') return words.map(shellWord).join(' ');
  return words
    .map((word, index) => {
      // A backslash at the end would take the closing quote with it.
      if (!/["%!&|<>^\p{Cc}]|(?:\\$)/u.test(word)) return `"${word}"`;
      // It may be refused for a control character, and some terminals obey those.
      const shown = word.replaceAll(/\p{Cc}/gu, (char) => String.raw`\x${char.codePointAt(0)!.toString(16).padStart(2, '0')}`);
      const what = index === address.at ? address.what : () => shown;
      throw new LocalizedError('rein cannot run the key helper on Windows: a word of its command cannot be quoted.', (t) => t.connection.unquotable(what(t)));
    })
    .join(' ');
}

/**
 * The command that runs the user's `apiKeyHelper` from their `settings.json`, without copying the helper (it may hold the key in its text).
 * `address` is the one that file had when the session started: the session's address is fixed, so a key from a file that now has another is
 * not given (ADR 0012, section 10).
 */
export function apiKeyCommand(file: string, address: string, node: string = process.execPath, script: string = fileURLToPath(new URL('./hooks/api-key.js', import.meta.url)), platform: NodeJS.Platform = process.platform): string {
  return helperCommand([node, script, file, address], platform, { at: 3, what: (t) => t.connection.inSettings(ADDRESS_VAR, file) });
}

/**
 * The command that runs the key helper of a profile from `.env` files (ADR 0018, section 5): the files, the origin the session
 * started with and the profile, all of them names and none a key.
 */
export function envKeyCommand(files: readonly string[], origin: string, profile: string, node: string = process.execPath, script: string = fileURLToPath(new URL('./hooks/env-key.js', import.meta.url)), platform: NodeJS.Platform = process.platform): string {
  return helperCommand([node, script, ...files, origin, profile], platform, { at: files.length + 2, what: (t) => t.connection.profileAddress(profile) });
}

/**
 * The values rein fixes in a session's `--settings` (ADR 0012, section 10): the address, `""` for every
 * credential variable the user does not have, the user's proxies and certificates (or none), and the user's `apiKeyHelper` (if they have one)
 * through a script, or `""`. No credential is in it, and no proxy with a password: those variables are left alone. Writes nothing.
 * The advisor is off in every one (the user's decision): this value wins over `advisorModel`, `--advisor` and what turns it back on.
 */
export function fixedSettings(connection: Connection, user: Json, flag: Json | undefined, file: string, keepToken = false): Json {
  const env: Record<string, string> = { [ADDRESS_VAR]: connection.address, CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1' };
  // `keepToken`: a profile in `token` mode puts `ANTHROPIC_AUTH_TOKEN` in the environment of `claude`, and a pin to `""` here would win over it (ADR 0018, section 5).
  for (const name of CREDENTIAL_ENV) if (!connection.credentials.includes(name) && !(keepToken && name === 'ANTHROPIC_AUTH_TOKEN')) env[name] = '';
  for (const name of NETWORK_ENV) if (!connection.secrets.includes(name)) env[name] = connection.network[name] ?? networkNone(name);
  const settings: Json = { env };
  // The user's own helper stays whatever the address is: without it a claude.ai account would take the place of their key.
  const helper = typeof user.apiKeyHelper === 'string' && user.apiKeyHelper !== '';
  if (typeof flag?.apiKeyHelper !== 'string') settings.apiKeyHelper = helper ? apiKeyCommand(file, settingsEnv(user)[ADDRESS_VAR] ?? '') : '';
  return settings;
}

/**
 * The lifetime a team's session asks of the prompt cache (`promptCacheTtl`): the one written in `files` (settings files, the one
 * Claude Code puts first at the front), else one hour where the requests go to Anthropic itself. Elsewhere rein asks nothing: a
 * gateway or provider that refuses the hour leaves a session with no answer. `env` is the session's own.
 */
export function teamCacheTtl(files: readonly Json[], address: string, env: Json): '5m' | '1h' | undefined {
  const written = [...files.map((file) => settingsEnv(file).CLAUDE_CODE_PROMPT_CACHE_TTL), ...files.map((file) => file.promptCacheTtl)];
  const chosen = written.find((value) => value === '5m' || value === '1h');
  if (chosen) return chosen;
  const elsewhere = PROVIDER_SWITCHES.some((name) => [{ env }, ...files].some((settings) => switchedOn(settings, name)));
  return !elsewhere && (!address || hostOf(address) === 'api.anthropic.com') ? '1h' : undefined;
}

/**
 * One `--settings` for a session: the user's own (`flag`), then `extra` (the lead's guard), then the
 * fixed values, which add to their `env` and win only where the user typed none of their own. `forced` is a
 * profile's (ADR 0018): it wins over all of them, and its deny rules are added to theirs.
 */
export function joinSettings(fixed: Json, flag?: Json, extra?: Json, forced?: Json): Json {
  const env = { ...(isObject(flag?.env) ? flag.env : {}), ...(isObject(extra?.env) ? extra.env : {}), ...(fixed.env as Json), ...(isObject(forced?.env) ? forced.env : {}) };
  const joined: Json = { ...flag, ...extra, ...fixed, env, ...(typeof flag?.apiKeyHelper === 'string' && !forced ? { apiKeyHelper: flag.apiKeyHelper } : {}) };
  if (!forced) return joined;
  // A profile's values win over everything typed or added (ADR 0018, section 5): its `apiKeyHelper` too, and its deny rules join the others.
  const denies = (settings?: Json): unknown[] => (isObject(settings?.permissions) && Array.isArray(settings.permissions.deny) ? settings.permissions.deny : []);
  const permissions = { ...(isObject(joined.permissions) ? joined.permissions : {}), ...(isObject(forced.permissions) ? forced.permissions : {}), deny: [...new Set([...denies(flag), ...denies(extra), ...denies(forced)])] };
  return { ...joined, ...forced, env, permissions };
}

/** The value of `--settings` when the user gave a file: it is written to a file of mode 600 when the session starts, not passed as text. */
export const SETTINGS_FILE_PREFIX = 'rein-settings-file:';

/** The names of variables whose value is never shown in a command line: a key, a token, a secret, a password or headers. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|HEADERS/i;

/** A proxy address to show: all of it is hidden when it has a user or a password (an `@` anywhere), host included. */
function hideProxyUser(text: unknown): unknown {
  return typeof text === 'string' && hasSecret('HTTPS_PROXY', text) ? '<hidden>' : text;
}

/** Whether a helper is rein's own, a command of names: as `sh` takes it, or as `cmd.exe` does, where the script must be rein's. */
function ownHelper(command: string): boolean {
  if (/^\S+ \S*\/hooks\/(api|env)-key\.js(\s|$)/.test(command)) return true;
  const script = /^"[^"]*" "([^"]*)"(\s|$)/.exec(command)?.[1];
  return script !== undefined && ['./hooks/api-key.js', './hooks/env-key.js'].some((own) => script === fileURLToPath(new URL(own, import.meta.url)));
}

/** An address with a user or a password before its host, or with a query, where a key can be. */
const URL_WITH_SECRET = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#\s]*@|[^?#\s]*\?)/i;

/** What a command line shows of one variable of a `--settings` value. */
function shownEnvValue(name: string, text: unknown): unknown {
  if (SECRET_NAME.test(name) && text !== '') return '<hidden>';
  if (typeof text === 'string' && URL_WITH_SECRET.test(text)) return '<hidden>';
  return PROXY_ENV.includes(name) ? hideProxyUser(text) : text;
}

/** As `SETTINGS_FILE_PREFIX`, for settings that rein built itself and a command line can show, with each secret hidden. */
export const SETTINGS_PRIVATE_PREFIX = 'rein-settings-private:';

/** The keys of the settings that are a command, which may have a key written in it. */
const COMMAND_KEYS = ['awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh'];

/** The variables of a private `--settings` value that are Claude Code's or rein's, shown as in any other; each other one is the user's, whatever its name says. */
const PROGRAMS_NAME = /^(ANTHROPIC|CLAUDE|REIN)_/;

/** What passes whole from the user's settings and may have a key in it: a command, an address, an option. */
const OF_THE_USER = ['statusLine', 'attribution', 'spinnerVerbs'];
/** The same, by name: which plugin or marketplace is shown, and nothing of it. */
const NAMED_OF_THE_USER = ['pluginConfigs', 'extraKnownMarketplaces'];

/** `holder` with the value of each of its names hidden, but for those `isShown` lets through. */
const namesOnly = (holder: Record<string, unknown>, isShown: (name: string) => boolean = () => false): Record<string, unknown> =>
  Object.fromEntries(Object.entries(holder).map(([name, value]) => [name, isShown(name) ? value : '<hidden>']));

/** A private `--settings` value as names and numbers: each list that may hold a key as the number of its entries, and no value of the user's (ADR 0036, section 4). */
function outlined(value: string): string {
  const data = JSON.parse(value) as Record<string, unknown>;
  const count = (holder: unknown, name: string): void => {
    const record = holder as Record<string, unknown> | undefined;
    const list = record?.[name];
    if (Array.isArray(list) && list.length > 0) record![name] = [`<${list.length} hidden>`];
  };
  for (const name of ['allow', 'deny', 'ask']) count(data.permissions, name);
  count(data.sandbox, 'excludedCommands');
  for (const name of ['allowedHttpHookUrls', 'deniedMcpServers', 'allowedMcpServers']) count(data, name);
  if (isObject(data.hooks)) for (const event of Object.keys(data.hooks)) count(data.hooks, event);
  for (const name of OF_THE_USER) if (data[name] !== undefined) data[name] = '<hidden>';
  for (const name of NAMED_OF_THE_USER) if (isObject(data[name])) data[name] = namesOnly(data[name]);
  if (isObject(data.env)) data.env = namesOnly(data.env, (name) => PROGRAMS_NAME.test(name));
  return JSON.stringify(data);
}

/** Whether a `--settings` value has something that no argument of a program may hold. */
export function holdsSecret(value: string): boolean {
  return shownSettings(value) !== value;
}

/** What a command line shows of a `--settings` value: no credential, no password of a proxy, no file's content, and of a private one no value of the user's. */
export function shownSettings(value: string): string {
  if (value.startsWith(SETTINGS_FILE_PREFIX)) return "<your file + rein's fixed values>";
  if (value.startsWith(SETTINGS_PRIVATE_PREFIX)) return shownSettings(outlined(value.slice(SETTINGS_PRIVATE_PREFIX.length)));
  try {
    const data: unknown = JSON.parse(value);
    if (!isObject(data)) return value;
    const env = isObject(data.env) ? Object.fromEntries(Object.entries(data.env).map(([name, text]) => [name, shownEnvValue(name, text)])) : data.env;
    const helper = typeof data.apiKeyHelper === 'string' && data.apiKeyHelper !== '' && !ownHelper(data.apiKeyHelper) ? '<hidden>' : data.apiKeyHelper;
    const commands = Object.fromEntries(COMMAND_KEYS.filter((key) => typeof data[key] === 'string' && data[key] !== '').map((key) => [key, '<hidden>']));
    return JSON.stringify({ ...data, ...commands, ...(env === undefined ? {} : { env }), ...(helper === undefined ? {} : { apiKeyHelper: helper }) });
  } catch {
    return '<hidden>';
  }
}
