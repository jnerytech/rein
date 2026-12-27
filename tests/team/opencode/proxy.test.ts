/** The one way out of an isolated member's network (ADR 0021, section 5, item 6). No test leaves this machine. */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Opened } from '../../../src/team/opencode/network.js';
import { isException, serveProxy } from '../../../src/team/opencode/proxy.js';

/** Documentation's address: public to the proxy, and never dialled, since a proxy of the test stands before it. */
const PUBLIC = '93.184.216.34';

interface Seen {
  url: string;
  method: string;
  headers: IncomingHttpHeaders;
}

describe.skipIf(process.platform === 'win32')('the proxy of a member', () => {
  let dir: string;
  let closers: (() => void)[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rein-proxy-'));
    closers = [];
  });
  afterEach(() => {
    for (const close of closers) close();
    rmSync(dir, { recursive: true, force: true });
  });

  const listen = async (server: Server): Promise<number> => {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    closers.push(() => {
      server.close();
      server.closeAllConnections();
    });
    return (server.address() as AddressInfo).port;
  };

  /** A service of this machine that notes what reaches it, and echoes what a tunnel sends. */
  const service = async (answer: (res: ServerResponse) => void = (res) => res.end('here')) => {
    const seen: Seen[] = [];
    let connections = 0;
    const server = createServer((req, res) => {
      seen.push({ url: req.url!, method: req.method!, headers: req.headers });
      answer(res);
    });
    server.on('connection', () => connections++);
    return { port: await listen(server), seen, connections: () => connections };
  };

  /** The user's own proxy: it notes what it is asked and answers itself. */
  const userProxy = async () => {
    const seen: Seen[] = [];
    const server = createServer((req, res) => {
      seen.push({ url: req.url!, method: req.method!, headers: req.headers });
      res.end('through the proxy');
    });
    server.on('connect', (req, socket: Socket) => {
      seen.push({ url: req.url!, method: 'CONNECT', headers: req.headers });
      socket.on('error', () => undefined);
      socket.write('HTTP/1.1 200 OK\r\n\r\n');
      socket.on('data', (chunk) => socket.write(`echo ${chunk}`));
      closers.push(() => socket.destroy());
    });
    return { port: await listen(server), seen };
  };

  const proxy = (options: { opened?: Opened[]; env?: NodeJS.ProcessEnv; names?: Record<string, string[]>; own?: string[]; shut?: () => string | undefined } = {}) => {
    const path = join(dir, `s${closers.length}`);
    const looked: string[] = [];
    closers.push(
      serveProxy(path, {
        opened: options.opened ?? [],
        env: options.env ?? {},
        refusal: (target, address, canOpen) => `refused ${target} ${address} ${canOpen ? 'can' : 'never'}`,
        say: () => undefined,
        shut: options.shut,
        addresses: {
          of: async (name) => {
            looked.push(name);
            const found = options.names?.[name];
            if (!found) throw new Error('not found');
            return found;
          },
          own: () => options.own ?? [],
        },
      }),
    );
    return { path, looked };
  };

  /** A plain HTTP request through the proxy, as a program with `HTTP_PROXY` sends it. */
  const get = (path: string, url: string): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> =>
    new Promise((resolve, reject) => {
      const req = request({ socketPath: path, path: url, headers: { host: new URL(url).host, 'proxy-authorization': 'Basic bWVtYmVy' } }, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }));
      });
      req.on('error', reject);
      req.end();
    });

  /** A tunnel: the status of the proxy's answer, what it wrote, and the socket. */
  const tunnel = (path: string, target: string): Promise<{ status: number; body: string; socket: Socket }> =>
    new Promise((resolve, reject) => {
      const socket = connect(path);
      closers.push(() => socket.destroy());
      let text = '';
      const read = (chunk: Buffer): void => {
        text += chunk;
        const end = text.indexOf('\r\n\r\n');
        if (end < 0) return;
        const status = Number(text.split(' ')[1]);
        const length = Number(/content-length: (\d+)/i.exec(text)?.[1] ?? 0);
        if (Buffer.byteLength(text.slice(end + 4)) < length) return;
        socket.off('data', read);
        resolve({ status, body: text.slice(end + 4), socket });
      };
      socket.on('data', read);
      socket.on('error', reject);
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    });

  const say = (socket: Socket, text: string): Promise<string> =>
    new Promise((resolve) => {
      socket.once('data', (chunk) => resolve(String(chunk)));
      socket.write(text);
    });

  it('reaches no service of this machine, however its address is written', async () => {
    const local = await service();
    const { path } = proxy({ names: { localhost: ['127.0.0.1'], 'db.example.com': ['10.0.0.5'], 'me.example.com': ['203.0.113.7'] }, own: ['203.0.113.7'] });
    const hosts = ['127.0.0.1', '127.1', '2130706433', '0x7f.0.0.1', 'localhost', 'LOCALHOST.', '0.0.0.0', '[::1]', '[::]', '[::ffff:127.0.0.1]', '[64:ff9b::7f00:1]', 'db.example.com', 'me.example.com', '192.168.1.1'];
    for (const host of hosts) {
      const through = await tunnel(path, `${host}:${local.port}`);
      expect([host, through.status]).toEqual([host, 403]);
      expect(through.body).toMatch(/^refused .* can\n$/);
    }
    for (const host of ['127.0.0.1', 'localhost', '[::1]', '[::ffff:7f00:1]']) {
      const plainly = await get(path, `http://${host}:${local.port}/x`);
      expect([host, plainly.status]).toEqual([host, 403]);
    }
    expect(local.connections()).toBe(0);
  });

  it('refuses a name when any address of the answer is refused, after one lookup', async () => {
    const local = await service();
    const outer = await userProxy();
    const { path, looked } = proxy({ env: { HTTPS_PROXY: `http://127.0.0.1:${outer.port}` }, names: { 'both.example.com': [PUBLIC, '127.0.0.1'] } });
    const through = await tunnel(path, `both.example.com:${local.port}`);
    expect(through.status).toBe(403);
    expect(through.body).toBe(`refused both.example.com:${local.port} 127.0.0.1 can\n`);
    expect(looked).toEqual(['both.example.com']);
    expect(outer.seen).toEqual([]);
    expect(local.connections()).toBe(0);
  });

  it('reaches exactly the host and port the user opened, plain and tunnelled, with a name that leads here', async () => {
    const local = await service();
    const other = await service();
    const { path } = proxy({ opened: [{ host: 'Mine.example.com', port: local.port }], names: { 'mine.example.com': ['127.0.0.1'] } });
    const plainly = await get(path, `http://mine.example.com:${local.port}/a?b=1`);
    expect([plainly.status, plainly.body]).toEqual([200, 'here']);
    expect(local.seen[0]).toMatchObject({ url: '/a?b=1', headers: { host: `mine.example.com:${local.port}` } });
    // The member's login for a proxy is no one else's.
    expect(local.seen[0]!.headers['proxy-authorization']).toBeUndefined();
    const through = await tunnel(path, `mine.example.com:${local.port}`);
    expect(through.status).toBe(200);
    expect(await say(through.socket, 'GET /in-the-tunnel HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')).toContain('200 OK');
    expect((await tunnel(path, `mine.example.com:${other.port}`)).status).toBe(403);
    // The address is not the name the user opened.
    expect((await tunnel(path, `127.0.0.1:${local.port}`)).status).toBe(403);
    expect(other.connections()).toBe(0);
  });

  it('lets nothing out until it is opened, and the same requests pass after', async () => {
    const local = await service();
    let why: string | undefined = 'not yet';
    const { path } = proxy({ opened: [{ host: '127.0.0.1', port: local.port }], shut: () => why });
    const through = await tunnel(path, `127.0.0.1:${local.port}`);
    expect([through.status, through.body]).toEqual([403, 'not yet\n']);
    expect((await get(path, `http://127.0.0.1:${local.port}/x`)).status).toBe(403);
    expect(local.connections()).toBe(0);
    why = undefined;
    expect((await tunnel(path, `127.0.0.1:${local.port}`)).status).toBe(200);
    expect((await get(path, `http://127.0.0.1:${local.port}/x`)).body).toBe('here');
  });

  it('opens no link-local address, whatever the user opened', async () => {
    const opened = [{ host: '169.254.169.254', port: 80 }, { host: 'meta.example.com', port: 80 }, { host: 'fd00:ec2::254', port: 80 }];
    const { path } = proxy({ opened, names: { 'meta.example.com': ['169.254.169.254'] } });
    for (const host of ['169.254.169.254', 'meta.example.com', '[fd00:ec2::254]', '[fe80::1]']) {
      const through = await tunnel(path, `${host}:80`);
      expect([host, through.status]).toEqual([host, 403]);
      expect(through.body).toMatch(/ never\n$/);
    }
  });

  it('offers no command to open what a shell would read as more than a host', async () => {
    const { path } = proxy({ names: { 'x;id': ['127.0.0.1'] } });
    expect((await tunnel(path, 'x;id:80')).body).toBe('refused x;id:80 127.0.0.1 never\n');
  });

  it('checks every request of a connection that is kept open', async () => {
    const local = await service();
    const other = await service();
    const { path } = proxy({ opened: [{ host: '127.0.0.1', port: local.port }] });
    const socket = connect(path);
    closers.push(() => socket.destroy());
    let text = '';
    socket.on('data', (chunk) => (text += chunk));
    const send = (port: number) => socket.write(`GET http://127.0.0.1:${port}/ HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`);
    send(local.port);
    await expect.poll(() => text).toContain('here');
    send(other.port);
    await expect.poll(() => text).toContain('403 Forbidden');
    expect(other.connections()).toBe(0);
  });

  it('follows no redirect: the member asks for the next address itself, and that is checked too', async () => {
    const other = await service();
    const local = await service((res) => res.writeHead(302, { location: `http://127.0.0.1:${other.port}/` }).end());
    const { path } = proxy({ opened: [{ host: '127.0.0.1', port: local.port }] });
    const first = await get(path, `http://127.0.0.1:${local.port}/`);
    expect([first.status, first.headers.location]).toEqual([302, `http://127.0.0.1:${other.port}/`]);
    expect((await get(path, first.headers.location!)).status).toBe(403);
    expect(other.connections()).toBe(0);
  });

  it('passes an answer as it comes', async () => {
    let answer: ServerResponse | undefined;
    const local = await service((res) => {
      answer = res;
      res.writeHead(200).write('one');
    });
    const { path } = proxy({ opened: [{ host: '127.0.0.1', port: local.port }] });
    const parts: string[] = [];
    const ended = new Promise<void>((resolve) => {
      request({ socketPath: path, path: `http://127.0.0.1:${local.port}/` }, (res) => res.on('data', (chunk) => parts.push(String(chunk))).on('end', resolve)).end();
    });
    await expect.poll(() => parts.join('')).toBe('one');
    answer!.end('two');
    await ended;
    expect(parts.join('')).toBe('onetwo');
  });

  it("goes through the user's own proxy, with the login written in its address, for a public address alone", async () => {
    const outer = await userProxy();
    const local = await service();
    const env = { http_proxy: `http://me:p%40ss@127.0.0.1:${outer.port}`, https_proxy: `127.0.0.1:${outer.port}` };
    const { path } = proxy({ env, opened: [{ host: '127.0.0.1', port: local.port }], names: { 'public.example.com': [PUBLIC] } });
    expect((await get(path, 'http://public.example.com/p')).body).toBe('through the proxy');
    const through = await tunnel(path, 'public.example.com:443');
    expect(through.status).toBe(200);
    expect(await say(through.socket, 'hello')).toBe('echo hello');
    // A name that only that proxy knows is its to decide.
    expect((await get(path, 'http://only-there.example/')).body).toBe('through the proxy');
    expect(outer.seen.map((one) => [one.method, one.url])).toEqual([['GET', 'http://public.example.com/p'], ['CONNECT', 'public.example.com:443'], ['GET', 'http://only-there.example/']]);
    expect(outer.seen[0]!.headers['proxy-authorization']).toBe(`Basic ${Buffer.from('me:p@ss').toString('base64')}`);
    // What the user opened here is not the outer proxy's to reach.
    expect((await get(path, `http://127.0.0.1:${local.port}/`)).body).toBe('here');
    expect(outer.seen).toHaveLength(3);
  });

  it('says why a name that resolves nowhere is not reached', async () => {
    const { path } = proxy();
    const found = await get(path, 'http://nowhere.example/');
    expect([found.status, found.body]).toEqual([502, 'rein: nowhere.example does not resolve\n']);
  });

  it('takes nothing but http and CONNECT', async () => {
    const { path } = proxy();
    expect((await get(path, 'https://example.com/')).status).toBe(400);
    expect((await tunnel(path, 'example.com')).status).toBe(400);
  });

  it('ends every connection when it is closed', async () => {
    const local = await service();
    const { path } = proxy({ opened: [{ host: '127.0.0.1', port: local.port }] });
    const through = await tunnel(path, `127.0.0.1:${local.port}`);
    const closed = new Promise<void>((resolve) => through.socket.on('close', () => resolve()));
    closers.at(-2)!();
    // It never settles for a tunnel the proxy leaves open.
    await expect(closed).resolves.toBeUndefined();
  });
});

describe("the exceptions of the user's proxy", () => {
  it('are read as tools read NO_PROXY', () => {
    const env = { NO_PROXY: 'localhost, .corp.example,*.other.example host.example:8080,::1,[fd00::1]:99' };
    expect(isException('localhost', 80, env)).toBe(true);
    expect(isException('a.corp.example', 443, env)).toBe(true);
    expect(isException('corp.example', 443, env)).toBe(true);
    expect(isException('b.other.example', 443, env)).toBe(true);
    expect(isException('host.example', 8080, env)).toBe(true);
    expect(isException('host.example', 80, env)).toBe(false);
    expect(isException('::1', 80, env)).toBe(true);
    expect(isException('fd00::1', 99, env)).toBe(true);
    expect(isException('fd00::1', 98, env)).toBe(false);
    expect(isException('notcorp.example', 443, env)).toBe(false);
    expect(isException('anything', 80, { no_proxy: '*' })).toBe(true);
    expect(isException('anything', 80, {})).toBe(false);
  });
});
