import { describe, expect, it } from 'vitest';
import { HUB_STATUS_VERSION, parseHubStatus } from '../../src/shared/hub-status.js';

// ADR 0020, sections 3 and 8: `<run>/hub/status.json` can be written by a member, so each field has a type and a range,
// and a name a pattern; what fails is left out.

const NOW = Date.parse('2026-12-22T12:00:00Z');
const session = { name: 'developer-01', state: 'busy', stateSince: NOW - 5000, model: 'claude-opus-5-6[1m]', effort: 'xhigh', branch: 'rein/shop-01/developer-01', contextTokens: 84_000, contextLimit: 1_000_000, costUsd: 1.25 };
const status = (...sessions: unknown[]) => ({ version: HUB_STATUS_VERSION, run: 'shop-team-01', at: NOW, sessions });
const only = (fields: object) => parseHubStatus(status({ ...session, ...fields }))!.sessions[0];

describe('the status file of the hub', () => {
  it('is read as it was written', () => {
    const written = status(session, { name: 'lead', state: 'idle', costUnknown: true, hasUnknownPrice: true });
    expect(parseHubStatus(JSON.parse(JSON.stringify(written)))).toEqual(written);
  });

  it('keeps no field it does not list, of the file or of a session', () => {
    const parsed = parseHubStatus({ ...status({ ...session, profile: 'SECRET', session: 'SECRET', lastTool: 'SECRET' }), profile: 'SECRET', error: 'SECRET' });
    expect(parsed).toEqual(status(session));
  });

  it.each([
    ['stateSince', -1], ['stateSince', 1e300], ['stateSince', '5'],
    ['contextTokens', -1], ['contextTokens', 1.5], ['contextTokens', 1e12], ['contextTokens', 'SECRET'],
    ['contextLimit', Number.NaN], ['costUsd', -0.01], ['costUsd', 1e9], ['costUsd', null],
    ['model', '/home/me/key'], ['model', 'a b'], ['model', 'm'.repeat(101)], ['model', 'x\u001b[31m'], ['model', ['opus']],
    ['effort', 'Very High'], ['branch', '/etc/passwd'], ['branch', 'a b'], ['branch', 'b'.repeat(201)],
    ['costUnknown', 'yes'], ['hasUnknownPrice', 1],
  ])('leaves out %s: %j', (field, value) => {
    const kept = { ...session } as Record<string, unknown>;
    delete kept[field as string];
    expect(only({ [field as string]: value })).toEqual(kept);
  });

  it.each([{ name: 'Developer' }, { name: '../x' }, { name: 3 }, { state: 'SECRET' }, { state: undefined }])('leaves out a whole session with %j', (fields) => {
    expect(parseHubStatus(status({ ...session, ...fields }, session))!.sessions).toEqual([session]);
  });

  it.each([
    ['not an object', 'x'], ['an array', []], ['nothing', null],
    ['another version', { ...status(), version: HUB_STATUS_VERSION + 1 }], ['no version', { run: 'a', at: NOW, sessions: [] }],
    ['a run that is a path', { ...status(), run: '../x' }], ['the folder above as a run', { ...status(), run: '..' }],
    ['no time', { ...status(), at: 'now' }], ['no sessions', { ...status(), sessions: {} }],
  ])('is nothing when it is %s', (_what, input) => {
    expect(parseHubStatus(input)).toBeUndefined();
  });

  it('takes a few hundred sessions at most', () => {
    expect(parseHubStatus(status(...Array.from({ length: 1000 }, () => session)))!.sessions).toHaveLength(256);
  });
});
