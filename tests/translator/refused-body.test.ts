import { connect } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startTranslator, type StartOptions, type Translator } from '../../src/translator/index.js';
import { startFakeGateway, type FakeGateway } from '../fakes/openai-gateway.js';

// ADR 0019: a request over the size limit is refused, and the refusal has to reach a client that is still sending it.

let gateway: FakeGateway;
let translator: Translator | undefined;

beforeEach(async () => {
  gateway = await startFakeGateway();
});
afterEach(async () => {
  await translator?.close();
  translator = undefined;
  await gateway.close();
});

const start = async (extra: Partial<StartOptions>): Promise<Translator> => {
  translator = await startTranslator({ upstream: gateway.url, key: 'sk-FAKE-gateway-key', model: 'nemo', models: ['nemo'], thinking: false, ...extra });
  return translator;
};
const port = (t: Translator): number => Number(new URL(t.url).port);
const head = (t: Translator, lines: string[]): string =>
  `${['POST /v1/messages HTTP/1.1', `Host: 127.0.0.1:${port(t)}`, `Authorization: Bearer ${t.localKey}`, ...lines].join('\r\n')}\r\n\r\n`;
const statusOf = (answer: string): number => Number(/^HTTP\/1\.1 (\d+)/.exec(answer)?.[1]);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('a body over the limit', () => {
  // A connection closed with data unread is reset, and the reset can overtake the answer: the client then sees no 413.
  it.each([
    ['a length', 'Content-Length: 4194304', (piece: Buffer) => [piece], ''],
    ['no length', 'Transfer-Encoding: chunked', (piece: Buffer) => [`${piece.length.toString(16)}\r\n`, piece, '\r\n'], '0\r\n\r\n'],
  ])('is read whole, sent with %s, so that the 413 arrives', async (_name, framing, framed, end) => {
    const t = await start({ limits: { requestBytes: 1024 * 1024 } });
    // As a client that is still sending does: the server's end of the answer does not stop it.
    const socket = connect({ port: port(t), host: '127.0.0.1', allowHalfOpen: true });
    let answer = '';
    let failed: string | undefined;
    socket.on('data', (piece) => (answer += piece.toString('utf8')));
    socket.on('error', (err: NodeJS.ErrnoException) => (failed = err.code));
    const closed = new Promise((resolve) => socket.on('close', resolve));
    socket.write(head(t, [framing]));
    const piece = Buffer.alloc(256 * 1024, 'x');
    // 4 MB in pieces with a pause, so that the server has made up its mind long before the last one.
    for (let i = 0; i < 16; i++) {
      for (const part of framed(piece)) socket.write(part);
      await wait(10);
    }
    socket.end(end);
    await closed;
    expect(failed).toBeUndefined();
    expect(statusOf(answer)).toBe(413);
    expect(gateway.requests).toHaveLength(0);
  });

  it('is not waited for for ever', async () => {
    const t = await start({ limits: { requestBytes: 1024 }, timers: { drainMs: 100 } });
    const answer = await new Promise<string>((resolve) => {
      const socket = connect(port(t), '127.0.0.1', () => socket.write(head(t, ['Content-Length: 999999'])));
      let out = '';
      socket.on('data', (piece) => (out += piece.toString('utf8')));
      socket.on('close', () => resolve(out));
      socket.setTimeout(2000, () => socket.destroy());
    });
    expect(statusOf(answer)).toBe(413);
  });
});
