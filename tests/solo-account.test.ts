import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { soloAccount, soloEnv } from '../src/profile-session.js';
import { accountLabel, sessionAccount, type TeamRun } from '../src/shared/run-record.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0018, item 9: what the hub says about the account a session runs in. Every key is a fake one.

/** A Claude Code folder with the given `settings.json` text, and the environment that names it. */
function home(settings?: object, env: Record<string, string> = {}): NodeJS.ProcessEnv {
  const dir = tmpDir('rein-account-label-');
  if (settings) writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings));
  mkdirSync(dir, { recursive: true });
  return { PATH: '/usr/bin', CLAUDE_CONFIG_DIR: dir, ...env };
}

describe('the account of a session with no profile, in a few words', () => {
  it('is claude.ai with no address and no credential', () => {
    expect(soloAccount(undefined, [], home())).toBe('claude.ai');
  });

  it('is the host of a gateway from the settings, without a scheme, a path or a key', () => {
    const env = home({ env: { ANTHROPIC_BASE_URL: 'https://gateway.example.com/v1?k=sk-FAKE-1', ANTHROPIC_AUTH_TOKEN: 'sk-FAKE-label-0123' } });
    expect(soloAccount(undefined, [], env)).toBe('gateway gateway.example.com');
  });

  it('names a key, a token and a cloud provider', () => {
    expect(soloAccount(undefined, [], home({ apiKeyHelper: 'echo sk-FAKE-helper' }))).toBe('Anthropic API key');
    expect(soloAccount(undefined, [], home(undefined, { ANTHROPIC_API_KEY: 'sk-FAKE-env-0123' }))).toBe('Anthropic API key');
    expect(soloAccount(undefined, [], home(undefined, { CLAUDE_CODE_OAUTH_TOKEN: 'sk-FAKE-oauth-0123' }))).toBe('Anthropic token');
    expect(soloAccount(undefined, [], home({ env: { CLAUDE_CODE_USE_BEDROCK: '1' } }))).toBe('cloud provider');
  });

  it('is nothing when the settings cannot be read, and never holds a key', () => {
    const env = home();
    writeFileSync(join(env.CLAUDE_CONFIG_DIR!, 'settings.json'), '{ not json sk-FAKE-broken');
    expect(soloAccount(undefined, [], env)).toBeUndefined();
  });

  it('goes to claude in REIN_ACCOUNT, and only when the caller says what it passes on', () => {
    const env = home();
    expect(soloEnv(undefined, { A: '1' }).REIN_ACCOUNT).toBeUndefined();
    expect('REIN_ACCOUNT' in soloEnv(undefined, { A: '1' })).toBe(true);
    expect(soloEnv(undefined, { A: '1' }, []).A).toBe('1');
    process.env.CLAUDE_CONFIG_DIR = env.CLAUDE_CONFIG_DIR;
    try {
      expect(soloEnv(undefined, undefined, []).REIN_ACCOUNT).toBe('claude.ai');
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });
});

describe('REIN_COST (ADR 0019, section 9)', () => {
  it('is `unknown` for a session through the translator and absent, whatever the terminal has, for any other', () => {
    expect(soloEnv({ mode: 'translator', localKey: 'local-fake', forced: { env: {} } } as never).REIN_COST).toBe('unknown');
    expect(soloEnv({ mode: 'helper', forced: { env: {} } } as never).REIN_COST).toBeUndefined();
    expect('REIN_COST' in soloEnv(undefined)).toBe(true);
  });
});

describe('the account in the run record', () => {
  const run = (account: unknown, gateways?: object): Pick<TeamRun, 'options'> => ({ options: { account, gateways } as TeamRun['options'] });

  it('a session with no profile reads the recorded account, cleaned; one with a profile reads its profile', () => {
    expect(sessionAccount(run('claude.ai'), undefined)).toBe('claude.ai');
    expect(sessionAccount(run('gateway host:443\u001b[31m /x'), undefined)).toBe('gateway host:443[31m x');
    expect(sessionAccount(run(undefined), undefined)).toBeUndefined();
    expect(sessionAccount(run(42), undefined)).toBeUndefined();
    expect(sessionAccount(run('claude.ai', { a: { host: 'https://h.example.com:443' } }), 'a')).toBe('a (h.example.com:443)');
  });

  it('accountLabel puts the host first and names the rest', () => {
    expect(accountLabel({ host: 'h.example.com', source: 'apiKeyHelper' })).toBe('gateway h.example.com');
    expect(accountLabel({ host: '', source: 'claude.ai' })).toBe('claude.ai');
    expect(accountLabel({ host: '', source: 'provider' })).toBe('cloud provider');
    expect(accountLabel({ host: '', source: 'oauth-token' })).toBe('Anthropic token');
    expect(accountLabel({ host: '', source: 'apiKeyHelper' })).toBe('Anthropic API key');
  });
});
