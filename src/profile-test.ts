/**
 * `rein profile test <name>` (ADR 0018, section 5c): one tiny request for each model family a profile names, to the profile's own
 * address, to learn before a session whether the gateway refuses a model name. This is the one place where rein itself sends the
 * key, so it has its own rules: only the profile's origin (`https`, or `http` to this machine), redirects are never followed, only
 * the headers the profile's key mode uses, the key from the same read and checks as the helper, and the body and headers of the
 * answer are never printed or logged: the message comes from a class only.
 *
 * An `openai` profile (ADR 0019, section 8) is tested through the local translator, started in memory for the test and closed at
 * the end, so the translation and the gateway are checked together.
 */
import { Agent, request as httpRequest } from 'node:http';
import { LocalizedError } from './args.js';
import { FAMILIES, readEnvProfiles, type Family, type Profile } from './env-profile.js';
import { readProfileKey } from './hooks/env-key.js';
import type { MenuTexts } from './menu-texts.js';
import { acceptedProfiles } from './project.js';
import { failureOf, LOCAL } from './translator/errors.js';
import { startTranslator, TranslatorRefused } from './translator/index.js';

/** How a request ended; the only thing that is shown of an answer. */
export type Outcome =
  | 'ok'
  | 'key-refused'
  | 'model-refused'
  | 'access-denied'
  | 'redirect'
  | 'timeout'
  | 'unexpected'
  | 'unreachable'
  // Only for an `openai` profile.
  | 'wrong-address-or-model'
  | 'not-openai'
  | 'not-chat'
  | 'broken'
  | 'no-tool'
  | 'address-refused'
  | 'tls-refused';

/** What a result is about: a family's model, or one of the two checks on the default model of an `openai` profile. */
export type Step = Family | 'stream' | 'tool';

export interface ModelResult {
  family: Step;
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

/** The answer of the translator to one request: its status and the text of its body, read to a limit. */
interface LocalAnswer {
  status: number;
  text: string;
}

const LOCAL_READ_BYTES = 1024 * 1024;

/** One POST to the translator, with an agent of its own: a proxy variable of the environment must not take a call to this machine. */
function postLocal(url: string, localKey: string, body: unknown, timeoutMs: number): Promise<LocalAnswer> {
  return new Promise((resolve, reject) => {
    const text = JSON.stringify(body);
    const call = httpRequest(
      `${url}/v1/messages`,
      { method: 'POST', agent: new Agent(), signal: AbortSignal.timeout(timeoutMs), headers: { authorization: `Bearer ${localKey}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } },
      (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        res.on('data', (piece: Buffer) => {
          parts.push(piece);
          size += piece.length;
          if (size > LOCAL_READ_BYTES) res.destroy();
        });
        res.once('error', reject);
        res.once('close', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }));
      },
    );
    call.once('error', reject);
    call.end(text);
  });
}

/** The class of a failure of the translator, from the type and the message it says (fixed texts of rein's, never the gateway's). */
function classifyFailure(status: number, type: unknown, message: unknown): { outcome: Outcome; status?: number } {
  if (type === 'authentication_error') return { outcome: 'key-refused' };
  if (type === 'permission_error') return { outcome: 'access-denied' };
  if (type === 'not_found_error') return { outcome: 'wrong-address-or-model' };
  if (status === 405) return { outcome: 'not-openai' };
  if (type === 'api_error') {
    if (message === LOCAL.redirect.message) return { outcome: 'redirect' };
    if (message === LOCAL.notChat.message) return { outcome: 'not-chat' };
    if (message === LOCAL.unreachable.message) return { outcome: 'unreachable' };
    if (message === LOCAL.slow.message) return { outcome: 'timeout' };
    // The gateway's own 5xx keeps its status (`failureOf`); every other `api_error` is the translator's, from an answer that broke.
    if (message !== GATEWAY_FAILED) return { outcome: 'broken' };
  }
  // A status only when the gateway sent it: not in an `error` event of a stream, and not for the translator's own 400.
  if (message === LOCAL.tooLong.message || status === 200) return { outcome: 'broken' };
  return { outcome: 'unexpected', status };
}

/** What `failureOf` says of a gateway's own 5xx. */
const GATEWAY_FAILED = failureOf(500, undefined).message;

/** The error of an answer that is not a success, or of an `error` event inside a stream; `undefined` when there is none. */
function failureIn(answer: LocalAnswer): { outcome: Outcome; status?: number } | undefined {
  const failed = answer.status < 200 || answer.status >= 300;
  const json = failed ? answer.text : /(?:^|\n)event: error\ndata: (.*)/.exec(answer.text)?.[1];
  if (json === undefined) return undefined;
  try {
    const parsed = JSON.parse(json) as { error?: { type?: unknown; message?: unknown } };
    return classifyFailure(answer.status, parsed.error?.type, parsed.error?.message);
  } catch {
    return { outcome: 'broken' };
  }
}

const HI = [{ role: 'user', content: 'hi' }];
const TOOL = { name: 'get_time', description: 'Gives the time of a city.', input_schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } };

/**
 * An `openai` profile: starts the translator in memory, asks one token of each family that has a name without a stream, then on the
 * default model one streamed request and one streamed request with a one-tool definition, and closes it. The gateway's answers
 * reach this function only as the translator's fixed classes.
 */
export async function testOpenaiModels(profile: Profile, key: string, options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<ModelResult[]> {
  const timeoutMs = options.timeoutMs ?? TEST_TIMEOUT_MS;
  const named = FAMILIES.filter((family) => profile.models[family]);
  const first = named[0]!;
  const defaultFamily = profile.defaultFamily && profile.models[profile.defaultFamily] ? profile.defaultFamily : first;
  const defaultModel = profile.models[defaultFamily]!;
  const results: ModelResult[] = [];
  let translator;
  try {
    translator = await startTranslator({
      upstream: profile.url!,
      key,
      model: defaultModel,
      models: named.map((family) => profile.models[family]!),
      thinking: profile.thinking === 'on',
      timers: { headersMs: timeoutMs, idleMs: timeoutMs },
      ...(options.env ? { env: options.env } : {}),
    });
  } catch (err) {
    if (!(err instanceof TranslatorRefused)) throw err;
    const outcome: Outcome = err.reason === 'tls' ? 'tls-refused' : 'address-refused';
    return [{ family: first, model: profile.models[first]!, outcome }];
  }
  const ask = async (step: Step, model: string, body: Record<string, unknown>): Promise<ModelResult> => {
    const result: ModelResult = { family: step, model, outcome: 'unreachable' };
    try {
      const answer = await postLocal(translator!.url, translator!.localKey, { model, ...body }, timeoutMs + 2000);
      const failure = failureIn(answer);
      if (failure) {
        result.outcome = failure.outcome;
        if (failure.status !== undefined) result.status = failure.status;
      } else if (step === 'stream' && !answer.text.includes('event: message_stop')) {
        result.outcome = 'not-chat';
      } else if (step === 'tool') {
        result.outcome = answer.text.includes('"type":"tool_use"') ? 'ok' : 'no-tool';
      } else {
        result.outcome = 'ok';
      }
    } catch (err) {
      result.outcome = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError') ? 'timeout' : 'unreachable';
    }
    return result;
  };
  try {
    for (const family of named) results.push(await ask(family, profile.models[family]!, { max_tokens: 1, stream: false, messages: HI }));
    // The two checks on the default model are for a gateway that answered the first request of that model.
    if (results.find((result) => result.family === defaultFamily)?.outcome === 'ok') {
      results.push(await ask('stream', defaultModel, { max_tokens: 16, stream: true, messages: HI }));
      results.push(await ask('tool', defaultModel, { max_tokens: 128, stream: true, tools: [TOOL], tool_choice: { type: 'auto' }, messages: [{ role: 'user', content: 'What time is it in Lisbon? Use the tool.' }] }));
    }
  } finally {
    await translator.close();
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
  const results =
    profile.api === 'openai'
      ? await testOpenaiModels(profile, found.key, { timeoutMs: request.timeoutMs, env })
      : await testModels(profile, found.key, { fetch: request.fetch, timeoutMs: request.timeoutMs });
  for (const result of results) say(t.outcome(name, result.family === 'stream' || result.family === 'tool' ? t.steps[result.family] : result.family, result.model, result.outcome, result.status ?? 0));
  if (results.some((result) => result.outcome === 'timeout')) say(t.proxyNote);
  return results.every((result) => result.outcome === 'ok');
}
