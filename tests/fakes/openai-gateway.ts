/**
 * A fake OpenAI gateway on 127.0.0.1 for the tests of the local translator (ADR 0019, step 3). The mode is picked by a marker word
 * in the request body (the last message of the conversation carries it). It records every request, counts the requests that are
 * still open, and never sees a real key or a real address.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

export interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

export interface FakeGateway {
  /** `http://127.0.0.1:<port>/v1`: the address a profile would hold. */
  url: string;
  requests: Seen[];
  /** The requests whose answer is not finished or cut. */
  open: () => number;
  close: () => Promise<void>;
}

const chunk = (delta: Record<string, unknown>, finish: string | null = null): string => JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] });
const USAGE = JSON.stringify({ id: 'c1', choices: [], usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 } });
const frame = (data: string): string => `data: ${data}\n\n`;

function stream(res: ServerResponse, frames: string[]): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const data of frames) res.write(frame(data));
  res.end();
}

/** Writes `make()` again and again until the other side is gone, as fast as it is read. */
function endless(res: ServerResponse, make: () => string, first = ''): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  if (first) res.write(first);
  const go = (): void => {
    while (!res.destroyed && res.write(make())) {
      // Written; the next piece follows until the buffer is full.
    }
    if (!res.destroyed) res.once('drain', go);
  };
  go();
}

const call = (args: string): string => chunk({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'Bash', arguments: args } }] });

export async function startFakeGateway(): Promise<FakeGateway> {
  const requests: Seen[] = [];
  let open = 0;
  /** A refusal that waits for the request that releases it. */
  let held: (() => void) | undefined;
  const server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (piece: Buffer) => parts.push(piece));
    req.on('end', () => {
      const body = Buffer.concat(parts).toString('utf8');
      requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      open += 1;
      let counted = true;
      const done = (): void => {
        if (counted) open -= 1;
        counted = false;
      };
      res.on('close', done);
      const mode = (word: string): boolean => body.includes(word);
      // A gateway that knows nothing of the field that turns reasoning on or off, and says its name when it refuses it.
      if (mode('NOFIELD') && mode('chat_template_kwargs')) {
        res.writeHead(mode('NOFIELD422') ? 422 : 400, { 'content-type': 'application/json' });
        return void res.end('{"error":{"message":"SECRET-ECHO Unrecognized request argument supplied: chat_template_kwargs"}}');
      }
      // A gateway that takes no tool call whose reasoning was left out, under the name the marker asks for.
      const lacks = (field: string): boolean => mode('"tool_calls"') && !mode(`"${field}":"`);
      const refuse = (status: number, error: Record<string, string>): void => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'SECRET-ECHO', ...error } }));
      };
      if (mode('HELD') && lacks('reasoning_content')) return void (held = () => refuse(400, { message: 'SECRET-ECHO reasoning_content' }));
      if (mode('RELEASE')) held?.();
      if (mode('NEEDSCONTENT') && lacks('reasoning_content')) return refuse(mode('NEEDSCONTENT422') ? 422 : 400, { message: 'SECRET-ECHO The `reasoning_content` in the thinking mode must be passed back to the API.' });
      if (mode('NEEDSPLAIN') && lacks('reasoning')) return refuse(400, { message: 'SECRET-ECHO reasoning is missing in an assistant message' });
      // Wants `reasoning_content`, and names it only as the reasoning.
      if (mode('VAGUE') && lacks('reasoning_content')) return refuse(400, { message: 'SECRET-ECHO send the reasoning back' });
      if (mode('NEVERENOUGH') && mode('"tool_calls"')) return refuse(400, { message: 'SECRET-ECHO reasoning_content' });
      if (mode('EFFORT')) return refuse(400, { message: 'SECRET-ECHO reasoning_effort is not a field' });
      if (mode('CTXREASON')) return refuse(400, { message: 'SECRET-ECHO reasoning_content', code: 'context_length_exceeded' });
      if (mode('SPEAKSCONTENT')) return stream(res, [chunk({ role: 'assistant', reasoning_content: 'hm' }), chunk({ content: 'ok' }, 'stop'), USAGE, '[DONE]']);
      if (mode('SPEAKSPLAIN')) return stream(res, [chunk({ role: 'assistant', reasoning: 'hm' }), chunk({ content: 'ok' }, 'stop'), USAGE, '[DONE]']);
      if (mode('NOUSAGE')) return stream(res, [chunk({ role: 'assistant', content: 'ok' }, 'stop'), '[DONE]']);
      // A model that reasons until the answer reaches its limit.
      if (mode('THINKLONG')) return stream(res, [chunk({ role: 'assistant', reasoning_content: 'Let me see.' }), chunk({}, 'length'), USAGE, '[DONE]']);
      if (mode('R429DATE')) {
        res.writeHead(429, { 'retry-after': new Date(Date.now() + 30_000).toUTCString(), 'content-type': 'application/json' });
        return void res.end('{"error":{"message":"SECRET-ECHO slow down"}}');
      }
      if (mode('R429PAST')) {
        res.writeHead(429, { 'retry-after': new Date(Date.now() - 60_000).toUTCString() });
        return void res.end('{}');
      }
      if (mode('R429BAD')) {
        res.writeHead(429, { 'retry-after': 'soon' });
        return void res.end('{}');
      }
      if (mode('R429LONG')) {
        res.writeHead(429, { 'retry-after': '3600' });
        return void res.end('{}');
      }
      if (mode('R429')) {
        res.writeHead(429, { 'retry-after': '7', 'content-type': 'application/json' });
        return void res.end('{"error":{"message":"SECRET-ECHO slow down"}}');
      }
      if (mode('R500')) {
        res.writeHead(500, { 'content-type': 'application/json' });
        return void res.end('{"error":{"message":"SECRET-ECHO broke"}}');
      }
      if (mode('R529')) {
        res.writeHead(529);
        return void res.end('overloaded');
      }
      if (mode('R401')) {
        res.writeHead(401, { 'content-type': 'application/json' });
        return void res.end('{"status":401,"title":"Unauthorized","detail":"SECRET-ECHO"}');
      }
      if (mode('R403')) {
        res.writeHead(403);
        return void res.end('no');
      }
      if (mode('R404')) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        return void res.end('SECRET-ECHO page not found');
      }
      if (mode('R405')) {
        res.writeHead(405);
        return void res.end('');
      }
      if (mode('R400')) {
        res.writeHead(400, { 'content-type': 'application/json' });
        return void res.end('{"message":"SECRET-ECHO bad field","type":"BadRequestError","code":400}');
      }
      if (mode('CTXCODE')) {
        res.writeHead(400, { 'content-type': 'application/json' });
        return void res.end('{"error":{"message":"SECRET-ECHO","type":"invalid_request_error","code":"context_length_exceeded"}}');
      }
      if (mode('CTXOPEN')) {
        res.writeHead(400, { 'content-type': 'application/json' });
        return void res.end('{"message":"This model\'s maximum context length is 8192 tokens. However, you requested 9000 tokens SECRET-ECHO","type":"BadRequestError","code":400}');
      }
      if (mode('CTXECHO')) {
        res.writeHead(400, { 'content-type': 'application/json' });
        return void res.end('{"message":"The text \\"This model\'s maximum context length is 8192 tokens\\" is not a valid field","type":"BadRequestError","code":400}');
      }
      if (mode('CTXPLAIN')) {
        res.writeHead(400, { 'content-type': 'text/plain' });
        return void res.end("This model's maximum context length is 8192 tokens");
      }
      if (mode('CTXHUGE')) {
        res.writeHead(400, { 'content-type': 'application/json' });
        return void res.end(`{"message":"${' '.repeat(70 * 1024)}","code":"context_length_exceeded"}`);
      }
      if (mode('CTX429')) {
        res.writeHead(429, { 'content-type': 'application/json' });
        return void res.end('{"error":{"code":"context_length_exceeded"}}');
      }
      if (mode('R302')) {
        res.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' });
        return void res.end();
      }
      if (mode('GZIP')) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'content-encoding': 'gzip' });
        return void res.end(gzipSync(frame(chunk({ role: 'assistant', content: 'Hi' }, 'stop')) + frame('[DONE]')));
      }
      if (mode('JSONBODY')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return void res.end('{"choices":[{"message":{"content":"hi"}}]}');
      }
      if (mode('MUTE')) return; // Accepts and says nothing.
      if (mode('STALL')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        return void res.write(frame(chunk({ role: 'assistant', content: 'Hi' })));
      }
      if (mode('HOLD')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(frame(chunk({ role: 'assistant', content: 'Hi' })));
        const timer = setInterval(() => res.write(frame(chunk({ content: '.' }))), 20);
        return void res.on('close', () => clearInterval(timer));
      }
      if (mode('ENDLESSLINE')) return endless(res, () => 'data: ' + 'x'.repeat(64 * 1024));
      if (mode('ENDLESSARGS')) {
        const piece = frame(chunk({ tool_calls: [{ index: 0, function: { arguments: 'a'.repeat(16 * 1024) } }] }));
        return endless(res, () => piece, frame(call('{"command":"')));
      }
      if (mode('ENDLESSANSWER')) {
        const piece = frame(chunk({ content: 'b'.repeat(16 * 1024) }));
        return endless(res, () => piece);
      }
      if (mode('NOEND')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(frame(chunk({ role: 'assistant', content: 'Hi' })) + frame(chunk({}, 'stop')));
        const timer = setInterval(() => res.write(': still here\n\n'), 20);
        return void res.on('close', () => clearInterval(timer));
      }
      if (mode('EMPTYFINISH')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(frame(JSON.stringify({ choices: [{ index: 0, delta: { content: 'part1' }, finish_reason: '' }] })));
        const timer = setTimeout(() => {
          res.write(frame(chunk({ content: 'part2' })) + frame(chunk({}, 'stop')) + frame('[DONE]'));
          res.end();
        }, 400);
        return void res.on('close', () => clearTimeout(timer));
      }
      if (mode('RESETMID')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(frame(chunk({ role: 'assistant', content: 'Hi' })));
        return void setTimeout(() => res.destroy(), 20);
      }
      if (mode('BADJSON')) return stream(res, [chunk({ role: 'assistant', content: 'Hi' }), '{not json sk-FAKE-gateway-key-leak', chunk({}, 'stop'), '[DONE]']);
      if (mode('TOOLCUT')) return stream(res, [call('{"command":"rm -rf build/'), chunk({}, 'stop'), '[DONE]']);
      if (mode('TOOL')) return stream(res, [chunk({ role: 'assistant', content: '' }), call('{"comm'), chunk({ tool_calls: [{ index: 0, function: { arguments: 'and":"ls"}' } }] }), chunk({}, 'tool_calls'), USAGE, '[DONE]']);
      stream(res, [chunk({ role: 'assistant', content: '' }), chunk({ content: 'Hel' }), chunk({ content: 'lo' }), chunk({}, 'stop'), USAGE, '[DONE]']);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    open: () => open,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
