import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitBranch, namePrompt, parseNames, suggestNamesWithClaude } from '../../src/team/names.js';
import { tmpDir } from '../fakes/tmp.js';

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
    const base = realpathSync(tmpDir('rein-branch-'));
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

describe('the Claude that suggests names', () => {
  /** A `claude` that records the folder it ran in and its arguments, one per line, and answers with names. */
  function fakeClaude(): { bin: string; record: string } {
    const dir = tmpDir('rein-fake-claude-');
    const record = join(dir, 'record');
    const bin = join(dir, 'claude');
    writeFileSync(bin, `#!/bin/sh\npwd -P > '${record}'\nfor a in "$@"; do printf '%s\\n' "$a" >> '${record}'; done\nprintf 'delta-crew\\nlens-pilot\\n'\n`);
    chmodSync(bin, 0o755);
    return { bin, record };
  }
  const ctx = { cwd: '/repos/imgx', members: [{ persona: 'developer', description: '' }] };

  it('reads only the user settings, and stops at the prompt', async () => {
    const { bin, record } = fakeClaude();
    expect(await suggestNamesWithClaude(bin, ctx)).toEqual(['delta-crew', 'lens-pilot']);
    const [, ...args] = readFileSync(record, 'utf8').trim().split('\n');
    // Project settings (hooks, another API address) in a folder the user did not choose never load.
    expect(args.slice(args.indexOf('--setting-sources'), args.indexOf('--setting-sources') + 2)).toEqual(['--setting-sources', 'user']);
    expect(args.indexOf('--setting-sources')).toBeLessThan(args.indexOf('--'));
  });

  it('runs in a folder of its own, not in the shared temp folder, and removes it', async () => {
    const { bin, record } = fakeClaude();
    await suggestNamesWithClaude(bin, ctx);
    const ranIn = readFileSync(record, 'utf8').split('\n')[0]!;
    // A `.claude/` planted in the temp folder is not in its folder or above it up to there.
    expect(dirname(ranIn)).toBe(realpathSync(tmpdir()));
    expect(ranIn).toContain('rein-names-');
    expect(existsSync(ranIn)).toBe(false);
  });
});
