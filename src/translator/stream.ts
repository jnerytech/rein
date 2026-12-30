/**
 * The answer of an OpenAI gateway as Anthropic events (ADR 0019, section 6): `toAnthropicEvents` is an async
 * generator, chunks in and events out, with one open content block at a time; `collectMessage` gathers the same
 * events into the body of a request that did not ask for streaming. Pure: no `node:` import, no network, no timers
 * (the pings, the times and the byte limits of the server are the server's). No error message copies what the
 * gateway or the model said: the texts here are rein's.
 */

import { TranslatorLimit } from './sse.js';
import type { ReasoningField } from './types.js';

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
  /** Told the name the gateway gives the reasoning, as its pieces come. */
  onReasoning?: (field: ReasoningField) => void;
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

interface ParsedCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** Why an answer failed: a key of `MESSAGES`. */
type Failure = keyof typeof MESSAGES;

/** The failures that are a limit of rein's, not a fault of the gateway. */
const OURS: ReadonlySet<Failure> = new Set(['line', 'call', 'answer']);

const errorEvent = (type: ErrorType, why: Failure): AnthropicEvent => ({ type: 'error', error: { type, message: MESSAGES[why] } });

/** A piece of the gateway's answer as an object, or why it ends the answer. */
function chunkOf(text: string): Record<string, unknown> | 'json' | 'reported' {
  let chunk: unknown;
  try {
    chunk = JSON.parse(text);
  } catch {
    return 'json';
  }
  if (!isObject(chunk)) return 'json';
  // Some gateways send `"error": null` on every chunk.
  return chunk.error === undefined || chunk.error === null ? chunk : 'reported';
}

/** The content blocks sent to `claude`: one open at a time, numbered in the order they start. */
class Blocks {
  private open: { kind: 'text' | 'thinking'; index: number } | undefined;
  private next = 0;

  *close(): Generator<AnthropicEvent> {
    if (this.open) yield { type: 'content_block_stop', index: this.open.index };
    this.open = undefined;
  }

  *write(kind: 'text' | 'thinking', piece: string): Generator<AnthropicEvent> {
    if (this.open?.kind !== kind) {
      yield* this.close();
      this.open = { kind, index: this.next++ };
      yield { type: 'content_block_start', index: this.open.index, content_block: kind === 'text' ? { type: 'text', text: '' } : { type: 'thinking', thinking: '' } };
    }
    yield { type: 'content_block_delta', index: this.open.index, delta: kind === 'text' ? { type: 'text_delta', text: piece } : { type: 'thinking_delta', thinking: piece } };
  }

  /** A whole tool call as a block of its own. */
  *tool(call: ParsedCall): Generator<AnthropicEvent> {
    const index = this.next++;
    yield { type: 'content_block_start', index, content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} } };
    yield { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } };
    yield { type: 'content_block_stop', index };
  }
}

/** The tool calls of an answer, told apart as their pieces arrive. */
class Calls {
  private readonly calls = new Map<string, Call>();
  // Without an `index`: the call each position of a chunk has now, and the call each `id` named.
  private readonly atPosition = new Map<number, string>();
  private readonly byId = new Map<string, string>();
  private opened = 0;
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  values(): Iterable<Call> {
    return this.calls.values();
  }

  /** The call that a piece belongs to, made when it is new; undefined when that would be one call more than `max`. */
  of(piece: Record<string, unknown>, position: number): Call | undefined {
    const id = typeof piece.id === 'string' && piece.id !== '' ? piece.id : undefined;
    // The `index` says which call it is.
    const key = typeof piece.index === 'number' ? `i${piece.index}` : this.unindexed(id, position);
    let call = this.calls.get(key);
    if (!call) {
      if (this.calls.size >= this.max) return undefined;
      this.opened++;
      call = { args: '', bytes: 0 };
      this.calls.set(key, call);
    }
    if (typeof piece.index !== 'number') {
      this.atPosition.set(position, key);
      if (id !== undefined) this.byId.set(id, key);
    }
    call.id ??= id;
    return call;
  }

  /** Without an `index`, an `id` that a call already has says which it is; else the call the position had last, unless the piece names another `id`, which opens a new one. */
  private unindexed(id: string | undefined, position: number): string {
    const key = (id !== undefined ? this.byId.get(id) : undefined) ?? this.atPosition.get(position) ?? `p${this.opened}`;
    const another = id !== undefined && !this.byId.has(id) && this.calls.get(key)?.id !== undefined;
    return another ? `p${this.opened}` : key;
  }
}

/** What the gateway has sent of one answer so far, and the events its pieces give as they arrive. */
class Turn {
  readonly blocks = new Blocks();
  readonly calls: Calls;
  finish: string | undefined;
  produced = false;
  /** The characters of text, thinking and arguments, for the estimate of the usage. */
  chars = 0;
  usage: { prompt?: number; completion?: number } = {};
  /** The same in bytes, for the limit of the answer. */
  private bytes = 0;
  private readonly maxCallBytes: number;
  private readonly maxAnswerBytes: number;
  private readonly onReasoning: StreamOptions['onReasoning'];

  constructor(options: StreamOptions) {
    this.onReasoning = options.onReasoning;
    this.calls = new Calls(options.maxCalls ?? MAX_CALLS);
    this.maxCallBytes = options.maxCallBytes ?? Infinity;
    this.maxAnswerBytes = options.maxAnswerBytes ?? Infinity;
  }

  /** Takes one piece of the answer, as `chunkOf` read it; returns why the answer failed, when this piece made it fail. */
  *take(chunk: ReturnType<typeof chunkOf>): Generator<AnthropicEvent, Failure | undefined> {
    // A turn that has its `finish_reason` is whole: what comes after it can only cost the usage.
    if (typeof chunk === 'string') return this.finish === undefined ? chunk : undefined;
    if (isObject(chunk.usage)) this.takeUsage(chunk.usage);
    const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : undefined;
    // After the `finish_reason` only the usage and `[DONE]` are expected: more content is not given to `claude`.
    if (!isObject(choice) || this.finish !== undefined) return undefined;
    const failure = yield* this.takeDelta(isObject(choice.delta) ? choice.delta : {});
    // Some gateways send `""` in the pieces of the middle: that is not a finish.
    if (typeof choice.finish_reason === 'string' && choice.finish_reason !== '') this.finish = choice.finish_reason;
    return failure;
  }

  /** A count that is not there keeps the one from before. */
  private takeUsage({ prompt_tokens: prompt, completion_tokens: completion }: Record<string, unknown>): void {
    if (typeof prompt === 'number' && prompt >= 0) this.usage.prompt = prompt;
    if (typeof completion === 'number' && completion >= 0) this.usage.completion = completion;
  }

  /** Counts a piece of text, thinking or arguments, and returns its bytes. */
  private count(piece: string): number {
    const size = byteLength(piece);
    this.bytes += size;
    this.chars += piece.length;
    return size;
  }

  private *takeDelta(delta: Record<string, unknown>): Generator<AnthropicEvent, Failure | undefined> {
    for (const [kind, piece] of [['thinking', delta.reasoning_content ?? delta.reasoning], ['text', delta.content]] as const) {
      if (typeof piece !== 'string' || piece === '') continue;
      this.count(piece);
      if (this.bytes > this.maxAnswerBytes) return 'answer';
      this.produced = true;
      if (kind === 'thinking') this.onReasoning?.(typeof delta.reasoning_content === 'string' ? 'reasoning_content' : 'reasoning');
      yield* this.blocks.write(kind, piece);
    }
    return Array.isArray(delta.tool_calls) ? this.takeCalls(delta.tool_calls) : undefined;
  }

  private takeCalls(pieces: unknown[]): Failure | undefined {
    for (const [position, piece] of pieces.entries()) {
      const failure = isObject(piece) ? this.takeCall(piece, position) : undefined;
      if (failure !== undefined) return failure;
    }
    return undefined;
  }

  /** Takes one piece of one tool call. */
  private takeCall(piece: Record<string, unknown>, position: number): Failure | undefined {
    const call = this.calls.of(piece, position);
    if (!call) return 'call';
    const fn = isObject(piece.function) ? piece.function : {};
    if (typeof fn.name === 'string' && fn.name !== '') call.name ??= fn.name;
    if (typeof fn.arguments === 'string') {
      call.args += fn.arguments;
      call.bytes += this.count(fn.arguments);
      if (call.bytes > this.maxCallBytes) return 'call';
      if (this.bytes > this.maxAnswerBytes) return 'answer';
    }
    this.produced = true;
    return undefined;
  }
}

/** Why an answer failed, when reading it threw. */
const thrownBy = (err: unknown): Failure => (err instanceof TranslatorLimit ? err.limit : 'failed');

/** Reads the gateway's pieces into `turn`, giving the events of text and thinking as they come; returns why the answer failed, if it did. */
async function* readTurn(chunks: AsyncIterable<string>, turn: Turn): AsyncGenerator<AnthropicEvent, Failure | undefined> {
  let done = false;
  try {
    for await (const payload of chunks) {
      const text = payload.trim();
      if (text === '') continue;
      if (text === '[DONE]') {
        done = true;
        break;
      }
      const failure = yield* turn.take(chunkOf(text));
      if (failure !== undefined) return failure;
    }
  } catch (err) {
    // A failure after the turn finished costs only the usage, which is then estimated.
    if (turn.finish === undefined) return thrownBy(err);
  }
  // `[DONE]` with something produced and no `finish_reason` counts as the end, on purpose: the gateway of step 0 always sends both, but another may not.
  return turn.finish === undefined && !(done && turn.produced) ? 'early' : undefined;
}

/** The input of a call: `{}` for no arguments, undefined for arguments that are not JSON. */
function inputOf(args: string): unknown {
  if (args.trim() === '') return {};
  try {
    return JSON.parse(args);
  } catch {
    return undefined;
  }
}

/** The calls with their arguments parsed; undefined when one has no name or its arguments are not a complete object. */
function parseCalls(calls: Iterable<Call>, newId: () => string): ParsedCall[] | undefined {
  const parsed: ParsedCall[] = [];
  for (const call of calls) {
    const input = inputOf(call.args);
    if (!isObject(input) || call.name === undefined) return undefined;
    parsed.push({ id: call.id ?? `toolu_${newId()}`, name: call.name, input });
  }
  return parsed;
}

/** The events that end a whole turn: its calls, then why it stopped and what it used. */
function* endOfTurn(turn: Turn, requestChars: number, newId: () => string): Generator<AnthropicEvent> {
  // `length` ends the turn with what was sent: the calls are all dropped, the whole ones too (one that is cut cannot be told from the
  // others in a gateway that sends no `index`), and an error would only repeat what `max_tokens` says.
  const parsed = turn.finish === 'length' ? [] : parseCalls(turn.calls.values(), newId);
  if (!parsed) {
    yield errorEvent('api_error', 'arguments');
    return;
  }
  yield* turn.blocks.close();
  for (const call of parsed) yield* turn.blocks.tool(call);
  // `tool_use` follows the blocks sent: a `tool_calls` finish with no call to send would make `claude` wait for a tool that does not exist.
  const mapped = FINISH[turn.finish ?? ''] ?? 'end_turn';
  const uncalled = mapped === 'tool_use' ? 'end_turn' : mapped;
  const stop: StopReason = parsed.length > 0 ? 'tool_use' : uncalled;
  yield {
    type: 'message_delta',
    delta: { stop_reason: stop, stop_sequence: null },
    usage: { input_tokens: turn.usage.prompt ?? quarter(requestChars), output_tokens: turn.usage.completion ?? quarter(turn.chars) },
  };
  yield { type: 'message_stop' };
}

/**
 * `chunks` are the `data` payloads of the gateway's events (`readSse`): JSON texts and the `[DONE]` mark. The
 * first event, `message_start`, comes before any chunk is read, so the server can send it as the answer starts.
 * A stream that ends early gives an `error` and no `message_stop`; a `tool_use` is sent only whole, after its
 * arguments parsed as an object.
 */
export async function* toAnthropicEvents(chunks: AsyncIterable<string>, options: StreamOptions): AsyncGenerator<AnthropicEvent> {
  const newId = options.newId ?? defaultId;
  const requestChars = options.requestChars ?? 0;
  yield {
    type: 'message_start',
    message: { id: `msg_${newId()}`, type: 'message', role: 'assistant', model: options.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: quarter(requestChars), output_tokens: 0 } },
  };

  const turn = new Turn(options);
  const failure = yield* readTurn(chunks, turn);
  if (failure === undefined) {
    yield* endOfTurn(turn, requestChars, newId);
  } else if (OURS.has(failure)) {
    // A limit of rein's: what is open and a text or thinking block is kept, and the error says it is not the gateway's.
    yield* turn.blocks.close();
    yield errorEvent('invalid_request_error', failure);
  } else {
    // A failure of the gateway's: the open block stays open, so `claude` drops it and may ask again.
    yield errorEvent('api_error', failure);
  }
}

/** What a request that did not ask for streaming is answered with: a status and a body. */
export interface CollectedMessage {
  status: number;
  body: Record<string, unknown>;
}

type Delta = Extract<AnthropicEvent, { type: 'content_block_delta' }>['delta'];

/** Adds a delta to its block; the pieces of a call's arguments are kept aside in `json` until the block stops. */
function addDelta(block: Record<string, unknown>, json: Record<number, string>, index: number, delta: Delta): void {
  if (delta.type === 'text_delta') block.text = `${block.text as string}${delta.text}`;
  else if (delta.type === 'thinking_delta') block.thinking = `${block.thinking as string}${delta.thinking}`;
  else json[index] += delta.partial_json;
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
        if (block) addDelta(block, json, event.index, event.delta);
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
