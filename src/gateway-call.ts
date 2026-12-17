/**
 * The one way rein calls a gateway with a key (ADR 0019, section 3, "No proxy, by the call and not by a promise"; ADR 0018, item
 * 5c): `node:https` (or `node:http` for an address on this machine) with an `Agent` of its own. `fetch` and the global agent go to the
 * proxy of the environment when `NODE_USE_ENV_PROXY=1`, and a request that carries the key must not; an agent of its own goes
 * straight to the address. A redirect comes back as the plain answer it is, and nothing here follows it. This file imports
 * nothing of rein's, so a test can run it as it is in a child process that has the proxy variables.
 */
import { Agent as HttpAgent, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';

/** An agent of its own for `target`, to be given to `postText` and destroyed by the caller when it is done. */
export function ownAgent(target: URL): HttpAgent {
  return target.protocol === 'https:' ? new HttpsAgent() : new HttpAgent();
}

/** One POST: the answer's head, with the body left to read (or to destroy). `signal` ends the call, and a failure rejects. */
export function postText(target: URL | string, options: { agent: HttpAgent; headers: OutgoingHttpHeaders; body: string; signal: AbortSignal }): Promise<IncomingMessage> {
  const url = new URL(target);
  return new Promise((resolve, reject) => {
    const call = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      { method: 'POST', agent: options.agent, signal: options.signal, headers: { ...options.headers, 'content-length': Buffer.byteLength(options.body) } },
      resolve,
    );
    call.once('error', reject);
    call.end(options.body);
  });
}

/** A body read only to tell a refused model from another refusal: at most this much, and never kept or shown. */
export const CLASSIFY_BYTES = 4096;

/** What the test sends, and the port the tests replace: a POST of `body`, answered with the status and the start of the body. */
export type Send = (url: string, init: { headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; text: string }>;

/** The real port: straight to the address with an agent of its own, no redirect followed, at most `CLASSIFY_BYTES` of the body read and none kept. */
export const sendToGateway: Send = async (url, init) => {
  const target = new URL(url);
  const agent = ownAgent(target);
  try {
    const response = await postText(target, { agent, headers: init.headers, body: init.body, signal: init.signal });
    const parts: Buffer[] = [];
    let size = 0;
    try {
      for await (const piece of response) {
        parts.push(piece as Buffer);
        size += (piece as Buffer).length;
        if (size >= CLASSIFY_BYTES) break;
      }
    } catch {
      // A body that cannot be read decides nothing.
    }
    response.destroy();
    return { status: response.statusCode ?? 0, text: Buffer.concat(parts).subarray(0, CLASSIFY_BYTES).toString('utf8') };
  } finally {
    agent.destroy();
  }
};
