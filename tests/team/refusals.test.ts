import { describe, expect, it } from 'vitest';
import { RefusedError, UsageError } from '../../src/args.js';
import { RunBusyError } from '../../src/team/registry.js';
import { WorktreeError } from '../../src/team/workspace.js';

/** The CLI adds the pointer to `rein help all` to a usage error, and leaves it off a RefusedError. */
describe('errors the user fixes without the help', () => {
  it.each([
    ['a busy team lock', new RunBusyError('Team x-team-01 is busy.')],
    ['a worktree that cannot be made', new WorktreeError('git worktree add failed.')],
  ])('%s is a refusal, so it exits 2 with no pointer to the help', (_name, err) => {
    expect(err).toBeInstanceOf(RefusedError);
    expect(err).toBeInstanceOf(UsageError);
  });
});
