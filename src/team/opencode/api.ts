/**
 * The calls rein makes to a member's opencode server (ADR 0021, section 1), on `127.0.0.1` with the password of that
 * server, or by its socket file where it has a network of its own (section 5, item 6). Node's `http` with an agent of
 * its own, so no proxy of the environment ever sees the password. Every call has a
 * time limit and a size limit, and only routes opencode does not call experimental are used.
 */
import { lstatSync } from 'node:fs';
import { Agent, request, type IncomingMessage } from 'node:http';

export type Method = 'GET' | 'POST' | 'PATCH';

/** Every route rein uses, as the server's `/openapi.json` names them: one that is gone stops the start (ADR 0021, section 7). */
export const ROUTES: readonly (readonly [Method, string])[] = [
  ['GET', '/api/info'],
  ['GET', '/api/event'],
  ['GET', '/api/model'],
  ['GET', '/api/provider'],
  ['GET', '/api/integration'],
  ['POST', '/api/session'],
  ['GET', '/api/session'],
  ['GET', '/api/session/active'],
  ['GET', '/api/session/{sessionID}'],
  ['PATCH', '/api/session/{sessionID}'],
  ['POST', '/api/session/{sessionID}/agent'],
  ['POST', '/api/session/{sessionID}/model'],
  ['POST', '/api/session/{sessionID}/move'],
  ['GET', '/api/session/{sessionID}/message'],
  ['GET', '/api/session/{sessionID}/inbox'],
  ['GET', '/api/session/{sessionID}/permission'],
  ['GET', '/api/session/{sessionID}/form'],
  ['POST', '/api/session/{sessionID}/prompt'],
  ['POST', '/api/session/{sessionID}/interrupt'],
];

const CALL_MS = 10_000;
/** A page of messages can be large; anything past this is not a reply rein reads. */
const MAX_BYTES = 32 * 1024 * 1024;

export class ApiError extends Error {
  constructor(
    message: string,
    /** The HTTP status; absent when no reply came. */
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface Api {
  /** The reply's JSON; throws an `ApiError` for anything but a 2xx with JSON. */
  call(method: Method, path: string, body?: unknown): Promise<unknown>;
  /**
   * Follows the server's events, live only: nothing from before is repeated. Resolves once the stream is open; `ended`
   * settles when it stops, and `close` stops it.
   */
  events(onEvent: (event: unknown) => void): Promise<{ ended: Promise<void>; close: () => void }>;
}

/** Where a server is: a port of this machine, or the socket file that leads to it. */
export type ServerAt = number | { port: number; socket: string };

/** A link in the place of the socket could lead rein's calls to another service of the user. */
function isSocket(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isSocket() === true;
}

export function opencodeApi(at: ServerAt, password: string, timeoutMs = CALL_MS): Api {
  const agent = new Agent({ keepAlive: false });
  const login = Buffer.from(`opencode:${password}`).toString('base64');
  const authorization = `Basic ${login}`;

  const open = (method: Method, path: string, body: unknown, signal: AbortSignal): Promise<IncomingMessage> =>
    new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const headers = { authorization, ...(data === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }) };
      if (typeof at !== 'number' && !isSocket(at.socket)) return reject(new ApiError(`${method} ${path}: there is no socket at ${at.socket}`));
      const where = typeof at === 'number' ? { host: '127.0.0.1', port: at, headers } : { socketPath: at.socket, headers: { ...headers, host: `127.0.0.1:${at.port}` } };
      const call = request({ ...where, method, path, agent, signal }, resolve);
      call.on('error', (err) => reject(new ApiError(`${method} ${path}: ${err.message}`)));
      call.end(data);
    });

  return {
    async call(method, path, body) {
      const reply = await open(method, path, body, AbortSignal.timeout(timeoutMs));
      const status = reply.statusCode ?? 0;
      const chunks: Buffer[] = [];
      let size = 0;
      try {
        for await (const chunk of reply as AsyncIterable<Buffer>) {
          size += chunk.length;
          if (size > MAX_BYTES) throw new Error('the reply is too large');
          chunks.push(chunk);
        }
      } catch (err) {
        reply.destroy();
        throw new ApiError(`${method} ${path}: ${(err as Error).message}`, status);
      }
      if (status < 200 || status >= 300) throw new ApiError(`${method} ${path} answered ${status}`, status);
      // What changes a session answers with no body.
      if (status === 204) return undefined;
      try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
      } catch {
        throw new ApiError(`${method} ${path} did not answer JSON`, status);
      }
    },

    async events(onEvent) {
      const abort = new AbortController();
      const limit = setTimeout(() => abort.abort(), timeoutMs);
      let reply: IncomingMessage;
      try {
        reply = await open('GET', '/api/event', undefined, abort.signal);
      } finally {
        clearTimeout(limit);
      }
      if (reply.statusCode !== 200) {
        reply.destroy();
        throw new ApiError(`GET /api/event answered ${reply.statusCode}`, reply.statusCode);
      }
      const ended = new Promise<void>((resolve) => {
        let rest = '';
        reply.setEncoding('utf8');
        reply.on('data', (chunk: string) => {
          rest += chunk;
          const lines = rest.split('\n');
          rest = lines.pop()!;
          if (rest.length > MAX_BYTES) reply.destroy();
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            let event: unknown;
            try {
              event = JSON.parse(line.slice(5));
            } catch {
              continue;
            }
            onEvent(event);
          }
        });
        reply.on('error', () => resolve());
        reply.on('close', () => resolve());
      });
      return { ended, close: () => reply.destroy() };
    },
  };
}
