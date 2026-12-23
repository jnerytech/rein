/** `rein opencode login <provider>` (ADR 0021, section 6). */
import { describe, expect, it } from 'vitest';
import { runOpencode } from '../../../src/team/opencode/command.js';
import type { LoginOptions } from '../../../src/team/opencode/login.js';

const here = { cwd: '/repos/imgx', env: {}, terminal: true };

describe('rein opencode', () => {
  it('logs in to the provider for the project it is run in', async () => {
    const asked: LoginOptions[] = [];
    await runOpencode(['login', 'nvidia'], 'pt-BR', here, async (options) => void asked.push(options));
    expect(asked).toEqual([{ ...here, provider: 'nvidia', lang: 'pt-BR' }]);
  });

  it.each([[[]], [['login']], [['logout', 'nvidia']], [['login', 'nvidia', 'sk-a-key']]])('takes nothing else, a key least of all: %j', async (argv) => {
    const login = async (): Promise<void> => {
      throw new Error('called');
    };
    await expect(runOpencode(argv, undefined, here, login)).rejects.toThrow('Usage: rein opencode login <provider>');
  });
});
