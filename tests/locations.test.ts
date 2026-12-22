import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkoutRoot, contextRoot, findProjectRoot, git, home, projectReinDir, realRoot, reinConfigDir, reinStateDir, repositoryRoot, runGit } from '../src/locations.js';
import { projectRoots } from '../src/team/lead-settings.js';
import { GIT_ENV, sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';
import { stubHome } from './fakes/machine.js';

afterEach(() => vi.unstubAllEnvs());

describe('rein folders in the configuration and the state', () => {
  it('follow XDG_CONFIG_HOME and XDG_STATE_HOME when they are set', () => {
    stubHome('/home/other');
    expect(reinConfigDir({ XDG_CONFIG_HOME: '/x/config' })).toBe(join('/x/config/rein'));
    expect(reinStateDir({ XDG_STATE_HOME: '/x/state' })).toBe(join('/x/state/rein'));
  });

  it('sit under the home folder when they are not, or are empty', () => {
    stubHome('/home/u');
    expect(home()).toBe('/home/u');
    expect(reinConfigDir({})).toBe(join('/home/u/.config/rein'));
    expect(reinStateDir({})).toBe(join('/home/u/.local/state/rein'));
    expect(reinConfigDir({ XDG_CONFIG_HOME: '' })).toBe(join('/home/u/.config/rein'));
    expect(reinStateDir({ XDG_STATE_HOME: '' })).toBe(join('/home/u/.local/state/rein'));
  });

  it('take the home from the process, not from a HOME in the env they are given', () => {
    stubHome('/home/u');
    expect(reinConfigDir({ HOME: '/home/elsewhere' })).toBe(join('/home/u/.config/rein'));
    expect(reinStateDir({ HOME: '/home/elsewhere' })).toBe(join('/home/u/.local/state/rein'));
  });

  it('read process.env when called without one', () => {
    vi.stubEnv('XDG_CONFIG_HOME', '/c');
    vi.stubEnv('XDG_STATE_HOME', '/s');
    expect(reinConfigDir()).toBe(join('/c/rein'));
    expect(reinStateDir()).toBe(join('/s/rein'));
  });
});

describe('git about the repository', () => {
  /** A repository with one commit, and a second one that an inherited variable could point at. */
  function repos() {
    const base = realpathSync(tmpDir('rein-locations-'));
    const make = (name: string) => {
      const dir = join(base, name);
      mkdirSync(dir);
      sh(dir, 'init', '-q', '-b', 'main');
      write(join(dir, 'a.txt'), 'a');
      sh(dir, 'add', 'a.txt');
      sh(dir, 'commit', '-q', '-m', 'a');
      return dir;
    };
    return { base, mine: make('mine'), other: make('other') };
  }

  it('gives each root as this system writes paths, not as git prints it', () => {
    const { mine } = repos();
    const pkg = join(mine, 'pkg');
    mkdirSync(pkg);
    expect(checkoutRoot(pkg)).toBe(mine);
    expect(projectRoots(pkg)).toEqual([mine]);
  });

  it('ignores a GIT_DIR and a GIT_WORK_TREE it inherits', () => {
    const { mine, other } = repos();
    vi.stubEnv('GIT_DIR', join(other, '.git'));
    vi.stubEnv('GIT_WORK_TREE', other);
    expect(resolve(git(mine, 'rev-parse', '--show-toplevel'))).toBe(mine);
    expect(resolve(runGit(mine, ['rev-parse', '--show-toplevel'], { env: { ...GIT_ENV, GIT_DIR: join(other, '.git') } }).out.trim())).toBe(mine);
    expect(checkoutRoot(mine)).toBe(mine);
  });

  it('ignores a GIT_INDEX_FILE it inherits, so a hook cannot make it write another index', () => {
    const { base, mine } = repos();
    const index = join(base, 'foreign-index');
    write(join(mine, 'b.txt'), 'b');
    const result = runGit(mine, ['add', 'b.txt'], { env: { ...GIT_ENV, GIT_INDEX_FILE: index } });
    expect(result.ok).toBe(true);
    expect(existsSync(index)).toBe(false);
    expect(sh(mine, 'diff', '--cached', '--name-only')).toBe('b.txt');
  });

  it('answers with a result for runGit, and with nothing for git, when the command fails', () => {
    const { base } = repos();
    const plain = join(base, 'plain');
    mkdirSync(plain);
    const run = runGit(plain, ['rev-parse', '--git-dir'], { env: { ...GIT_ENV, GIT_CEILING_DIRECTORIES: base } });
    expect(run.ok).toBe(false);
    expect(run.err).not.toBe('');
    vi.stubEnv('GIT_CEILING_DIRECTORIES', base);
    expect(git(plain, 'rev-parse', '--git-dir')).toBe('');
    expect(repositoryRoot(plain)).toBeUndefined();
  });

  it('gives a linked worktree the same repository root as the main checkout', () => {
    const { base, mine } = repos();
    const linked = join(base, 'linked');
    sh(mine, 'worktree', 'add', '-q', '-b', 'topic', linked);
    expect(repositoryRoot(linked)).toBe(mine);
    expect(contextRoot(linked)).toBe(mine);
    expect(checkoutRoot(linked)).toBe(linked);
  });
});

describe('the project root of a folder', () => {
  it('is the nearest folder with .rein, else the nearest with .git, else the folder', () => {
    const base = realpathSync(tmpDir('rein-roots-'));
    const deep = join(base, 'repo', 'pkg', 'src');
    mkdirSync(deep, { recursive: true });
    expect(findProjectRoot(deep)).toBe(deep);
    mkdirSync(join(base, 'repo', '.git'));
    expect(findProjectRoot(deep)).toBe(join(base, 'repo'));
    mkdirSync(join(base, 'repo', 'pkg', '.rein'));
    expect(findProjectRoot(deep)).toBe(join(base, 'repo', 'pkg'));
  });

  it('reads the .rein folder of a linked worktree from the main checkout when the worktree has none', () => {
    const base = realpathSync(tmpDir('rein-roots-'));
    const main = join(base, 'main');
    mkdirSync(main);
    sh(main, 'init', '-q', '-b', 'main');
    write(join(main, 'a.txt'), 'a');
    sh(main, 'add', 'a.txt');
    sh(main, 'commit', '-q', '-m', 'a');
    mkdirSync(join(main, '.rein'));
    const linked = join(base, 'linked');
    sh(main, 'worktree', 'add', '-q', '-b', 'topic', linked);
    expect(projectReinDir(linked)).toBe(join(main, '.rein'));
    mkdirSync(join(linked, '.rein'));
    expect(projectReinDir(linked)).toBe(join(linked, '.rein'));
  });

  it('realRoot resolves links, and keeps the path of a folder that is gone', () => {
    const base = realpathSync(tmpDir('rein-roots-'));
    expect(realRoot(base)).toBe(base);
    expect(realRoot(join(base, 'gone'))).toBe(join(base, 'gone'));
  });
});
