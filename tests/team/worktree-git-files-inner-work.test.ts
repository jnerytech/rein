import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { removeCommand } from '../../src/team/commands.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { describeEntry, sweepRun } from '../../src/team/sweep.js';
import { COMMANDS, fixture, inner, MEMBER, quietConsole, theRun, tried } from '../fakes/git-files.js';
import { sh, write } from '../fakes/repo.js';

// ADR 0005, section 9.5: rein runs git in a member's worktree only when it is the one rein made, with
// the commands that git's settings can name switched off, and it does not look into a repository inside it.

quietConsole();

describe('a repository inside a worktree', () => {
  it.each(COMMANDS.filter(([name]) => !name.includes('discard')))('counts as work: %s keeps the worktree', (_name, run) => {
    const f = fixture();
    inner(f);
    tried(() => run(f));
    expect(existsSync(join(f.wt, 'inner', 'f'))).toBe(true);
  });

  it('says how to clean it by hand, and neither way touches the submodules of your checkout', () => {
    const f = fixture((repo) => {
      const source = join(repo, '..', 'source');
      sh(repo, 'init', '-q', '-b', 'main', source);
      write(join(source, 's'), 's');
      sh(source, 'add', 's');
      sh(source, 'commit', '-q', '-m', 's');
      sh(repo, 'submodule', 'add', '-q', source, 'sub');
    });
    const line = (): string => describeEntry(sweepRun(f.run, f.ports)[0]!, 'main', MENU_TEXTS.en.sweep);
    sh(f.repo, 'config', 'submodule.sub.update', 'rebase');
    sh(f.wt, 'submodule', 'update', '--init', '-q');
    const yours = sh(f.repo, 'config', '--local', '--get-regexp', '^submodule');
    expect(line()).toMatch(/kept in progress .*ask developer-01 to commit and push .*empty the submodule's folder.*deletes what was not pushed/);

    const folder = join(f.wt, 'sub');
    for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true, force: true });
    write(join(f.repo, 'b.txt'), 'b');
    sh(f.repo, 'add', 'b.txt');
    sh(f.repo, 'commit', '-q', '-m', 'b');
    expect(line()).toBe('developer-01: reset to main (merged); its worktree stays');

    removeCommand(theRun(f), MEMBER, false, f.ports);
    expect(existsSync(f.wt)).toBe(true);
    expect(f.warnings.join('\n')).toMatch(/git folder one left behind.*commit and push .*rein team remove developer-01 --discard \(or rein team prune --discard\)/);
    removeCommand(theRun(f), MEMBER, true, f.ports);
    expect(existsSync(f.wt)).toBe(false);
    expect(sh(f.repo, 'config', '--local', '--get-regexp', '^submodule')).toBe(yours);

    // `git submodule update` still moves the submodule in your checkout.
    const source = join(f.repo, '..', 'source');
    write(join(source, 't'), 't');
    sh(source, 'add', 't');
    sh(source, 'commit', '-q', '-m', 't');
    const next = sh(source, 'rev-parse', 'HEAD');
    sh(f.repo, 'update-index', '--cacheinfo', `160000,${next},sub`);
    sh(join(f.repo, 'sub'), 'fetch', '-q');
    sh(f.repo, 'submodule', 'update', '-q');
    expect(sh(join(f.repo, 'sub'), 'rev-parse', 'HEAD')).toBe(next);
  });

  it('is named by the sweep, and goes with --discard', () => {
    const f = fixture();
    inner(f);
    expect(sweepRun(f.run, f.ports)[0]).toMatchObject({ outcome: 'kept', work: '1 submodule checked out (inner)' });
    removeCommand(theRun(f), MEMBER, true, f.ports);
    expect(existsSync(f.wt)).toBe(false);
  });
});
