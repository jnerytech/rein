import { existsSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { removeCommand } from '../../src/team/commands.js';
import { addMember } from '../../src/team/launch.js';
import { sweepRun } from '../../src/team/sweep.js';
import { inWorktree } from '../../src/team/worktree.js';
import { catalog, COMMANDS, fixture, type Fixture, MEMBER, NOW, otherCommonDir, otherGitDir, quietConsole, rewrite, theRun, tried } from '../fakes/git-files.js';
import { FILE_LINKS } from '../fakes/machine.js';
import { sh, write } from '../fakes/repo.js';

// ADR 0005, section 9.5: rein runs git in a member's worktree only when it is the one rein made, with
// the commands that git's settings can name switched off, and it does not look into a repository inside it.

quietConsole();

describe('git in a worktree that is no longer the one rein made', () => {
  const changes: [string, (f: Fixture) => void][] = [
    ['its .git names another folder', otherGitDir],
    ["git's folder for it names another repository", otherCommonDir],
  ];
  for (const [what, change] of changes) {
    it.each(COMMANDS)(`does not run when ${what}: %s keeps the worktree`, (_name, run) => {
      const f = fixture();
      change(f);
      tried(() => run(f));
      expect(existsSync(f.marker)).toBe(false);
      expect(existsSync(join(f.wt, 'a.txt'))).toBe(true);
    });
  }

  it('says so, and lets the sweep and the starts go on once the folder is moved away', () => {
    const f = fixture();
    otherGitDir(f);
    const [entry] = sweepRun(f.run, f.ports);
    expect(entry).toMatchObject({ outcome: 'kept', refused: true, note: expect.stringContaining('git worktree repair') });
    sh(f.repo, 'worktree', 'repair', f.wt);
    expect(sweepRun(f.run, f.ports)[0]).toMatchObject({ outcome: 'kept', work: '1 changed file' });
  });
});

describe('the worktrees rein made are the ones it works in', () => {
  const removed = (f: Fixture): void => {
    removeCommand(theRun(f), MEMBER, false, f.ports);
    expect(existsSync(f.wt)).toBe(false);
  };

  it('cleans a worktree as git made it', () => {
    removed(fixture());
  });

  it('accepts relative paths between the worktree and its repository', () => {
    const f = fixture();
    rewrite(join(f.wt, '.git'), `gitdir: ${relative(f.wt, f.admin)}\n`);
    writeFileSync(join(f.admin, 'gitdir'), `${relative(f.admin, join(f.wt, '.git'))}\n`);
    expect(inWorktree(f.ports.git, { repo: f.repo, path: f.wt }, ['rev-parse', '--show-toplevel']).ok).toBe(true);
  });

  it('accepts a folder git numbered because the name was taken', () => {
    const f = fixture((repo) => write(join(repo, 'keep'), ''));
    removeCommand(theRun(f), MEMBER, false, f.ports);
    const mine = join(f.base, 'mine', MEMBER);
    sh(f.repo, 'worktree', 'add', '-q', '-b', 'mine', mine);
    addMember(theRun(f), MEMBER, {}, catalog, NOW, f.ports);
    expect(readFileSync(join(f.wt, '.git'), 'utf8').trim()).toMatch(/developer-011$/);
    expect(sweepRun(f.run, f.ports)[0]).toMatchObject({ outcome: 'unchanged' });
  });

  it.skipIf(!FILE_LINKS)("accepts a repository whose .git is a link to a folder somewhere else", () => {
    const f = fixture((repo) => {
      renameSync(join(repo, '.git'), join(repo, '..', 'shop-git'));
      symlinkSync(join(repo, '..', 'shop-git'), join(repo, '.git'), 'dir');
    });
    removed(f);
  });

  it('cleans a worktree with a sparse checkout, whose settings are in its own file', () => {
    const f = fixture((repo) => write(join(repo, 'd', 'e'), 'e'));
    sh(f.wt, 'sparse-checkout', 'set', '--cone', '--sparse-index', 'd');
    expect(existsSync(join(f.admin, 'config.worktree'))).toBe(true);
    removed(f);
  });
});
