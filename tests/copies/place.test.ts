/** Where a translation's text goes, and whether the person is asked first (ADR 0034, section 3). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isNewPlace, placeOf } from '../../src/copies/place.js';
import { tmpDir } from '../fakes/tmp.js';

function folder(account?: Record<string, unknown>, more: object = {}): string {
  const dir = join(tmpDir('rein-place-'), 'claude');
  mkdirSync(dir);
  if (account) writeFileSync(join(dir, '.claude.json'), JSON.stringify({ projects: {}, oauthAccount: account, ...more }));
  return dir;
}
const ana = { emailAddress: 'ana@example.com', accountUuid: 'a', organizationUuid: 'o', organizationType: 'claude_max' };
const place = (env: NodeJS.ProcessEnv, settings?: object, origin?: string) => placeOf({ program: 'claude', env, ...(settings ? { settings } : {}) }, origin);

describe('placeOf', () => {
  it('names the claude.ai account by what claude keeps, and one it cannot name as a login', () => {
    expect(place({ CLAUDE_CONFIG_DIR: folder(ana) })).toMatchObject({ kind: 'account', name: 'ana@example.com' });
    expect(place({ CLAUDE_CONFIG_DIR: folder() })).toMatchObject({ kind: 'login', name: '' });
    expect(place({ CLAUDE_CONFIG_DIR: folder(ana), CLAUDE_CODE_OAUTH_TOKEN: 'secret' })).toMatchObject({ kind: 'login', name: '' });
  });

  it('does not call a login that is billed by use, or may be, a plan', () => {
    const console = place({ CLAUDE_CONFIG_DIR: folder(ana, { primaryApiKey: 'sk-secret' }) });
    expect(console).toEqual({ kind: 'key', name: 'Claude Console', id: 'key Claude Console' });
    const other = place({ CLAUDE_CONFIG_DIR: folder({ ...ana, organizationType: 'api' }) });
    expect(other).toMatchObject({ kind: 'login', name: 'ana@example.com' });
    expect([isNewPlace(console, []), isNewPlace(other, []), isNewPlace(other, [other.id])]).toEqual([true, true, false]);
  });

  it('tells a key, a gateway, a cloud and a profile, and shows no key', () => {
    const CLAUDE_CONFIG_DIR = folder(ana);
    const KEY = 'sk-secret';
    const places = [
      [place({ CLAUDE_CONFIG_DIR, ANTHROPIC_API_KEY: KEY }), 'key', 'ANTHROPIC_API_KEY'],
      [place({ CLAUDE_CONFIG_DIR }, { apiKeyHelper: `echo ${KEY}` }), 'key', 'apiKeyHelper'],
      [place({ CLAUDE_CONFIG_DIR }, { env: { ANTHROPIC_BASE_URL: 'https://user:sk-secret@gateway.example/v1', ANTHROPIC_AUTH_TOKEN: KEY } }), 'host', 'gateway.example'],
      [place({ CLAUDE_CONFIG_DIR, CLAUDE_CODE_USE_BEDROCK: '1' }), 'host', 'BEDROCK'],
      // The translator's own address is on this machine: the profile's is where the text goes.
      [place({ CLAUDE_CONFIG_DIR }, { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' } }, 'https://models.example'), 'host', 'models.example'],
    ] as const;
    for (const [found, kind, name] of places) expect(found).toMatchObject({ kind, name });
    expect(JSON.stringify(places.map(([found]) => found))).not.toContain(KEY);
    // What the settings pin to nothing is nothing.
    expect(place({ CLAUDE_CONFIG_DIR, ANTHROPIC_API_KEY: KEY }, { env: { ANTHROPIC_API_KEY: '' } }).kind).toBe('account');
  });
});

describe('isNewPlace', () => {
  it('lets the first claude.ai account through, and asks about another, a login with no name, a key and a host once each', () => {
    const [one, other] = [ana, { ...ana, organizationUuid: 'p' }].map((account) => place({ CLAUDE_CONFIG_DIR: folder(account) }));
    expect(isNewPlace(one!, [])).toBe(false);
    expect(isNewPlace(other!, [one!.id])).toBe(true);
    expect(isNewPlace(other!, [one!.id, other!.id])).toBe(false);
    const others = [place({ CLAUDE_CONFIG_DIR: folder() }), place({ ANTHROPIC_API_KEY: 'k' }), place({}, {}, 'https://models.example')];
    for (const asked of others) expect([isNewPlace(asked, []), isNewPlace(asked, [one!.id]), isNewPlace(asked, [asked.id])]).toEqual([true, true, false]);
    // After a gateway, the account is still the person's own.
    expect(isNewPlace(one!, [others[2]!.id])).toBe(false);
  });
});
