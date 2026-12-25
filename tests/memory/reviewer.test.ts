/** Who a review asks as (ADR 0026, section 3): the connection of whoever asks goes in `--settings`, as no settings file is read. */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reviewerFor } from '../../src/memory/reviewer.js';
import { fakeProgram } from '../fakes/program.js';
import { write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

function machine(settings: object) {
  const home = tmpDir('rein-reviewer-');
  write(join(home, 'claude-folder', 'settings.json'), JSON.stringify(settings));
  const program = fakeProgram(join(home, 'claude'), `#!${process.execPath}\n`);
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude-folder'), REIN_CLAUDE_BIN: program, PATH: process.env.PATH };
  return { env, program };
}

describe('the reviewer', () => {
  it('keeps the address and key helper of the user’s own settings, which the call does not read', () => {
    const { env, program } = machine({ env: { ANTHROPIC_BASE_URL: 'https://gateway.example.com' }, apiKeyHelper: '/usr/local/bin/key' });
    const reviewer = reviewerFor(undefined, env);
    expect(reviewer.program).toBe(program);
    // The user's helper is run by rein's own, for that address alone.
    expect(reviewer.settings).toMatchObject({ env: { ANTHROPIC_BASE_URL: 'https://gateway.example.com' }, apiKeyHelper: expect.stringMatching(/api-key.*https:\/\/gateway\.example\.com/) });
  });

  it('sends nothing with a profile that names no model for Sonnet', () => {
    const { env } = machine({});
    expect(() => reviewerFor({ name: 'work', mode: 'helper', origin: { text: 'x' } as never, file: 'x', via: 'flag' as never, forced: { env: {} } }, env)).toThrow('names no model');
  });
});
