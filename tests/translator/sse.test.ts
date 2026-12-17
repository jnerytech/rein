import { describe, expect, it } from 'vitest';
import { readSse, TranslatorLimit, writeEvent } from '../../src/translator/sse.js';

// ADR 0019, sections 3 and 6: the lines of a server-sent stream, from bytes of any size.

async function* of(...parts: (string | Uint8Array)[]): AsyncGenerator<string | Uint8Array> {
  yield* parts;
}
const read = async (source: AsyncIterable<string | Uint8Array>, maxLineBytes = 1000): Promise<string[]> => {
  const out: string[] = [];
  for await (const data of readSse(source, { maxLineBytes })) out.push(data);
  return out;
};

describe('readSse', () => {
  it('gives the data of each event, with or without the space after the colon', async () => {
    expect(await read(of('data: {"a":1}\n\ndata:{"b":2}\n\ndata: [DONE]\n\n'))).toEqual(['{"a":1}', '{"b":2}', '[DONE]']);
  });

  it('joins the data lines of one event, and skips event, id, retry and comment lines', async () => {
    expect(await read(of(': keep-alive\nevent: message\nid: 7\nretry: 5\ndata: one\ndata: two\n\n'))).toEqual(['one\ntwo']);
  });

  it('reads lines cut at any byte, CRLF and lone CR included', async () => {
    const text = 'data: first\r\n\r\ndata: second\r\rdata: third\n\n';
    for (let cut = 1; cut < text.length; cut++) expect(await read(of(text.slice(0, cut), text.slice(cut)))).toEqual(['first', 'second', 'third']);
  });

  it('decodes a character that is cut between two chunks of bytes', async () => {
    const bytes = new TextEncoder().encode('data: ação ✓ 😀\n\n');
    for (let cut = 1; cut < bytes.length; cut++) expect(await read(of(bytes.slice(0, cut), bytes.slice(cut)))).toEqual(['ação ✓ 😀']);
  });

  it('gives the last event when the stream ends without the empty line', async () => {
    expect(await read(of('data: [DONE]'))).toEqual(['[DONE]']);
    expect(await read(of('data: a\n\ndata: b\n'))).toEqual(['a', 'b']);
  });

  it('gives nothing for an empty stream or one with no data', async () => {
    expect(await read(of())).toEqual([]);
    expect(await read(of(': only a comment\n\n'))).toEqual([]);
  });

  it('ends in a limit error for a line over the limit, whole or still without its newline', async () => {
    await expect(read(of(`data: ${'x'.repeat(50)}\n\n`), 20)).rejects.toMatchObject({ limit: 'line' });
    await expect(read(of('data: ', 'x'.repeat(30), 'y'.repeat(30)), 20)).rejects.toBeInstanceOf(TranslatorLimit);
    // Bytes, not characters: 10 characters of 3 bytes are over 20.
    await expect(read(of(`data: ${'✓'.repeat(10)}\n\n`), 20)).rejects.toBeInstanceOf(TranslatorLimit);
    expect(await read(of(`data: ${'x'.repeat(14)}\n\n`), 20)).toHaveLength(1);
  });

  it('ends in a limit error for an event whose data lines add up to more than the limit, with no empty line', async () => {
    const lines = `${'data: xxxxxxxxxx\n'.repeat(5)}`;
    await expect(read(of(lines), 20)).rejects.toMatchObject({ limit: 'line' });
    // The count starts again with each event.
    expect(await read(of(`${'data: xxxxxxxxxx\n\n'.repeat(5)}`), 20)).toHaveLength(5);
  });

  it('counts an empty data line as one byte, so lines with nothing in them end in the limit too', async () => {
    await expect(read(of('data:\n'.repeat(30)), 20)).rejects.toMatchObject({ limit: 'line' });
  });

  it('lets an error of the source pass', async () => {
    async function* broken(): AsyncGenerator<string> {
      yield 'data: a\n\n';
      throw new Error('socket closed');
    }
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const data of readSse(broken(), { maxLineBytes: 100 })) seen.push(data);
      })(),
    ).rejects.toThrow('socket closed');
    expect(seen).toEqual(['a']);
  });
});

describe('writeEvent', () => {
  it('writes the event line, the data line and an empty line', () => {
    expect(writeEvent({ type: 'ping' })).toBe('event: ping\ndata: {"type":"ping"}\n\n');
    expect(writeEvent({ type: 'content_block_stop', index: 2 } as { type: string })).toBe('event: content_block_stop\ndata: {"type":"content_block_stop","index":2}\n\n');
  });
});
