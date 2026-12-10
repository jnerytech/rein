import { describe, expect, it } from 'vitest';
import { FORWARDED_ENV, forwardedEnv } from '../../src/team/session-args.js';

// --print-cmd shows the forwarded variables with their values, so none may hold a credential.
describe('forwardedEnv', () => {
  it('passes no credential on to a member', () => {
    const secrets = { ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x', AWS_SECRET_ACCESS_KEY: 'x', NPM_TOKEN: 'x', GITHUB_TOKEN: 'x' };
    expect(forwardedEnv(secrets)).toEqual({});
    expect(FORWARDED_ENV.filter((name) => /KEY|TOKEN|SECRET|PASSWORD/i.test(name))).toEqual([]);
  });

  it('passes the listed variables that are set, and only those', () => {
    expect(forwardedEnv({ REIN_LANG: 'en', PATH: '/bin', HOME: '/home/x', XDG_CONFIG_HOME: '' })).toEqual({ REIN_LANG: 'en', PATH: '/bin' });
  });
});
