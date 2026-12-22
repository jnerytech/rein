import { afterEach, describe, expect, it, vi } from 'vitest';
import { carryOutChoice, runTeam } from '../../src/team/index.js';

// What `rein team` starts inherits its environment: claude directly, or through a tmux server that rein starts. A GIT_DIR
// left there by a git hook or `git rebase -x` would point every member's git at one repository, whatever its worktree.

const CHOSEN = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY'];
const KEPT = { GIT_SSH_COMMAND: 'ssh -i key', GIT_EDITOR: 'vim', GIT_CONFIG_COUNT: '0', GIT_AUTHOR_NAME: 'me' };

const inherit = () => {
  for (const name of CHOSEN) vi.stubEnv(name, '/elsewhere/.git');
  for (const [name, value] of Object.entries(KEPT)) vi.stubEnv(name, value);
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([
  ['a rein team command', () => runTeam(['help'], new Map())],
  ['a choice of the team menu', () => carryOutChoice({ kind: 'back' } as Parameters<typeof carryOutChoice>[0], new Map(), 'en')],
])('%s', (_what, run) => {
  it('leaves nothing that chooses a repository to what it starts, and keeps what the user set for git', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    inherit();
    await run();
    expect(CHOSEN.filter((name) => name in process.env)).toEqual([]);
    for (const [name, value] of Object.entries(KEPT)) expect(process.env[name]).toBe(value);
  });
});
