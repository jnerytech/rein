import { describe, expect, it } from 'vitest';
import { AGENT_STATE_FRESH_MS, AGENT_STATE_VERSION, agentStatePath, isAgentStateCurrent, parseAgentState, programModelProblem, type AgentState } from '../../src/shared/agent-state.js';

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
  sessionsRunning: 2,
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

  // The lead's process closes a member by this number, and a member can write the file.
  it.each([-1, 1.5, '2', 1e10, null])('takes no count of running sessions that is %o', (sessionsRunning) => {
    expect(read({ sessionsRunning })).not.toHaveProperty('sessionsRunning');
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

describe('the model of a member on another program', () => {
  it.each([
    'fake/m1',
    'openai/gpt-5.5',
    'anthropic/claude-sonnet-4-5-20250929',
    'google/gemini-2.5-pro-preview-05-06',
    'google-vertex/gemini-2.5-flash',
    'google-vertex-anthropic/claude-sonnet-4-5@20250929',
    'amazon-bedrock/anthropic.claude-sonnet-4-5-20250929-v1:0',
    'amazon-bedrock/us.meta.llama3-3-70b-instruct-v1:0',
    'cloudflare-workers-ai/@cf/meta/llama-3.1-8b-instruct',
    'openrouter/meta-llama/llama-3.3-70b-instruct:free',
    'nvidia/nvidia/nemotron-3-ultra-550b-a55b',
    'groq/openai/gpt-oss-120b',
    'llama.cpp/qwen3',
    'llama.cpp/Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf',
    'ollama/llama3.1:8b',
    'ollama/hf.co/bartowski/Llama-3.2-1B-Instruct-GGUF:Q4_K_M',
    'lmstudio/qwen/qwen3-30b-a3b',
  ])('takes and shows %s', (model) => {
    expect(programModelProblem(model)).toBeUndefined();
    expect(read({ model })).toHaveProperty('model', model);
  });

  it.each([
    ['m1', 'names no provider'],
    ['-provider/m1', 'starts with a dash'],
    ['openai/--flag', 'starts with a dash'],
    ['openai/gpt 5', 'space or a control character'],
    ['openai/gpt\u001b[2J', 'space or a control character'],
    ['openai/gpt\u202e', 'space or a control character'],
    ['openai/../../etc/passwd', '"." or ".."'],
    ['openai//m1', 'empty'],
    ['/etc/passwd', 'empty'],
    ['*/m1', 'a character rein does not take'],
    ['openai/a;rm', 'a character rein does not take'],
    [`openai/${'m'.repeat(200)}`, 'longer than 200'],
  ])('refuses %j, saying why', (model, why) => {
    expect(programModelProblem(model)).toContain(why);
    expect(read({ model })).not.toHaveProperty('model');
  });

  it('takes a name with an account number and does not show it', () => {
    const model = 'amazon-bedrock/arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-5';
    expect(programModelProblem(model)).toBeUndefined();
    expect(read({ model })).not.toHaveProperty('model');
  });
});
