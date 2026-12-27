/**
 * What the user allowed for a project's opencode members (ADR 0021, section 6): the providers, by name and host, and the
 * variables that pass to them; the providers logged in here, by name (ADR 0025, section 3); and the addresses of this
 * machine and of its network that the members may reach (section 5, item 6). It is kept in the user's own state folder,
 * never in a file of the repository, so a downloaded project cannot allow anything by itself. Only a person, in a
 * terminal outside any session, adds to it.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { RefusedError, StartRefused } from '../../errors.js';
import { insideSession } from '../../connection.js';
import { plain, writeJsonAtomic } from '../../fs-util.js';
import { reinStateDir } from '../../locations.js';
import { MENU_TEXTS } from '../../menu-texts.js';
import { lookupProject } from '../../project.js';
import type { Ask } from '../../project-connection.js';
import { canonicalHost, isNeverOpened, isPrivate } from './address.js';
import type { Api } from './api.js';
import type { Opened } from './network.js';
import { configuredAddresses } from './settings.js';
import { textsFor, type OpencodeTexts } from './texts.js';

/** The terms a person is sent to read before saying yes. */
const TERMS: Record<string, string> = {
  nvidia: 'https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf',
};

const NAME = /^[A-Za-z_]\w*$/;

interface Allowed {
  version: 1;
  /** `opens`: the host was on this machine or its network when the user said yes, so the members reach it. */
  providers: { provider: string; host: string; at: number; opens?: true }[];
  env: string[];
  /** The providers of a finished `rein opencode login`: the name alone, never the key. */
  logins: string[];
  open: (Opened & { at: number })[];
}

/** The private folder of a project's opencode members: their database, their logins and what rein writes for them. */
export function projectStateDir(cwd: string, env: NodeJS.ProcessEnv): string {
  // The key rein knows the project by: it follows one that was moved and linked, and another at the old folder gets its own.
  return join(reinStateDir(env), 'opencode', lookupProject(cwd, env).key);
}

const allowedPath = (cwd: string, env: NodeJS.ProcessEnv): string => join(projectStateDir(cwd, env), 'allowed.json');

/** A file that is missing or not rein's allows nothing. */
function read(cwd: string, env: NodeJS.ProcessEnv): Allowed {
  let data: Partial<Allowed> | null = null;
  try {
    data = JSON.parse(readFileSync(allowedPath(cwd, env), 'utf8')) as Partial<Allowed>;
  } catch {
    // Nothing was allowed yet.
  }
  const of = data?.version === 1 ? data : undefined;
  return {
    version: 1,
    providers: Array.isArray(of?.providers) ? of.providers.filter((one) => typeof one?.provider === 'string' && typeof one.host === 'string') : [],
    env: Array.isArray(of?.env) ? of.env.filter((name) => typeof name === 'string' && NAME.test(name)) : [],
    logins: Array.isArray(of?.logins) ? of.logins.filter((provider) => typeof provider === 'string') : [],
    open: Array.isArray(of?.open) ? of.open.filter((one) => typeof one?.host === 'string' && Number.isInteger(one.port)) : [],
  };
}

function write(cwd: string, env: NodeJS.ProcessEnv, allowed: Allowed): void {
  mkdirSync(projectStateDir(cwd, env), { recursive: true, mode: 0o700 });
  writeJsonAtomic(allowedPath(cwd, env), allowed);
}

export const acceptedNames = (cwd: string, env: NodeJS.ProcessEnv): string[] => read(cwd, env).env;

export const isAccepted = (cwd: string, provider: string, host: string, env: NodeJS.ProcessEnv): boolean =>
  read(cwd, env).providers.some((one) => one.provider === provider && one.host === host);

/** Keeps that a login of `provider` finished for this project. */
export function recordLogin(cwd: string, provider: string, env: NodeJS.ProcessEnv): void {
  const allowed = read(cwd, env);
  write(cwd, env, { ...allowed, logins: [...new Set([...allowed.logins, provider])] });
}

/** Takes `provider` out of the logins of this project; false when none was recorded. */
export function forgetLogin(cwd: string, provider: string, env: NodeJS.ProcessEnv): boolean {
  const allowed = read(cwd, env);
  if (!allowed.logins.includes(provider)) return false;
  write(cwd, env, { ...allowed, logins: allowed.logins.filter((one) => one !== provider) });
  return true;
}

/** Whether the user set up another program for this project: a login, or a yes to a provider (ADR 0025, section 3). */
export function usesOtherProgram(cwd: string, env: NodeJS.ProcessEnv): boolean {
  const { providers, logins } = read(cwd, env);
  return providers.length > 0 || logins.length > 0;
}

/** Lets a variable of the user's pass to this project's members. */
export function addName(cwd: string, name: string, env: NodeJS.ProcessEnv, terminal: boolean, lang?: string): void {
  const t = textsFor(lang);
  if (!terminal || insideSession(env)) throw new RefusedError(t.nameNeedsTerminal);
  if (!NAME.test(name)) throw new RefusedError(t.badName(plain(name)));
  const allowed = read(cwd, env);
  write(cwd, env, { ...allowed, env: [...new Set([...allowed.env, name])] });
}

/** `host` or `host:port` as a consent keeps it, or `http://host:port`, as an address to open. */
function addressOf(kept: string): Opened | undefined {
  const written = kept.includes('://') ? kept : `https://${kept}`;
  if (!URL.canParse(written)) return undefined;
  const { protocol, hostname, port } = new URL(written);
  const host = canonicalHost(hostname);
  return host === undefined ? undefined : { host, port: Number(port || (protocol === 'http:' ? 80 : 443)) };
}

/** Every address the system gives for a name, asked from a process of its own: the question of a consent does not wait. */
function looked(name: string): string[] {
  const script = 'require("node:dns").lookup(process.argv[1],{all:true},(err,found)=>process.stdout.write(JSON.stringify((found??[]).map((one)=>one.address))))';
  const done = spawnSync(process.execPath, ['-e', script, name], { encoding: 'utf8', timeout: 10_000 });
  try {
    return JSON.parse(done.stdout) as string[];
  } catch {
    return [];
  }
}

/** Whether `host` is this machine or one of its network, so that a member reaches it only if opened. */
function isLocal(host: string, lookup: (name: string) => string[]): boolean {
  const found = isIP(host) ? [host] : lookup(host);
  return found.some((address) => isPrivate(address) && !isNeverOpened(address));
}

/** What the members on `provider` reach of this machine and its network: the user's list, and the provider's own address. */
export function openedFor(cwd: string, provider: string, env: NodeJS.ProcessEnv): Opened[] {
  const { providers, open } = read(cwd, env);
  const own = providers.filter((one) => one.provider === provider && one.opens).flatMap((one) => addressOf(one.host) ?? []);
  return [...open.map(({ host, port }) => ({ host, port })), ...own];
}

export const openedAddresses = (cwd: string, env: NodeJS.ProcessEnv): Opened[] => read(cwd, env).open.map(({ host, port }) => ({ host, port }));

export const writtenAddress = ({ host, port }: Opened): string => {
  const name = isIP(host) === 6 ? `[${host}]` : host;
  return `${name}:${port}`;
};

/** `host:port` as a person types it: one host, never a range or `*`, and one port. */
function typedAddress(typed: string): Opened | undefined {
  const found = /^(\[[^\]]*\]|[^:]*):(\d{1,5})$/.exec(typed);
  const host = found && canonicalHost(found[1]!);
  const port = Number(found?.[2]);
  return host && /^[A-Za-z0-9._:-]+$/.test(host) && port >= 1 && port <= 65535 ? { host, port } : undefined;
}

export interface OpenRequest {
  cwd: string;
  /** `host:port`. */
  address: string;
  env: NodeJS.ProcessEnv;
  terminal: boolean;
  lang?: string;
  ask?: Ask;
}

const isSame = (one: Opened, other: Opened): boolean => one.host === other.host && one.port === other.port;

/** The terminal and the address a change to the opened list takes. */
function changeOf({ address, env, terminal, lang }: OpenRequest): { t: OpencodeTexts; wanted: Opened } {
  const t = textsFor(lang);
  if (!terminal || insideSession(env)) throw new RefusedError(t.openNeedsTerminal);
  const wanted = typedAddress(address);
  if (!wanted) throw new RefusedError(t.badAddress(plain(address)));
  return { t, wanted };
}

/** Lets this project's members reach an address of this machine or of its network, after a yes. */
export function openAddress(request: OpenRequest): void {
  const { cwd, env, lang, ask } = request;
  const { t, wanted } = changeOf(request);
  const named = writtenAddress(wanted);
  if (isIP(wanted.host) && isNeverOpened(wanted.host)) throw new RefusedError(t.neverOpened(named));
  if (!ask) throw new RefusedError(t.openNeedsTerminal);
  const words = MENU_TEXTS[lang === 'pt-BR' ? 'pt-BR' : 'en'].connection;
  if (!ask(t.open(named), words.answerHint, words.yesAnswers)) throw new RefusedError(t.notOpened(named));
  const allowed = read(cwd, env);
  write(cwd, env, { ...allowed, open: [...allowed.open.filter((one) => !isSame(one, wanted)), { ...wanted, at: Date.now() }] });
}

/** Takes an address out of the list; false when it is not there. */
export function closeAddress(request: OpenRequest): boolean {
  const { cwd, env } = request;
  const { wanted } = changeOf(request);
  const allowed = read(cwd, env);
  const open = allowed.open.filter((one) => !isSame(one, wanted));
  if (open.length === allowed.open.length) return false;
  write(cwd, env, { ...allowed, open });
  return true;
}

export interface ConsentQuestion {
  cwd: string;
  provider: string;
  /** Every host the provider's code can go to (`providerHosts`). */
  hosts: readonly string[];
  env: NodeJS.ProcessEnv;
  lang?: string;
  /** Asks a yes or no question; undefined without a terminal. */
  ask?: Ask;
  /** What the person runs to be asked, for a refusal. */
  command: string;
  lookup?: (name: string) => string[];
}

/** Asks once for each project, provider and host. Throws unless every host is allowed afterwards. */
export function askConsent({ cwd, provider, hosts, env, lang, ask, command, lookup = looked }: ConsentQuestion): void {
  const added = hosts.filter((host) => !isAccepted(cwd, provider, host, env));
  if (added.length === 0) return;
  const t = textsFor(lang);
  const named = plain(hosts.join(', '));
  if (!ask || insideSession(env)) throw new RefusedError(t.consentNeedsTerminal(plain(provider), named, command));
  const words = MENU_TEXTS[lang === 'pt-BR' ? 'pt-BR' : 'en'].connection;
  const local = new Set(added.filter((host) => {
    const address = addressOf(host);
    return address !== undefined && isLocal(address.host, lookup);
  }));
  const opens = local.size ? ` ${t.consentOpens(plain([...local].join(', ')))}` : '';
  if (!ask(`${t.consent(plain(provider), named, TERMS[provider])}${opens}`, words.answerHint, words.yesAnswers)) throw new RefusedError(t.declined(plain(provider)));
  const allowed = read(cwd, env);
  write(cwd, env, { ...allowed, providers: [...allowed.providers, ...added.map((host) => ({ provider, host, at: Date.now(), ...(local.has(host) ? { opens: true as const } : {}) }))] });
}

/** How long one of the server's lists is waited for: its first answer for a folder can come before that folder is loaded. */
const LISTED_TRIES = 10;
const LISTED_POLL_MS = 300;

/** The entries of the server's list at `route` for `cwd` that are `wanted`; empty when none comes. */
export async function listed<T>(api: Pick<Api, 'call'>, route: string, cwd: string, wanted: (one: T) => boolean): Promise<T[]> {
  for (let tries = 1; ; tries++) {
    const answer = (await api.call('GET', `${route}?location%5Bdirectory%5D=${encodeURIComponent(cwd)}`)) as { data?: T[] } | undefined;
    const found = answer?.data?.filter(wanted) ?? [];
    if (found.length > 0 || tries === LISTED_TRIES) return found;
    await new Promise((resolve) => setTimeout(resolve, LISTED_POLL_MS));
  }
}

/** What the server says of a provider, a model or a variant of one that names an address. Nothing else is read: it may hold a key. */
interface Sends {
  settings?: { baseURL?: unknown };
}

/** Where `address` sends, as the consent names and keeps it: the host alone over https, with the scheme otherwise, so a change to plain http is asked. */
function hostOf(address: unknown): string | undefined {
  // One with a placeholder opencode fills in says nothing yet.
  if (typeof address !== 'string' || address.includes('{') || !URL.canParse(address)) return undefined;
  const { protocol, host } = new URL(address);
  if (host === '') return undefined;
  return protocol === 'https:' ? host : `${protocol}//${host}`;
}

/**
 * Every host the provider's code can go to, from the server's own lists: the provider's address, and the one of each of
 * its models and their variants, which opencode lets differ. Every model counts, since a subagent or opencode's own
 * helper agents may use another one. With them, the addresses the settings files give it (`configured`), which the lists
 * do not show for a provider opencode already knows. Undefined when one of them cannot be told.
 */
export async function providerHosts(api: Pick<Api, 'call'>, cwd: string, provider: string, configured: readonly unknown[]): Promise<string[] | undefined> {
  const [own] = await listed<Sends & { id?: unknown }>(api, '/api/provider', cwd, (one) => one.id === provider);
  const first = hostOf(own?.settings?.baseURL);
  if (first === undefined) return undefined;
  const models = await listed<Sends & { providerID?: unknown; variants?: Sends[] }>(api, '/api/model', cwd, (one) => one.providerID === provider);
  if (models.length === 0) return undefined;
  const hosts = new Set([first]);
  // Without an address of its own a model takes the one above it.
  const below = models.flatMap((model) => [model, ...(model.variants ?? [])]).flatMap((sends) => (sends.settings?.baseURL === undefined ? [] : [sends.settings.baseURL]));
  for (const address of [...below, ...configured]) {
    const host = hostOf(address);
    if (host === undefined) return undefined;
    hosts.add(host);
  }
  return [...hosts];
}

/** `configuredAddresses`, refused when one of them says no host: that is the settings' fault, not the login's. */
export function settingsAddresses(env: NodeJS.ProcessEnv, provider: string, t: OpencodeTexts): unknown[] {
  const found = configuredAddresses(env, provider);
  if (found === undefined || found.some((address) => hostOf(address) === undefined)) throw new RefusedError(t.settingsAddress(plain(provider)));
  return found;
}

/**
 * The refusal when no address of the provider can be told. opencode does not list a provider it knows while there is no
 * login and no key for it (tried), so that is said as the login that is missing.
 */
export async function noAddressRefusal(api: Pick<Api, 'call'>, cwd: string, provider: string, t: OpencodeTexts): Promise<RefusedError> {
  const of = async (route: string): Promise<{ connections?: unknown } | undefined> => (await listed<{ id?: unknown; connections?: unknown }>(api, route, cwd, (one) => one.id === provider))[0];
  const known = (await of('/api/provider')) ? undefined : await of('/api/integration');
  const noLogin = Array.isArray(known?.connections) && known.connections.length === 0;
  return noLogin ? new StartRefused(t.noLogin(plain(provider)), 'no-login') : new RefusedError(t.noAddress(plain(provider)));
}

/**
 * Throws unless every address the provider has now is one the user allowed: asked before anything is sent to it. The
 * addresses are the ones the server has for `cwd`; what was allowed is the project's, which `cwd` need not name.
 */
export async function requireConsent(api: Pick<Api, 'call'>, cwd: string, provider: string, env: NodeJS.ProcessEnv, t: OpencodeTexts, project = cwd): Promise<void> {
  const hosts = await providerHosts(api, cwd, provider, settingsAddresses(env, provider, t));
  if (hosts === undefined) throw await noAddressRefusal(api, cwd, provider, t);
  const other = hosts.filter((host) => !isAccepted(project, provider, host, env));
  if (other.length > 0) throw new StartRefused(t.notAllowed(plain(provider), plain(other.join(', '))), 'not-allowed');
}
