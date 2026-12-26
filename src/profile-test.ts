/**
 * `rein profile test <name>` (ADR 0018, section 5c): one tiny request for each model family a profile names, to the profile's own
 * address, to learn before a session whether the gateway refuses a model name. This is the one place where rein itself sends the
 * key, so it has its own rules: only the profile's origin (`https`, or `http` to this machine), redirects are never followed, only
 * the headers the profile's key mode uses, the key from the same read and checks as the helper, and the body and headers of the
 * answer are never printed or logged: the message comes from a class only. The call is `node:https` with an agent of its own
 * (`gateway-call.ts`), never `fetch`: a proxy of the environment would see the key (ADR 0019, section 3).
 *
 * An `openai` profile (ADR 0019, section 8) is tested through the local translator, started in memory for the test and closed at
 * the end, so the translation and the gateway are checked together.
 */
import { LocalizedError } from './errors.js';
import { FAMILIES, readEnvProfiles, type Family, type Profile } from './env-profile.js';
import { ownAgent, postText, sendToGateway, type Send } from './gateway-call.js';
import { readProfileKey } from './hooks/env-key.js';
import type { MenuTexts } from './menu-texts.js';
import { acceptedProfiles } from './project-answers.js';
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
  | 'tool-unknown'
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

function classify(answer: { status: number; text: string }): Outcome {
  if (answer.status >= 200 && answer.status < 300) return 'ok';
  if (answer.status >= 300 && answer.status < 400) return 'redirect';
  if (answer.status === 401) return 'key-refused';
  if (answer.status === 403) return answer.text.toLowerCase().includes('model') ? 'model-refused' : 'access-denied';
  return 'unexpected';
}

/** The address of the messages endpoint under the profile's own address. */
function endpoint(url: string): string {
  const base = new URL(url);
  base.pathname = `${base.pathname.replace(/(?<!\/)\/+$/, '')}/v1/messages`;
  return base.toString();
}

/**
 * Asks the gateway of `profile` for one token of each family that has a name. `key` is the key read in this process; it goes to
 * `profile.url` and nowhere else, in the headers of the profile's mode. A redirect is an error, never a hop.
 */
export async function testModels(profile: Profile, key: string, options: { send?: Send; timeoutMs?: number } = {}): Promise<ModelResult[]> {
  const send = options.send ?? sendToGateway;
  const headers: Record<string, string> = { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', authorization: `Bearer ${key}` };
  if (profile.keyMode === 'helper') headers['x-api-key'] = key;
  const results: ModelResult[] = [];
  for (const family of FAMILIES) {
    const model = profile.models[family];
    if (!model) continue;
    const result: ModelResult = { family, model, outcome: 'unreachable' };
    try {
      const response = await send(endpoint(profile.url!), {
        headers,
        body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
        signal: AbortSignal.timeout(options.timeoutMs ?? TEST_TIMEOUT_MS),
      });
      result.outcome = classify(response);
      if (result.outcome === 'unexpected') result.status = response.status;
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

/** One POST to the translator, through `postText` with an agent of its own: a proxy variable of the environment must not take a call to this machine. */
async function postLocal(url: string, localKey: string, body: unknown, timeoutMs: number): Promise<LocalAnswer> {
  const target = new URL(`${url}/v1/messages`);
  const agent = ownAgent(target);
  try {
    const response = await postText(target, { agent, signal: AbortSignal.timeout(timeoutMs), body: JSON.stringify(body), headers: { authorization: `Bearer ${localKey}`, 'content-type': 'application/json' } });
    const parts: Buffer[] = [];
    let size = 0;
    for await (const piece of response) {
      parts.push(piece as Buffer);
      size += (piece as Buffer).length;
      if (size > LOCAL_READ_BYTES) break;
    }
    response.destroy();
    return { status: response.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') };
  } finally {
    agent.destroy();
  }
}

/** The outcome of a failure the translator itself says, by its fixed message. */
function localOutcome(message: unknown): Outcome | undefined {
  if (message === LOCAL.redirect.message) return 'redirect';
  if (message === LOCAL.notChat.message) return 'not-chat';
  if (message === LOCAL.unreachable.message) return 'unreachable';
  return message === LOCAL.slow.message ? 'timeout' : undefined;
}

/** The class of a failure of the translator, from the type and the message it says (fixed texts of rein's, never the gateway's). */
function classifyFailure(status: number, type: unknown, message: unknown): { outcome: Outcome; status?: number } {
  if (type === 'authentication_error') return { outcome: 'key-refused' };
  if (type === 'permission_error') return { outcome: 'access-denied' };
  if (type === 'not_found_error') return { outcome: 'wrong-address-or-model' };
  if (status === 405) return { outcome: 'not-openai' };
  if (type === 'api_error') {
    const local = localOutcome(message);
    if (local) return { outcome: local };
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

/** What the tool check read: a call, an answer cut before one (a model that reasons can use every token), or none. */
function toolOutcome(answer: string): Outcome {
  if (answer.includes('"type":"tool_use"')) return 'ok';
  return answer.includes('"stop_reason":"max_tokens"') ? 'tool-unknown' : 'no-tool';
}

/** Room for a model that reasons before it calls the tool, and the longer wait for an answer of that size. */
const TOOL_TOKENS = 2048;
const TOOL_WAITS = 3;

const HI = [{ role: 'user', content: 'hi' }];
const TOOL = { name: 'get_time', description: 'Gives the time of a city.', input_schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } };

/**
 * An `openai` profile: starts the translator in memory, asks one token of each family that has a name without a stream, then on the
 * default model one streamed request and one streamed request with a one-tool definition, and closes it. The gateway's answers
 * reach this function only as the translator's fixed classes.
 */
export async function testOpenaiModels(profile: Profile, key: string, options: { timeoutMs?: number; env?: NodeJS.ProcessEnv; onOffRefused?: () => void } = {}): Promise<ModelResult[]> {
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
      ...(profile.thinking ? { thinking: profile.thinking === 'on' } : {}),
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
      const wait = step === 'tool' ? timeoutMs * TOOL_WAITS : timeoutMs;
      const answer = await postLocal(translator!.url, translator!.localKey, { model, ...body }, wait + 2000);
      const failure = failureIn(answer);
      if (failure) {
        result.outcome = failure.outcome;
        if (failure.status !== undefined) result.status = failure.status;
      } else if (step === 'stream' && !answer.text.includes('event: message_stop')) {
        result.outcome = 'not-chat';
      } else if (step === 'tool') {
        result.outcome = toolOutcome(answer.text);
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
      results.push(
        await ask('stream', defaultModel, { max_tokens: 16, stream: true, messages: HI }),
        await ask('tool', defaultModel, { max_tokens: TOOL_TOKENS, stream: true, tools: [TOOL], tool_choice: { type: 'auto' }, messages: [{ role: 'user', content: 'What time is it in Lisbon? Use the tool.' }] }),
      );
    }
  } finally {
    await translator.close();
  }
  if (translator.offRefused()) options.onOffRefused?.();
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
  send?: Send;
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
      ? await testOpenaiModels(profile, found.key, { timeoutMs: request.timeoutMs, env, onOffRefused: () => say(texts.profileSession.thinkingRefused(name)) })
      : await testModels(profile, found.key, { send: request.send, timeoutMs: request.timeoutMs });
  for (const result of results) say(t.outcome(name, result.family === 'stream' || result.family === 'tool' ? t.steps[result.family] : result.family, result.model, result.outcome, result.status ?? 0));
  if (results.some((result) => result.outcome === 'timeout')) say(profile.api === 'openai' ? t.proxyNoteOpenai : t.proxyNote);
  return results.every((result) => result.outcome === 'ok');
}
