/**
 * A manual measurement, not part of `npm test` (ADR 0019, section "What step 5 showed"): how much memory a team member's process holds with
 * its own translator. It writes a team of seven members to a temporary state folder (six with an `openai` profile, one with an Anthropic
 * one), starts each as the real `node dist/cli.js team member` with a `claude` that is a script, reads `VmRSS` of each at rest and after
 * 40 short streamed calls through each translator, and prints them. Fake keys, a fake gateway on 127.0.0.1, no network, no real `claude`.
 *
 * Run: `npm run build && MEASURE_TEAM_MEMORY=1 npx vitest run tests/manual/team-translator-memory.test.ts --silent=false`; without MEASURE_TEAM_MEMORY the test is skipped, so `npm test` does not run it.
 * The variable has no REIN_ prefix on purpose: the setup of the tests takes every REIN_* variable out of a test's environment.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { fsRunStore, stateDir } from '../../src/team/registry.js';
import { startFakeGateway } from '../fakes/openai-gateway.js';
import { fakePorts } from '../fakes/ports.js';
import { sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// The built rein: `npm run build` first. vitest runs from the checkout, so this is its dist/.
const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'cli.js');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const rss = (pid: number) => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

it.skipIf(!process.env.MEASURE_TEAM_MEMORY)('measures', async () => {
  const gateway = await startFakeGateway();
  const base = tmpDir('rein-measure-');
  const cwd = join(base, 'repo'); mkdirSync(cwd); sh(cwd, 'init', '-q');
  const cfg = join(base, 'config');
  mkdirSync(join(cfg, 'rein'), { recursive: true });
  const userFile = join(cfg, 'rein', 'profiles.env');
  writeFileSync(userFile, `REIN_A_GATEWAY_URL=${gateway.url}\nREIN_A_GATEWAY_KEY=sk-FAKE-measure\nREIN_A_GATEWAY_API=openai\nREIN_A_MODEL_SONNET=nemo\nREIN_A_MODEL_DEFAULT=sonnet\nREIN_B_GATEWAY_URL=https://b.example.org\nREIN_B_GATEWAY_KEY=sk-FAKE-b\n`, { mode: 0o600 });
  chmodSync(userFile, 0o600);
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: cfg, XDG_STATE_HOME: join(base, 'state') };
  const ports = { ...fakePorts(new Date(), env), runs: fsRunStore({ dir: stateDir(env) }) };
  ports.ask = () => true;
  const names = ['tester', 'reviewer', 'developer', 'architect', 'security', 'researcher', 'devops'];
  startTeam(teamFromPersonas(names), 'team', catalog, { cwd, profile: { name: 'a', members: { devops: 'b' } } }, ports);
  const run = ports.runs.read(ports.runs.list()[0]!.run);
  const fake = join(base, 'claude'); // a claude that only sleeps; answers the questions rein asks of it
  writeFileSync(fake, `#!${process.execPath}
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const at = args.indexOf('--settings');
if (at < 0) { console.log('--system-prompt-snapshot'); process.exit(0); }
let text = args[at + 1]; if (!text.startsWith('{')) text = readFileSync(text, 'utf8');
const address = JSON.parse(text).env.ANTHROPIC_BASE_URL;
await new Promise((r) => setTimeout(r, 4000));
if (address.startsWith('http://127.0.0.1')) {
  for (let i = 0; i < 40; i++) {
    const r = await fetch(address + '/v1/messages', { method: 'POST', headers: { 'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-x', max_tokens: 10, stream: true, messages: [{ role: 'user', content: 'OKAY' }] }) });
    await r.text();
  }
}
await new Promise((r) => setTimeout(r, 60000));
`, { mode: 0o755 });
  const files = [sh(cwd, 'rev-parse', '--show-toplevel').trim(), userFile];
  const kids: { name: string; child: ChildProcess; out: string }[] = [];
  for (const m of run.members) {
    const out: string[] = [];
    const child = spawn(process.execPath, [DIST, 'team', 'member', run.run, m.name, '--files', ...files], { cwd, env: { ...env, REIN_CLAUDE_BIN: fake, HOME: process.env.HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout!.on('data', (d) => out.push(String(d))); child.stderr!.on('data', (d) => out.push(String(d)));
    kids.push({ name: `${m.name}(${m.gateway})`, child, out: '' });
    (kids.at(-1) as { out: unknown }).out = out;
  }
  await sleep(3000);
  const show = (label: string) => console.log(label, kids.map((k) => `${k.name}=${k.child.exitCode === null ? rss(k.child.pid!) : 'exit' + k.child.exitCode} kB`).join(' '));
  show('rest');
  await sleep(5000);
  show('after 40 calls each');
  for (const k of kids) if (k.child.exitCode !== null) console.log(k.name, String((k as unknown as { out: string[] }).out.join('')).slice(0, 400));
  // children of each member: the fake claude's own port is the translator's; a few calls through each
  console.log('gateway requests', gateway.requests.length);
  for (const k of kids) k.child.kill('SIGTERM');
  await sleep(500);
  await gateway.close();
}, 60000);
