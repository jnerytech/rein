import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect, Server } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runSession, type LaunchHooks } from '../../src/launch.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { memberArgs } from '../../src/team/session-args.js';
import { startFakeGateway, type FakeGateway } from '../fakes/openai-gateway.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';
import { fakeProgram } from '../fakes/program.js';

// ADR 0019, step 5b: each process of a team that runs `claude` with an `openai` profile starts its own translator, just before
// `claude`, and stops it when `claude` ends. The gateway is a fake on 127.0.0.1, every key is a fake one, and `claude` is a script.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-17T12:00:00Z');
const KEY = 'sk-FAKE-team-openai-leak';
const PLACEHOLDER = 'http://127.0.0.1:<port chosen at start>';

let gateway: FakeGateway;
beforeEach(async () => {
  gateway = await startFakeGateway();
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await gateway.close();
});

/** A repository, a user file with an `openai` profile `a` (the fake gateway) and an Anthropic one `b`, and ports of fakes. */
function world() {
  const base = tmpDir('rein-team-translator-');
  const cwd = join(base, 'repo');
  mkdirSync(cwd);
  sh(cwd, 'init', '-q');
  const userFile = join(base, 'config', 'rein', 'profiles.env');
  mkdirSync(join(base, 'config', 'rein'), { recursive: true });
  writeFileSync(userFile, `REIN_A_GATEWAY_URL=${gateway.url}\nREIN_A_GATEWAY_KEY=${KEY}\nREIN_A_GATEWAY_API=openai\nREIN_A_MODEL_SONNET=nemo\nREIN_A_MODEL_DEFAULT=sonnet\nREIN_B_GATEWAY_URL=https://b.example.org\nREIN_B_GATEWAY_KEY=sk-FAKE-b\n`, { mode: 0o600 });
  chmodSync(userFile, 0o600);
  const ports: FakePorts = fakePorts(NOW, { REIN_LANG: 'en', PATH: process.env.PATH ?? '/usr/bin', XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') });
  ports.ask = () => true;
  const files = { root: sh(cwd, 'rev-parse', '--show-toplevel').trim(), userFile };
  return { base, cwd, userFile, ports, files };
}
type World = ReturnType<typeof world>;

const run = (w: World) => w.ports.runs.read(w.ports.runs.list()[0]!.run);
const alive = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.on('connect', () => (socket.destroy(), resolve(true)));
    socket.on('error', () => resolve(false));
  });
const addressOf = (args: string[]): string => (JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string> }).env.ANTHROPIC_BASE_URL!;
const portIn = (address: string): number => Number(new URL(address).port);

/** A `claude` that writes its arguments and environment to `$FAKE_OUT`, then asks the translator for one answer with the key it was given. */
function fakeClaude(base: string, body = ''): string {
  const file = join(base, 'fake-claude');
  return fakeProgram(
    file,
    `#!${process.execPath}
import { writeFileSync } from 'node:fs';
const at = process.argv.indexOf('--settings');
const address = at < 0 ? undefined : JSON.parse(process.argv[at + 1]).env.ANTHROPIC_BASE_URL;
writeFileSync(process.env.FAKE_OUT, JSON.stringify({ argv: process.argv.slice(2), env: process.env, address }));
${body}
`,
  );
}
const ASK = `const r = await fetch(address + '/v1/messages', { method: 'POST', headers: { 'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-x', max_tokens: 10, stream: true, messages: [{ role: 'user', content: 'OKAY' }] }) });
await r.text();`;

/** The `exec` that `runMemberSession` or the plan made last, run for real with `bin` instead of `claude`. */
const runLast = (w: World, bin: string, out: string, which = -1) => {
  vi.stubEnv('FAKE_OUT', out);
  return runSession(bin, [], w.ports.execs.at(which)!.hooks as LaunchHooks);
};
const seenIn = (out: string) => JSON.parse(readFileSync(out, 'utf8')) as { argv: string[]; env: Record<string, string>; address: string };

function started(members = ['tester'], profile: { name: string; members?: Record<string, string> } = { name: 'a' }) {
  const w = world();
  startTeam(teamFromPersonas(members), 'team', catalog, { cwd: w.cwd, profile }, w.ports);
  return w;
}

describe('a team with an openai profile', () => {
  it('starts: the lead and the members hold no translator and no key before their own process runs claude', () => {
    const listen = vi.spyOn(Server.prototype, 'listen');
    const w = started();
    expect(listen).not.toHaveBeenCalled();
    const lead = w.ports.execs.at(-1)!;
    expect(lead.hooks!.before).toBeTypeOf('function');
    expect(lead.args).toEqual([]);
    expect(JSON.stringify([w.ports.host.starts, w.ports.execs.map((e) => e.hooks?.env), run(w), w.ports.info, w.ports.warnings])).not.toContain(KEY);
  });

  it('--print-cmd of a start opens no port and shows the address a placeholder', () => {
    const listen = vi.spyOn(Server.prototype, 'listen');
    const w = world();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, printCmd: true, profile: { name: 'a' } }, w.ports);
    expect(listen).not.toHaveBeenCalled();
    expect(w.ports.info.join('\n')).toContain(PLACEHOLDER);
    expect(w.ports.info.join('\n')).not.toContain(KEY);
  });

  it('a member gets the translator and a key of its own; the gateway gets the real key alone; it stops when claude ends', async () => {
    const w = started();
    w.ports.execs.length = 0;
    await runMemberSession(run(w).run, 'tester-01', catalog, undefined, w.ports, w.files);
    const exec = w.ports.execs.at(-1)!;
    expect(exec.args).toEqual([]);
    expect(exec.hooks!.env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
    const out = join(w.base, 'seen.json');
    expect(await runLast(w, fakeClaude(w.base, ASK), out)).toEqual({ code: 0 });
    const seen = seenIn(out);
    expect(seen.address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(seen.env.ANTHROPIC_AUTH_TOKEN).toBeTruthy();
    expect(seen.env.ANTHROPIC_AUTH_TOKEN).not.toBe(KEY);
    expect(gateway.requests).toHaveLength(1);
    expect(gateway.requests[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify([seen, w.ports.host.starts, run(w), w.ports.info, w.ports.warnings])).not.toContain(KEY);
    expect(await alive(portIn(seen.address))).toBe(false);
  });

  it('the member, the lead and a restarted member each have a port and a local key of their own', async () => {
    const w = started(['tester', 'reviewer']);
    const record = run(w);
    const lead = w.ports.execs.at(-1)!.hooks!;
    w.ports.execs.length = 0;
    await runMemberSession(record.run, 'tester-01', catalog, undefined, w.ports, w.files);
    await runMemberSession(record.run, 'reviewer-01', catalog, undefined, w.ports, w.files);
    const readies = await Promise.all([lead, ...w.ports.execs.map((e) => e.hooks!)].map((hooks) => hooks.before!()));
    try {
      const ports = readies.map((ready) => portIn(addressOf(ready.args)));
      expect(new Set(ports).size).toBe(3);
      expect(new Set(readies.map((ready) => ready.env!.ANTHROPIC_AUTH_TOKEN)).size).toBe(3);
      for (const port of ports) expect(await alive(port)).toBe(true);
    } finally {
      for (const ready of readies) await ready.close?.();
    }
    // Restarted: another process, another translator, another key.
    const again = await w.ports.execs[0]!.hooks!.before!();
    try {
      expect(again.env!.ANTHROPIC_AUTH_TOKEN).not.toBe(readies[1]!.env!.ANTHROPIC_AUTH_TOKEN);
    } finally {
      await again.close?.();
    }
  });

  it('in a team with an openai and an anthropic profile, the anthropic member starts no server and is built as before', async () => {
    const w = started(['tester', 'reviewer'], { name: 'a', members: { reviewer: 'b' } });
    w.ports.execs.length = 0;
    const listen = vi.spyOn(Server.prototype, 'listen');
    await runMemberSession(run(w).run, 'reviewer-01', catalog, undefined, w.ports, w.files);
    expect(listen).not.toHaveBeenCalled();
    const { args, hooks } = w.ports.execs.at(-1)!;
    expect(hooks!.before).toBeUndefined();
    expect(addressOf(args)).toBe('https://b.example.org');
    expect(args).toEqual(memberArgs(run(w), run(w).members.find((m) => m.name === 'reviewer-01')!, catalog, undefined, undefined, w.ports, { files: w.files }));
  });

  it('the arguments of a member are the ones it has without a translator, but for the address', async () => {
    const w = started();
    const member = run(w).members[0]!;
    const plain = memberArgs(run(w), member, catalog, undefined, undefined, w.ports, { files: w.files });
    w.ports.execs.length = 0;
    await runMemberSession(run(w).run, 'tester-01', catalog, undefined, w.ports, w.files);
    const ready = await w.ports.execs.at(-1)!.hooks!.before!();
    try {
      const live = addressOf(ready.args);
      expect(ready.args.map((arg) => arg.replaceAll(live, PLACEHOLDER))).toEqual(plain);
    } finally {
      await ready.close?.();
    }
  });

  it('stops the translator when claude cannot start or ends with an error', async () => {
    for (const bin of [join(tmpDir('rein-missing-'), 'no-such-claude'), fakeClaude(tmpDir('rein-exit-'), 'process.exit(3);')]) {
      const w = started();
      w.ports.execs.length = 0;
      await runMemberSession(run(w).run, 'tester-01', catalog, undefined, w.ports, w.files);
      const out = join(w.base, 'seen.json');
      const opened: number[] = [];
      const hooks = w.ports.execs.at(-1)!.hooks!;
      const before = hooks.before!;
      hooks.before = async () => {
        const ready = await before();
        opened.push(portIn(addressOf(ready.args)));
        return ready;
      };
      vi.stubEnv('FAKE_OUT', out);
      const end = await runSession(bin, [], hooks);
      expect('code' in end && end.code === 0).toBe(false);
      expect(opened).toHaveLength(1);
      expect(await alive(opened[0]!)).toBe(false);
    }
  });

  it('a lead whose translator does not start still tells that the team goes on, and runs no claude', async () => {
    const w = started();
    writeFileSync(w.userFile, readFileSync(w.userFile, 'utf8').replace(/^REIN_A_GATEWAY_KEY=.*\n/m, ''));
    w.ports.info.length = 0;
    const out = join(w.base, 'seen.json');
    vi.stubEnv('FAKE_OUT', out);
    await expect(runSession(fakeClaude(w.base), [], w.ports.execs.at(-1)!.hooks!)).rejects.toThrow();
    expect(existsSync(out)).toBe(false);
    expect(w.ports.info.join('\n')).toContain(`rein team stop ${run(w).run}`);
  });

  it('a key that cannot be read stops the session with the reason, runs no claude and never onExit', async () => {
    const w = started();
    w.ports.execs.length = 0;
    await runMemberSession(run(w).run, 'tester-01', catalog, undefined, w.ports, w.files);
    // The key is gone from the file between the start of the process and claude.
    writeFileSync(w.userFile, readFileSync(w.userFile, 'utf8').replace(/^REIN_A_GATEWAY_KEY=.*\n/m, ''));
    const out = join(w.base, 'seen.json');
    const onExit = vi.fn();
    const hooks = { ...w.ports.execs.at(-1)!.hooks!, onExit };
    vi.stubEnv('FAKE_OUT', out);
    await expect(runSession(fakeClaude(w.base), [], hooks)).rejects.toThrow();
    expect(existsSync(out)).toBe(false);
    expect(onExit).not.toHaveBeenCalled();
  });

  it('says why the translator did not start in the language of the team, and never with the key', async () => {
    const w = world();
    startTeam({ ...teamFromPersonas(['tester']), lang: 'pt-BR' }, 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    w.ports.execs.length = 0;
    await runMemberSession(run(w).run, 'tester-01', catalog, undefined, w.ports, w.files);
    writeFileSync(w.userFile, readFileSync(w.userFile, 'utf8').replace(/^REIN_A_GATEWAY_KEY=.*\n/m, ''));
    const error = (await w.ports.execs.at(-1)!.hooks!.before!().catch((err: unknown) => err)) as Error;
    expect(error.message).toMatch(/chave/);
    expect(error.message).not.toContain(KEY);
  });

  it('a termination while it starts closes what it started and ends as that signal, without running claude', async () => {
    let closed = 0;
    const hooks: LaunchHooks = {
      before: async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return { args: [], close: async () => void (closed += 1) };
      },
    };
    const ended = runSession(join(tmpDir('rein-missing-'), 'no-such-claude'), [], hooks);
    setTimeout(() => process.emit('SIGTERM'), 10);
    expect(await ended).toEqual({ signal: 'SIGTERM' });
    expect(closed).toBe(1);
  });

  it('the lead of a start and of a resume go through their own translator, and stop it when claude ends', async () => {
    const w = started();
    const out = join(w.base, 'lead.json');
    expect(await runLast(w, fakeClaude(w.base, ASK), out)).toEqual({ code: 0 });
    const seen = seenIn(out);
    expect(seen.env.ANTHROPIC_AUTH_TOKEN).not.toBe(KEY);
    expect(gateway.requests.at(-1)!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(await alive(portIn(seen.address))).toBe(false);
    // The same team, brought back: the members are down, the lead opens here.
    for (const { host } of run(w).members) w.ports.host.exit(host.id);
    w.ports.execs.length = 0;
    const listen = vi.spyOn(Server.prototype, 'listen');
    resumeTeam(run(w), catalog, { interactive: true, printCmd: true }, w.ports);
    expect(listen).not.toHaveBeenCalled();
    resumeTeam(run(w), catalog, { interactive: true }, w.ports);
    expect(listen).not.toHaveBeenCalled();
    const again = join(w.base, 'resumed.json');
    expect(await runLast(w, fakeClaude(w.base, ASK), again)).toEqual({ code: 0 });
    const resumed = seenIn(again);
    expect(resumed.env.ANTHROPIC_AUTH_TOKEN).not.toBe(seen.env.ANTHROPIC_AUTH_TOKEN);
    expect(JSON.stringify([resumed, w.ports.host.starts, run(w)])).not.toContain(KEY);
    expect(await alive(portIn(resumed.address))).toBe(false);
  });
});
