import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';

// startTeam drives tmux directly; this file swaps it for a fake (vi.mock applies to the whole file).
const tmux = vi.hoisted(() => ({
  requireTmux: vi.fn(),
  hasSession: vi.fn(() => false),
  newDetachedSession: vi.fn(() => true),
  killSession: vi.fn(() => true),
}));
vi.mock('../../src/team/tmux.js', async (original) => ({ ...(await original<object>()), ...tmux }));

const { startTeam } = await import('../../src/team/launch.js');
const { teamFromPersonas } = await import('../../src/team/definition.js');

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

describe('startTeam', () => {
  const saved = { state: process.env.XDG_STATE_HOME, config: process.env.CLAUDE_CONFIG_DIR };
  let state: string;
  beforeEach(() => {
    state = mkdtempSync(join(tmpdir(), 'rein-state-'));
    process.env.XDG_STATE_HOME = state;
    // No Claude config there: the folder counts as trusted.
    process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), 'rein-claude-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    process.env.XDG_STATE_HOME = saved.state;
    process.env.CLAUDE_CONFIG_DIR = saved.config;
    vi.restoreAllMocks();
    tmux.newDetachedSession.mockReset().mockReturnValue(true);
    tmux.killSession.mockClear();
  });

  it('undoes the start when a member tmux session already exists', () => {
    // The second member's name was taken after createRun checked it.
    tmux.newDetachedSession.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(() => startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: '/repos/imgx' })).toThrow(
      /A tmux session named rein-imgx-team-01-reviewer-01 already exists, so team imgx-team-01 was not started/,
    );
    expect(tmux.killSession).toHaveBeenCalledExactlyOnceWith('rein-imgx-team-01-tester-01');
    // No record points at a session that is not the member's.
    expect(readdirSync(join(state, 'rein', 'teams'))).toEqual([]);
  });

  it('undoes the start and rethrows when tmux fails', () => {
    const failure = new Error('tmux: server exited unexpectedly');
    tmux.newDetachedSession.mockReturnValueOnce(true).mockImplementationOnce(() => {
      throw failure;
    });
    expect(() => startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: '/repos/imgx' })).toThrow(failure);
    expect(tmux.killSession).toHaveBeenCalledExactlyOnceWith('rein-imgx-team-01-tester-01');
    // Neither the record nor the lock taken to delete it is left behind.
    expect(readdirSync(join(state, 'rein', 'teams'))).toEqual([]);
  });
});
