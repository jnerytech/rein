import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isNewer, newerVersion } from '../src/update-notice.js';
import { tmpDir } from './fakes/tmp.js';

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse('2026-12-26T12:00:00.000Z');

/** A user with a state folder, and the registry's last answer in it. Counts the questions. */
function user(latest?: string, env: NodeJS.ProcessEnv = {}) {
  const state = tmpDir('rein-update-');
  const dir = join(state, 'rein', 'update');
  if (latest !== undefined) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'latest'), latest);
  }
  const asked: string[] = [];
  const start = (now = NOW, installed = '0.57.1') => newerVersion(installed, { env: { XDG_STATE_HOME: state, ...env }, now, ask: (file) => asked.push(file) });
  return { state, dir, asked, start };
}

describe('the notice of a newer rein', () => {
  it('asks and tells once a day at most, and a day passes after a question that got no answer too', () => {
    const u = user('0.58.0');
    expect(u.start()).toBe('0.58.0');
    expect(u.asked).toEqual([join(u.dir, 'latest')]);
    expect(u.start(NOW + DAY - 1)).toBeUndefined();
    expect(u.asked).toHaveLength(1);
    expect(u.start(NOW + DAY)).toBe('0.58.0');
    expect(u.asked).toHaveLength(2);
  });

  it('asks on the first start and tells on a later one of the same day', () => {
    const u = user();
    expect(u.start()).toBeUndefined();
    expect(u.asked).toHaveLength(1);
    writeFileSync(join(u.dir, 'latest'), '0.58.0');
    expect(u.start(NOW + 1000)).toBe('0.58.0');
    expect(u.asked).toHaveLength(1);
  });

  it.each([{ REIN_UPDATE_NOTICE: 'off' }, { REIN_TEAM_RUN: 'x-team-01' }, { CLAUDECODE: '1' }, { CI: 'true' }])('with %o it neither asks nor tells', (env) => {
    const u = user('0.58.0', env);
    expect(u.start()).toBeUndefined();
    expect(u.asked).toEqual([]);
    expect(existsSync(join(u.dir, 'times.json'))).toBe(false);
  });

  it('tells only of a plain version that is higher', () => {
    expect(isNewer('0.58.0', '0.57.1')).toBe(true);
    expect(isNewer('0.57.10', '0.57.9')).toBe(true);
    expect(isNewer('1.0.0', '0.99.99')).toBe(true);
    for (const latest of ['0.57.1', '0.57.0', '0.56.9', '0.58.0-rc.1', '0.58.0\n', '\u001b[31m9.9.9', '']) expect(isNewer(latest, '0.57.1'), latest).toBe(false);
    expect(isNewer('0.58.0', '0.58.0-dev')).toBe(false);
  });

  it('does not ask when it cannot write down that it did, and takes a broken or future time as long ago', () => {
    const blocked = user();
    writeFileSync(join(blocked.state, 'rein'), '');
    expect(blocked.start()).toBeUndefined();
    expect(blocked.asked).toEqual([]);
    for (const times of ['{', 'null', JSON.stringify({ askedAt: NOW + DAY, shownAt: 'x' })]) {
      const u = user('0.58.0');
      writeFileSync(join(u.dir, 'times.json'), times);
      expect(u.start(), times).toBe('0.58.0');
      expect(u.asked).toHaveLength(1);
    }
  });
});

describe('the program that asks', () => {
  const program = fileURLToPath(new URL('../src/update-check.ts', import.meta.url));

  /** Runs it against a server of this machine: what it wrote down, the headers it sent and how it ended. */
  async function ask(listener: RequestListener) {
    const dir = tmpDir('rein-update-check-');
    const seen: { url?: string; headers: string[] }[] = [];
    const server = createServer((request, answer) => {
      seen.push({ url: request.url, headers: Object.keys(request.headers).sort() });
      listener(request, answer);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const child = spawn(process.execPath, [program, join(dir, 'latest'), `http://127.0.0.1:${(server.address() as AddressInfo).port}/tags`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => (said += String(part)));
    const end = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
    server.closeAllConnections();
    server.close();
    const files = readdirSync(dir);
    return { seen, said, end, files, latest: files.includes('latest') ? readFileSync(join(dir, 'latest'), 'utf8') : undefined };
  }

  it('writes the version down, and sends nothing of its own', async () => {
    const { latest, seen, said, files } = await ask((_, answer) => answer.end('{"latest":"0.58.0","next":"0.59.0"}'));
    expect(latest).toBe('0.58.0');
    expect(files).toEqual(['latest']);
    expect(seen).toEqual([{ url: '/tags', headers: ['connection', 'host'] }]);
    expect(said).toBe('');
  });

  it.each<[string, RequestListener]>([
    ['a redirect', (request, answer) => (request.url === '/tags' ? answer.writeHead(302, { location: '/other' }).end() : answer.end('{"latest":"9.9.9"}'))],
    ['an error with a version in it', (_, answer) => answer.writeHead(404).end('{"latest":"9.9.9"}')],
    ['a long answer', (_, answer) => answer.end(`{"latest":"9.9.9","x":"${'x'.repeat(5000)}"}`)],
    ['text that is no version', (_, answer) => answer.end(JSON.stringify({ latest: '9.9.9\u001b[31m' }))],
    ['an answer that is cut', (_, answer) => (answer.writeHead(200, { 'content-length': '40' }), answer.write('{"latest":"9.9.9"}'), setTimeout(() => answer.destroy(), 50))],
  ])('keeps nothing of %s, and is quiet', async (_, listener) => {
    const { files, seen, said } = await ask(listener);
    expect(files).toEqual([]);
    expect(seen).toHaveLength(1);
    expect(said).toBe('');
  });

  it('ends itself when no answer comes', async () => {
    const { files, end } = await ask(() => {});
    expect(files).toEqual([]);
    expect(end.code).not.toBe(0);
  });
});
