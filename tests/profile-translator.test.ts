import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepare, runSession } from '../src/launch.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { loadPersonas } from '../src/personas.js';
import { profileEnv, profileLines, soloHooks, startProfileSession, withTranslator, type ProfileSession } from '../src/profile-session.js';
import { suggestNamesWithClaude } from '../src/team/names.js';
import { startFakeGateway, type FakeGateway } from './fakes/openai-gateway.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';
import { fakeProgram } from './fakes/program.js';

// ADR 0019, step 5a: a solo or guided session of an `openai` profile goes through rein's local translator. The gateway is a fake on
// 127.0.0.1, every key is a fake one, and the claude of these tests is a script that writes what it got.

const KEY = 'sk-FAKE-gateway-key-leak';
const texts = MENU_TEXTS.en;
const catalog = loadPersonas(tmpDir('rein-no-personas-'), '/nonexistent');

let gateway: FakeGateway;
beforeEach(async () => {
  gateway = await startFakeGateway();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await gateway.close();
});

/** A project, a profile file for the fake gateway, and a session started from them. */
function world(extra = '') {
  const base = tmpDir('rein-profile-translator-');
  const root = join(base, 'repo');
  mkdirSync(root);
  sh(root, 'init', '-q');
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: join(base, 'config') };
  const file = join(base, 'config', 'rein', 'profiles.env');
  write(file, `REIN_GATEWAY_URL=${gateway.url}\nREIN_GATEWAY_KEY=${KEY}\nREIN_GATEWAY_API=openai\nREIN_MODEL_SONNET=nemo\nREIN_MODEL_DEFAULT=sonnet\n${extra}`);
  chmodSync(file, 0o600);
  const start = (printCmd = false): ProfileSession | undefined =>
    startProfileSession({ cwd: root, env, flags: {}, passthrough: [], texts, ask: () => true, say: () => {}, printCmd });
  return { base, root, env, start };
}

const alive = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.on('connect', () => (socket.destroy(), resolve(true)));
    socket.on('error', () => resolve(false));
  });
const portOf = (session: ProfileSession | undefined): number => Number(new URL(String((session!.forced.env as Record<string, string>).ANTHROPIC_BASE_URL)).port);

/** A claude that writes its arguments and environment, then asks the translator for one answer with the key it was given. */
function fakeClaude(out: string, body: string, claudeArgs: string[] = []): string[] {
  return [
    '-e',
    `const fs = require('node:fs');
     const at = process.argv.indexOf('--settings');
     const address = at < 0 ? undefined : JSON.parse(process.argv[at + 1]).env.ANTHROPIC_BASE_URL;
     fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({ argv: process.argv.slice(1), env: process.env, address }));
     ${body}`,
    '--',
    ...claudeArgs,
  ];
}
const askOnce = `fetch(address + '/v1/messages', { method: 'POST', headers: { 'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-x', max_tokens: 10, stream: true, messages: [{ role: 'user', content: 'OKAY' }] }) }).then((r) => r.text()).then(() => process.exit(0));`;

describe('an openai profile in a solo session', () => {
  it('says when the session ends that the gateway refused to have reasoning turned off', async () => {
    const w = world('REIN_THINKING=off\n');
    write(join(w.base, 'config', 'rein', 'profiles.env'), readFileSync(join(w.base, 'config', 'rein', 'profiles.env'), 'utf8').replaceAll('nemo', 'nemo-NOFIELD'));
    const session = (await withTranslator(w.start(), w.env, texts))!;
    const address = `http://127.0.0.1:${portOf(session)}/v1/messages`;
    const res = await fetch(address, { method: 'POST', headers: { authorization: `Bearer ${session.localKey}` }, body: JSON.stringify({ max_tokens: 10, stream: true, messages: [{ role: 'user', content: 'hi' }] }) });
    expect(res.status).toBe(200);
    await res.text();
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    await session.close!();
    await session.close!();
    expect(said.mock.calls.flat().join(' ').match(/refused the field that turns reasoning off/g)).toHaveLength(1);
    said.mockRestore();
  });

  it('starts nothing before the session: no server, no key, the address a placeholder', () => {
    const session = world().start(true)!;
    expect(session.mode).toBe('translator');
    expect(session.localKey).toBeUndefined();
    expect(session.close).toBeUndefined();
    expect(JSON.stringify(session)).not.toContain(KEY);
    expect(String((session.forced.env as Record<string, string>).ANTHROPIC_BASE_URL)).toContain('<port chosen at start>');
    expect(profileLines(session, texts).join('\n')).toMatch(/translator/);
    expect(profileLines(session, MENU_TEXTS['pt-BR']).join('\n')).toMatch(/tradutor/);
  });

  it('gives claude the translator and a key of its own, and the gateway only the real key', async () => {
    const w = world();
    const out = join(w.base, 'seen.json');
    const session = (await withTranslator(w.start(), w.env))!;
    const port = portOf(session);
    expect(await alive(port)).toBe(true);
    const args = prepare(catalog, { lang: 'en', permission: 'yolo', session: 'new', passthrough: [], profile: session }, { env: w.env });
    const end = await runSession(process.execPath, fakeClaude(out, askOnce, args), soloHooks(session));
    expect(end).toEqual({ code: 0 });
    const seen = JSON.parse(readFileSync(out, 'utf8')) as { env: Record<string, string>; address: string };
    expect(seen.env.ANTHROPIC_AUTH_TOKEN).toBe(session.localKey);
    expect(seen.address).toBe(`http://127.0.0.1:${port}`);
    // Only the gateway got the real key, in its header.
    expect(gateway.requests).toHaveLength(1);
    expect(gateway.requests[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    for (const text of [JSON.stringify(seen), JSON.stringify(args), JSON.stringify(session), JSON.stringify(profileEnv(session))]) expect(text).not.toContain(KEY);
    expect(process.env.REIN_GATEWAY_KEY).toBeUndefined();
    // claude has ended: the translator is gone.
    expect(await alive(port)).toBe(false);
  });

  it('settings: no helper, no token pin, the stream idle time, and 127.0.0.1 in NO_PROXY once, in both spellings', async () => {
    const w = world();
    const session = (await withTranslator(w.start(), w.env))!;
    try {
      const folder = join(w.base, 'claude');
      mkdirSync(folder);
      writeFileSync(join(folder, 'settings.json'), JSON.stringify({ env: { NO_PROXY: 'bar.com' } }));
      const env = { ...w.env, CLAUDE_CONFIG_DIR: folder, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://proxy.invalid:3128', NO_PROXY: 'foo.com' };
      const args = prepare(catalog, { lang: 'en', permission: 'yolo', session: 'new', passthrough: [], profile: session }, { env });
      const settings = JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string>; apiKeyHelper: string };
      expect(settings.apiKeyHelper).toBe('');
      expect(settings.env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
      expect(settings.env.CLAUDE_STREAM_IDLE_TIMEOUT_MS).toBe('900000');
      expect(settings.env.ANTHROPIC_BASE_URL).toBe(session.forced.env && (session.forced.env as Record<string, string>).ANTHROPIC_BASE_URL);
      expect(settings.env.NO_PROXY).toBe('bar.com,127.0.0.1');
      expect(settings.env.no_proxy).toBe('bar.com,127.0.0.1');
      const again = prepare(catalog, { lang: 'en', permission: 'yolo', session: 'new', passthrough: ['--settings', '{"env":{"NO_PROXY":"127.0.0.1,x.org"}}'], profile: session }, { env });
      const flag = JSON.parse(again[again.lastIndexOf('--settings') + 1]!) as { env: Record<string, string> };
      expect(flag.env.NO_PROXY).toBe('127.0.0.1,x.org');
    } finally {
      await session.close?.();
    }
  });

  it('stops the translator when claude exits with an error, cannot start, or is killed by a signal', async () => {
    for (const run of [
      (out: string, s: ProfileSession) => runSession(process.execPath, fakeClaude(out, 'process.exit(3);'), soloHooks(s)),
      (out: string, s: ProfileSession) => runSession(join(tmpDir('rein-missing-'), 'no-such-claude'), [out], soloHooks(s)),
      (out: string, s: ProfileSession) => runSession(process.execPath, fakeClaude(out, "process.kill(process.pid, 'SIGKILL');"), soloHooks(s)),
    ]) {
      const w = world();
      const session = (await withTranslator(w.start(), w.env))!;
      const port = portOf(session);
      expect(await alive(port)).toBe(true);
      // runSession stops it, whichever way claude ended (exit 3, command not found, killed).
      await run(join(w.base, 'seen.json'), session);
      expect(await alive(port)).toBe(false);
    }
  });

  it('refuses to start with the certificate check off, saying a fixed class and nothing of the address or the key', async () => {
    const w = world();
    const error = await withTranslator(w.start(), { ...w.env, NODE_TLS_REJECT_UNAUTHORIZED: '0' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    const text = [(error as Error).message, (error as { text?: (t: unknown) => string }).text?.(texts) ?? ''].join(' ');
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(gateway.url);
  });

  it('refuses a token in the folder\'s settings.json, as token mode does', () => {
    const w = world();
    const folder = join(w.base, 'claude');
    mkdirSync(folder);
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: 'sk-FAKE-typed' } }));
    expect(() => startProfileSession({ cwd: w.root, env: { ...w.env, CLAUDE_CONFIG_DIR: folder }, flags: {}, passthrough: [], texts, ask: () => true, say: () => {} })).toThrow(/ANTHROPIC_AUTH_TOKEN/);
  });

  it('leaves any other session as it is: no server, same object', async () => {
    const w = world();
    expect(await withTranslator(undefined)).toBeUndefined();
    const plain = { ...w.start()!, mode: 'helper' as const, translator: undefined };
    expect(await withTranslator(plain)).toBe(plain);
  });
});

describe('the name ideas of an openai profile', () => {
  it('start the translator for the call and stop it, and give no names when it cannot start', async () => {
    const w = world();
    const bin = fakeProgram(join(w.base, 'claude'), `#!${process.execPath}\nconst at = process.argv.indexOf('--settings');\nrequire('node:fs').writeFileSync(${JSON.stringify(join(w.base, 'ports'))}, JSON.parse(process.argv[at + 1]).env.ANTHROPIC_BASE_URL);\nconsole.log('alpha\\nbeta');`);
    vi.stubEnv('XDG_CONFIG_HOME', join(w.base, 'config'));
    const session = w.start()!;
    const names = await suggestNamesWithClaude(bin, { cwd: w.root, members: [] }, 5000, session);
    expect(names).toEqual(['alpha', 'beta']);
    const address = readFileSync(join(w.base, 'ports'), 'utf8');
    expect(address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(await alive(Number(new URL(address).port))).toBe(false);
    // No model for haiku: no names and no translator started for it.
    const bare = { ...session, forced: { ...session.forced, env: { ...(session.forced.env as Record<string, string>), ANTHROPIC_DEFAULT_HAIKU_MODEL: '' } } };
    const before = gateway.requests.length;
    expect(await suggestNamesWithClaude(bin, { cwd: w.root, members: [] }, 5000, bare)).toEqual([]);
    expect(gateway.requests).toHaveLength(before);
    // A translator that cannot start is no names, and not the account of the terminal.
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    expect(await suggestNamesWithClaude(bin, { cwd: w.root, members: [] }, 5000, session)).toEqual([]);
  });
});
