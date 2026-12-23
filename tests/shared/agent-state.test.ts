import { describe, expect, it } from 'vitest';
import { AGENT_STATE_FRESH_MS, AGENT_STATE_VERSION, agentStatePath, isAgentStateCurrent, parseAgentState, type AgentState } from '../../src/shared/agent-state.js';

const full: AgentState = {
  version: AGENT_STATE_VERSION,
  run: 'rein-team-01',
  member: 'reviewer-01',
  at: 1_800_000_000_000,
  state: 'busy',
  supervisor: { pid: 4321, start: '998877' },
  server: { pid: 4330, start: '998899', port: 40123 },
  stateSince: 1_799_999_990_000,
  model: 'nvidia/nvidia/nemotron-3-ultra-550b-a55b',
  effort: 'high',
  sessionStartedAt: 1_799_999_000_000,
  contextTokens: 1200,
  contextLimit: 1_000_000,
  outTokens: 90,
  costUsd: 0.25,
  turns: 3,
  tools: 7,
  lastTool: 'shell',
  lastToolAt: 1_799_999_995_000,
};

/** What is left of `full` after `change`. */
const read = (change: Record<string, unknown>) => parseAgentState({ ...full, ...change });

describe('parseAgentState', () => {
  it('reads every field of a file the supervisor writes', () => {
    expect(parseAgentState(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it('keeps a field it does not know out', () => {
    expect(read({ extra: 'x' })).toEqual(full);
  });

  it.each([
    ['not an object', []],
    ['another version', { ...full, version: AGENT_STATE_VERSION + 1 }],
    ['a run that is a path', { ...full, run: '../x' }],
    ['a member with a space', { ...full, member: 'a b' }],
    ['no time', { ...full, at: 'now' }],
    ['a state it does not have', { ...full, state: 'running' }],
    ['no process', { ...full, supervisor: undefined }],
    ['a pid that means a group', { ...full, supervisor: { pid: 0 } }],
    ['the pid of the system', { ...full, supervisor: { pid: 1 } }],
    ['a negative pid', { ...full, supervisor: { pid: -5 } }],
  ])('reads nothing from a file with %s', (_name, input) => {
    expect(parseAgentState(input)).toBeUndefined();
  });

  it.each(['stateSince', 'sessionStartedAt', 'contextTokens', 'contextLimit', 'outTokens', 'costUsd', 'turns', 'tools', 'lastToolAt'] as const)(
    'leaves out %s when it is missing, out of range or of another type, and keeps a zero',
    (field) => {
      for (const value of [undefined, -1, 1e30, Number.NaN, '3', null, {}]) expect(read({ [field]: value })).not.toHaveProperty(field);
      expect(read({ [field]: 0 })).toHaveProperty(field, 0);
    },
  );

  it('leaves out a name outside its pattern', () => {
    expect(read({ model: 'a b' })).not.toHaveProperty('model');
    // A model of another program, but nothing that could be an address, a path or an account number.
    for (const model of ['fake/m1', 'openai/gpt-5.5', 'openrouter/meta-llama/llama-3.3-70b-instruct:free', 'ollama/llama3.1:8b']) expect(read({ model })).toHaveProperty('model', model);
    for (const model of ['m1', 'host.invalid/m1', 'local/10.0.0.1', '/etc/passwd', 'a/../b', 'aws/arn:123456789012', 'a/b/c/d/e']) expect(read({ model })).not.toHaveProperty('model');
    expect(read({ effort: 'HIGH' })).not.toHaveProperty('effort');
    expect(read({ lastTool: 'rm -rf\n' })).not.toHaveProperty('lastTool');
  });

  it('says why it waits, and when the provider is tried again, only while it waits', () => {
    const limited = { state: 'waiting', waitingFor: 'rate-limit', retryAt: full.at + 40_000 };
    expect(read(limited)).toMatchObject(limited);
    expect(read({ ...limited, waitingFor: 'person' })).not.toHaveProperty('retryAt');
    expect(read({ ...limited, waitingFor: 'lunch' })).not.toHaveProperty('waitingFor');
    expect(read({ ...limited, retryAt: -1 })).not.toHaveProperty('retryAt');
    const busy = read({ ...limited, state: 'busy' });
    expect(busy).not.toHaveProperty('waitingFor');
    expect(busy).not.toHaveProperty('retryAt');
  });

  it('leaves out a server with no usable pid or port, and a start time that is not one', () => {
    for (const server of [{ pid: 4330 }, { pid: 4330, port: 0 }, { pid: 4330, port: 70_000 }, { pid: 1, port: 80 }, 'x']) {
      expect(read({ server })).not.toHaveProperty('server');
    }
    expect(read({ supervisor: { pid: 9, start: '$(x)' } })?.supervisor).toEqual({ pid: 9 });
  });
});

describe('isAgentStateCurrent', () => {
  const dead = () => false;

  it('believes a fresh file without asking about its process', () => {
    expect(isAgentStateCurrent(full, full.at + AGENT_STATE_FRESH_MS - 1, dead)).toBe(true);
  });

  it('believes an old file only while its process is alive', () => {
    const later = full.at + AGENT_STATE_FRESH_MS;
    expect(isAgentStateCurrent(full, later, dead)).toBe(false);
    expect(isAgentStateCurrent(full, later, (p) => p.pid === 4321 && p.start === '998877')).toBe(true);
  });

  it('does not take a time far ahead as fresh', () => {
    expect(isAgentStateCurrent({ ...full, at: full.at + 3_600_000 }, full.at, dead)).toBe(false);
  });
});

it('keeps the state file in the run folder', () => {
  expect(agentStatePath('/s', 'r', 'm')).toBe('/s/r/agents/m.json');
});
