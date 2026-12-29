import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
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
  it('starts no server after a trial of the isolation that did not end', async () => {
    const s = setup();
    await expect(loginOpencode({ ...s.options, reasons: () => ['timeout'] })).rejects.toThrow('did not end within 15 seconds. Run the command again.');
    expect(s.logged('start')).toEqual([]);
  });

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

describe.skipIf(WINDOWS)('the server of a check', () => {
  const CAN = canIsolate(isolationReasons());
  /** Well under the limit of a test: a server that never answers fails the start, which ends it, rather than outlive the test. */
  const START_MS = 15_000;
  /**
   * An opencode in one file, so that the isolation shows it whole: as it starts it calls `url`, directly and by the proxy
   * it is given. With `hangs`, its server then never answers.
   */
  function calling(url: string, hangs = false) {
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
  if (${hangs}) await new Promise(() => setInterval(() => {}, 1000));
}
`;
    mkdirSync(join(home, 'bin'));
    fakeProgram(join(home, 'bin', 'opencode'), `#!${process.execPath}\n${call}${fake}`);
    const env: NodeJS.ProcessEnv = { PATH: `${join(home, 'bin')}:/usr/bin:/bin`, HOME: home, XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config') };
    const note = join(projectStateDir(cwd, env), 'data', 'fake', 'called.json');
    const called = (): unknown => JSON.parse(readFileSync(note, 'utf8'));
    return { options: { cwd, env, provider: 'fake' }, called, spawned: () => existsSync(note) };
  }
  const networks = (): string[] => readdirSync('/tmp').filter((name) => name.startsWith('rein-net-'));

  it.skipIf(!CAN)('reaches nothing from it, answers all the same, and leaves no folder; the server of a login has its way out', async () => {
    const asked: string[] = [];
    const outside = createServer((req, res) => (asked.push(req.url!), res.end()));
    await new Promise<void>((resolve) => outside.listen(0, '127.0.0.1', resolve));
    try {
      const s = calling(`http://127.0.0.1:${(outside.address() as AddressInfo).port}/`);
      const before = networks();

      const shut = await serverHere(s.options, { noWayOut: true }).start(START_MS);
      const made = networks().filter((name) => !before.includes(name));
      expect(await shut.api.call('GET', '/api/provider')).toMatchObject({ data: [{ id: 'fake' }] });
      await shut.stop();
      expect(s.called()).toEqual({ direct: 'ECONNREFUSED', proxied: 'ECONNRESET' });
      expect(asked).toEqual([]);
      expect(made.length).toBeGreaterThan(0);
      expect(networks()).not.toEqual(expect.arrayContaining(made));

      const open = await serverHere(s.options).start(START_MS);
      await open.stop();
      expect(s.called()).toEqual({ direct: '200' });
      expect(asked).toEqual(['/direct']);
    } finally {
      outside.close();
    }
  });

  /** Every process under `pid`, itself not. */
  function under(pid: number): number[] {
    const parents = readdirSync('/proc')
      .filter((name) => /^\d+$/.test(name))
      .flatMap((name): [number, number][] => {
        try {
          return [[Number(name), Number(/^\d+ \(.*\) \S+ (\d+)/s.exec(readFileSync(`/proc/${name}/stat`, 'utf8'))![1])]];
        } catch {
          return [];
        }
      });
    const children = (of: number): number[] => parents.filter(([, parent]) => parent === of).flatMap(([child]) => [child, ...children(child)]);
    return children(pid);
  }
  const commandOf = (pid: number): string => {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    } catch {
      return '';
    }
  };

  // Ctrl+C reaches the whole group of the terminal; a request to end reaches rein alone.
  const cases = (['isolated', 'not isolated'] as const).flatMap((system) =>
    (['SIGINT', 'SIGTERM'] as const).flatMap((signal) => ([true, false] as const).map((starting) => ({ system, signal, starting, when: starting ? 'starting' : 'up' }))),
  );
  it.for(cases)('leaves no process and no folder on $signal while its server is $when, on a system $system', async ({ system, signal, starting }, { skip }) => {
    skip(process.platform !== 'linux' || (system === 'isolated' && !CAN), 'this machine cannot isolate, or lists no processes in /proc');
    // The child runs the built file: a run of the tests before `npm run build` has none.
    const built = new URL('../../../dist/team/opencode/login.js', import.meta.url);
    skip(!existsSync(built), 'dist is not built');
    const login = built.href;
    const s = calling('http://127.0.0.1:9/', starting);
    const script = join(tmpDir('rein-check-'), 'check.mjs');
    writeFileSync(
      script,
      `import { serverHere } from ${JSON.stringify(login)};
const options = ${JSON.stringify(s.options)};
${system === 'isolated' ? '' : "options.reasons = () => ['platform'];"}
await serverHere(options, { noWayOut: true }).start(${START_MS});
console.log('up');
`,
    );
    const rein = spawn(process.execPath, [script], { env: s.options.env, detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
    let printed = '';
    rein.stdout.on('data', (chunk: Buffer) => (printed += chunk.toString('utf8')));
    const ended = new Promise<NodeJS.Signals | null>((resolve) => rein.once('exit', (_, by) => resolve(by)));
    let processes: number[] = [];
    onTestFinished(() => {
      for (const pid of [rein.pid!, ...processes]) if (isProcessAlive(pid)) process.kill(pid, 'SIGKILL');
    });
    await vi.waitFor(() => expect(starting ? s.spawned() : printed.includes('up')).toBe(true), { timeout: START_MS, interval: 50 });
    processes = under(rein.pid!);
    expect(processes.length).toBeGreaterThan(0);
    const folders = [...new Set(processes.flatMap((pid) => commandOf(pid).match(/\/tmp\/rein-net-\w+/g) ?? []))];
    expect(folders).toHaveLength(system === 'isolated' ? 1 : 0);

    process.kill(signal === 'SIGINT' ? -rein.pid! : rein.pid!, signal);
    expect(await ended).toBe(signal);
    await vi.waitFor(() => expect(processes.filter(isProcessAlive)).toEqual([]), { timeout: 10_000, interval: 50 });
    expect(folders.filter((folder) => existsSync(folder))).toEqual([]);
  });
});
