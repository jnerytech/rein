import { describe, expect, it } from 'vitest';
import { MODEL_NAME, HUB_STATUS_VERSION, parseHubStatus } from '../../src/shared/hub-status.js';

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
    // Of a model, only that there is one: never its text.
    if (field === 'model' && typeof value === 'string') kept.modelHidden = true;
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

  it('says there is a model it does not show, so no reader names another in its place', () => {
    expect(only({ model: 'mimo-v2' })).toMatchObject({ modelHidden: true });
    expect(only({ model: 'mimo-v2' })).not.toHaveProperty('model');
    // Read again, as a reader of the file the hub wrote.
    expect(only({ model: undefined, modelHidden: true })).toMatchObject({ modelHidden: true });
    for (const fields of [{ model: 'claude-opus-5-6' }, { model: '' }, { model: undefined }, { model: undefined, modelHidden: 'yes' }]) expect(only(fields)).not.toHaveProperty('modelHidden');
  });

  it('takes a few hundred sessions at most', () => {
    expect(parseHubStatus(status(...Array.from({ length: 1000 }, () => session)))!.sessions).toHaveLength(256);
  });
});

// ADR 0020, section 3: a model name never carries an address, a path or an account number.
describe('the model names that are shown', () => {
  it.each([
    'opus', 'sonnet[1m]', 'haiku', 'fable', 'opusplan', 'default',
    'claude-opus-5-6', 'claude-opus-5-6[1m]', 'claude-sonnet-4-5-20250929', 'claude-3-5-haiku-latest',
    'anthropic.claude-sonnet-4-5-20250929-v1:0', 'us.anthropic.claude-opus-4-1-20250805-v1:0', 'claude-sonnet-4@20250514',
    'anthropic/claude-sonnet-4', 'anthropic/claude-sonnet-4.5', 'claude-sonnet-4.5', 'z-ai/glm-4.6', 'moonshotai/kimi-k2', 'MiniMax-M2', 'Qwen/Qwen3-Coder', 'gpt-5.5', 'openai/gpt-5.2-codex', 'o3', 'gemini-2.5-pro', 'qwen2.5-72b', 'glm-4.6', 'kimi-k2',
  ])('%s', (name) => expect(MODEL_NAME.test(name)).toBe(true));

  it.each([
    'https://gateway.internal:8443/v1',
    'gateway.corp.example',
    'gpt-proxy.corp.example',
    'claude-proxy.corp.example',
    'llama.internal:11434',
    'C:/Users/me/key',
    '/home/me/key',
    'home/me/key',
    'openai/home/me',
    'arn:aws:bedrock:us-east-1:123456789012:inference-profile/x',
    'arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-opus-4-1-20250805-v1:0',
    'claude-123456789012',
    'gpt-123456789012',
    `claude-${'a-'.repeat(60)}a`,
    'my-company-deployment',
    'gpt-10.0.0.1',
    'claude-proxy-10.0.0.1',
    'llama-192.168.1',
  ])('not %s', (name) => expect(MODEL_NAME.test(name)).toBe(false));
});
