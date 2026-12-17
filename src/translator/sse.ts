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

/**
 * The `data` of each event of `source`, joined with a newline when an event has more than one `data:` line.
 * `event:`, `id:`, `retry:` and comment lines are not read. A line over `maxLineBytes` throws `TranslatorLimit`;
 * an event whose `data` lines add up to more than `maxEventBytes` throws the same (a stream of small lines with no empty
 * line would otherwise grow without end); an error of `source` passes through. An event the stream ends in the middle of is still given: the reader of
 * the payload decides whether it is whole.
 */
export async function* readSse(source: AsyncIterable<Uint8Array | string>, options: SseOptions): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let pending = '';
  let data: string[] = [];
  let dataBytes = 0;
  const maxEvent = options.maxEventBytes ?? options.maxLineBytes;
  const overLimit = (text: string): boolean => text.length > options.maxLineBytes || (text.length * 3 > options.maxLineBytes && encoder.encode(text).length > options.maxLineBytes);
  /** Reads one complete line; returns the event's data when the line ends it. */
  const line = (text: string): string | undefined => {
    if (text === '') {
      if (data.length === 0) return undefined;
      const joined = data.join('\n');
      data = [];
      dataBytes = 0;
      return joined;
    }
    if (text.startsWith(':')) return undefined;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    if (field !== 'data') return undefined;
    const value = colon === -1 ? '' : text.slice(colon + 1);
    const piece = value.startsWith(' ') ? value.slice(1) : value;
    // An empty line still takes a place in the list and a newline in the join: it counts one.
    dataBytes += encoder.encode(piece).length + 1;
    if (dataBytes > maxEvent) throw new TranslatorLimit('line');
    data.push(piece);
    return undefined;
  };
  for await (const chunk of source) {
    pending += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    // A lone carriage return at the end may be the first half of a CRLF: it waits for the next chunk.
    const held = pending.endsWith('\r') ? '\r' : '';
    const lines = pending.slice(0, pending.length - held.length).split(/\r\n|\n|\r/);
    pending = (lines.pop() ?? '') + held;
    for (const text of lines) {
      if (overLimit(text)) throw new TranslatorLimit('line');
      const event = line(text);
      if (event !== undefined) yield event;
    }
    if (overLimit(pending)) throw new TranslatorLimit('line');
  }
  pending += decoder.decode();
  for (const text of pending.split(/\r\n|\n|\r/)) {
    if (overLimit(text)) throw new TranslatorLimit('line');
    const event = line(text);
    if (event !== undefined) yield event;
  }
  if (data.length > 0) yield data.join('\n');
}
