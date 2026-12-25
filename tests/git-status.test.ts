/** `git status` without the programs a repository names (ADR 0015, section 4): the user's own settings stay. */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { quietStatus } from '../src/git-status.js';
import { tmpDir } from './fakes/tmp.js';

afterEach(() => vi.unstubAllEnvs());

describe('quietStatus', () => {
  it('adds its settings after the ones the environment already has', () => {
    const repo = tmpDir('rein-quiet-status-');
    execFileSync('git', ['-C', repo, 'init', '--quiet']);
    execFileSync('git', ['-C', repo, 'config', 'filter.x.clean', 'cat']);
    const excluded = join(repo, '.git', 'mine');
    writeFileSync(excluded, 'secret.txt\n');
    writeFileSync(join(repo, 'secret.txt'), 'x\n');
    writeFileSync(join(repo, 'new.txt'), 'x\n');
    vi.stubEnv('GIT_CONFIG_COUNT', '1');
    vi.stubEnv('GIT_CONFIG_KEY_0', 'core.excludesFile');
    vi.stubEnv('GIT_CONFIG_VALUE_0', excluded);
    expect(quietStatus(repo, ['--porcelain']).out).toBe('?? new.txt\n');
  });
});
