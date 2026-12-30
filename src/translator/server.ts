/**
 * The local server of rein's translator (ADR 0019, sections 2 to 4 and 6): it listens on 127.0.0.1 only, checks the Host, the
 * Origin and the session's local key of each request, turns `POST /v1/messages` into a streamed `POST <upstream>/chat/completions`
 * and the answer back into Anthropic events. It is not a relay: it sends only to the profile's address, with only its own headers.
 * The gateway's key stays in this module's memory and goes only in the `Authorization` header of that call. Nothing is written to
 * the terminal or to a file; every failure becomes a fixed class (`errors.ts`), never a copy of an exception or of a body.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { finished } from 'node:stream';
import { ownAgent, postText } from '../gateway-call.js';
import { errorBody, failureOf, LOCAL, retryAfterOf, saysTooLong, type Failure } from './errors.js';
import { modelOf, toOpenAI } from './request.js';
import { readSse, writeEvent } from './sse.js';
import { collectMessage, toAnthropicEvents, type AnthropicEvent } from './stream.js';
import type { ReasoningField, TranslatorOptions } from './types.js';

const MB = 1024 * 1024;

/** The limits of section 3, in bytes read; a test passes smaller ones. */
export interface TranslatorLimits {
  /** The body of a request of `claude`. */
  requestBytes: number;
  /** One line of the gateway's stream. */
  lineBytes: number;
  /** The arguments of one tool call. */
  callBytes: number;
  /** The whole answer. */
  answerBytes: number;
}

/** The times of sections 3 and 6, in milliseconds; a test passes shorter ones. */
export interface TranslatorTimers {
  /** From the request to the gateway until its answer headers. */
  headersMs: number;
  /** Without a byte from the gateway once the answer runs. */
  idleMs: number;
  /** The most between two writes to `claude` while nothing becomes an event. */
  pingMs: number;
  /** How long the gateway has, after it says the turn is finished, to send the usage and `[DONE]` and close. */
  finishMs: number;
  /** How long the rest of a refused body is still read before the answer goes out. */
  drainMs: number;
}

const LIMITS: TranslatorLimits = { requestBytes: 64 * MB, lineBytes: MB, callBytes: 4 * MB, answerBytes: 16 * MB };
const TIMERS: TranslatorTimers = { headersMs: 300_000, idleMs: 300_000, pingMs: 10_000, finishMs: 5_000, drainMs: 5_000 };

export interface StartOptions extends TranslatorOptions {
  /** The base address of the gateway, the one that has `/chat/completions` under it. */
  upstream: string;
  /** The gateway's key: kept in memory, sent only to the gateway. */
  key: string;
  limits?: Partial<TranslatorLimits>;
  timers?: Partial<TranslatorTimers>;
  /** The environment to check for a switched-off certificate check; the process's by default. */
  env?: NodeJS.ProcessEnv;
}

export interface Translator {
  /** `http://127.0.0.1:<port>`. */
  url: string;
  /** The key of this session: it works only on this machine's loopback, only while the translator runs. */
  localKey: string;
  /** Whether the gateway refused the field that turns reasoning off, so that rein stopped sending it. */
  offRefused: () => boolean;
  /** Aborts every call to the gateway and closes the server. */
  close: () => Promise<void>;
}

/** The translator would be unsafe or useless to start; `reason` is a fixed word, never part of the address or the key. */
export class TranslatorRefused extends Error {
  readonly reason: 'address' | 'tls';
  constructor(reason: 'address' | 'tls') {
    super(reason === 'tls' ? 'the certificate check is switched off (NODE_TLS_REJECT_UNAUTHORIZED=0)' : 'the gateway address is not one the translator accepts');
    this.reason = reason;
  }
}

/** `<address>/chat/completions` for an address that is https, or http on this machine; refuses anything that could point elsewhere. */
function chatUrl(upstream: string): URL {
  let url: URL;
  try {
    url = new URL(upstream);
  } catch {
    throw new TranslatorRefused('address');
  }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]';
  const scheme = url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
  // `new URL` resolves dot segments, so the spelling that was given is the one that is looked at.
  if (!scheme || url.username || url.password || url.search || url.hash || /\\|%2e|%2f|%5c|\/\.\.?(\/|$)/i.test(upstream)) throw new TranslatorRefused('address');
  // Not a pattern with `\/+$`: it takes a time that grows with the square of a long row of slashes.
  let path = url.pathname;
  while (path.endsWith('/')) path = path.slice(0, -1);
  return new URL(`${url.origin}${path}/chat/completions`);
}

const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();

/** A timer that aborts the call when it is not touched for `ms`; stopped with `stop()`. */
function idleTimer(ms: number, fire: () => void) {
  let handle: NodeJS.Timeout | undefined;
  const touch = (): void => {
    if (handle) clearTimeout(handle);
    handle = setTimeout(fire, ms);
    handle.unref();
  };
  const stop = (): void => {
    if (handle) clearTimeout(handle);
    handle = undefined;
  };
  return { touch, stop };
}

/**
 * Reads and drops what is left of `req`, for `ms` at most. A connection closed with data unread is reset, and the reset can
 * overtake the answer: `claude` would see a cut connection in place of the refusal.
 */
function discard(req: IncomingMessage, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(late);
      stopWaiting();
      resolve();
    };
    const late = setTimeout(done, ms);
    late.unref();
    const stopWaiting = finished(req, done);
    req.resume();
  });
}

/** The field that asks for reasoning or not, by either of its names, in the body of a refusal. */
const THINKING_FIELD = /chat_template_kwargs|enable_thinking/;

/** The model's reasoning named in the body of a refusal, by either of its names; `reasoning_effort` is another field. */
const REASONING_FIELD = /\breasoning(_content)?\b/;

/** The statuses that refuse a field: `400`, and the `422` of a server that validates the body against its own schema. */
const REFUSES_FIELD = new Set([400, 422]);

// A value that is not empty: some gateways send `"finish_reason":""` in the pieces of the middle.
const FINISHED = /"finish_reason"\s*:\s*"[^"]/;

/**
 * Whether the answer is one this module can read as a stream. A gateway that answers a chat request with a plain JSON body did not
 * stream; and `fetch` unpacked a compressed answer, this call does not, so one that arrives anyway is not something it can read.
 */
function isStream(response: IncomingMessage): boolean {
  const type = String(response.headers['content-type'] ?? '');
  const coding = String(response.headers['content-encoding'] ?? 'identity').trim().toLowerCase();
  return !/\bjson\b/i.test(type) && (coding === 'identity' || coding === '');
}

/** The pieces of `source` as they are, with `touch` called for each one. */
async function* touching(source: AsyncIterable<Uint8Array>, touch: () => void): AsyncGenerator<Uint8Array> {
  for await (const piece of source) {
    touch();
    yield piece;
  }
}

/**
 * The payloads of `source`, which end `ms` after the one that holds a `finish_reason` (the usage chunk and `[DONE]` come right
 * after it): then `stop` is called to abort the gateway's call. Without a `finish_reason` nothing changes: the idle timer decides.
 */
async function* untilFinished(source: AsyncIterable<string>, ms: number, stop: () => void): AsyncGenerator<string> {
  const iterator = source[Symbol.asyncIterator]();
  let late: Promise<'late'> | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    for (;;) {
      const next = iterator.next();
      const step = late ? await Promise.race([next, late]) : await next;
      if (step === 'late') {
        next.catch(() => undefined);
        stop();
        return;
      }
      if (step.done) return;
      yield step.value;
      if (!late && FINISHED.test(step.value)) {
        late = new Promise<'late'>((resolve) => {
          timer = setTimeout(() => resolve('late'), ms);
          timer.unref();
        });
      }
    }
  } finally {
    if (timer) clearTimeout(timer);
    // Not awaited: when the call was aborted a read is still pending, and `return` waits behind it.
    void iterator.return?.().catch(() => undefined);
  }
}

/** Starts the server on a port the system picks. Rejects with `TranslatorRefused` for an address or an environment it will not use. */
export async function startTranslator(options: StartOptions): Promise<Translator> {
  if ((options.env ?? process.env).NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new TranslatorRefused('tls');
  const target = chatUrl(options.upstream);
  const agent = ownAgent(target);
  const limits = { ...LIMITS, ...options.limits };
  const timers = { ...TIMERS, ...options.timers };
  const localKey = randomBytes(32).toString('base64url');
  const localDigest = sha256(localKey);
  const active = new Set<AbortController>();
  let host = '';

  const send = (res: ServerResponse, failure: Failure, extra: Record<string, string> = {}): void => {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(failure.status, { 'content-type': 'application/json', ...(failure.retryAfter === undefined ? {} : { 'retry-after': failure.retryAfter }), ...extra });
    res.end(errorBody(failure));
  };

  const keyMatches = (req: IncomingMessage): boolean => {
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
    const header = req.headers['x-api-key'];
    const candidates = [bearer, typeof header === 'string' ? header : ''];
    // Both are hashed, so a key of another length neither throws nor tells its length.
    return candidates.map((candidate) => timingSafeEqual(sha256(candidate), localDigest)).some(Boolean);
  };

  /** The body of the request, or `undefined` when it goes over the limit (counted as it is read, with or without `content-length`). */
  const readBody = async (req: IncomingMessage): Promise<Buffer | undefined> => {
    if (Number(req.headers['content-length']) > limits.requestBytes) return undefined;
    const parts: Buffer[] = [];
    let size = 0;
    // Leaving the loop early must not destroy the request: what is left of it is still read (`discard`).
    for await (const piece of req.iterator({ destroyOnReturn: false })) {
      size += (piece as Buffer).length;
      if (size > limits.requestBytes) return undefined;
      parts.push(piece as Buffer);
    }
    return Buffer.concat(parts);
  };

  /** At most `max` bytes of a gateway's error body, read for the decision and never passed on. */
  const prefixOf = async (body: IncomingMessage, max: number): Promise<string> => {
    const parts: Buffer[] = [];
    let size = 0;
    try {
      for await (const piece of body) {
        parts.push(piece as Buffer);
        size += (piece as Buffer).length;
        if (size >= max) break;
      }
    } catch {
      // A failed read is a body that cannot decide anything.
    }
    body.destroy();
    return Buffer.concat(parts).subarray(0, max).toString('utf8');
  };

  /** The call to the gateway: `postText` goes straight to the address (no proxy variable can take it), with the key only here. */
  const callGateway = (text: string, signal: AbortSignal): Promise<IncomingMessage> =>
    postText(target, {
      agent,
      signal,
      body: text,
      headers: { authorization: `Bearer ${options.key}`, 'content-type': 'application/json', accept: 'text/event-stream', 'accept-encoding': 'identity' },
    });

  const messages = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const raw = await readBody(req);
    if (raw === undefined) {
      await discard(req, timers.drainMs);
      return send(res, LOCAL.large, { connection: 'close' });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      return send(res, LOCAL.json);
    }
    return answer(res, parsed);
  };

  let offRefused = false;
  /** Under which name each model takes its reasoning back: only one whose gateway refused a request without it, and then took it. */
  const takesReasoning = new Map<string, ReasoningField>();
  /** The name each model's answers gave the reasoning. */
  const gaveReasoning = new Map<string, ReasoningField>();

  /**
   * The name to give the reasoning back under, when `body` asks for it and `parsed` has some to give. A name the refusal says is the one
   * the gateway wants; else the one its answers used, which after a resume there may be none of.
   */
  const reasoningWanted = (parsed: unknown, model: string, body: string): ReasoningField | undefined => {
    if (!REASONING_FIELD.test(body) || saysTooLong(body)) return undefined;
    const field = body.includes('reasoning_content') ? 'reasoning_content' : (gaveReasoning.get(model) ?? 'reasoning');
    return toOpenAI(parsed, options, field).messages.some((message) => field in message) ? field : undefined;
  };

  /** What a request is asked without, or with: the field that turns reasoning off, and the reasoning. */
  interface Way {
    without: boolean;
    field?: ReasoningField;
  }

  /** The gateway's answer: the model asked, the characters sent, and the start of the body of a `400` or a `422`. */
  interface Asked {
    response: IncomingMessage;
    model: string;
    sent: number;
    body: string;
  }

  const sendsOff = (way: Way): boolean => options.thinking === false && !way.without;

  /**
   * How to ask once more after a refusal with `body`: without the field that turns reasoning off, or with the reasoning. `sent` is the
   * name the refused request gave it: what is kept may have changed since, by another request of the same model.
   */
  const nextWay = (parsed: unknown, model: string, way: Way, sent: ReasoningField | undefined, body: string): Way | undefined => {
    if (sendsOff(way)) return THINKING_FIELD.test(body) ? { ...way, without: true } : undefined;
    if (sent !== undefined) return undefined;
    const field = reasoningWanted(parsed, model, body);
    return field && { ...way, field };
  };

  /** Keeps what a retry that worked changed. */
  const keep = (model: string, way: Way): void => {
    if (way.without && options.thinking === false) offRefused = true;
    if (way.field) takesReasoning.set(model, way.field);
  };

  /**
   * The gateway's answer to `parsed`. A gateway that refuses, by its name, the field that turns reasoning off is asked once more without
   * it; one that refuses a request for lacking the reasoning is asked once more with it. What works is kept.
   */
  const ask = async (parsed: unknown, signal: AbortSignal, way: Way): Promise<Asked> => {
    const model = modelOf(parsed, options);
    // Never together with `off`.
    const reasoning = way.field ?? (sendsOff(way) ? undefined : takesReasoning.get(model));
    const asked = toOpenAI(parsed, options, reasoning);
    if (options.thinking === false && way.without) delete asked.chat_template_kwargs;
    const text = JSON.stringify(asked);
    const response = await callGateway(text, signal);
    const body = REFUSES_FIELD.has(response.statusCode ?? 0) ? await prefixOf(response, 64 * 1024) : '';
    const next = nextWay(parsed, model, way, reasoning, body);
    if (!next) return { response, model, sent: text.length, body };
    const again = await ask(parsed, signal, next);
    const status = again.response.statusCode ?? 0;
    if (status >= 200 && status < 300) keep(model, next);
    return again;
  };

  /** What `claude` is told when the gateway answers with a status that is not 2xx; `body` is only looked at, never passed on. */
  const refusalOf = (response: IncomingMessage, status: number, body: string): Failure => {
    const after = response.headers['retry-after'];
    const failure = failureOf(status, retryAfterOf(typeof after === 'string' ? after : undefined, Date.now()));
    if (status === 400 && saysTooLong(body)) return { ...LOCAL.tooLong };
    response.destroy();
    return failure;
  };

  /** Writes the events as they come. Every write starts the wait again, so `claude` never goes more than `pingMs` without a byte. */
  const stream = async (res: ServerResponse, events: AsyncIterable<AnthropicEvent>): Promise<void> => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const pinging = idleTimer(timers.pingMs, () => {
      if (res.destroyed) return;
      res.write(writeEvent({ type: 'ping' }));
      pinging.touch();
    });
    pinging.touch();
    try {
      for await (const event of events) {
        if (res.destroyed) break;
        res.write(writeEvent(event));
        pinging.touch();
      }
      res.end();
    } finally {
      pinging.stop();
    }
  };

  /** Sends the request to the gateway, and its answer back to `claude`. */
  const answer = async (res: ServerResponse, parsed: unknown): Promise<void> => {
    const wantsStream = typeof parsed === 'object' && parsed !== null && (parsed as { stream?: unknown }).stream === true;

    const controller = new AbortController();
    active.add(controller);
    let slow = false;
    const headersTimer = setTimeout(() => {
      slow = true;
      controller.abort();
    }, timers.headersMs);
    headersTimer.unref();
    const idle = idleTimer(timers.idleMs, () => controller.abort());
    // `claude` went away (or the translator is closing): the gateway stops generating.
    const gone = (): void => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', gone);
    try {
      let asked: Asked;
      try {
        asked = await ask(parsed, controller.signal, { without: offRefused });
      } catch {
        return send(res, slow ? LOCAL.slow : LOCAL.unreachable);
      } finally {
        clearTimeout(headersTimer);
      }
      idle.touch();
      const { response, model, sent, body } = asked;
      const status = response.statusCode ?? 0;
      if (status < 200 || status >= 300) return send(res, refusalOf(response, status, body));
      if (!isStream(response)) {
        response.destroy();
        return send(res, LOCAL.notChat);
      }

      const source = touching(response, () => idle.touch());
      // A gateway that says the turn is finished and then keeps sending, or never closes, must not hold `claude` for ever.
      const payloads = untilFinished(readSse(source, { maxLineBytes: limits.lineBytes }), timers.finishMs, () => controller.abort());
      const events = toAnthropicEvents(payloads, {
        model: options.model,
        requestChars: sent,
        maxCallBytes: limits.callBytes,
        maxAnswerBytes: limits.answerBytes,
        onReasoning: (field) => gaveReasoning.set(model, field),
      });
      if (!wantsStream) {
        const collected = await collectMessage(events);
        res.writeHead(collected.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(collected.body));
        return;
      }
      await stream(res, events as AsyncIterable<AnthropicEvent>);
    } catch {
      // Nothing of the exception is said: the class is fixed.
      if (res.headersSent) res.end();
      else send(res, LOCAL.unreachable);
    } finally {
      clearTimeout(headersTimer);
      idle.stop();
      res.off('close', gone);
      active.delete(controller);
    }
  };

  const route = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // The checks come in this order (ADR 0019, section 3): Host, Origin, the local key, then the route.
    const hostHeaders = req.rawHeaders.filter((name, index) => index % 2 === 0 && name.toLowerCase() === 'host');
    if (hostHeaders.length !== 1 || req.headers.host !== host) return send(res, LOCAL.host);
    if (req.headers.origin !== undefined) return send(res, LOCAL.origin);
    if (!keyMatches(req)) return send(res, LOCAL.key);
    // Only the path counts, compared as it is written: no decoding, no normalizing, so an odd spelling matches no route.
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'POST' && path === '/v1/messages') return messages(req, res);
    // `count_tokens`, `GET /v1/models`, `HEAD /api/hello`, `OPTIONS` and the rest: Claude Code lives with a 404.
    send(res, LOCAL.route);
  };

  const server = createServer((req, res) => {
    route(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else send(res, LOCAL.unreachable);
    });
  });
  server.unref();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  host = `127.0.0.1:${port}`;

  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= new Promise<void>((resolve) => {
      for (const controller of active) controller.abort();
      agent.destroy();
      server.close(() => resolve());
      server.closeAllConnections();
    });
    return closing;
  };
  return { url: `http://${host}`, localKey, offRefused: () => offRefused, close };
}
