/**
 * The one way out of an isolated member's network (ADR 0021, section 5, item 6): a proxy of the supervisor, on the
 * member's socket file alone. It decides by address, never by name: a name is looked up once, every address of the
 * answer is checked, and the connection goes to an address that was checked. It takes `CONNECT` and plain HTTP, checks
 * every request, follows no redirect, and goes through the user's own proxy where there is one.
 */
import { lookup } from 'node:dns/promises';
import { createServer, request, type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import { connect, isIP, type Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { plain } from '../../fs-util.js';
import { canonicalHost, isNeverOpened, isPrivate, ownAddresses } from './address.js';
import type { Opened } from './network.js';

export interface ProxyOptions {
  opened: readonly Opened[];
  /** rein's environment: the user's own proxy and its exceptions. */
  env: NodeJS.ProcessEnv;
  /** What the member is told of an address it does not reach; `canOpen` where the user can open it. */
  refusal(target: string, address: string, canOpen: boolean): string;
  say(line: string): void;
  /** What every request is told while the way out is still shut; undefined once it is open. */
  shut?(): string | undefined;
  /** Every address of a name, and those of this machine's interfaces. */
  addresses?: { of(name: string): Promise<string[]>; own(): string[] };
}

/** Requests at once: more than tools make, and an end to what a loop in the member costs the supervisor. */
const MAX_CONNECTIONS = 256;
const CONNECT_MS = 30_000;

const system = {
  of: async (name: string): Promise<string[]> => (await lookup(name, { all: true, verbatim: true })).map((one) => one.address),
  own: ownAddresses,
};

const PASTEABLE = /^[A-Za-z0-9._:[\]-]+$/;

/** Headers of one connection, not of the request: none is passed on. */
const OF_THE_CONNECTION = new Set(['connection', 'keep-alive', 'proxy-authorization', 'proxy-authenticate', 'proxy-connection', 'te', 'trailer', 'upgrade']);

function passed(headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !OF_THE_CONNECTION.has(name)));
}

const bracketed = (host: string): string => (isIP(host) === 6 ? `[${host}]` : host);

/** The user's own proxy for a request of `scheme`, from the variables tools read. */
function userProxy(env: NodeJS.ProcessEnv, scheme: 'http' | 'https'): URL | undefined {
  const value = env[`${scheme}_proxy`] || env[`${scheme.toUpperCase()}_PROXY`] || env.all_proxy || env.ALL_PROXY;
  if (!value) return undefined;
  const written = value.includes('://') ? value : `http://${value}`;
  return URL.canParse(written) && /^https?:$/.test(new URL(written).protocol) ? new URL(written) : undefined;
}

/** Whether the user's proxy is not to be used for `host`: the exceptions of `NO_PROXY`. */
export function isException(host: string, port: number, env: NodeJS.ProcessEnv): boolean {
  return (env.no_proxy || env.NO_PROXY || '').split(/[\s,]+/).some((entry) => {
    // A port is after a name or a bracketed address: the colons of a bare IPv6 address are its own.
    const found = /^(\[[^\]]*\]|[^:]*):(\d+)$/.exec(entry.toLowerCase());
    const name = (found?.[1] ?? entry.toLowerCase()).replaceAll(/^\[|\]$/g, '').replace(/^\*?\./, '');
    if (found && Number(found[2]) !== port) return false;
    return entry === '*' || (name !== '' && (host === name || host.endsWith(`.${name}`)));
  });
}

/** The user's proxy asks for the login written in its address; the member sees neither. */
function proxyLogin(through: URL): Record<string, string> {
  if (!through.username) return {};
  const login = `${decodeURIComponent(through.username)}:${decodeURIComponent(through.password)}`;
  return { 'proxy-authorization': `Basic ${Buffer.from(login).toString('base64')}` };
}

type Route = { refused: string } | { addresses: string[]; through?: URL };

/** Serves the proxy on the socket file `path`, until the function it returns is called. */
export function serveProxy(path: string, { opened, env, refusal, say, shut, addresses = system }: ProxyOptions): () => void {
  const open = new Set<Socket>();
  const keep = (socket: Socket): Socket => {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => socket.destroy());
    return socket;
  };

  /** Where a request for `host:port` may go. */
  const route = async (host: string, port: number, scheme: 'http' | 'https'): Promise<Route> => {
    const closed = shut?.();
    if (closed !== undefined) return { refused: closed };
    const name = canonicalHost(host);
    const target = `${bracketed(name ?? host)}:${port}`;
    if (name === undefined || !Number.isInteger(port) || port < 1 || port > 65535) return { refused: refusal(plain(target), plain(host), false) };
    const isOpened = opened.some((one) => canonicalHost(one.host) === name && one.port === port);
    const through = isException(name, port, env) ? undefined : userProxy(env, scheme);
    const found = isIP(name) ? [name] : await addresses.of(name).catch(() => []);
    if (found.length === 0) {
      // A name that only the user's proxy knows is that proxy's to decide.
      if (through) return { addresses: [name], through };
      throw new Error(`${name} does not resolve`);
    }
    const own = addresses.own();
    const bad = found.find((address) => (isOpened ? isNeverOpened(address) : isPrivate(address, own)));
    // The command is pasted in a shell: a host may be written with characters that a shell reads.
    if (bad !== undefined) return { refused: refusal(plain(target), bad, !isNeverOpened(bad) && PASTEABLE.test(target)) };
    // What was opened on this machine or in its network is not the outer proxy's to reach.
    const local = found.some((address) => isPrivate(address, own));
    return { addresses: found, ...(through && !local ? { through } : {}) };
  };

  /** A connection to the user's proxy. */
  const toProxy = (through: URL): Socket => {
    const host = through.hostname.replaceAll(/^\[|\]$/g, '');
    const port = Number(through.port || (through.protocol === 'https:' ? 443 : 80));
    return through.protocol === 'https:' ? connectTls({ host, port, ...(isIP(host) ? {} : { servername: host }) }) : connect({ host, port });
  };

  /** The first of the checked addresses that takes a connection. */
  const reach = (found: readonly string[], port: number): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const [first, ...rest] = found;
      const socket = keep(connect({ host: first!, port }));
      const failed = (err: Error): void => {
        socket.destroy();
        if (rest.length) reach(rest, port).then(resolve, reject);
        else reject(err);
      };
      socket.setTimeout(CONNECT_MS, () => failed(new Error(`${first} did not answer`)));
      socket.once('error', failed);
      socket.once('connect', () => {
        socket.setTimeout(0);
        socket.off('error', failed);
        resolve(socket);
      });
    });

  /** A tunnel through the user's proxy to `host:port`. */
  const tunnelThrough = (through: URL, target: string): Promise<{ socket: Socket; rest: Buffer }> =>
    new Promise((resolve, reject) => {
      const socket = keep(toProxy(through));
      let head = Buffer.alloc(0);
      socket.setTimeout(CONNECT_MS, () => socket.destroy(new Error('the proxy did not answer')));
      socket.once('error', reject);
      socket.on('end', () => reject(new Error('the proxy closed the connection')));
      const read = (chunk: Buffer): void => {
        head = Buffer.concat([head, chunk]);
        const end = head.indexOf('\r\n\r\n');
        if (end < 0 && head.length <= 8192) return;
        socket.off('data', read);
        socket.setTimeout(0);
        socket.pause();
        if (end >= 0 && /^HTTP\/1\.\d 200 /.test(head.toString('latin1'))) return resolve({ socket, rest: head.subarray(end + 4) });
        socket.destroy();
        reject(new Error(`the proxy answered ${plain(head.toString('latin1').split('\r\n')[0]!)}`));
      };
      socket.on('data', read);
      const login = Object.entries(proxyLogin(through)).map(([name, value]) => `${name}: ${value}\r\n`).join('');
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${login}\r\n`);
    });

  const answer = (socket: Socket, status: string, text: string): void => {
    socket.end(`HTTP/1.1 ${status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(text)}\r\nConnection: close\r\n\r\n${text}`);
  };

  const tunnel = async (req: IncomingMessage, client: Socket, head: Buffer): Promise<void> => {
    const found = /^(\[[^\]]*\]|[^:]*):(\d{1,5})$/.exec(req.url ?? '');
    if (!found) return answer(client, '400 Bad Request', 'rein: CONNECT takes host:port\n');
    const [, host = '', written = ''] = found;
    const port = Number(written);
    const way = await route(host, port, 'https');
    if ('refused' in way) return answer(client, '403 Forbidden', `${way.refused}\n`);
    const out = way.through ? await tunnelThrough(way.through, `${bracketed(canonicalHost(host)!)}:${port}`) : { socket: await reach(way.addresses, port), rest: Buffer.alloc(0) };
    if (client.destroyed) {
      out.socket.destroy();
      return;
    }
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (out.rest.length) client.write(out.rest);
    if (head.length) out.socket.write(head);
    client.on('close', () => out.socket.destroy());
    out.socket.on('close', () => client.destroy());
    client.pipe(out.socket);
    out.socket.pipe(client);
  };

  const forward = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = URL.canParse(req.url ?? '') ? new URL(req.url!) : undefined;
    if (url?.protocol !== 'http:') {
      res.writeHead(400).end('rein: only http and CONNECT go through this proxy\n');
      return;
    }
    const port = Number(url.port || 80);
    const way = await route(url.hostname, port, 'http');
    if ('refused' in way) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end(`${way.refused}\n`);
      return;
    }
    const headers = { ...passed(req.headers), host: url.host };
    const common = { method: req.method, headers, setHost: false };
    const out = way.through
      ? request({ ...common, headers: { ...headers, ...proxyLogin(way.through) }, path: url.href, createConnection: () => keep(toProxy(way.through!)) })
      : request({ ...common, path: `${url.pathname}${url.search}`, createConnection: (_options, done) => void reach(way.addresses, port).then((socket) => done(null, socket), (err: Error) => done(err, undefined as never)) });
    out.on('response', (from) => {
      res.writeHead(from.statusCode ?? 502, passed(from.headers));
      from.pipe(res);
      from.on('error', () => res.destroy());
    });
    out.on('error', (err) => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end(`rein: ${plain(err.message)}\n`);
    });
    res.on('close', () => out.destroy());
    req.pipe(out);
  };

  const server = createServer((req, res) => {
    forward(req, res).catch((err: Error) => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end(`rein: ${plain(err.message)}\n`);
    });
  });
  server.on('connect', (req: IncomingMessage, client: Socket, head: Buffer) => {
    client.on('error', () => client.destroy());
    tunnel(req, client, head).catch((err: Error) => answer(client, '502 Bad Gateway', `rein: ${plain(err.message)}\n`));
  });
  server.on('connection', keep);
  server.maxConnections = MAX_CONNECTIONS;
  // A body may take as long as the program that sends it.
  server.requestTimeout = 0;
  server.on('error', (err) => say(`rein: the member's way to the network failed: ${err.message}`));
  server.listen(path);
  return () => {
    server.close();
    for (const socket of open) socket.destroy();
  };
}
