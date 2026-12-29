/** Who a review asks as (ADR 0026, section 3): the connection of whoever asks goes in `--settings`, as no settings file is read. */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CREDENTIAL_ENV } from '../../src/connection.js';
import { reviewArgs } from '../../src/memory/review.js';
import { reviewerFor } from '../../src/memory/reviewer.js';
import { profileSettings } from '../../src/profile-session.js';
import type { Profile } from '../../src/env-profile.js';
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

  const GATEWAY = { ANTHROPIC_BASE_URL: 'https://gateway.example.com' };
  /** A claude.ai login saved where `claude` looks for it: with no key of its own in sight, it goes to any address. */
  const login = (env: { CLAUDE_CONFIG_DIR: string }): void => write(join(env.CLAUDE_CONFIG_DIR, '.credentials.json'), '{"claudeAiOauth":{"accessToken":"sk-ant-oat01-fake"}}');

  it.each(['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY'])('gives claude the gateway’s %s of the user’s settings, so that a saved login never goes there', (name) => {
    const { env } = machine({ env: { ...GATEWAY, [name]: 'gateway-secret' } });
    login(env);
    const reviewer = reviewerFor(undefined, env);
    expect(reviewer.env[name]).toBe('gateway-secret');
    expect(((reviewer.settings as { env: Record<string, unknown> }).env as Record<string, unknown>)[name]).toBeUndefined();
    expect(reviewArgs(reviewer).join(' ')).not.toContain('gateway-secret');
  });

  it.each(CREDENTIAL_ENV)('puts %s of the user’s settings in the environment and never in an argument', (name) => {
    const { env } = machine({ env: { [name]: 'very-secret' } });
    const reviewer = reviewerFor(undefined, env);
    expect(reviewer.env[name]).toBe('very-secret');
    expect(reviewArgs(reviewer).join(' ')).not.toContain('very-secret');
  });

  it('keeps the cloud provider the user’s settings choose, written as a number too', () => {
    const { env } = machine({ env: { CLAUDE_CODE_USE_BEDROCK: 1, AWS_REGION: 'us-east-1' } });
    expect(reviewerFor(undefined, env).env).toMatchObject({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-east-1' });
  });

  it.each([
    ['no key at all', {}],
    ['headers of its own only', { ANTHROPIC_CUSTOM_HEADERS: 'x-gateway: abc' }],
    ['a token of claude.ai only', { CLAUDE_CODE_OAUTH_TOKEN: 'oauth' }],
    ['a key set to nothing', { ANTHROPIC_API_KEY: '' }],
  ])('does not run for a gateway with %s, and says so in one line', (_, extra) => {
    const { env } = machine({ env: { ...GATEWAY, ...extra } });
    login(env);
    expect(() => reviewerFor(undefined, env)).toThrow(/^Nothing was sent: rein sees no key for gateway\.example\.com, and claude would send your claude\.ai login there\.$/);
  });

  it('runs with no key where the address is Anthropic’s own, or a cloud provider is chosen', () => {
    expect(() => reviewerFor(undefined, machine({}).env)).not.toThrow();
    expect(() => reviewerFor(undefined, machine({ env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' } }).env)).not.toThrow();
    expect(() => reviewerFor(undefined, machine({ env: { ...GATEWAY, CLAUDE_CODE_USE_VERTEX: '1' } }).env)).not.toThrow();
  });

  it('gives a profile none of the account of the user’s own settings', () => {
    const { env } = machine({ env: { ANTHROPIC_API_KEY: 'mine', CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-east-1' } });
    const profile = { name: 'work', mode: 'helper' as const, origin: { text: 'https://work.example.com' } as never, file: 'x', via: 'flag' as never, forced: { env: { ANTHROPIC_BASE_URL: 'https://work.example.com', ANTHROPIC_DEFAULT_SONNET_MODEL: 'sonnet-work' }, availableModels: ['sonnet'], apiKeyHelper: '/bin/work-key' } };
    const reviewer = reviewerFor(profile, env);
    expect(reviewer.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(reviewer.env.CLAUDE_CODE_USE_BEDROCK).toBeUndefined();
    expect(reviewer.env.AWS_REGION).toBe('us-east-1');
    expect(reviewer.settings).toMatchObject({ env: { ANTHROPIC_BASE_URL: 'https://work.example.com', ANTHROPIC_API_KEY: '' }, apiKeyHelper: '/bin/work-key' });
  });

  it('sends nothing with a profile that names no model for Sonnet', () => {
    const { env } = machine({});
    // What rein gives a session of a profile with Opus alone: every family has its name.
    const forced = profileSettings({ name: 'work', url: 'https://work.example.com', models: { opus: 'dear' } } as Profile, 'helper', []);
    expect(forced.env).toMatchObject({ ANTHROPIC_DEFAULT_SONNET_MODEL: 'dear' });
    expect(() => reviewerFor({ name: 'work', mode: 'helper', origin: { text: 'x' } as never, file: 'x', via: 'flag' as never, forced }, env)).toThrow('names no model');
    expect(() => reviewerFor({ name: 'work', mode: 'helper', origin: { text: 'x' } as never, file: 'x', via: 'flag' as never, forced: { env: {} } }, env)).toThrow('names no model');
  });
});
