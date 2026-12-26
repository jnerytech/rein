/** `rein opencode login`, `logout` and `allow` (ADR 0021, sections 5 and 6). */
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../../../src/args.js';
import { OPENCODE_USAGE, runOpencode } from '../../../src/team/opencode/command.js';
import type { LoginOptions } from '../../../src/team/opencode/login.js';
import type { LogoutOptions } from '../../../src/team/opencode/logout.js';
import { tmpDir } from '../../fakes/tmp.js';

function setup() {
  const here = { cwd: tmpDir('rein-project-'), env: { XDG_STATE_HOME: tmpDir('rein-state-') } as NodeJS.ProcessEnv, terminal: true, openMembers: () => [] };
  const said: string[] = [];
  const run = (...argv: string[]) => runOpencode(argv, 'en', here, { out: (line) => said.push(line), ask: () => true });
  return { here, said, run };
}

describe('rein opencode login', () => {
  const here = { cwd: '/repos/shop', env: {}, terminal: true, openMembers: () => [] };

  it('logs in to the provider for the project it is run in', async () => {
    const asked: LoginOptions[] = [];
    await runOpencode(['login', 'nvidia'], 'pt-BR', here, { login: async (options) => void asked.push(options) });
    expect(asked).toEqual([{ ...here, provider: 'nvidia', lang: 'pt-BR' }]);
  });

  it.each([[[]], [['login']], [['sign-out', 'nvidia']], [['login', 'nvidia', 'sk-a-key']]])('takes nothing else, a key least of all: %j', async (argv) => {
    const login = async (): Promise<void> => {
      throw new Error('called');
    };
    await expect(runOpencode(argv, undefined, here, { login })).rejects.toThrow(OPENCODE_USAGE);
  });
});

describe('rein opencode logout', () => {
  const here = { cwd: '/repos/shop', env: {}, terminal: false, openMembers: () => [] };

  it('logs out of the provider for the project it is run in, with --yes in either place', async () => {
    const asked: LogoutOptions[] = [];
    for (const argv of [['logout', 'nvidia'], ['logout', 'nvidia', '--yes'], ['logout', '--yes', 'nvidia']]) {
      await runOpencode(argv, 'pt-BR', here, { logout: (options) => void asked.push(options) });
    }
    expect(asked.map(({ provider, yes, lang, ask }) => [provider, yes, lang, ask])).toEqual([
      ['nvidia', false, 'pt-BR', undefined],
      ['nvidia', true, 'pt-BR', undefined],
      ['nvidia', true, 'pt-BR', undefined],
    ]);
  });

  it.each([[['logout']], [['logout', '--yes']], [['logout', 'nvidia', 'openai']]])('takes one provider: %j', async (argv) => {
    const logout = (): void => {
      throw new Error('called');
    };
    await expect(runOpencode(argv, undefined, here, { logout })).rejects.toThrow(OPENCODE_USAGE);
  });
});

describe('rein opencode allow', () => {
  it('opens an address, lists what is open and closes it', async () => {
    const s = setup();
    await s.run('allow');
    await s.run('allow', 'localhost:5432');
    await s.run('allow');
    await s.run('allow', '--remove', 'localhost:5432');
    await s.run('allow', '--remove', 'localhost:5432');
    expect(s.said).toEqual([
      'No address of this machine or of your network is open to the opencode members of this project.',
      'localhost:5432 is open to the opencode members of this project. A member that is already running does not reach it: remove the member and add it again.',
      'Open to the opencode members of this project:\nlocalhost:5432',
      'localhost:5432 is closed again. A member that is already running still reaches it: remove the member and add it again.',
      'localhost:5432 is not in the list, so nothing was changed.',
    ]);
  });

  it.each([[['deny']], [['allow', 'a:1', 'b:2']], [['allow', '--remove']], [['allow', '--yes']]])('refuses %j with its usage', async (argv) => {
    await expect(setup().run(...argv)).rejects.toThrow(OPENCODE_USAGE);
  });

  it('opens nothing without a terminal', async () => {
    const s = setup();
    await expect(runOpencode(['allow', 'localhost:1'], 'en', { ...s.here, terminal: false }, { out: () => undefined })).rejects.toThrow('Only a person can open an address');
  });

  it('is a command of the command line, which takes the language out', () => {
    expect(parseArgs(['opencode', 'allow', '--pt', 'localhost:1'], new Set(), {})).toEqual({ action: 'opencode', argv: ['allow', 'localhost:1'], lang: 'pt-BR' });
    expect(parseArgs(['opencode', 'login', 'nvidia'], new Set(), {})).toEqual({ action: 'opencode', argv: ['login', 'nvidia'] });
  });
});
