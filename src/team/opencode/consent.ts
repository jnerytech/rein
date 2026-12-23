/**
 * What the user allowed for a project's opencode members (ADR 0021, section 6): the providers, by name and host, and the
 * variables that pass to them; and the providers logged in here, by name (ADR 0025, section 3). It is kept in the user's
 * own state folder, never in a file of the repository, so a downloaded project cannot allow anything by itself. Only a
 * person, in a terminal outside any session, adds to it.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RefusedError } from '../../args.js';
import { insideSession } from '../../connection.js';
import { plain, writeJsonAtomic } from '../../fs-util.js';
import { reinStateDir } from '../../locations.js';
import { MENU_TEXTS } from '../../menu-texts.js';
import { lookupProject } from '../../project.js';
import type { Ask } from '../../project-connection.js';
import type { Api } from './api.js';
import { textsFor, type OpencodeTexts } from './texts.js';

/** The terms a person is sent to read before saying yes. */
const TERMS: Record<string, string> = {
  nvidia: 'https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf',
};

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

interface Allowed {
  version: 1;
  providers: { provider: string; host: string; at: number }[];
  env: string[];
  /** The providers of a finished `rein opencode login`: the name alone, never the key. */
  logins: string[];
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
}

/** Asks once for each project, provider and host. Throws unless every host is allowed afterwards. */
export function askConsent({ cwd, provider, hosts, env, lang, ask, command }: ConsentQuestion): void {
  const added = hosts.filter((host) => !isAccepted(cwd, provider, host, env));
  if (added.length === 0) return;
  const t = textsFor(lang);
  const named = plain(hosts.join(', '));
  if (!ask || insideSession(env)) throw new RefusedError(t.consentNeedsTerminal(plain(provider), named, command));
  const words = MENU_TEXTS[lang === 'pt-BR' ? 'pt-BR' : 'en'].connection;
  if (!ask(t.consent(plain(provider), named, TERMS[provider]), words.answerHint, words.yesAnswers)) throw new RefusedError(t.declined(plain(provider)));
  const allowed = read(cwd, env);
  write(cwd, env, { ...allowed, providers: [...allowed.providers, ...added.map((host) => ({ provider, host, at: Date.now() }))] });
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
  if (typeof address !== 'string' || !URL.canParse(address)) return undefined;
  const { protocol, host } = new URL(address);
  return host === '' ? undefined : protocol === 'https:' ? host : `${protocol}//${host}`;
}

/**
 * Every host the provider's code can go to, from the server's own lists: the provider's address, and the one of each of
 * its models and their variants, which opencode lets differ. Every model counts, since a subagent or opencode's own
 * helper agents may use another one. Undefined when one of them cannot be told.
 */
export async function providerHosts(api: Pick<Api, 'call'>, cwd: string, provider: string): Promise<string[] | undefined> {
  const [own] = await listed<Sends & { id?: unknown }>(api, '/api/provider', cwd, (one) => one.id === provider);
  const first = hostOf(own?.settings?.baseURL);
  if (first === undefined) return undefined;
  const models = await listed<Sends & { providerID?: unknown; variants?: Sends[] }>(api, '/api/model', cwd, (one) => one.providerID === provider);
  if (models.length === 0) return undefined;
  const hosts = new Set([first]);
  for (const sends of models.flatMap((model) => [model, ...(model.variants ?? [])])) {
    // Without an address of its own it takes the one above it.
    if (sends.settings?.baseURL === undefined) continue;
    const host = hostOf(sends.settings.baseURL);
    if (host === undefined) return undefined;
    hosts.add(host);
  }
  return [...hosts];
}

/**
 * Throws unless every address the provider has now is one the user allowed: asked before anything is sent to it. The
 * addresses are the ones the server has for `cwd`; what was allowed is the project's, which `cwd` need not name.
 */
export async function requireConsent(api: Pick<Api, 'call'>, cwd: string, provider: string, env: NodeJS.ProcessEnv, t: OpencodeTexts, project = cwd): Promise<void> {
  const hosts = await providerHosts(api, cwd, provider);
  if (hosts === undefined) throw new RefusedError(t.noAddress(plain(provider)));
  const other = hosts.filter((host) => !isAccepted(project, provider, host, env));
  if (other.length > 0) throw new RefusedError(t.notAllowed(plain(provider), plain(other.join(', '))));
}
