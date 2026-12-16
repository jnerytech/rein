/**
 * `rein profile test <name>` (ADR 0018, section 5c): one tiny request for each model family a profile names, to the profile's own
 * address, to learn before a session whether the gateway refuses a model name. This is the one place where rein itself sends the
 * key, so it has its own rules: only the profile's origin (`https`, or `http` to this machine), redirects are never followed, only
 * the headers the profile's key mode uses, the key from the same read and checks as the helper, and the body and headers of the
 * answer are never printed or logged: the message comes from a class only.
 */
import { LocalizedError } from './args.js';
import { FAMILIES, readEnvProfiles, type Family, type Profile } from './env-profile.js';
import { readProfileKey } from './hooks/env-key.js';
import type { MenuTexts } from './menu-texts.js';
import { acceptedProfiles } from './project.js';

/** How a request ended; the only thing that is shown of an answer. */
export type Outcome = 'ok' | 'key-refused' | 'model-refused' | 'access-denied' | 'redirect' | 'timeout' | 'unexpected' | 'unreachable';

export interface ModelResult {
  family: Family;
  model: string;
  outcome: Outcome;
  /** Only for `unexpected`. */
  status?: number;
}

/** The wait for one answer. */
export const TEST_TIMEOUT_MS = 30_000;

/** A body read only to tell a refused model from another refusal: at most this much, and never kept or shown. */
const CLASSIFY_BYTES = 4096;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

async function classify(response: Response): Promise<Outcome> {
  if (response.status >= 200 && response.status < 300) return 'ok';
  if (response.status >= 300 && response.status < 400) return 'redirect';
  if (response.status === 401) return 'key-refused';
  if (response.status === 403) {
    let text = '';
    try {
      text = (await response.text()).slice(0, CLASSIFY_BYTES).toLowerCase();
    } catch {
      // No body to read: it is not the class "model".
    }
    return text.includes('model') ? 'model-refused' : 'access-denied';
  }
  return 'unexpected';
}

/** The address of the messages endpoint under the profile's own address. */
function endpoint(url: string): string {
  const base = new URL(url);
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/v1/messages`;
  return base.toString();
}

/**
 * Asks the gateway of `profile` for one token of each family that has a name. `key` is the key read in this process; it goes to
 * `profile.url` and nowhere else, in the headers of the profile's mode. A redirect is an error, never a hop.
 */
export async function testModels(profile: Profile, key: string, options: { fetch?: Fetch; timeoutMs?: number } = {}): Promise<ModelResult[]> {
  const send = options.fetch ?? ((url, init) => fetch(url, init));
  const headers: Record<string, string> = { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', authorization: `Bearer ${key}` };
  if (profile.keyMode === 'helper') headers['x-api-key'] = key;
  const results: ModelResult[] = [];
  for (const family of FAMILIES) {
    const model = profile.models[family];
    if (!model) continue;
    const result: ModelResult = { family, model, outcome: 'unreachable' };
    try {
      const response = await send(endpoint(profile.url!), {
        method: 'POST',
        headers,
        body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
        redirect: 'manual',
        signal: AbortSignal.timeout(options.timeoutMs ?? TEST_TIMEOUT_MS),
      });
      result.outcome = await classify(response);
      if (result.outcome === 'unexpected') result.status = response.status;
      await response.body?.cancel().catch(() => undefined);
    } catch (err) {
      result.outcome = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError') ? 'timeout' : 'unreachable';
    }
    results.push(result);
  }
  return results;
}

export interface TestRequest {
  cwd: string;
  root: string;
  env: NodeJS.ProcessEnv;
  name: string;
  userFile: string;
  texts: MenuTexts;
  say: (line: string) => void;
  fetch?: Fetch;
  timeoutMs?: number;
}

/**
 * The command: reads the profile as a session would, refuses one that has a problem or that a project's file defines and the user
 * has not accepted, reads the key as the helper does, and says one line for each family. Returns whether every family answered.
 */
export async function runProfileTest(request: TestRequest): Promise<boolean> {
  const { cwd, root, env, name, texts, say } = request;
  const t = texts.profileCmd;
  const read = readEnvProfiles({ root, userFile: request.userFile });
  const profile = read.profiles.find((candidate) => candidate.name === name);
  if (!profile) throw new LocalizedError(`No profile named ${name}.`, (x) => x.profileSession.unknown(name, read.profiles.map((p) => p.name)));
  if (profile.problems.length || !profile.origin || !profile.url) {
    throw new LocalizedError(`Profile ${name} cannot be used.`, (x) => x.profileSession.problems(name, profile.problems.map((note) => x.envProfile.notes[note.code](note))));
  }
  if (profile.source === 'project') {
    const accepted = acceptedProfiles(cwd, env).some((entry) => entry.profile === name && entry.origin === profile.origin!.text);
    if (!accepted) throw new LocalizedError(`Profile ${name} is not accepted.`, (x) => x.profileCmd.notAccepted(name, profile.origin!.text));
  }
  // The same read and checks as the helper: one read gives the origin and the key.
  const found = readProfileKey([profile.file], profile.origin.text, name, env);
  if ('refused' in found) throw new LocalizedError(`The key of profile ${name} cannot be read.`, (x) => x.profileSession.keyRefused(found.refused));
  if (!Object.keys(profile.models).length) {
    say(t.noModels(name));
    return true;
  }
  const results = await testModels(profile, found.key, { fetch: request.fetch, timeoutMs: request.timeoutMs });
  for (const result of results) say(t.outcome(name, result.family, result.model, result.outcome, result.status ?? 0));
  if (results.some((result) => result.outcome === 'timeout')) say(t.proxyNote);
  return results.every((result) => result.outcome === 'ok');
}
