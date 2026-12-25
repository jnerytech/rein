/**
 * Server-sent events for the local translator (ADR 0019, sections 3 and 6): `readSse` turns the bytes of a
 * gateway's answer into the `data:` payloads of its events, and `writeEvent` writes an Anthropic event as the
 * three lines `claude` reads. Pure: no `node:` import, no network; the server gives it the bytes.
 */

/** A limit of rein's own was passed (not a failure of the gateway): the stream ends by the rules of section 6. */
export class TranslatorLimit extends Error {
  readonly limit: 'line' | 'call' | 'answer';
  constructor(limit: 'line' | 'call' | 'answer') {
    super(`over the ${limit} limit`);
    this.limit = limit;
  }
}

export interface SseOptions {
  /** The longest line of the stream, in bytes (ADR 0019, section 3: 1 MB). */
  maxLineBytes: number;
  /** The most bytes of `data` one event may have, all its lines together; without it, the same as a line. */
  maxEventBytes?: number;
}

const encoder = new TextEncoder();

/** One event as `claude` reads it: an `event:` line, a `data:` line and an empty line. */
export function writeEvent(event: { type: string }): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/** What a `data:` line carries, without the one space after the colon; undefined for any other line, a comment too. */
function dataOf(text: string): string | undefined {
  const colon = text.indexOf(':');
  if ((colon === -1 ? text : text.slice(0, colon)) !== 'data') return undefined;
  const value = colon === -1 ? '' : text.slice(colon + 1);
  return value.startsWith(' ') ? value.slice(1) : value;
}

/** The lines of a stream put together into events, within the limits of a line and of an event. */
class Events {
  private data: string[] = [];
  private bytes = 0;
  private readonly maxLine: number;
  private readonly maxEvent: number;

  constructor(options: SseOptions) {
    this.maxLine = options.maxLineBytes;
    this.maxEvent = options.maxEventBytes ?? options.maxLineBytes;
  }

  /** Throws when `text`, a line or the start of one, is over the limit of a line. */
  check(text: string): void {
    if (text.length > this.maxLine || (text.length * 3 > this.maxLine && encoder.encode(text).length > this.maxLine)) throw new TranslatorLimit('line');
  }

  /** The data of the events that these complete lines end. */
  *read(lines: string[]): Generator<string> {
    for (const text of lines) {
      this.check(text);
      if (text === '') yield* this.end();
      else this.add(text);
    }
  }

  /** The event being read, if it has data, as the next one starts. */
  *end(): Generator<string> {
    if (this.data.length === 0) return;
    const joined = this.data.join('\n');
    this.data = [];
    this.bytes = 0;
    yield joined;
  }

  private add(text: string): void {
    const piece = dataOf(text);
    if (piece === undefined) return;
    // An empty line still takes a place in the list and a newline in the join: it counts one.
    this.bytes += encoder.encode(piece).length + 1;
    if (this.bytes > this.maxEvent) throw new TranslatorLimit('line');
    this.data.push(piece);
  }
}

/**
 * The `data` of each event of `source`, joined with a newline when an event has more than one `data:` line.
 * `event:`, `id:`, `retry:` and comment lines are not read. A line over `maxLineBytes` throws `TranslatorLimit`;
 * an event whose `data` lines add up to more than `maxEventBytes` throws the same (a stream of small lines with no empty
 * line would otherwise grow without end); an error of `source` passes through. An event the stream ends in the middle of is still given: the reader of
 * the payload decides whether it is whole.
 */
export async function* readSse(source: AsyncIterable<Uint8Array | string>, options: SseOptions): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  const events = new Events(options);
  let pending = '';
  for await (const chunk of source) {
    pending += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    // A lone carriage return at the end may be the first half of a CRLF: it waits for the next chunk.
    const held = pending.endsWith('\r') ? '\r' : '';
    const lines = pending.slice(0, pending.length - held.length).split(/\r\n|\n|\r/);
    pending = (lines.pop() ?? '') + held;
    yield* events.read(lines);
    events.check(pending);
  }
  pending += decoder.decode();
  yield* events.read(pending.split(/\r\n|\n|\r/));
  yield* events.end();
}
