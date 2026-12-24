import { describe, expect, it } from 'vitest';
import { AGENT_STATE_VERSION, type AgentState } from '../../src/shared/agent-state.js';
import { programRow, waitingWords, type ProgramRowInput } from '../../src/shared/program-row.js';

// ADR 0021, section 3: what is shown of a member on another program, from a state file it can write.

const NOW = 1_800_000_000_000;

const file = (more: Partial<AgentState> = {}): AgentState => ({
  version: AGENT_STATE_VERSION,
  run: 'shop-01',
  member: 'developer-01',
  at: NOW - 1000,
  state: 'busy',
  stateSince: NOW - 9000,
  supervisor: { pid: 4321 },
  model: 'openai/gpt-5.1',
  effort: 'high',
  sessionStartedAt: NOW - 60_000,
  contextTokens: 12_000,
  contextLimit: 128_000,
  outTokens: 900,
  costUsd: 0.5,
  turns: 2,
  tools: 3,
  lastTool: 'bash',
  lastToolAt: NOW - 5000,
  ...more,
});

const row = (more: Partial<ProgramRowInput> = {}) =>
  programRow({
    run: 'shop-01',
    member: { name: 'developer-01', program: { name: 'opencode', session: 's' } },
    file: file(),
    probe: 'running',
    startedAt: NOW - 100_000,
    now: NOW,
    isAlive: () => false,
    isStopped: () => false,
    ...more,
  });

describe('the row of a member on another program', () => {
  it('takes state and figures from a fresh file, the account from the provider of the model', () => {
    expect(row()).toEqual({
      state: 'busy',
      stateSince: NOW - 9000,
      account: 'opencode: openai',
      model: 'openai/gpt-5.1',
      effort: 'high',
      sessionStartedAt: NOW - 60_000,
      contextTokens: 12_000,
      contextLimit: 128_000,
      outTokens: 900,
      costUsd: 0.5,
      turns: 2,
      tools: 3,
      lastTool: 'bash',
      lastToolAt: NOW - 5000,
    });
  });

  it('is stuck while its supervisor or its server is stopped, and says nothing of what the file held', () => {
    const both = file({ state: 'waiting', waitingFor: 'rate-limit', retryAt: NOW + 40_000, server: { pid: 4322, port: 4096 } });
    for (const pid of [4321, 4322]) {
      const stuck = row({ file: both, isAlive: () => true, isStopped: (process) => process.pid === pid });
      expect(stuck).toMatchObject({ state: 'stuck', stuckPid: pid, contextTokens: 12_000 });
      for (const gone of ['stateSince', 'waitingFor', 'retryAt']) expect(stuck).not.toHaveProperty(gone);
    }
    // Removed, or a file too old to believe: not this member's process to speak of.
    expect(row({ member: { name: 'developer-01', removedAt: 'x' }, isStopped: () => true }).state).toBe('removed');
    expect(row({ file: file({ at: NOW - 3_600_000 }), startedAt: NOW - 7_200_000, isStopped: () => false }).state).toBe('exited');
  });

  it('says why it waits and when the provider is tried again, never idle', () => {
    expect(row({ file: file({ state: 'waiting', waitingFor: 'rate-limit', retryAt: NOW + 40_000 }) })).toMatchObject({ state: 'waiting', waitingFor: 'rate-limit', retryAt: NOW + 40_000 });
    expect(['person', 'rate-limit', 'provider', undefined].map((reason) => waitingWords(reason as never))).toEqual(['asks a person', 'rate limit', 'provider', 'waiting']);
  });

  it('makes up no figure the file does not give, and shows the model asked for until it says one', () => {
    const bare = file({ model: undefined, effort: undefined, contextTokens: undefined, contextLimit: 0, outTokens: undefined, costUsd: undefined, turns: undefined, tools: undefined, lastTool: undefined, lastToolAt: undefined, sessionStartedAt: undefined, stateSince: undefined });
    const member = (more: object) => ({ name: 'developer-01', program: { name: 'opencode', session: 's' }, ...more });
    expect(row({ file: bare, member: member({ model: 'openai/gpt-5.1', effort: 'high' }) })).toEqual({ state: 'busy', account: 'opencode: openai', model: 'openai/gpt-5.1', effort: 'high' });
    expect(row({ file: bare, member: member({ model: 'no model; here', effort: 'default' }) })).toEqual({ state: 'busy', account: 'opencode' });
    // The session says its model and no variant: the effort asked for is not what runs.
    expect(row({ file: file({ effort: undefined }), member: member({ effort: 'high' }) })).not.toHaveProperty('effort');
  });

  it('takes the model asked for in the form of another program, with the provider as the account', () => {
    const member = { name: 'developer-01', program: { name: 'opencode', session: 's' }, model: 'nvidia/nvidia/nemotron-3-ultra-550b-a55b' };
    expect(row({ file: undefined, member })).toMatchObject({ account: 'opencode: nvidia', model: 'nvidia/nvidia/nemotron-3-ultra-550b-a55b' });
  });

  it('takes a cost of zero with tokens used for no cost, which leaves the total without it', () => {
    expect(row({ file: file({ costUsd: 0 }) })).toMatchObject({ costLeftOut: true });
    expect(row({ file: file({ costUsd: 0 }) })).not.toHaveProperty('costUsd');
    expect(row({ file: file({ costUsd: undefined }) })).toMatchObject({ costLeftOut: true });
    const unused = row({ file: file({ costUsd: 0, outTokens: 0, contextTokens: 0 }) });
    expect(unused.costUsd).toBe(0);
    expect(unused).not.toHaveProperty('costLeftOut');
  });

  it('is exited once its file is stale and the process that wrote it is gone, and keeps what was spent', () => {
    const stale = file({ at: NOW - 20_000, state: 'waiting', waitingFor: 'person' });
    expect(row({ file: stale })).toMatchObject({ state: 'exited', costUsd: 0.5, turns: 2 });
    expect(row({ file: stale })).not.toHaveProperty('waitingFor');
    expect(row({ file: stale })).not.toHaveProperty('stateSince');
    expect(row({ file: stale, isAlive: () => true })).toMatchObject({ state: 'waiting' });
  });

  it('believes only a running process once the host is gone', () => {
    expect(row({ probe: 'absent' })).toMatchObject({ state: 'stopped' });
    expect(row({ probe: 'absent', isAlive: () => true })).toMatchObject({ state: 'busy' });
    expect(row({ probe: 'absent', file: undefined })).toEqual({ state: 'stopped', account: 'opencode' });
  });

  it('is starting without a file, also beside one an earlier life left, and exited when its host says so', () => {
    expect(row({ file: undefined }).state).toBe('starting');
    expect(row({ file: file({ at: NOW - 200_000 }) }).state).toBe('starting');
    expect(row({ file: undefined, probe: 'exited' }).state).toBe('exited');
  });

  it('reads no file of another run or member', () => {
    for (const other of [file({ run: 'shop-02' }), file({ member: 'qa-01' })]) expect(row({ file: other })).toEqual({ state: 'starting', account: 'opencode' });
  });

  it('is removed whatever its file says, and shows no other text of the record as the program', () => {
    expect(row({ member: { name: 'developer-01', program: { name: 'x\u001b[31m' }, removedAt: '2026-12-23T00:00:00Z' } })).toMatchObject({ state: 'removed', account: 'another program: openai', costUsd: 0.5 });
  });
});
