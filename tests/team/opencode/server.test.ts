import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startServer, type OpencodeServer, type ServerOptions } from '../../../src/team/opencode/server.js';
import { isProcessAlive } from '../../../src/claude-store.js';
import { WINDOWS } from '../../fakes/machine.js';
import { fakeOpencode, type FakeOpencode } from './fake.js';

const running: OpencodeServer[] = [];
afterEach(async () => {
  for (const server of running.splice(0)) await server.stop();
});

async function start(fake: FakeOpencode, extra: Partial<ServerOptions> = {}): Promise<OpencodeServer> {
  const server = await startServer({ bin: fake.bin, cwd: fake.dir, env: fake.env, lockDir: join(fake.dir, 'lock'), ...extra });
  running.push(server);
  return server;
}

const started = (fake: FakeOpencode): number[] => fake.lines().flatMap((line) => (line.startsWith('start ') ? [Number(line.split(' ')[1])] : []));

describe.skipIf(WINDOWS)('the opencode server of a member', () => {
  it('ends the server itself when what rein started only launched it', async () => {
    const server = await start(fakeOpencode({}, { wrapped: true }));
    expect(isProcessAlive(server.pid)).toBe(true);
    expect(await server.stop()).toBeUndefined();
    // What the launcher left is a child of nobody for a moment: its pid answers until it is reaped.
    await vi.waitFor(() => expect(isProcessAlive(server.pid)).toBe(false));
  });

  it('ends no process it cannot tell for its server, whatever pid the server gives for itself', async () => {
    const other = spawn('sleep', ['60']);
    try {
      const fake = fakeOpencode({ FAKE_INFO_PID: String(other.pid) });
      const server = await start(fake);
      expect(await server.stop()).toContain(`process ${other.pid} was not ended: it is not opencode serve`);
      expect(isProcessAlive(other.pid!)).toBe(true);
      expect(isProcessAlive(started(fake)[0]!)).toBe(false);
    } finally {
      other.kill('SIGKILL');
    }
  });

  it('keeps the pid of what it started when the server is wrapped, and kills that one', async () => {
    const other = spawn('sleep', ['60']);
    try {
      // A wrapper keeps the server inside, where its pid is another: here the one it says is a process that is not it.
      const fake = fakeOpencode({ FAKE_INFO_PID: String(other.pid), FAKE_STAY: '1' });
      const server = await start(fake, { wrap: (bin, args) => ({ file: '/bin/sh', args: ['-c', 'exec "$0" "$@"', bin, ...args] }) });
      expect(server.pid).toBe(started(fake)[0]);
      expect(await server.stop()).toBeUndefined();
      expect(isProcessAlive(server.pid)).toBe(false);
      expect(isProcessAlive(other.pid!)).toBe(true);
    } finally {
      other.kill('SIGKILL');
    }
  });

  it('answers on a free port of 127.0.0.1 with a password that is in no command line', async () => {
    const fake = fakeOpencode({ NO_PROXY: 'example.com' });
    const server = await start(fake);
    expect(await server.api.call('GET', '/api/info')).toMatchObject({ pid: server.pid });
    expect(server.url).toBe(`http://127.0.0.1:${server.port}`);
    const password = server.env.OPENCODE_PASSWORD!;
    expect(password.length).toBeGreaterThan(20);
    const line = fake.lines().find((one) => one.startsWith('start '))!;
    expect(JSON.parse(line.slice(line.indexOf('{')))).toMatchObject({ args: ['serve', '--hostname', '127.0.0.1', '--port', '0'], noProxy: 'example.com,127.0.0.1,localhost' });
    if (process.platform === 'linux') expect(readFileSync(`/proc/${server.pid}/cmdline`, 'utf8')).not.toContain(password);
  });

  it('ends the server when it is stopped, also one that does not leave when asked', async () => {
    const fake = fakeOpencode({ FAKE_STAY: '1' });
    const server = await start(fake);
    await server.stop();
    await server.exited;
    expect(isProcessAlive(server.pid)).toBe(false);
  });

  it('starts one server at a time: the next waits until the one before answers', async () => {
    const fake = fakeOpencode();
    await Promise.all([start(fake), start(fake), start(fake)]);
    const order = fake.lines().map((line) => line.split(' ').slice(0, 2).join(' '));
    const [a, b, c] = started(fake);
    expect(order).toEqual([`start ${a}`, `ready ${a}`, `start ${b}`, `ready ${b}`, `start ${c}`, `ready ${c}`]);
  });

  it('takes the lock of a starter that died', async () => {
    const fake = fakeOpencode();
    const dead = spawn('true');
    await new Promise((resolve) => dead.once('exit', resolve));
    const { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(join(fake.dir, 'lock'));
    writeFileSync(join(fake.dir, 'lock', 'start.lock'), String(dead.pid));
    await expect(start(fake)).resolves.toBeDefined();
  });

  it('stops the start, and the server, when a route rein uses is gone', async () => {
    const fake = fakeOpencode({ FAKE_NO_ROUTE: '/api/session/{sessionID}/inbox' });
    await expect(start(fake)).rejects.toThrow('This opencode does not serve what rein uses: GET /api/session/{sessionID}/inbox.');
    expect(started(fake).map(isProcessAlive)).toEqual([false]);
  });

  it('says what the server printed when it ends while starting, and frees the lock', async () => {
    const fake = fakeOpencode({ FAKE_EXIT: 'the database is broken' });
    await expect(start(fake)).rejects.toThrow(/ended while starting\.\nthe database is broken/);
    await expect(start({ ...fake, env: { ...fake.env, FAKE_EXIT: '' } })).resolves.toBeDefined();
  });

  it('gives up on a server that does not answer, and ends it', async () => {
    const fake = fakeOpencode({ FAKE_SILENT: '1' });
    await expect(start(fake, { startMs: 1500 })).rejects.toThrow('did not answer in time');
    expect(started(fake).map(isProcessAlive)).toEqual([false]);
  });
});
