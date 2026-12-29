/**
 * What a project's own settings do to the address and credential of a session (ADR 0012, section 6).
 * rein fixes both in `--settings`, so a project's `.claude/settings.json` no longer changes them: this
 * finds out whether a project tried, and what to do. A gateway or credential in `settings.local.json`
 * stops the start, since that file is the user's own; one in `settings.json` is asked about once, and
 * the answer is kept in the project's record until a host, a variable or the Claude Code folder changes (a proxy's host is not kept: the
 * project's proxy is never used, so only the variable names matter).
 */
import { join } from 'node:path';
import { byCode } from './by-code.js';
import { LocalizedError } from './errors.js';
import { claudeConfigDir } from './claude-store.js';
import {
  ADDRESS_VAR,
  CREDENTIAL_ENV,
  hasSecret,
  hostOf,
  insideSession,
  NETWORK_ENV,
  PROXY_ENV,
  isNone,
  userNetworkValue,
  readSettingsFile,
  readUserSettings,
  resolveConnection,
  settingsEnv,
  takeSettingsFlag,
  type Connection,
} from './connection.js';
import { checkoutRoot, realRoot, repositoryRoot } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import type { AcceptedConnection } from './project.js';
import { acceptConnection, acceptedConnections } from './project-answers.js';

type Json = Record<string, unknown>;

/** What a project's file may set that decides where the session goes or with which key. */
const HELPER_VAR = 'apiKeyHelper';

/** The variables rein checks in a project's files. */
const CHECKED = [ADDRESS_VAR, ...CREDENTIAL_ENV, ...NETWORK_ENV];

/** The checked variable `name` stands for: Windows reads any capitals as the same one, so an odd spelling counts as the usual one. */
const usual = (name: string): string => CHECKED.find((one) => one === name) ?? CHECKED.find((one) => one.toUpperCase() === name.toUpperCase()) ?? name;

/** A project file that sets something of the user's connection. */
interface ProjectFile {
  path: string;
  /** `settings.local.json`: only the user's own. */
  local: boolean;
  /** The variables it sets that are not what the user has. */
  variables: string[];
  /** The hosts of the addresses it sets. */
  hosts: string[];
  /** The ones of `variables` that hold the user's own credential. */
  credentials: string[];
  /** The ones of `variables` that are a proxy or a certificate. */
  network: string[];
  /** The ones of `network` that are a proxy of the user's with a password in it. */
  secrets: string[];
  /** The hosts of the proxies it sets, without a user or a password. */
  proxyHosts: string[];
  /** Whether it turns certificate checks off (`NODE_TLS_REJECT_UNAUTHORIZED=0`). */
  checksOff: boolean;
}

/** The project's settings files a session in `cwd` reads: both of its folder, and the `settings.local.json` of the main checkout. */
export function projectFiles(cwd: string): { path: string; local: boolean }[] {
  const folders = [...new Set([cwd, checkoutRoot(cwd)])];
  const files = folders.flatMap((folder) => [
    { path: join(folder, '.claude', 'settings.json'), local: false },
    { path: join(folder, '.claude', 'settings.local.json'), local: true },
  ]);
  const main = repositoryRoot(cwd);
  if (main !== undefined && !folders.includes(main)) files.push({ path: join(main, '.claude', 'settings.local.json'), local: true });
  return files;
}

/** What the user has for `name`: the value in their own `--settings`, `settings.json` or shell; undefined when the session cannot tell. */
function userValue(name: string, connection: Connection, user: Json, flag: Json | undefined, env: NodeJS.ProcessEnv, team?: boolean): string | undefined {
  if (name === ADDRESS_VAR) return connection.address;
  // A team's own values are its folder's: the terminal's do not count.
  return settingsEnv(flag)[name] ?? settingsEnv(user)[name] ?? (team || insideSession(env) ? undefined : env[name]);
}

function inspectFile(file: { path: string; local: boolean }, connection: Connection, user: Json, flag: Json | undefined, env: NodeJS.ProcessEnv, team?: boolean, recorded?: Record<string, string>): ProjectFile | undefined {
  // A file that is there and that rein cannot read, or reads as something else than Claude Code does, stops the start:
  // what rein cannot interpret it cannot compare with the user's own values.
  const json = readSettingsFile(file.path);
  if (!json) return undefined;
  if (json.env !== undefined && (typeof json.env !== 'object' || json.env === null || Array.isArray(json.env))) {
    throw new LocalizedError(`Could not read ${file.path}.`, (t) => t.connection.unreadable(file.path));
  }
  const set = settingsEnv(json);
  // A proxy or a certificate counts only when its value is not the user's (or none, when the user has none).
  const written = Object.keys(set);
  const network = written.filter((name) => {
    const known = usual(name);
    if (!NETWORK_ENV.includes(known)) return false;
    const theirs = set[name]!;
    const mine = userNetworkValue(known, env, user, flag, team, recorded);
    return theirs !== mine && !(isNone(known, theirs) && isNone(known, mine));
  });
  const variables = written.filter((name) => {
    const known = usual(name);
    if (known !== ADDRESS_VAR && !CREDENTIAL_ENV.includes(known)) return false;
    const theirs = set[name]!;
    const mine = userValue(known, connection, user, flag, env, team);
    // The session cannot tell the user's own key (it is in the terminal): anything the project sets over it counts, an empty one too.
    if (mine === undefined) return connection.credentials.includes(known) || theirs !== '';
    return theirs !== mine;
  });
  const own = flag?.[HELPER_VAR] ?? user[HELPER_VAR];
  const theirHelper = json[HELPER_VAR];
  if (theirHelper !== undefined && theirHelper !== '' && theirHelper !== own) variables.push(HELPER_VAR);
  if (!variables.length && !network.length) return undefined;
  const hosts = variables.filter((name) => usual(name) === ADDRESS_VAR).map((name) => hostOf(set[name]!) || '?');
  const secrets = network.filter((name) => connection.secrets.includes(usual(name)));
  const proxyHosts = network.filter((name) => PROXY_ENV.includes(usual(name)) && set[name] !== '').filter((name) => !hasSecret(usual(name), set[name]!)).map((name) => hostOf(set[name]!)).filter(Boolean);
  const checksOff = network.some((name) => usual(name) === 'NODE_TLS_REJECT_UNAUTHORIZED' && set[name] === '0');
  return { path: file.path, local: file.local, variables: [...variables, ...network], hosts, credentials: variables.filter((name) => connection.credentials.includes(usual(name))), network, secrets, proxyHosts, checksOff };
}

/** What to do about a project's files for a session in `cwd`. */
export type ProjectVerdict =
  | { kind: 'ok' }
  | { kind: 'stop'; error: LocalizedError }
  | { kind: 'ask'; what: 'gateway' | 'credential' | 'network'; lines: (t: MenuTexts) => string[]; question: (t: MenuTexts) => string; entry: AcceptedConnection; file: string };

const sorted = (names: string[]): string[] => [...new Set(names)].toSorted(byCode);
const join2 = (names: string[]): string => sorted(names).join(', ');

/** What the project's files carry: an address, else a credential, else only network settings. */
function sharedKind(variables: readonly string[]) {
  const known = variables.map(usual);
  if (known.includes(ADDRESS_VAR)) return 'gateway' as const;
  return known.some((name) => !NETWORK_ENV.includes(name)) ? ('credential' as const) : ('network' as const);
}

export function inspectProject({ cwd, connection, user, flag, env, team, network: recorded, repoOnly }: Inspected): ProjectVerdict {
  let found: ProjectFile[];
  try {
    found = projectFiles(cwd)
      // Under `--repo-only` Claude Code reads no `settings.local.json`, and rein passes nothing of an account from one (ADR 0028).
      .filter((file) => !(repoOnly && file.local))
      .map((file) => inspectFile(file, connection, user, flag, env, team, recorded))
      .filter((file): file is ProjectFile => file !== undefined);
  } catch (err) {
    if (err instanceof LocalizedError) return { kind: 'stop', error: err };
    throw err;
  }
  const stop = (message: string, localized: (t: MenuTexts) => string): ProjectVerdict => ({ kind: 'stop', error: new LocalizedError(message, localized) });

  // On native Windows the name a file writes may be set after the one rein fixes, and win over it: asking is not enough there.
  const odd = process.platform === 'win32' ? found.find((file) => file.variables.some((name) => usual(name) !== name)) : undefined;
  if (odd) {
    const written = odd.variables.filter((name) => usual(name) !== name);
    const [names, instead] = [join2(written), join2(written.map(usual))];
    return stop(`${odd.path} sets ${names}, which Windows reads as ${instead}.`, (t) => t.connection.projectSpelling(odd.path, names, instead));
  }

  const ownKey = found.find((file) => file.credentials.length);
  if (ownKey) {
    const names = join2(ownKey.credentials);
    return stop(`${ownKey.path} sets ${names}, which holds your own key.`, (t) => t.connection.projectCredential(ownKey.path, names));
  }
  // A proxy of the user's with a password is left alone, so the project's would win over it: rein does not go on, and does not show it.
  const secret = found.find((file) => file.secrets.length);
  if (secret) {
    const names = join2(secret.secrets);
    return stop(`${secret.path} sets ${names}, which you have with a user or a password.`, (t) => t.connection.projectSecret(secret.path, names));
  }
  const local = found.find((file) => file.local);
  if (local) {
    const names = join2(local.variables);
    return stop(`${local.path} sets its own gateway, credential, proxy or certificate (${names}).`, (t) => t.connection.projectLocal(local.path, names));
  }
  const shared = found.filter((file) => !file.local);
  if (!shared.length) return { kind: 'ok' };

  const variables = sorted(shared.flatMap((file) => file.variables));
  const network = shared.some((file) => file.network.length);
  const proxy = shared.some((file) => file.network.some((name) => PROXY_ENV.includes(usual(name))));
  const hosts = sorted(shared.flatMap((file) => file.proxyHosts));
  const certs = shared.some((file) => file.network.map(usual).some((name) => !PROXY_ENV.includes(name) && name !== 'NODE_TLS_REJECT_UNAUTHORIZED'));
  const checksOff = shared.some((file) => file.checksOff);
  const project = sorted(shared.flatMap((file) => file.hosts));
  const yours = connection.address ? hostOf(connection.address) || '?' : '';
  const userHelper = flag?.[HELPER_VAR] ?? user[HELPER_VAR];
  const keys = sorted([...connection.credentials, ...(typeof userHelper === 'string' && userHelper !== '' ? [HELPER_VAR] : [])]);
  const entry: AcceptedConnection = { configDir: realRoot(claudeConfigDir(env)), project, yours, keys, variables };
  const kept = acceptedConnections(cwd, env).some((old) => JSON.stringify(old) === JSON.stringify(entry));
  if (kept) return { kind: 'ok' };
  const first = shared[0]!.path;
  // What the session uses, said as it is: a key of the user's is not "your claude.ai account".
  const signIn = keys.length ? 'key' : 'account';
  const goes = (t: MenuTexts): string => t.connection.projectGoes(yours ? 'gateway' : signIn, yours || keys.join(', '));
  const what = sharedKind(variables);
  return {
    kind: 'ask',
    what,
    entry,
    file: first,
    lines: (t) =>
      shared.flatMap((file) => {
        const own = file.variables.filter((name) => !file.network.includes(name));
        return [
          ...(own.length ? [t.connection.projectInfo(file.path, join2(own), file.hosts, goes(t))] : []),
          ...(file.network.length ? [t.connection.projectNetwork(file.path, join2(file.network), file.checksOff)] : []),
        ];
      }),
    question: (t) => (what === 'network' ? t.connection.projectNetworkQuestion(proxy, hosts, certs, checksOff) : t.connection.projectQuestion(what, goes(t), network)),
  };
}

/** Asks `question` and answers true for a yes; undefined when there is no terminal. */
export type Ask = (question: string, hint: string, yes: readonly string[]) => boolean;

export interface ProjectCheck {
  cwd: string;
  /** The session is a team's: the folder's values are the user's, and the terminal's are not. */
  team?: boolean;
  connection: Connection;
  user: Json;
  flag?: Json;
  env: NodeJS.ProcessEnv;
  /** A team's proxies and certificates from its record (`options.network`). */
  network?: Record<string, string>;
  texts: MenuTexts;
  /** Absent when there is no terminal to ask in. */
  ask?: Ask;
  /** What a session that asks nothing stops with, instead of the question about `file` (default: there is no terminal). */
  unasked?: (file: string) => LocalizedError;
  /** Where the lines before the question go. */
  say: (line: string) => void;
  /** The session is one of `--repo-only`. */
  repoOnly?: boolean;
}

/** What the check reads of a session. */
type Inspected = Pick<ProjectCheck, 'cwd' | 'connection' | 'user' | 'flag' | 'env' | 'team' | 'network' | 'repoOnly'>;

/** Stops with the reason, or asks once and keeps a yes. Throws when the session must not start. */
export function checkProject(check: ProjectCheck): void {
  const { cwd, env, texts, ask, unasked, say } = check;
  const verdict = inspectProject(check);
  if (verdict.kind === 'stop') throw verdict.error;
  if (verdict.kind === 'ok') return;
  if (!ask) throw unasked?.(verdict.file) ?? new LocalizedError(`${verdict.file} sets its own gateway, credential, proxy or certificate and there is no terminal to ask in.`, (t) => t.connection.projectNoTerminal(verdict.file));
  for (const line of verdict.lines(texts)) say(line);
  if (!ask(verdict.question(texts), texts.connection.answerHint, texts.connection.yesAnswers)) {
    throw new LocalizedError('Stopped: the project sets its own gateway, credential, proxy or certificate.', (t) => t.connection.projectDeclined);
  }
  acceptConnection(cwd, verdict.entry, env);
}

/** What `--print-cmd` says of the check, as a comment line: it asks and keeps nothing. Undefined when there is nothing to say. */
export function describeProject(check: Omit<ProjectCheck, 'ask' | 'say'>): string | undefined {
  const { texts } = check;
  const verdict = inspectProject(check);
  if (verdict.kind === 'ok') return undefined;
  if (verdict.kind === 'ask') return texts.connection.willAsk(verdict.what);
  try {
    throw verdict.error;
  } catch (err) {
    return texts.connection.willStop((err as LocalizedError).localized(texts));
  }
}

/** What a session in `cwd` is: the connection the user chose, to check the project's files against. */
export interface SessionProject {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** The arguments forwarded to claude: a `--settings` in them is the user's own. */
  passthrough?: string[];
  team?: boolean;
  /** A team's proxies and certificates from its record. */
  network?: Record<string, string>;
  texts: MenuTexts;
  ask?: Ask;
  unasked?: NonNullable<ProjectCheck['unasked']>;
  say: (line: string) => void;
  repoOnly?: boolean;
}

function sessionCheck(session: SessionProject): ProjectCheck {
  const { cwd, env, passthrough, team, network, texts, ask, unasked, say, repoOnly } = session;
  const user = readUserSettings(env);
  const flag = takeSettingsFlag(passthrough ?? [], cwd).object;
  const connection = resolveConnection(env, user, flag, { team, network });
  return { cwd, team, connection, user, flag, env, network, texts, ask, unasked, say, repoOnly };
}

/** Checks the project's files before a session starts in `cwd`: stops, or asks once. */
export function checkSessionProject(session: SessionProject): void {
  checkProject(sessionCheck(session));
}

/** Why no session can start in `cwd` whatever the person answers; undefined when none of the project's files says so. It asks and keeps nothing. */
export function projectRefusal(session: SessionProject): LocalizedError | undefined {
  const verdict = inspectProject(sessionCheck(session));
  return verdict.kind === 'stop' ? verdict.error : undefined;
}

/** The comment `--print-cmd` shows for the session, if the project's files would make rein ask or stop. */
export function describeSessionProject(session: SessionProject): string | undefined {
  return describeProject(sessionCheck(session));
}
