import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isProcessAlive } from '../../../src/claude-store.js';
import { projectStateDir } from '../../../src/team/opencode/consent.js';
import { settingsDir } from '../../../src/team/opencode/guards.js';
import { usesOtherProgram } from '../../../src/team/opencode/consent.js';
import { loginOpencode, type LoginOptions } from '../../../src/team/opencode/login.js';
import { WINDOWS } from '../../fakes/machine.js';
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
