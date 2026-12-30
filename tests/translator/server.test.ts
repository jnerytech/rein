import { spawn } from 'node:child_process';
import { connect, createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startTranslator, TranslatorRefused, type StartOptions, type Translator } from '../../src/translator/index.js';
import { toOpenAI } from '../../src/translator/request.js';
import { startFakeGateway, type FakeGateway } from '../fakes/openai-gateway.js';

// ADR 0019, step 3: the local server. A fake OpenAI gateway on loopback, a fake key, no network outside this machine.

const GATEWAY_KEY = 'sk-FAKE-gateway-key-leak';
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

const start = async (extra: Partial<StartOptions> = {}): Promise<Translator> => {
  translator = await startTranslator({ upstream: gateway.url, key: GATEWAY_KEY, model: 'nemo', models: ['nemo'], thinking: false, ...extra });
  return translator;
};
const port = (t: Translator): number => Number(new URL(t.url).port);

const bodyOf = (marker = 'OKAY', extra: Record<string, unknown> = {}) => JSON.stringify({ model: 'claude-x', max_tokens: 100, stream: true, messages: [{ role: 'user', content: marker }], ...extra });
const post = (t: Translator, body: string, headers: Record<string, string> = {}, path = '/v1/messages') =>
  fetch(`${t.url}${path}`, { method: 'POST', body, headers: { authorization: `Bearer ${t.localKey}`, 'content-type': 'application/json', ...headers } });
const events = async (res: Response): Promise<{ type: string; [key: string]: unknown }[]> => {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => JSON.parse(block.split('\n').find((line) => line.startsWith('data: '))!.slice(6)) as { type: string });
};
const errorOf = async (res: Response) => ((await res.json()) as { type: string; error: { type: string; message: string } }).error;

/** A request written by hand, for the cases `fetch` will not let a test make: the status line and the head, then the body. */
function raw(target: Translator, text: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(port(target), '127.0.0.1', () => socket.write(text));
    let out = '';
    socket.on('data', (piece) => (out += piece.toString('utf8')));
    socket.on('close', () => resolve(out));
    socket.setTimeout(2000, () => socket.destroy());
  });
}
const head = (target: Translator, lines: string[]): string => `${lines.join('\r\n')}\r\n\r\n`;
const statusOf = (answer: string): number => Number(/^HTTP\/1\.1 (\d+)/.exec(answer)?.[1]);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check: () => boolean, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await wait(10);
  expect(check()).toBe(true);
};

describe('where it listens and what it checks first', () => {
  it('listens on 127.0.0.1 only, on a port the system picked, with a key of 32 random bytes in base64url', async () => {
    const t = await start();
    expect(t.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(t.localKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await start()).localKey).not.toBe(t.localKey);
  });

  it('is bound to 127.0.0.1 and to nothing else: the same port on another address of this machine is refused', async () => {
    const t = await start();
    const reached = await new Promise<boolean>((resolve) => {
      const socket = connect(port(t), '127.0.0.2');
      socket.once('connect', () => (socket.destroy(), resolve(true)));
      socket.once('error', () => resolve(false));
      // macOS has no such address unless somebody adds it: nothing answers there, not even a refusal.
      socket.setTimeout(2_000, () => (socket.destroy(), resolve(false)));
    });
    expect(reached).toBe(false);
  });

  it('answers 421 to a Host that is not 127.0.0.1:<port>, and checks it before the key', async () => {
    const t = await start();
    for (const host of [`localhost:${port(t)}`, `127.0.0.1:${port(t) + 1}`, '127.0.0.1', `127.0.0.1.:${port(t)}`, 'evil.example.com']) {
      const answer = await raw(t, head(t, ['POST /v1/messages HTTP/1.1', `Host: ${host}`, 'Content-Length: 2', 'Connection: close']) + '{}');
      expect(statusOf(answer), host).toBe(421);
      expect(answer.toLowerCase()).not.toContain('access-control');
    }
  });

  it('answers 421 to two Host headers', async () => {
    const t = await start();
    const answer = await raw(t, head(t, ['GET /v1/messages HTTP/1.1', `Host: 127.0.0.1:${port(t)}`, `Host: 127.0.0.1:${port(t)}`, 'Connection: close']));
    expect([421, 400]).toContain(statusOf(answer));
  });

  it('answers 403 to any Origin, before the key is looked at', async () => {
    const t = await start();
    expect((await post(t, bodyOf(), { origin: 'https://evil.example.com' })).status).toBe(403);
    expect((await post(t, bodyOf(), { origin: 'null', authorization: 'Bearer wrong' })).status).toBe(403);
  });

  it('answers 401 to a missing or wrong key, a key of another length too, and takes the key in Authorization or in x-api-key', async () => {
    const t = await start();
    expect((await post(t, bodyOf(), { authorization: '' })).status).toBe(401);
    expect((await post(t, bodyOf(), { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await post(t, bodyOf(), { authorization: `Bearer ${t.localKey}${t.localKey}` })).status).toBe(401);
    expect((await post(t, bodyOf(), { authorization: `Bearer ${t.localKey.slice(1)}` })).status).toBe(401);
    expect((await post(t, bodyOf(), { authorization: '', 'x-api-key': t.localKey })).status).toBe(200);
    expect((await post(t, bodyOf())).status).toBe(200);
    expect(gateway.requests).toHaveLength(2);
    const body = JSON.stringify(await errorOf(await post(t, bodyOf(), { authorization: 'Bearer nope' })));
    expect(body).not.toContain('nope');
    expect(body).not.toContain(t.localKey);
  });

  it('refuses to start with the certificate check off, and with an address that could point elsewhere', async () => {
    await expect(startTranslator({ upstream: gateway.url, key: GATEWAY_KEY, model: 'm', models: ['m'], thinking: false, env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } })).rejects.toMatchObject({ reason: 'tls' });
    for (const upstream of ['https://gw.example.com/a/../b', 'https://gw.example.com/%2e%2e/b', 'https://gw.example.com/a%2fb', 'https://gw.example.com/a%5cb', 'https://gw.example.com/v1?x=1', 'https://user:pass@gw.example.com/v1', 'http://gw.example.com/v1', 'ftp://127.0.0.1/', 'not an address']) {
      const err = await startTranslator({ upstream, key: GATEWAY_KEY, model: 'm', models: ['m'], thinking: false }).catch((e: unknown) => e);
      expect(err, upstream).toBeInstanceOf(TranslatorRefused);
      expect(String((err as Error).message)).not.toContain('pass');
    }
  });
});

describe('the routes', () => {
  it('serves POST /v1/messages with a query, and only by the exact path', async () => {
    const t = await start();
    expect((await post(t, bodyOf(), {}, '/v1/messages?beta=true')).status).toBe(200);
    for (const path of ['//v1/messages', '/v1/messages/../x', '/v1/%2e%2e/messages', '/v1/messages/', '/V1/messages', '/v1/%6dessages', '/v1/messages%00']) {
      expect((await post(t, bodyOf(), {}, path)).status, path).toBe(404);
    }
    const absolute = await raw(t, head(t, [`POST http://other.example.com/v1/messages HTTP/1.1`, `Host: 127.0.0.1:${port(t)}`, `Authorization: Bearer ${t.localKey}`, 'Content-Length: 2', 'Connection: close']) + '{}');
    expect(statusOf(absolute)).toBe(404);
    expect(gateway.requests).toHaveLength(1);
  });

  it('answers 404 with an Anthropic error body to count_tokens, models, the warm-up, OPTIONS, a wrong method and the rest, with no CORS header', async () => {
    const t = await start();
    const auth = { authorization: `Bearer ${t.localKey}` };
    const cases: [string, string][] = [['POST', '/v1/messages/count_tokens'], ['GET', '/v1/models'], ['HEAD', '/api/hello'], ['OPTIONS', '/v1/messages'], ['GET', '/v1/messages'], ['PUT', '/v1/messages'], ['GET', '/']];
    for (const [method, path] of cases) {
      const res = await fetch(`${t.url}${path}`, { method, headers: auth, ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}) });
      expect(res.status, `${method} ${path}`).toBe(404);
      expect([...res.headers.keys()].some((name) => name.startsWith('access-control'))).toBe(false);
      if (method !== 'HEAD') expect(await errorOf(res)).toMatchObject({ type: 'not_found_error' });
    }
    expect(gateway.requests).toHaveLength(0);
  });
});

describe('the request it sends to the gateway', () => {
  it('posts to <address>/chat/completions as a stream, with only its own headers and the gateway key, and no field the client chose', async () => {
    const t = await start({ upstream: `${gateway.url}/` });
    const res = await post(t, bodyOf('OKAY', { metadata: { user_id: 'u' }, thinking: { type: 'enabled' } }), { 'anthropic-version': '2023-06-01', 'x-api-key': 'client-key', cookie: 'a=b', 'x-claude-code-session-id': 's' });
    expect(res.status).toBe(200);
    const [seen] = gateway.requests;
    expect(seen).toMatchObject({ method: 'POST', url: '/v1/chat/completions' });
    expect(seen!.headers.authorization).toBe(`Bearer ${GATEWAY_KEY}`);
    for (const name of ['x-api-key', 'anthropic-version', 'cookie', 'x-claude-code-session-id']) expect(seen!.headers[name]).toBeUndefined();
    const sent = JSON.parse(seen!.body) as Record<string, unknown>;
    expect(sent).toMatchObject({ stream: true, stream_options: { include_usage: true }, model: 'nemo' });
    expect(sent).not.toHaveProperty('metadata');
    expect(sent).not.toHaveProperty('thinking');
  });

  it.each([
    ['no line', undefined, undefined],
    ['off', false, { enable_thinking: false }],
    ['on', true, { enable_thinking: true }],
  ])('says of the reasoning what the profile says: %s', async (_, thinking, sent) => {
    const t = await start({ thinking });
    expect((await post(t, bodyOf())).status).toBe(200);
    expect(JSON.parse(gateway.requests[0]!.body).chat_template_kwargs).toEqual(sent);
    expect(t.offRefused()).toBe(false);
  });

  it.each(['NOFIELD', 'NOFIELD422'])('leaves out the field that turns reasoning off once the gateway refused it by name (%s)', async (marker) => {
    const t = await start();
    for (let turn = 0; turn < 2; turn++) {
      const res = await post(t, bodyOf(marker));
      expect(res.status).toBe(200);
      expect((await events(res)).at(-1)).toMatchObject({ type: 'message_stop' });
    }
    // Refused, asked again, and then asked once: never the field again.
    expect(gateway.requests.map((seen) => seen.body.includes('chat_template_kwargs'))).toEqual([true, false, false]);
    expect(t.offRefused()).toBe(true);
  });

  it('asks only once when the refusal does not name the field, or the profile asked for reasoning', async () => {
    const off = await start();
    expect((await post(off, bodyOf('R400'))).status).toBe(400);
    expect(off.offRefused()).toBe(false);
    await off.close();
    expect((await post(await start({ thinking: true }), bodyOf('NOFIELD'))).status).toBe(400);
    expect(gateway.requests).toHaveLength(2);
  });

  it('sends an image as the marker, in the message and inside a tool_result, and never the picture', async () => {
    const image = { type: 'image', source: { type: 'url', url: 'http://internal.example.com/secret.png' } };
    const messages = [
      { role: 'user', content: [{ type: 'text', text: 'OKAY' }, image] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [image] }] },
    ];
    await (await post(await start(), JSON.stringify({ stream: true, messages }))).text();
    const sent = gateway.requests[0]!.body;
    expect(sent).toContain('[an image was omitted]');
    expect(sent).not.toContain('internal.example.com');
    expect(sent).not.toContain('"image"');
  });

  it('does not follow a redirect, and says what it was', async () => {
    const res = await post(await start(), bodyOf('R302'));
    expect(res.status).toBe(502);
    expect(await errorOf(res)).toMatchObject({ type: 'api_error' });
    expect(gateway.requests).toHaveLength(1);
  });

  it('answers an unreachable gateway with api_error at once', async () => {
    const dead = await startFakeGateway();
    const url = dead.url;
    await dead.close();
    const t = await start({ upstream: url });
    const started = Date.now();
    const res = await post(t, bodyOf());
    expect(res.status).toBe(502);
    expect(await errorOf(res)).toMatchObject({ type: 'api_error' });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('the reasoning, sent back to a gateway that asks for it (ADR 0019, section 5)', () => {
  const THOUGHT = 'I need the file.';
  /** A second turn: the model reasoned, called a tool, and has its result. The signed blocks are Claude's. */
  const history = (marker: string, { thinking = THOUGHT, model = 'nemo' } = {}) =>
    JSON.stringify({
      model,
      stream: true,
      messages: [
        { role: 'user', content: marker },
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'SIGNED-BY-CLAUDE', signature: 'sig' },
            { type: 'redacted_thinking', data: 'REDACTED' },
            { type: 'thinking', thinking, signature: '' },
            { type: 'tool_use', id: 't1', name: 'Bash', input: {} },
          ],
        },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }] },
      ],
    });
  /** What the reasoning went as in each request the gateway got: the name and the text, or nothing. */
  const sentAs = () =>
    gateway.requests.map((seen) => {
      const messages = (JSON.parse(seen.body) as { messages: Record<string, unknown>[] }).messages;
      return messages.flatMap((message) => ['reasoning_content', 'reasoning'].filter((name) => name in message).map((name) => `${name}: ${String(message[name])}`)).join();
    });
  const offSent = () => gateway.requests.map((seen) => seen.body.includes('"enable_thinking":false'));
  const done = async (res: Response) => expect([res.status, (await events(res)).at(-1)?.type]).toEqual([200, 'message_stop']);

  it.each([
    ['NEEDSCONTENT', 'reasoning_content'],
    ['NEEDSCONTENT422', 'reasoning_content'],
    ['NEEDSPLAIN', 'reasoning'],
  ])('is asked once more with it after a refusal that names it, and then sends it at once (%s)', async (marker, name) => {
    const t = await start({ thinking: undefined });
    await done(await post(t, history(marker)));
    await done(await post(t, history(marker)));
    expect(sentAs()).toEqual(['', `${name}: ${THOUGHT}`, `${name}: ${THOUGHT}`]);
    for (const seen of gateway.requests) expect(seen.body).not.toMatch(/SIGNED-BY-CLAUDE|REDACTED|signature/);
  });

  it('takes the name the refusal says, before the one the answers gave', async () => {
    const t = await start({ thinking: undefined });
    await done(await post(t, bodyOf('SPEAKSPLAIN')));
    await done(await post(t, history('NEEDSCONTENT')));
    expect(sentAs().at(-1)).toBe(`reasoning_content: ${THOUGHT}`);
  });

  it('takes the name the answers gave, when the refusal says neither', async () => {
    const t = await start({ thinking: undefined });
    await done(await post(t, bodyOf('SPEAKSCONTENT')));
    await done(await post(t, history('VAGUE')));
    expect(sentAs().at(-1)).toBe(`reasoning_content: ${THOUGHT}`);
  });

  it('keeps it for the model that asked, and no other', async () => {
    const t = await start({ thinking: undefined, models: ['nemo', 'fast'] });
    await done(await post(t, history('NEEDSCONTENT')));
    await done(await post(t, history('OKAY', { model: 'fast' })));
    await done(await post(t, history('OKAY')));
    expect(sentAs()).toEqual(['', `reasoning_content: ${THOUGHT}`, '', `reasoning_content: ${THOUGHT}`]);
  });

  it('sends a gateway that never refuses the same bytes as with no reasoning in the history', async () => {
    const t = await start({ thinking: undefined });
    await done(await post(t, history('SPEAKSCONTENT')));
    await done(await post(t, history('SPEAKSCONTENT')));
    const plain = JSON.stringify(toOpenAI(JSON.parse(history('SPEAKSCONTENT')), { model: 'nemo', models: ['nemo'] }));
    expect(gateway.requests.map((seen) => seen.body)).toEqual([plain, plain]);
    expect(plain).not.toContain(THOUGHT);
  });

  it.each([
    ['does not name it', 'R400', THOUGHT],
    ['names another field that begins the same', 'EFFORT', THOUGHT],
    ['finds none to send', 'NEEDSCONTENT', ''],
  ])('asks only once when the refusal %s', async (_what, marker, thinking) => {
    const t = await start({ thinking: undefined });
    expect((await post(t, history(marker, { thinking }))).status).toBe(400);
    expect(gateway.requests).toHaveLength(1);
  });

  it('takes a context that is too long as that, whatever the body names', async () => {
    const res = await post(await start({ thinking: undefined }), history('CTXREASON'));
    expect(await errorOf(res)).toMatchObject({ message: 'Prompt is too long' });
    expect(gateway.requests).toHaveLength(1);
  });

  it('reports a second refusal as the first would have been, and keeps nothing', async () => {
    const t = await start({ thinking: undefined });
    for (let turn = 0; turn < 2; turn++) {
      const res = await post(t, history('NEVERENOUGH'));
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toMatchObject({ type: 'invalid_request_error', message: 'The gateway refused the request.' });
    }
    expect(sentAs()).toEqual(['', `reasoning_content: ${THOUGHT}`, '', `reasoning_content: ${THOUGHT}`]);
  });

  it('is never sent while the field that turns reasoning off is', async () => {
    const t = await start({ thinking: false });
    expect((await post(t, history('NEEDSCONTENT'))).status).toBe(400);
    expect(sentAs()).toEqual(['']);
    expect(offSent()).toEqual([true]);
  });

  it('is sent once the gateway refused the field that turns reasoning off: the model reasons anyway', async () => {
    const t = await start({ thinking: false });
    await done(await post(t, history('NOFIELD NEEDSCONTENT')));
    await done(await post(t, history('NOFIELD NEEDSCONTENT')));
    expect(offSent()).toEqual([true, false, false, false]);
    expect(sentAs()).toEqual(['', '', `reasoning_content: ${THOUGHT}`, `reasoning_content: ${THOUGHT}`]);
    expect(t.offRefused()).toBe(true);
  });

  it('is asked once more also when another request of the model got it kept in the meantime', async () => {
    const t = await start({ thinking: undefined });
    const late = post(t, history('HELD'));
    await until(() => gateway.requests.length === 1);
    await done(await post(t, history('NEEDSCONTENT')));
    await done(await post(t, bodyOf('RELEASE')));
    await done(await late);
    expect(sentAs().at(-1)).toBe(`reasoning_content: ${THOUGHT}`);
  });

  it('estimates the input from the request that was answered', async () => {
    const res = await post(await start({ thinking: undefined }), history('NEEDSCONTENT NOUSAGE'));
    const delta = (await events(res)).find((event) => event.type === 'message_delta') as { usage: { input_tokens: number } } | undefined;
    expect(delta?.usage.input_tokens).toBe(Math.ceil(gateway.requests.at(-1)!.body.length / 4));
  });
});

describe('the answer as Anthropic events', () => {
  it('sends message_start, the text, message_delta with the real usage and message_stop, as an event stream', async () => {
    const res = await post(await start(), bodyOf());
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const list = await events(res);
    expect(list.map((e) => e.type)).toEqual(['message_start', 'content_block_start', 'content_block_delta', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
    expect(list.at(-2)).toMatchObject({ delta: { stop_reason: 'end_turn' }, usage: { input_tokens: 11, output_tokens: 3 } });
  });

  it('sends a tool call whole, as tool_use', async () => {
    const list = await events(await post(await start(), bodyOf('TOOL')));
    expect(list.find((e) => e.type === 'content_block_start' && (e.content_block as { type: string }).type === 'tool_use')).toMatchObject({ content_block: { name: 'Bash', id: 'call_1' } });
    expect(list.find((e) => e.type === 'content_block_delta')).toMatchObject({ delta: { type: 'input_json_delta', partial_json: '{"command":"ls"}' } });
    expect(list.at(-2)).toMatchObject({ delta: { stop_reason: 'tool_use' } });
  });

  it('runs no half call: arguments cut in the middle end the turn with no tool_use', async () => {
    const list = await events(await post(await start(), bodyOf('TOOLCUT')));
    expect(list.some((e) => e.type === 'content_block_start' && (e.content_block as { type: string }).type === 'tool_use')).toBe(false);
  });

  it('answers a request with stream: false with one message body, and the status 502 for an error', async () => {
    const t = await start();
    const res = await post(t, bodyOf('OKAY', { stream: false }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toMatchObject({ type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Hello' }], stop_reason: 'end_turn', usage: { input_tokens: 11, output_tokens: 3 } });
    expect(JSON.parse(gateway.requests[0]!.body)).toMatchObject({ stream: true });
    const tool = await (await post(t, bodyOf('TOOL', { stream: false }))).json();
    expect(tool).toMatchObject({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] });
    const bad = await post(t, bodyOf('BADJSON', { stream: false }));
    expect(bad.status).toBe(502);
    expect(await errorOf(bad)).toMatchObject({ type: 'api_error' });
  });

  it('never goes more than the ping time without a byte while the gateway says nothing, and sends no ping while events flow', async () => {
    const t = await start({ timers: { pingMs: 100 } });
    const reader = (await post(t, bodyOf('STALL'))).body!.getReader();
    const arrivals: number[] = [];
    let text = '';
    const decoder = new TextDecoder();
    const end = Date.now() + 3000;
    while (arrivals.length < 4 && Date.now() < end) {
      text += decoder.decode((await reader.read()).value);
      arrivals.push(Date.now());
    }
    await reader.cancel();
    expect(text).toContain('event: message_start');
    expect(text).toContain('event: ping');
    // The first byte is the start of the answer; each ping follows the one before by about `pingMs`, never by twice that.
    const gaps = arrivals.slice(1).map((time, index) => time - arrivals[index]!);
    expect(Math.max(...gaps)).toBeLessThan(180);
    const flowing = await events(await post(t, bodyOf()));
    expect(flowing.some((e) => e.type === 'ping')).toBe(false);
  });
});

describe('the errors of the gateway before the stream', () => {
  const cases: [string, number, string, string][] = [
    ['R400', 400, 'invalid_request_error', 'refused the request'],
    ['R401', 401, 'authentication_error', 'refused the key'],
    ['R403', 403, 'permission_error', 'denied access'],
    ['R404', 404, 'not_found_error', 'the name of the model is wrong'],
    ['R429', 429, 'rate_limit_error', 'slow down'],
    ['R500', 500, 'api_error', 'failed'],
    ['R529', 529, 'overloaded_error', 'overloaded'],
    ['R405', 405, 'invalid_request_error', 'refused the request'],
  ];
  it.each(cases)('%s gives the status %i and the type %s with a message of rein, none of the gateway', async (marker, status, type, words) => {
    const res = await post(await start(), bodyOf(marker));
    expect(res.status).toBe(status);
    const error = await errorOf(res);
    expect(error.type).toBe(type);
    expect(error.message).toContain(words);
    expect(JSON.stringify(error)).not.toContain('SECRET-ECHO');
  });

  it('passes retry-after as whole seconds: a number, a date, limited to 0..60, and leaves a wrong one out', async () => {
    const t = await start();
    expect((await post(t, bodyOf('R429'))).headers.get('retry-after')).toBe('7');
    const date = Number((await post(t, bodyOf('R429DATE'))).headers.get('retry-after'));
    expect(date).toBeGreaterThan(25);
    expect(date).toBeLessThanOrEqual(31);
    expect((await post(t, bodyOf('R429PAST'))).headers.get('retry-after')).toBe('0');
    expect((await post(t, bodyOf('R429LONG'))).headers.get('retry-after')).toBe('60');
    expect((await post(t, bodyOf('R429BAD'))).headers.get('retry-after')).toBeNull();
    expect((await post(t, bodyOf('R500'))).headers.get('retry-after')).toBeNull();
  });

  it('turns "the context is too long" into 400 "Prompt is too long", from the code or the opening of the message', async () => {
    const t = await start();
    for (const marker of ['CTXCODE', 'CTXOPEN']) {
      const res = await post(t, bodyOf(marker));
      expect(res.status, marker).toBe(400);
      expect(await errorOf(res)).toEqual({ type: 'invalid_request_error', message: 'Prompt is too long' });
    }
  });

  it('does not take it for "too long" when the phrase is inside the message, the body is not JSON, the body is over 64 KB, or the status is not 400', async () => {
    const t = await start();
    for (const marker of ['CTXECHO', 'CTXPLAIN', 'CTXHUGE', 'CTX429']) {
      const res = await post(t, bodyOf(marker));
      expect(res.status, marker).toBeGreaterThanOrEqual(400);
      expect((await errorOf(res)).message, marker).not.toBe('Prompt is too long');
    }
  });

  it('answers a 200 that is not a stream as something that is not a chat-completions answer', async () => {
    const res = await post(await start(), bodyOf('JSONBODY'));
    expect(res.status).toBe(502);
    expect((await errorOf(res)).message).toContain('not a chat-completions answer');
  });
});

describe('compression', () => {
  it('asks for an answer that is not compressed, and answers a fixed class when a compressed one comes anyway', async () => {
    const t = await start();
    const ok = await post(t, bodyOf());
    await ok.text();
    expect(gateway.requests.at(-1)?.headers['accept-encoding']).toBe('identity');
    const res = await post(t, bodyOf('GZIP'));
    expect(res.status).toBe(502);
    expect((await errorOf(res)).message).toContain('not a chat-completions answer');
  });
});

describe('the limits and the times', () => {
  it('works with a body of 1 MB and answers 413 to a body over the limit, also in pieces with no length', async () => {
    const t = await start({ limits: { requestBytes: 2 * 1024 * 1024 } });
    const big = bodyOf('OKAY', { padding: 'x'.repeat(1024 * 1024) });
    expect((await post(t, big)).status).toBe(200);
    const over = bodyOf('OKAY', { padding: 'x'.repeat(3 * 1024 * 1024) });
    expect((await post(t, over)).status).toBe(413);
    let sent = 0;
    const pieces = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 40) controller.enqueue(new TextEncoder().encode('x'.repeat(256 * 1024)));
        else controller.close();
      },
    });
    const chunked = await fetch(`${t.url}/v1/messages`, { method: 'POST', headers: { authorization: `Bearer ${t.localKey}` }, body: pieces, duplex: 'half' } as RequestInit).catch(() => undefined);
    // The answer comes first, or the connection is cut: both mean the body was not read to its end.
    if (chunked) expect(chunked.status).toBe(413);
    expect(gateway.requests).toHaveLength(1);
  });

  it('answers 413 to a body of 65 MB with the real limit', async () => {
    const t = await start();
    const res = await post(t, bodyOf('OKAY', { padding: 'x'.repeat(65 * 1024 * 1024) })).catch(() => undefined);
    if (res) expect(res.status).toBe(413);
    expect(gateway.requests).toHaveLength(0);
  });

  it('answers a request that is not JSON with 400', async () => {
    const res = await post(await start(), '{not json sk-FAKE-client-body');
    expect(res.status).toBe(400);
    expect(JSON.stringify(await errorOf(res))).not.toContain('sk-FAKE');
  });

  it('ends in the time limit when the gateway accepts and stays mute, and aborts that call', async () => {
    const t = await start({ timers: { headersMs: 100 } });
    const res = await post(t, bodyOf('MUTE'));
    expect(res.status).toBe(504);
    expect(await errorOf(res)).toMatchObject({ type: 'api_error' });
    await until(() => gateway.open() === 0);
  });

  it('ends with an api_error when the gateway stops sending in the middle of its answer', async () => {
    const t = await start({ timers: { idleMs: 100, pingMs: 30 } });
    const list = await events(await post(t, bodyOf('STALL')));
    expect(list.at(-1)).toMatchObject({ type: 'error', error: { type: 'api_error' } });
    expect(list.some((e) => e.type === 'message_stop')).toBe(false);
    await until(() => gateway.open() === 0);
  });

  it('ends the answer normally some time after the finish_reason when the gateway sends bytes and never closes, and aborts that call', async () => {
    const t = await start({ timers: { finishMs: 100 } });
    const list = await events(await post(t, bodyOf('NOEND')));
    expect(list.map((e) => e.type)).toContain('message_stop');
    expect(list.at(-2)).toMatchObject({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
    await until(() => gateway.open() === 0);
  });

  it('does not take finish_reason "" in the middle of an answer for its end', async () => {
    const t = await start({ timers: { finishMs: 100 } });
    const list = await events(await post(t, bodyOf('EMPTYFINISH')));
    const text = list.filter((e) => e.type === 'content_block_delta').map((e) => (e.delta as { text: string }).text).join('');
    expect(text).toBe('part1part2');
    expect(list.at(-1)).toMatchObject({ type: 'message_stop' });
  });

  it.each(['ENDLESSLINE', 'ENDLESSARGS', 'ENDLESSANSWER'])('ends in a limit, not in memory, for %s', async (marker) => {
    const t = await start({ limits: { lineBytes: 64 * 1024, callBytes: 256 * 1024, answerBytes: 512 * 1024 } });
    const list = await events(await post(t, bodyOf(marker)));
    expect(list.at(-1)).toMatchObject({ type: 'error', error: { type: 'invalid_request_error' } });
    expect(list.some((e) => e.type === 'message_stop')).toBe(false);
    await until(() => gateway.open() === 0);
  });
});

describe('cancel and close', () => {
  it('aborts the call to the gateway when claude closes the connection', async () => {
    const t = await start();
    const controller = new AbortController();
    const res = await fetch(`${t.url}/v1/messages`, { method: 'POST', body: bodyOf('HOLD'), headers: { authorization: `Bearer ${t.localKey}` }, signal: controller.signal });
    const reader = res.body!.getReader();
    await reader.read();
    await until(() => gateway.open() === 1);
    controller.abort();
    await until(() => gateway.open() === 0);
  });

  it('closes every open call when the translator closes, and the port stops answering', async () => {
    const t = await start();
    const res = await post(t, bodyOf('HOLD'));
    await res.body!.getReader().read();
    await post(t, bodyOf('HOLD')).then((r) => r.body!.getReader().read());
    await until(() => gateway.open() === 2);
    await t.close();
    await until(() => gateway.open() === 0);
    await expect(post(t, bodyOf())).rejects.toThrow();
    await t.close();
  });
});

describe('no proxy', () => {
  it('goes to the gateway and not to the proxy of the environment, even with NODE_USE_ENV_PROXY=1 (a child process, since the variable is read at start)', async () => {
    let connections = 0;
    const proxy = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const proxyUrl = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
    const child = spawn(process.execPath, [fileURLToPath(new URL('../fakes/translator-child.mjs', import.meta.url))], {
      env: { PATH: process.env.PATH, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, http_proxy: proxyUrl, https_proxy: proxyUrl, TRANSLATOR_UPSTREAM: gateway.url },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    try {
      const line = await new Promise<string>((resolve, reject) => {
        let out = '';
        child.stdout.on('data', (piece: Buffer) => {
          out += piece.toString('utf8');
          if (out.includes('\n')) resolve(out);
        });
        child.once('exit', () => reject(new Error('the child ended')));
      });
      const { url, localKey } = JSON.parse(line) as { url: string; localKey: string };
      // The control: the child's own `fetch` did go to the proxy, so the variables were in force.
      expect(connections).toBeGreaterThan(0);
      const before = connections;
      const res = await fetch(`${url}/v1/messages`, { method: 'POST', body: bodyOf(), headers: { authorization: `Bearer ${localKey}` } });
      expect(res.status).toBe(200);
      expect((await events(res)).at(-1)).toMatchObject({ type: 'message_stop' });
      expect(gateway.requests).toHaveLength(1);
      expect(connections).toBe(before);
    } finally {
      child.stdin.end();
      child.kill();
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
    }
  });
});

describe('what never leaves', () => {
  it('shows the gateway key in nothing the client sees: a piece that is not JSON with the key inside, an error body, a failed address', async () => {
    const t = await start();
    const seen: string[] = [];
    for (const marker of ['BADJSON', 'R401', 'R400', 'R404', 'R500', 'MUTE']) {
      const quick = marker === 'MUTE' ? await start({ timers: { headersMs: 50 } }) : t;
      const res = await post(quick, bodyOf(marker, { stream: marker === 'BADJSON' ? false : true }));
      seen.push(`${[...res.headers].join(' ')} ${await res.text()}`);
    }
    for (const text of seen) {
      expect(text).not.toContain('sk-FAKE-gateway-key-leak');
      expect(text).not.toContain('SECRET-ECHO');
    }
    expect(seen.join('\n')).toContain('api_error');
  });

  it('does not put the key in the environment of the process, and writes nothing to the terminal', async () => {
    const written: string[] = [];
    const out = process.stdout.write.bind(process.stdout);
    const err = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((chunk: string | Uint8Array) => (written.push(String(chunk)), true)) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string | Uint8Array) => (written.push(String(chunk)), true)) as typeof process.stderr.write;
    try {
      const t = await start();
      await (await post(t, bodyOf('BADJSON'))).text();
      await (await post(t, bodyOf('R401'))).text();
    } finally {
      process.stdout.write = out;
      process.stderr.write = err;
    }
    expect(Object.values(process.env).join('\n')).not.toContain(GATEWAY_KEY);
    expect(written.join('')).not.toContain(GATEWAY_KEY);
  });
});
