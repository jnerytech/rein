import { spawn } from 'node:child_process';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizedError } from '../src/args.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { testProfile } from '../src/profile-command.js';
import { acceptProfile } from '../src/project-answers.js';
import { SECOND_LOOPBACK } from './fakes/machine.js';
import { profileSetup } from './fakes/profile-io.js';

const KEY = 'sk-FAKE-test-key-0123456789';
const CANARY = 'CANARY-BODY-NEVER-PRINTED';
const servers: Server[] = [];

interface Seen {
  path: string;
  headers: IncomingHttpHeaders;
  body: { model?: string; max_tokens?: number };
}

/** A fake gateway on 127.0.0.1 that answers as `answer` says and keeps what it was sent. */
async function gateway(answer: (seen: Seen, respond: (status: number, body: string, headers?: Record<string, string>) => void) => void): Promise<{ origin: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const entry: Seen = { path: req.url ?? '', headers: req.headers, body: raw ? (JSON.parse(raw) as Seen['body']) : {} };
      seen.push(entry);
      answer(entry, (status, body, headers) => {
        res.writeHead(status, headers);
        res.end(body);
      });
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

const profileText = (url: string, extra = '') => `REIN_ACME_GATEWAY_URL='${url}'\nREIN_ACME_GATEWAY_KEY='${KEY}'\nREIN_ACME_MODEL_OPUS='gw-opus'\nREIN_ACME_MODEL_HAIKU='gw-haiku'\n${extra}`;
const output = (w: ReturnType<typeof profileSetup>) => w.lines.join('\n');

describe('rein profile test', () => {
  it('sends one tiny request for each named family, to the profile\'s address, with both headers in helper mode', async () => {
    const w = profileSetup();
    const gw = await gateway((_seen, respond) => respond(200, '{}'));
    w.put(w.userFile, profileText(gw.origin));
    expect(await testProfile(w.io(), 'acme')).toBe(true);
    expect(gw.seen.map((s) => s.body.model)).toEqual(['gw-opus', 'gw-haiku']);
    expect(gw.seen.every((s) => s.body.max_tokens === 1 && s.path === '/v1/messages')).toBe(true);
    expect(gw.seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(gw.seen[0]!.headers['x-api-key']).toBe(KEY);
    expect(output(w)).not.toContain(KEY);
  });

  it('sends only Authorization in token mode', async () => {
    const w = profileSetup();
    const gw = await gateway((_seen, respond) => respond(200, '{}'));
    w.put(w.userFile, profileText(gw.origin, "REIN_ACME_KEY_MODE='token'\n"));
    await testProfile(w.io(), 'acme');
    expect(gw.seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(gw.seen[0]!.headers['x-api-key']).toBeUndefined();
  });

  it('never follows a redirect: the second server receives nothing at all', async () => {
    const w = profileSetup();
    const second = await gateway((_seen, respond) => respond(200, '{}'));
    const first = await gateway((_seen, respond) => respond(302, '', { location: `${second.origin}/v1/messages` }));
    w.put(w.userFile, profileText(first.origin));
    expect(await testProfile(w.io(), 'acme')).toBe(false);
    expect(second.seen).toEqual([]);
    expect(output(w)).toContain('redirected');
  });

  it('says the class of a refusal, never the body or the key', async () => {
    const w = profileSetup();
    const gw = await gateway((seen, respond) => {
      if (seen.body.model === 'gw-opus') respond(403, `{"error":"model not allowed ${CANARY}"}`);
      else respond(401, `{"error":"${CANARY}"}`);
    });
    w.put(w.userFile, profileText(gw.origin));
    expect(await testProfile(w.io(), 'acme')).toBe(false);
    const out = output(w);
    expect(out).toContain('the gateway refused model gw-opus of profile acme. Check REIN_MODEL_OPUS against the gateway');
    expect(out).toContain('the gateway refused the key of profile acme');
    expect(out).not.toContain(CANARY);
    expect(out).not.toContain(KEY);
  });

  it('tells another 403 from a refused model', async () => {
    const w = profileSetup();
    const gw = await gateway((_seen, respond) => respond(403, `{"error":"${CANARY}"}`));
    w.put(w.userFile, profileText(gw.origin));
    await testProfile(w.io(), 'acme');
    expect(output(w)).toContain('access denied');
    expect(output(w)).not.toContain(CANARY);
  });

  it('times out and says that the test does not use the proxy', async () => {
    const w = profileSetup();
    const gw = await gateway(() => undefined);
    w.put(w.userFile, profileText(gw.origin));
    expect(await testProfile(w.io({ timeoutMs: 150 }), 'acme')).toBe(false);
    expect(output(w)).toContain('timed out');
    expect(output(w)).toContain('HTTPS_PROXY');
  });

  it('does not send the key of a project profile nobody accepted for that address, and sends it after the acceptance', async () => {
    const w = profileSetup();
    const gw = await gateway((_seen, respond) => respond(200, '{}'));
    w.put(join(w.root, '.env.local'), profileText(gw.origin));
    const err = await testProfile(w.io(), 'acme').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LocalizedError);
    expect((err as LocalizedError).localized(MENU_TEXTS.en)).toContain('no one accepted it');
    expect(gw.seen).toEqual([]);
    acceptProfile(w.root, { profile: 'acme', origin: `http://127.0.0.1:${new URL(gw.origin).port}`, file: '.env.local', via: 'address' }, w.env);
    expect(await testProfile(w.io(), 'acme')).toBe(true);
    expect(gw.seen).toHaveLength(2);
  });

  it('refuses a profile with an address it would not use (http outside this machine) before any request', async () => {
    const w = profileSetup();
    w.put(w.userFile, profileText('http://gateway.example.com'));
    await expect(testProfile(w.io(), 'acme')).rejects.toBeInstanceOf(LocalizedError);
  });
});

describe('no proxy', () => {
  // The variables are read when a process starts: a child process has them set. The gateway is tried at two loopback addresses, where there are two, so
  // that the proxy rule of loopback addresses cannot hide a call that goes to the proxy.
  it.each(SECOND_LOOPBACK ? ['127.0.0.1', '127.0.0.2'] : ['127.0.0.1'])('goes to the gateway at %s and not to the proxy of the environment, even with NODE_USE_ENV_PROXY=1', async (host) => {
    let connections = 0;
    const proxy = createNetServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    servers.push(proxy as never);
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    const seen: IncomingHttpHeaders[] = [];
    const fake = createServer((req, res) => {
      seen.push(req.headers);
      req.resume();
      res.end('{}');
    });
    servers.push(fake);
    await new Promise<void>((resolve) => fake.listen(0, host, resolve));
    const url = `http://${host}:${(fake.address() as AddressInfo).port}`;
    const child = spawn(process.execPath, [fileURLToPath(new URL('./fakes/profile-test-child.mjs', import.meta.url))], {
      env: { PATH: process.env.PATH, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, http_proxy: proxyUrl, https_proxy: proxyUrl, TEST_GATEWAY: url },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    // 'close', not 'exit': the child can be gone with part of what it printed still unread.
    const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
    try {
      let out = '';
      const afterControl = await new Promise<number>((resolve, reject) => {
        child.stdout.on('data', (piece: Buffer) => {
          out += piece.toString('utf8');
          if (out.includes('control\n')) resolve(connections);
        });
        child.once('close', () => reject(new Error('the child ended')));
      });
      // The control: the child's own `fetch` did go to the proxy, so the variables were in force.
      expect(afterControl).toBeGreaterThan(0);
      await closed;
      expect(JSON.parse(out.split('\n')[1]!)).toEqual({ status: 200, text: '{}' });
      expect(connections).toBe(afterControl);
      expect(seen).toHaveLength(1);
      expect(seen[0]!.authorization).toBe('Bearer sk-FAKE-child-key');
    } finally {
      child.kill();
    }
  });
});
