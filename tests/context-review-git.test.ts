import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reviewSession, takeSnapshot, type ReviewIo } from '../src/context-review.js';
import { textsFor } from '../src/menu-texts.js';
import { contextTarget } from '../src/context-command.js';
import { tmpDir } from './fakes/tmp.js';

// The review says what `git status` shows outside the folders it reviews. git names an untracked folder whole, with a
// slash at its end, and that folder may hold a reviewed one.

describe('what else the session touched', () => {
  it('is not an untracked folder that holds only what was reviewed', async () => {
    const base = realpathSync(tmpDir('rein-review-git-'));
    const env = { XDG_CONFIG_HOME: join(base, 'config') };
    const repo = join(base, 'shop');
    mkdirSync(repo);
    execFileSync('git', ['-C', repo, 'init', '--quiet']);
    const target = contextTarget(repo, 'developer', 'repo', env);
    mkdirSync(join(target.path, '..'), { recursive: true });
    const snapshot = takeSnapshot(repo, [target], env);
    writeFileSync(target.path, 'mine\n');
    const said: string[] = [];
    const io: ReviewIo = { interactive: true, out: (line) => said.push(line), confirm: async () => true };
    await reviewSession(snapshot, io, textsFor('en').contextReview);
    expect(said.filter((line) => line.startsWith('  ??'))).toEqual([]);
  });
});
