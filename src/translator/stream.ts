/**
 * The answer of an OpenAI gateway as Anthropic events (ADR 0019, section 6): `toAnthropicEvents` is an async
 * generator, chunks in and events out, with one open content block at a time; `collectMessage` gathers the same
 * events into the body of a request that did not ask for streaming. Pure: no `node:` import, no network, no timers
 * (the pings, the times and the byte limits of the server are the server's). No error message copies what the
 * gateway or the model said: the texts here are rein's.
 */

import { TranslatorLimit } from './sse.js';

export type StopReason = 'end_turn' | 'max_tokens' | 'tool_use' | 'refusal';
export type ErrorType = 'api_error' | 'invalid_request_error';

export interface Usage {
  input_tokens: number;
  output_tokens: number;
}

/** The Anthropic events the translator sends, as far as `claude` reads them. */
export type AnthropicEvent =
  | { type: 'message_start'; message: { id: string; type: 'message'; role: 'assistant'; model: string; content: []; stop_reason: null; stop_sequence: null; usage: Usage } }
  | { type: 'content_block_start'; index: number; content_block: { type: 'text'; text: '' } | { type: 'thinking'; thinking: '' } | { type: 'tool_use'; id: string; name: string; input: Record<string, never> } }
  | { type: 'content_block_delta'; index: number; delta: { type: 'text_delta'; text: string } | { type: 'thinking_delta'; thinking: string } | { type: 'input_json_delta'; partial_json: string } }
  | { type: 'content_block_stop'; index: number }
  | { type: 'message_delta'; delta: { stop_reason: StopReason; stop_sequence: null }; usage: Usage }
  | { type: 'message_stop' }
  | { type: 'error'; error: { type: ErrorType; message: string } };

export interface StreamOptions {
  /** The model name the profile gives, for `message_start`. */
  model: string;
  /** The characters of the request, for the estimate of the input when the gateway gives no usage; a quarter of them. */
  requestChars?: number;
  /** The most bytes (UTF-8) of arguments one tool call may have (ADR 0019, section 3: 4 MB). */
  maxCallBytes?: number;
  /** The most bytes of text, thinking and arguments in the whole answer (16 MB). */
  maxAnswerBytes?: number;
  /** The most tool calls in one answer; a gateway that opens more is at fault, and each call is a tool `claude` runs. */
  maxCalls?: number;
  /** A made-up id: `msg_` or `toolu_` and then this. For tests; the default is random. */
  newId?: () => string;
}

const MESSAGES = {
  json: 'The gateway sent a piece of its answer that is not JSON.',
  early: 'The gateway ended its answer before it was finished.',
  failed: 'The connection to the gateway failed before the answer was finished.',
  reported: 'The gateway reported an error in the middle of its answer.',
  arguments: 'The gateway sent the arguments of a tool call that are not complete JSON.',
  line: 'A line of the gateway\u2019s answer was over the limit of rein.',
  call: 'A tool call of the gateway, or the number of them, was over the limit of rein.',
  answer: 'The gateway\u2019s answer was over the limit of rein.',
} as const;

const MAX_CALLS = 128;
const encoder = new TextEncoder();
const byteLength = (text: string): number => encoder.encode(text).length;

const FINISH: Record<string, StopReason> = { stop: 'end_turn', length: 'max_tokens', tool_calls: 'tool_use', content_filter: 'refusal' };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const quarter = (chars: number): number => Math.ceil(chars / 4);
const defaultId = (): string => globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 24);

interface Call {
  id?: string;
  name?: string;
  args: string;
  bytes: number;
}

/**
 * `chunks` are the `data` payloads of the gateway's events (`readSse`): JSON texts and the `[DONE]` mark. The
 * first event, `message_start`, comes before any chunk is read, so the server can send it as the answer starts.
 * A stream that ends early gives an `error` and no `message_stop`; a `tool_use` is sent only whole, after its
 * arguments parsed as an object.
 */
export async function* toAnthropicEvents(chunks: AsyncIterable<string>, options: StreamOptions): AsyncGenerator<AnthropicEvent> {
  const newId = options.newId ?? defaultId;
  const maxCall = options.maxCallBytes ?? Infinity;
  const maxAnswer = options.maxAnswerBytes ?? Infinity;
  const maxCalls = options.maxCalls ?? MAX_CALLS;
  yield {
    type: 'message_start',
    message: { id: `msg_${newId()}`, type: 'message', role: 'assistant', model: options.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: quarter(options.requestChars ?? 0), output_tokens: 0 } },
  };

  let open: { kind: 'text' | 'thinking'; index: number } | undefined;
  let next = 0;
  const calls = new Map<string, Call>();
  // Without an `index`: the call each position of a chunk has now, and the call each `id` named.
  const atPosition = new Map<number, string>();
  const byId = new Map<string, string>();
  let opened = 0;
  let finish: string | undefined;
  let done = false;
  let produced = false;
  let sent = 0; // bytes of text, thinking and arguments
  let chars = 0; // the same in characters, for the estimate of the usage
  let usage: { prompt?: number; completion?: number } = {};
  let failure: keyof typeof MESSAGES | undefined;

  const close = function* (): Generator<AnthropicEvent> {
    if (open) yield { type: 'content_block_stop', index: open.index };
    open = undefined;
  };
  const write = function* (kind: 'text' | 'thinking', piece: string): Generator<AnthropicEvent> {
    if (open?.kind !== kind) {
      yield* close();
      open = { kind, index: next++ };
      yield { type: 'content_block_start', index: open.index, content_block: kind === 'text' ? { type: 'text', text: '' } : { type: 'thinking', thinking: '' } };
    }
    yield { type: 'content_block_delta', index: open.index, delta: kind === 'text' ? { type: 'text_delta', text: piece } : { type: 'thinking_delta', thinking: piece } };
  };

  try {
    read: for await (const payload of chunks) {
      const text = payload.trim();
      if (text === '') continue;
      if (text === '[DONE]') {
        done = true;
        break;
      }
      let chunk: unknown;
      try {
        chunk = JSON.parse(text);
      } catch {
        // A turn that has its `finish_reason` is whole: what comes after it can only cost the usage.
        if (finish !== undefined) continue;
        failure = 'json';
        break;
      }
      if (!isObject(chunk)) {
        if (finish !== undefined) continue;
        failure = 'json';
        break;
      }
      if (chunk.error !== undefined) {
        if (finish !== undefined) continue;
        failure = 'reported';
        break;
      }
      if (isObject(chunk.usage)) {
        const { prompt_tokens: prompt, completion_tokens: completion } = chunk.usage;
        usage = { ...(typeof prompt === 'number' && prompt >= 0 ? { prompt } : usage.prompt !== undefined ? { prompt: usage.prompt } : {}), ...(typeof completion === 'number' && completion >= 0 ? { completion } : usage.completion !== undefined ? { completion: usage.completion } : {}) };
      }
      const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : undefined;
      if (!isObject(choice)) continue;
      // After the `finish_reason` only the usage and `[DONE]` are expected: more content is not given to `claude`.
      if (finish !== undefined) continue;
      const delta = isObject(choice.delta) ? choice.delta : {};
      for (const [kind, piece] of [['thinking', delta.reasoning_content ?? delta.reasoning], ['text', delta.content]] as const) {
        if (typeof piece !== 'string' || piece === '') continue;
        sent += byteLength(piece);
        chars += piece.length;
        if (sent > maxAnswer) {
          failure = 'answer';
          break read;
        }
        produced = true;
        yield* write(kind, piece);
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const [position, piece] of delta.tool_calls.entries()) {
          if (!isObject(piece)) continue;
          const fn = isObject(piece.function) ? piece.function : {};
          const id = typeof piece.id === 'string' && piece.id !== '' ? piece.id : undefined;
          // The `index` says which call it is. Without one, an `id` that a call already has says it; else the call the position had last,
          // unless the piece names another `id`, which opens a new one.
          let key: string;
          if (typeof piece.index === 'number') key = `i${piece.index}`;
          else {
            key = (id !== undefined ? byId.get(id) : undefined) ?? atPosition.get(position) ?? `p${opened}`;
            if (id !== undefined && !byId.has(id) && calls.get(key)?.id !== undefined) key = `p${opened}`;
          }
          let call = calls.get(key);
          if (!call) {
            if (calls.size >= maxCalls) {
              failure = 'call';
              break read;
            }
            opened++;
            call = { args: '', bytes: 0 };
            calls.set(key, call);
          }
          if (typeof piece.index !== 'number') {
            atPosition.set(position, key);
            if (id !== undefined) byId.set(id, key);
          }
          call.id ??= id;
          if (typeof fn.name === 'string' && fn.name !== '') call.name ??= fn.name;
          if (typeof fn.arguments === 'string') {
            const size = byteLength(fn.arguments);
            call.args += fn.arguments;
            call.bytes += size;
            sent += size;
            chars += fn.arguments.length;
            if (call.bytes > maxCall) {
              failure = 'call';
              break read;
            }
            if (sent > maxAnswer) {
              failure = 'answer';
              break read;
            }
          }
          produced = true;
        }
      }
      // Some gateways send `""` in the pieces of the middle: that is not a finish.
      if (typeof choice.finish_reason === 'string' && choice.finish_reason !== '') finish = choice.finish_reason;
    }
  } catch (err) {
    // A failure after the turn finished costs only the usage, which is then estimated.
    if (finish === undefined) failure = err instanceof TranslatorLimit ? err.limit : 'failed';
  }
  // `[DONE]` with something produced and no `finish_reason` counts as the end, on purpose: the gateway of step 0 always sends both, but another may not.
  if (failure === undefined && finish === undefined && !(done && produced)) failure = 'early';

  if (failure === 'line' || failure === 'call' || failure === 'answer') {
    // A limit of rein's: what is open and a text or thinking block is kept, and the error says it is not the gateway's.
    yield* close();
    yield { type: 'error', error: { type: 'invalid_request_error', message: MESSAGES[failure] } };
    return;
  }
  const fail = (why: keyof typeof MESSAGES): AnthropicEvent => ({ type: 'error', error: { type: 'api_error', message: MESSAGES[why] } });
  if (failure !== undefined) {
    // A failure of the gateway's: the open block stays open, so `claude` drops it and may ask again.
    yield fail(failure);
    return;
  }

  // The turn is whole. `length` ends it with what was sent: the calls are all dropped, the whole ones too (one that is cut cannot be told
  // from the others in a gateway that sends no `index`), and an error would only repeat what `max_tokens` says.
  const cut = finish === 'length';
  const parsed: { id: string; name: string; input: Record<string, unknown> }[] = [];
  if (!cut) {
    for (const call of calls.values()) {
      let input: unknown = {};
      if (call.args.trim() !== '') {
        try {
          input = JSON.parse(call.args);
        } catch {
          yield fail('arguments');
          return;
        }
      }
      if (!isObject(input) || call.name === undefined) {
        yield fail('arguments');
        return;
      }
      parsed.push({ id: call.id ?? `toolu_${newId()}`, name: call.name, input });
    }
  }
  yield* close();
  for (const call of parsed) {
    const index = next++;
    yield { type: 'content_block_start', index, content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} } };
    yield { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } };
    yield { type: 'content_block_stop', index };
  }
  // `tool_use` follows the blocks sent: a `tool_calls` finish with no call to send would make `claude` wait for a tool that does not exist.
  const mapped = FINISH[finish ?? ''] ?? 'end_turn';
  const stop: StopReason = parsed.length > 0 ? 'tool_use' : mapped === 'tool_use' ? 'end_turn' : mapped;
  yield {
    type: 'message_delta',
    delta: { stop_reason: stop, stop_sequence: null },
    usage: { input_tokens: usage.prompt ?? quarter(options.requestChars ?? 0), output_tokens: usage.completion ?? quarter(chars) },
  };
  yield { type: 'message_stop' };
}

/** What a request that did not ask for streaming is answered with: a status and a body. */
export interface CollectedMessage {
  status: number;
  body: Record<string, unknown>;
}

/**
 * The same events as one Anthropic message: `content` with the text, thinking and tool_use blocks (`input` the parsed
 * object), `stop_reason` and `usage`. An `error` event, or events that end with no `message_stop`, give the error body
 * with its status: 502 for `api_error`, 400 for `invalid_request_error`.
 */
export async function collectMessage(events: AsyncIterable<AnthropicEvent>): Promise<CollectedMessage> {
  const content: Record<string, unknown>[] = [];
  const json: Record<number, string> = {};
  let message: Record<string, unknown> = {};
  let stopped = false;
  const failed = (type: ErrorType, text: string): CollectedMessage => ({ status: type === 'api_error' ? 502 : 400, body: { type: 'error', error: { type, message: text } } });
  for await (const event of events) {
    switch (event.type) {
      case 'message_start':
        message = { ...event.message };
        break;
      case 'content_block_start':
        content[event.index] = { ...event.content_block };
        json[event.index] = '';
        break;
      case 'content_block_delta': {
        const block = content[event.index];
        if (!block) break;
        if (event.delta.type === 'text_delta') block.text = `${block.text as string}${event.delta.text}`;
        else if (event.delta.type === 'thinking_delta') block.thinking = `${block.thinking as string}${event.delta.thinking}`;
        else json[event.index] += event.delta.partial_json;
        break;
      }
      case 'content_block_stop': {
        const block = content[event.index];
        if (block?.type === 'tool_use') {
          try {
            block.input = JSON.parse(json[event.index] || '{}');
          } catch {
            return failed('api_error', MESSAGES.arguments);
          }
        }
        break;
      }
      case 'message_delta':
        message = { ...message, stop_reason: event.delta.stop_reason, stop_sequence: null, usage: event.usage };
        break;
      case 'message_stop':
        stopped = true;
        break;
      case 'error':
        return failed(event.error.type, event.error.message);
    }
  }
  if (!stopped) return failed('api_error', MESSAGES.early);
  return { status: 200, body: { ...message, content } };
}
