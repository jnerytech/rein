import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitBranch, namePrompt, parseNames } from '../../src/team/names.js';

describe('team names from Claude', () => {
  it('describes the project and members in the prompt', () => {
    const prompt = namePrompt(
      { cwd: '/repos/imgx', members: [{ persona: 'architect', description: 'designs before coding' }, { persona: 'tester', description: '' }] },
      'feat/login',
    );
    expect(prompt).toContain('"imgx" (git branch feat/login)');
    expect(prompt).toContain('Members: architect (designs before coding); tester.');
  });

  it('keeps only usable names from the answer', () => {
    const answer = '1. Delta-Crew\n- `lens-pilot`\n\nHere are some names:\nstop\nway-too-long-name-for-a-team\ntrace-forge.\ndelta-crew\nreview-relay\nextra';
    expect(parseNames(answer)).toEqual(['delta-crew', 'lens-pilot', 'trace-forge', 'review-relay']);
  });

  it('names the branch of the folder, not of the repository GIT_DIR points at', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-branch-')));
    const [mine, other] = [join(base, 'mine'), join(base, 'other')];
    for (const [repo, branch] of [[mine, 'mine-branch'], [other, 'other-branch']] as const) {
      execFileSync('git', ['init', '-q', '-b', branch, repo]);
      execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first']);
    }
    const saved = process.env.GIT_DIR;
    process.env.GIT_DIR = join(other, '.git');
    try {
      expect(gitBranch(mine)).toBe('mine-branch');
    } finally {
      if (saved === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved;
    }
  });
});
