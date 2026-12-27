import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { isProcessAlive } from '../../../src/claude-store.js';
import { projectStateDir } from '../../../src/team/opencode/consent.js';
import { settingsDir } from '../../../src/team/opencode/guards.js';
import { usesOtherProgram } from '../../../src/team/opencode/consent.js';
import { canIsolate, isolationReasons } from '../../../src/team/opencode/isolation.js';
import { loginOpencode, serverHere, type LoginOptions } from '../../../src/team/opencode/login.js';
import { WINDOWS } from '../../fakes/machine.js';
import { fakeProgram } from '../../fakes/program.js';
import { tmpDir } from '../../fakes/tmp.js';
import { fakeOpencode } from './fake.js';

function setup(vars: Record<string, string> = {}) {
  const fake = fakeOpencode();
  const cwd = tmpDir('rein-project-');
  // The login gets the member's environment, so what drives the fake is a name the user added.
  const env: NodeJS.ProcessEnv = { PATH: fake.env.PATH, HOME: fake.dir, XDG_STATE_HOME: join(fake.dir, 'state'), XDG_CONFIG_HOME: join(fake.dir, 'config'), NPM_TOKEN: 'npm_secret', ...vars };
  const dir = projectStateDir(cwd, env);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'allowed.json'), JSON.stringify({ version: 1, providers: [], env: ['FAKE_LOG', 'FAKE_LOGIN_SAVES', 'FAKE_LOGGED_IN'] }));
  env.FAKE_LOG = fake.env.FAKE_LOG;
  // The fake opencode is a script of this checkout, which the isolation would not show: its own tests are apart.
  const options: LoginOptions = { cwd, provider: 'nvidia', env, terminal: true, reasons: () => ['platform'] };
  const logged = (kind: string): Record<string, unknown>[] => fake.lines().flatMap((line) => (line.startsWith(`${kind} `) ? [{ pid: Number(line.split(' ')[1]), ...(line.includes('{') ? (JSON.parse(line.slice(line.indexOf('{'))) as Record<string, unknown>) : {}) }] : []));
  return { fake, cwd, env, dir, options, logged };
}

describe.skipIf(WINDOWS)("the login of a project's opencode members", () => {
  it("runs opencode's own login against a server with a member's settings, and ends the server", async () => {
    const s = setup({ FAKE_LOGIN_SAVES: '1' });
    await loginOpencode(s.options);
    const [server] = s.logged('start');
    const [login] = s.logged('login') as { args?: string[]; cwd?: string; db?: string; data?: string; settings?: string; noProject?: string; token?: string }[];
    expect(login!.args).toEqual(['auth', 'login', 'nvidia', '--server', expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/)]);
    expect(login).toMatchObject({ db: join(s.dir, 'db', 'nvidia', 'opencode.db'), data: join(s.dir, 'data', 'nvidia'), settings: settingsDir(s.env), noProject: '1' });
    // On macOS a token that is none, since the keychain cannot be closed.
    expect(login!.token).toBe(process.platform === 'darwin' ? 'rein-gives-no-token' : undefined);
    expect(login!.cwd).toBe(realpathSync(join(s.dir, 'screen')));
    expect(usesOtherProgram(s.options.cwd, s.env)).toBe(true);
    expect(JSON.parse(server!.config as string).policies).toContainEqual({ action: 'provider.use', resource: 'nvidia', effect: 'allow' });
    expect(isProcessAlive(server!.pid as number)).toBe(false);
  });

  it('says so when nothing was saved, whatever opencode ended with, and ends the server', async () => {
    const s = setup();
    await expect(loginOpencode(s.options)).rejects.toThrow('opencode saved no new login for nvidia.');
    expect(usesOtherProgram(s.options.cwd, s.env)).toBe(false);
    expect(isProcessAlive(s.logged('start')[0]!.pid as number)).toBe(false);
  });

  it('takes only a login that was not there before', async () => {
    const s = setup({ FAKE_LOGGED_IN: 'nvidia' });
    await expect(loginOpencode(s.options)).rejects.toThrow('opencode saved no new login');
    await expect(loginOpencode(setup({ FAKE_LOGGED_IN: 'nvidia', FAKE_LOGIN_SAVES: '1' }).options)).resolves.toBeUndefined();
  });

  it.each(['SIGHUP', 'SIGINT'] as const)('ends the server and opens no login when %s comes while it starts', async (signal) => {
    const s = setup({ FAKE_LOGIN_SAVES: '1' });
    const logging = loginOpencode(s.options);
    process.emit(signal, signal);
    await expect(logging).rejects.toThrow('opencode saved no new login for nvidia');
    expect(s.logged('login')).toEqual([]);
    expect(isProcessAlive(s.logged('start')[0]!.pid as number)).toBe(false);
    expect(process.listenerCount(signal)).toBeLessThanOrEqual(1);
  });

  it.each([
    ['inside a session', { env: { CLAUDECODE: '1' } }, 'run `rein opencode login nvidia` in a terminal outside any session'],
    ['for a member on opencode', { env: { REIN_TEAM_MEMBER: 'reviewer-01' } }, 'outside any session'],
    ['with no terminal', { terminal: false }, 'outside any session'],
    ['for a provider that would be read as a flag', { provider: '--method' }, 'is not the name of a provider'],
  ])('starts nothing %s', async (_name, change, why) => {
    const s = setup();
    const env = { ...s.env, ...('env' in change ? change.env : {}) };
    await expect(loginOpencode({ ...s.options, ...change, env })).rejects.toThrow(why);
    expect(s.fake.lines()).toEqual([]);
  });

  it("starts nothing while rein's settings folder holds more than providers", async () => {
    const s = setup();
    mkdirSync(join(settingsDir(s.env), 'plugins'), { recursive: true });
    await expect(loginOpencode(s.options)).rejects.toThrow('rein takes only providers');
    expect(s.fake.lines()).toEqual([]);
  });
});

describe.skipIf(WINDOWS || !canIsolate(isolationReasons()))('the server of a check, where the system isolates', () => {
  /** An opencode in one file, so that the isolation shows it whole: as it starts it calls `url`, directly and by the proxy it is given. */
  function calling(url: string) {
    const home = tmpDir('rein-home-');
    const cwd = tmpDir('rein-project-');
    const fake = readFileSync(fileURLToPath(new URL('../../fakes/opencode.mjs', import.meta.url)), 'utf8');
    const call = `
import { request } from 'node:http';
import { writeFileSync as note } from 'node:fs';
if (process.argv[2] === 'serve') {
  const to = new URL(${JSON.stringify(url)});
  const by = process.env.HTTP_PROXY ? new URL(process.env.HTTP_PROXY) : undefined;
  const ask = (options) => new Promise((done) => request(options, (res) => done(String(res.statusCode))).on('error', (err) => done(err.code)).end());
  const direct = await ask({ host: to.hostname, port: to.port, path: '/direct' });
  const proxied = by && (await ask({ host: by.hostname, port: by.port, path: to.href + 'proxied' }));
  note(process.env.XDG_DATA_HOME + '/called.json', JSON.stringify({ direct, proxied }));
}
`;
    mkdirSync(join(home, 'bin'));
    fakeProgram(join(home, 'bin', 'opencode'), `#!${process.execPath}\n${call}${fake}`);
    const env: NodeJS.ProcessEnv = { PATH: `${join(home, 'bin')}:/usr/bin:/bin`, HOME: home, XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config') };
    const called = (): unknown => JSON.parse(readFileSync(join(projectStateDir(cwd, env), 'data', 'fake', 'called.json'), 'utf8'));
    return { options: { cwd, env, provider: 'fake' }, called };
  }
  const networks = (): string[] => readdirSync('/tmp').filter((name) => name.startsWith('rein-net-'));

  it('reaches nothing from it, answers all the same, and leaves no folder; the server of a login has its way out', async () => {
    const asked: string[] = [];
    const outside = createServer((req, res) => (asked.push(req.url!), res.end()));
    await new Promise<void>((resolve) => outside.listen(0, '127.0.0.1', resolve));
    try {
      const s = calling(`http://127.0.0.1:${(outside.address() as AddressInfo).port}/`);
      const before = networks();

      const shut = await serverHere(s.options, { noWayOut: true }).start();
      const made = networks().filter((name) => !before.includes(name));
      expect(await shut.api.call('GET', '/api/provider')).toMatchObject({ data: [{ id: 'fake' }] });
      await shut.stop();
      expect(s.called()).toEqual({ direct: 'ECONNREFUSED', proxied: 'ECONNRESET' });
      expect(asked).toEqual([]);
      expect(made.length).toBeGreaterThan(0);
      expect(networks()).not.toEqual(expect.arrayContaining(made));

      const open = await serverHere(s.options).start();
      await open.stop();
      expect(s.called()).toEqual({ direct: '200' });
      expect(asked).toEqual(['/direct']);
    } finally {
      outside.close();
    }
  });

  // Ctrl+C during the check of a provider's addresses: nothing of rein runs after the signal.
  it('leaves no folder when a signal ends rein, which the signal still does', async () => {
    const s = calling('http://127.0.0.1:9/');
    const before = networks();
    const shut = await serverHere(s.options, { noWayOut: true }).start();
    onTestFinished(async () => void (await shut.stop()));
    const made = networks().filter((name) => !before.includes(name));
    const listening = process.listenerCount('SIGHUP');
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
    try {
      process.emit('SIGHUP', 'SIGHUP');
      expect(kill).toHaveBeenCalledWith(process.pid, 'SIGHUP');
    } finally {
      kill.mockRestore();
    }
    expect(made.length).toBeGreaterThan(0);
    expect(networks()).not.toEqual(expect.arrayContaining(made));
    expect(process.listenerCount('SIGHUP')).toBe(listening - 1);
  });
});
