/**
 * A manual measurement, not part of `npm test` (ADR 0019, question "how much memory does the translator add to a process"). Two team
 * members start as the real `node dist/cli.js team member`, with a `claude` that is a script: one with an `openai` profile (a translator
 * in its process) against a fake gateway over `https`, and one with an Anthropic profile (no translator). The same build, the same
 * machine and the same steps for both: at rest, after 40 short streamed calls, after 3 long streamed calls (about 8 MB each). At each step
 * it reads `VmRSS` of each member's process and, through a probe the process loads, `process.memoryUsage()` before and after a forced
 * collection. It prints the numbers and the differences. Fake keys, no real gateway, no real `claude`, no network outside this machine.
 *
 * The gateway is a server of the test with a self-signed certificate made by `openssl`; the members trust it through `NODE_EXTRA_CA_CERTS`,
 * so production keeps checking certificates as always. A real gateway also carries the TLS code and the certificate store: that is what
 * `http` on 127.0.0.1 left out in `team-translator-memory.test.ts`.
 *
 * Run: `npm run build && MEASURE_TEAM_MEMORY=1 npx vitest run tests/manual/team-translator-memory-tls.test.ts --silent=false`; without
 * MEASURE_TEAM_MEMORY the test is skipped, so `npm test` does not run it. The variable has no REIN_ prefix on purpose: the setup of the
 * tests takes every REIN_* variable out of a test's environment.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { fsRunStore, stateDir } from '../../src/team/registry.js';
import { fakePorts } from '../fakes/ports.js';
import { sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'cli.js');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const rss = (pid: number) => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const chunk = (delta: Record<string, unknown>, finish: string | null = null) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

it.skipIf(!process.env.MEASURE_TEAM_MEMORY)('measures the translator over https', async () => {
  const base = tmpDir('rein-measure-tls-');
  const key = join(base, 'key.pem');
  const cert = join(base, 'cert.pem');
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { encoding: 'utf8' });
  if (made.status !== 0) throw new Error(`openssl failed: ${made.stderr}`);
  // A gateway that answers a short call in a few pieces and a long one (marker LONGCALL) in many, as a stream.
  const gateway = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (piece: Buffer) => parts.push(piece));
    req.on('end', () => {
      const long = Buffer.concat(parts).toString('utf8').includes('LONGCALL');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(chunk({ role: 'assistant', content: '' }));
      const text = 'x'.repeat(200);
      let left = long ? 40_000 : 3; // 40,000 pieces of 200 bytes: about 8 MB
      const go = (): void => {
        while (left > 0) {
          left -= 1;
          if (!res.write(chunk({ content: text }))) return void res.once('drain', go);
        }
        res.write(chunk({}, 'stop'));
        res.write('data: {"id":"c1","choices":[],"usage":{"prompt_tokens":11,"completion_tokens":3,"total_tokens":14}}\n\n');
        res.end('data: [DONE]\n\n');
      };
      go();
    });
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const url = `https://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`;

  const cwd = join(base, 'repo'); mkdirSync(cwd); sh(cwd, 'init', '-q');
  const cfg = join(base, 'config');
  mkdirSync(join(cfg, 'rein'), { recursive: true });
  const userFile = join(cfg, 'rein', 'profiles.env');
  writeFileSync(userFile, `REIN_A_GATEWAY_URL=${url}\nREIN_A_GATEWAY_KEY=sk-FAKE-measure\nREIN_A_GATEWAY_API=openai\nREIN_A_MODEL_SONNET=nemo\nREIN_A_MODEL_DEFAULT=sonnet\nREIN_B_GATEWAY_URL=https://b.example.org\nREIN_B_GATEWAY_KEY=sk-FAKE-b\n`, { mode: 0o600 });
  chmodSync(userFile, 0o600);
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: cfg, XDG_STATE_HOME: join(base, 'state') };
  const ports = { ...fakePorts(new Date(), env), runs: fsRunStore({ dir: stateDir(env) }) };
  ports.ask = () => true;
  startTeam(teamFromPersonas(['tester', 'devops']), 'team', catalog, { cwd, profile: { name: 'a', members: { devops: 'b' } } }, ports);
  const run = ports.runs.read(ports.runs.list()[0]!.run);

  // The probe each member loads: on SIGUSR2 it writes its memory, then collects garbage and writes it again.
  const probe = join(base, 'probe.cjs');
  writeFileSync(probe, `const { writeFileSync } = require('node:fs');
process.on('SIGUSR2', () => {
  const raw = process.memoryUsage();
  global.gc();
  // Written aside and renamed, so the test never reads half a file.
  writeFileSync(process.env.PROBE_OUT + '.tmp', JSON.stringify({ raw, collected: process.memoryUsage() }));
  require('node:fs').renameSync(process.env.PROBE_OUT + '.tmp', process.env.PROBE_OUT);
});
`);
  // A claude that reads one word a line from its input: `short` makes 40 short calls, `long` makes 3 long ones, each through the address
  // rein gave it (the translator's, when there is one). Anthropic members make none: nothing of theirs goes through rein.
  const fake = join(base, 'claude');
  writeFileSync(fake, `#!${process.execPath}
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const args = process.argv.slice(2);
const at = args.indexOf('--settings');
if (at < 0) { console.log('--system-prompt-snapshot'); process.exit(0); }
let text = args[at + 1]; if (!text.startsWith('{')) text = readFileSync(text, 'utf8');
const address = JSON.parse(text).env.ANTHROPIC_BASE_URL;
const local = address.startsWith('http://127.0.0.1');
const call = async (word) => {
  const r = await fetch(address + '/v1/messages', { method: 'POST', headers: { 'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-x', max_tokens: 10, stream: true, messages: [{ role: 'user', content: word }] }) });
  await r.text();
};
console.log('READY');
for await (const line of createInterface({ input: process.stdin })) {
  if (line === 'short' && local) for (let i = 0; i < 40; i++) await call('SHORTCALL');
  if (line === 'long' && local) for (let i = 0; i < 3; i++) await call('LONGCALL');
  if (line === 'quit') process.exit(0);
  console.log('DONE ' + line);
}
`, { mode: 0o755 });

  const files = [sh(cwd, 'rev-parse', '--show-toplevel').trim(), userFile];
  interface Kid { name: string; child: ChildProcess; out: string[]; probe: string }
  const kids: Kid[] = [];
  for (const m of run.members) {
    const out: string[] = [];
    const probeOut = join(base, `mem-${m.name}.json`);
    const child = spawn(process.execPath, ['--expose-gc', '--require', probe, DIST, 'team', 'member', run.run, m.name, '--files', ...files], {
      cwd,
      env: { ...env, REIN_CLAUDE_BIN: fake, HOME: process.env.HOME, NODE_EXTRA_CA_CERTS: cert, PROBE_OUT: probeOut },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdout!.on('data', (d) => out.push(String(d))); child.stderr!.on('data', (d) => out.push(String(d)));
    kids.push({ name: `${m.name}(${m.gateway})`, child, out, probe: probeOut });
  }
  try {
    const waitFor = async (word: string) => {
      for (let i = 0; i < 600; i++) {
        if (kids.every((k) => k.out.join('').includes(word))) return;
        await sleep(100);
      }
      throw new Error(`no ${word}: ${kids.map((k) => k.out.join('').slice(0, 300)).join(' | ')}`);
    };
    const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
    const table: Record<string, Record<string, { rss: number; heap: number; collectedRss: number; heapC: number; external: number }>> = {};
    const measure = async (step: string) => {
      table[step] = {};
      for (const k of kids) {
        const before = rss(k.child.pid!) * 1024;
        k.child.kill('SIGUSR2');
        for (let i = 0; i < 50 && !existsSync(k.probe); i++) await sleep(100);
        const seen = JSON.parse(readFileSync(k.probe, 'utf8')) as { raw: NodeJS.MemoryUsage; collected: NodeJS.MemoryUsage };
        // The file is rewritten at each step: the next step must wait for a new one.
        rmSync(k.probe);
        table[step]![k.name] = { rss: before, heap: seen.raw.heapUsed, collectedRss: seen.collected.rss, heapC: seen.collected.heapUsed, external: seen.collected.external + seen.collected.arrayBuffers };
      }
    };
    const phase = async (word: string) => {
      for (const k of kids) { k.out.length = 0; k.child.stdin!.write(`${word}\n`); }
      await waitFor(`DONE ${word}`);
      await sleep(500);
    };
    await waitFor('READY');
    await sleep(1500);
    // The probe file is read only after a signal: remove an old one, so a stale file is never read as new.
    await measure('rest');
    await phase('short'); await measure('after 40 short calls');
    await phase('long'); await measure('after 3 long calls');
    // Does the figure grow with more calls, or stop where the first ones took it?
    await phase('long'); await measure('after 3 more long calls');
    await phase('short'); await measure('after 40 more short');
    await sleep(3000); await measure('3 s later');

    const names = kids.map((k) => k.name);
    console.log(`\nMemory in MB (same build, same machine, order: ${names.join(', ')}); rss is VmRSS before a collection, heap is heapUsed before it, rss/heap-C after it, ext = external + arrayBuffers after it`);
    for (const [step, row] of Object.entries(table)) {
      console.log(step.padEnd(22), names.map((n) => `${n}: rss ${mb(row[n]!.rss)} heap ${mb(row[n]!.heap)} | rss-C ${mb(row[n]!.collectedRss)} heap-C ${mb(row[n]!.heapC)} ext ${mb(row[n]!.external)}`).join('   '));
    }
  // The first member is the one with the translator (`tester` has profile a), the second the one without (`devops` has profile b).
  const [withT, without] = names;
    console.log('\nDifference (with translator minus without), MB');
    for (const [step, row] of Object.entries(table)) {
      const a = row[withT!]!; const b = row[without!]!;
      console.log(step.padEnd(22), `rss ${mb(a.rss - b.rss)}  heap ${mb(a.heap - b.heap)}  rss-C ${mb(a.collectedRss - b.collectedRss)}  heap-C ${mb(a.heapC - b.heapC)}`);
    }
  } finally {
    for (const k of kids) k.child.kill('SIGTERM');
    await sleep(500);
    await new Promise<void>((resolve) => gateway.close(() => resolve()));
  }
}, 180000);
