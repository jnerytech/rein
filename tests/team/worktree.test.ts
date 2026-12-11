import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { create, realGit, remove, reset, state, type Git, type WorktreeSpec } from '../../src/team/worktree.js';

// Real git, in temporary repositories (ADR 0005, step 2). No user configuration reaches it.
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'rein',
  GIT_AUTHOR_EMAIL: 'rein@example.com',
  GIT_COMMITTER_NAME: 'rein',
  GIT_COMMITTER_EMAIL: 'rein@example.com',
  // A submodule is a local path here.
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'protocol.file.allow',
  GIT_CONFIG_VALUE_0: 'always',
};
const git = realGit(ENV);

/** `git <args>` in `cwd`, its output trimmed; a failure fails the test. */
function sh(cwd: string, ...args: string[]): string {
  const result = git(cwd, args);
  if (!result.ok) throw new Error(`git ${args.join(' ')} in ${cwd}: ${result.err}`);
  return result.out.trim();
}

/** Writes `file` in `cwd` and commits it on the checked-out branch. */
function commit(cwd: string, file: string, text: string): string {
  mkdirSync(join(cwd, file, '..'), { recursive: true });
  writeFileSync(join(cwd, file), text);
  sh(cwd, 'add', file);
  sh(cwd, 'commit', '-q', '-m', `${file}: ${text}`);
  return sh(cwd, 'rev-parse', 'HEAD');
}

const versionMatch = /(\d+)\.(\d+)/.exec(sh('.', '--version'));
const GIT_HAS_MERGE_TREE = Number(versionMatch?.[1]) > 2 || (Number(versionMatch?.[1]) === 2 && Number(versionMatch?.[2]) >= 38);

interface Fixture {
  root: string;
  repo: string;
  spec: WorktreeSpec;
}

/** A repository on `main` with `a.txt`, and the spec of one member's worktree, not created yet. */
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(): Fixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'rein-worktree-')));
  roots.push(root);
  const repo = join(root, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  commit(repo, 'a.txt', 'a');
  return { root, repo, spec: { repo, path: join(root, 'worktrees', 'run', 'dev'), branch: 'rein/run/dev', base: 'main' } };
}

/** A fixture with the member's worktree created. */
function made(): Fixture & { wt: string } {
  const f = fixture();
  create(git, f.spec, { lockReason: 'rein team run' });
  return { ...f, wt: f.spec.path };
}

/** The member commits `b.txt`, and the base takes it by `how`, then moves on with `c.txt`. */
function integrate(f: Fixture & { wt: string }, how: 'merge' | 'squash' | 'cherry-pick'): void {
  commit(f.wt, 'b.txt', 'b');
  if (how === 'merge') sh(f.repo, 'merge', '-q', '--no-ff', '-m', 'merge dev', f.spec.branch);
  if (how === 'squash') {
    sh(f.repo, 'merge', '-q', '--squash', f.spec.branch);
    sh(f.repo, 'commit', '-q', '-m', 'squash dev');
  }
  if (how === 'cherry-pick') {
    // The base moved first, so the copy of the commit has another parent and another hash.
    commit(f.repo, 'x.txt', 'x');
    sh(f.repo, 'cherry-pick', f.spec.branch);
  }
  commit(f.repo, 'c.txt', 'c');
}

const worktrees = (repo: string) => sh(repo, 'worktree', 'list', '--porcelain');
const branches = (repo: string) => sh(repo, 'branch', '--format=%(refname:short)').split('\n');
const status = (cwd: string) => sh(cwd, 'status', '--porcelain', '--ignore-submodules=none');

/** `git` that runs `before` the first time it is asked for a command that starts with `first`. */
function interrupted(first: string, before: () => void): Git {
  let done = false;
  return (cwd, args, input) => {
    if (!done && args[0] === first) {
      done = true;
      before();
    }
    return git(cwd, args, input);
  };
}

describe('create', () => {
  it('adds a locked worktree on a new branch off the base', () => {
    const f = fixture();
    const created = create(git, f.spec, { lockReason: 'rein team run' });
    expect(created).toEqual({ cwd: f.spec.path, copied: [] });
    expect(sh(f.spec.path, 'branch', '--show-current')).toBe('rein/run/dev');
    expect(sh(f.spec.path, 'rev-parse', 'HEAD')).toBe(sh(f.repo, 'rev-parse', 'main'));
    expect(readFileSync(join(f.spec.path, 'a.txt'), 'utf8')).toBe('a');
    expect(worktrees(f.repo)).toContain('locked rein team run');
  });

  it('gives the same subfolder of the worktree to a run started in a subfolder', () => {
    const f = fixture();
    commit(f.repo, 'pkg/app/index.js', '1');
    const created = create(git, f.spec, { lockReason: 'rein team run', cwd: join(f.repo, 'pkg', 'app') });
    expect(created.cwd).toBe(join(f.spec.path, 'pkg', 'app'));
    expect(existsSync(join(created.cwd, 'index.js'))).toBe(true);
  });

  it('refuses a folder that the base does not have, or that is outside the repository, before it adds anything', () => {
    const f = fixture();
    mkdirSync(join(f.repo, 'build'));
    writeFileSync(join(f.repo, 'build', 'out.js'), '1');
    expect(() => create(git, f.spec, { lockReason: 'rein team run', cwd: join(f.repo, 'build') })).toThrow(/build is not in main/);
    expect(() => create(git, f.spec, { lockReason: 'rein team run', cwd: f.root })).toThrow(/is not inside/);
    expect(existsSync(f.spec.path)).toBe(false);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
  });

  it('copies the ignored files that .worktreeinclude lists, with their modes, and nothing else', () => {
    const f = fixture();
    commit(f.repo, '.gitignore', '.env\nsecrets/\nnode_modules/\n');
    commit(f.repo, '.worktreeinclude', '.env\nsecrets/\nnotes.txt\ntracked.txt\n');
    commit(f.repo, 'tracked.txt', 'tracked');
    // The copy has the source's mode.
    writeFileSync(join(f.repo, '.env'), 'TOKEN=1', { mode: 0o600 });
    mkdirSync(join(f.repo, 'secrets', 'deep'), { recursive: true });
    writeFileSync(join(f.repo, 'secrets', 'deep', 'key'), 'k');
    writeFileSync(join(f.repo, 'notes.txt'), 'listed, but not ignored');
    mkdirSync(join(f.repo, 'node_modules', 'dep'), { recursive: true });
    writeFileSync(join(f.repo, 'node_modules', 'dep', 'index.js'), 'ignored, not listed');

    const created = create(git, f.spec, { lockReason: 'rein team run' });
    expect(created.copied.sort()).toEqual(['.env', 'secrets/deep/key']);
    expect(readFileSync(join(f.spec.path, '.env'), 'utf8')).toBe('TOKEN=1');
    expect(statSync(join(f.spec.path, '.env')).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(f.spec.path, 'secrets', 'deep', 'key'), 'utf8')).toBe('k');
    expect(existsSync(join(f.spec.path, 'notes.txt'))).toBe(false);
    expect(existsSync(join(f.spec.path, 'node_modules'))).toBe(false);
    // What was copied is ignored, so the worktree starts clean.
    expect(status(f.spec.path)).toBe('');
  });

  it('copies nothing without a .worktreeinclude', () => {
    const f = fixture();
    commit(f.repo, '.gitignore', '.env\n');
    writeFileSync(join(f.repo, '.env'), 'TOKEN=1');
    expect(create(git, f.spec, { lockReason: 'rein team run' }).copied).toEqual([]);
    expect(existsSync(join(f.spec.path, '.env'))).toBe(false);
  });

  it('refuses a branch or a folder that exists, and changes nothing', () => {
    const f = fixture();
    sh(f.repo, 'branch', f.spec.branch);
    expect(() => create(git, f.spec, { lockReason: 'rein team run' })).toThrow(/rein\/run\/dev/);
    expect(existsSync(f.spec.path)).toBe(false);

    const g = made();
    expect(() => create(git, { ...g.spec, branch: 'rein/run/other' }, { lockReason: 'rein team run' })).toThrow(/already exists/);
    expect(branches(g.repo)).not.toContain('rein/run/other');
  });
});

describe('state', () => {
  it('finds a new worktree merged and clean', () => {
    const f = made();
    expect(state(git, f.spec)).toMatchObject({ kind: 'merged', ancestor: true, ahead: 0, changes: [], folderMissing: false });
  });

  it('finds commits that the base lacks', () => {
    const f = made();
    const tip = commit(f.wt, 'b.txt', 'b');
    expect(state(git, f.spec)).toMatchObject({ kind: 'commits', tip, ahead: 1, ancestor: false });
  });

  it('finds uncommitted changes: a tracked file, an untracked file, a staged one', () => {
    const f = made();
    writeFileSync(join(f.wt, 'a.txt'), 'edited');
    expect(state(git, f.spec)).toMatchObject({ kind: 'changes', changes: [' M a.txt'] });
    sh(f.wt, 'checkout', '-q', 'a.txt');
    writeFileSync(join(f.wt, 'new.txt'), 'new');
    expect(state(git, f.spec)).toMatchObject({ kind: 'changes', changes: ['?? new.txt'] });
    sh(f.wt, 'add', 'new.txt');
    expect(state(git, f.spec)).toMatchObject({ kind: 'changes', changes: ['A  new.txt'] });
  });

  it('is not hidden by a git setting that leaves untracked files out of status', () => {
    const f = made();
    sh(f.repo, 'config', 'status.showUntrackedFiles', 'no');
    writeFileSync(join(f.wt, 'new.txt'), 'new');
    expect(state(git, f.spec).kind).toBe('changes');
  });

  it('does not count ignored files such as node_modules', () => {
    const f = fixture();
    commit(f.repo, '.gitignore', 'node_modules/\n.env\n');
    create(git, f.spec, { lockReason: 'rein team run' });
    mkdirSync(join(f.spec.path, 'node_modules', 'dep'), { recursive: true });
    writeFileSync(join(f.spec.path, 'node_modules', 'dep', 'index.js'), '1');
    writeFileSync(join(f.spec.path, '.env'), 'TOKEN=1');
    expect(state(git, f.spec).kind).toBe('merged');
  });

  it('finds a branch merged by a merge commit or a fast-forward, even when the base has moved on', () => {
    const f = made();
    integrate(f, 'merge');
    expect(state(git, f.spec)).toMatchObject({ kind: 'merged', ancestor: true, ahead: 0 });
  });

  describe.runIf(GIT_HAS_MERGE_TREE)('with merge-tree (git 2.38)', () => {
    it('finds a branch squash-merged into the base', () => {
      const f = made();
      integrate(f, 'squash');
      expect(state(git, f.spec)).toMatchObject({ kind: 'merged', ancestor: false, ahead: 1 });
    });

    it('finds a branch rebase-merged into the base', () => {
      const f = made();
      integrate(f, 'cherry-pick');
      expect(state(git, f.spec)).toMatchObject({ kind: 'merged', ancestor: false, ahead: 1 });
    });

    it('does not find a branch with a commit that the squash left out', () => {
      const f = made();
      integrate(f, 'squash');
      commit(f.wt, 'd.txt', 'd');
      expect(state(git, f.spec)).toMatchObject({ kind: 'commits', ahead: 2 });
    });

    it('does not find a branch whose change conflicts with the base', () => {
      const f = made();
      commit(f.wt, 'a.txt', 'member');
      commit(f.repo, 'a.txt', 'someone else');
      expect(state(git, f.spec).kind).toBe('commits');
    });
  });

  it('sees ancestry only with a git before 2.38, so a squash-merged branch is kept as unmerged', () => {
    const f = made();
    integrate(f, 'squash');
    const old: Git = (cwd, args, input) =>
      args[0] === '--version' ? { ok: true, out: 'git version 2.37.1\n', err: '' } : git(cwd, args, input);
    expect(state(old, f.spec)).toMatchObject({ kind: 'commits', ancestor: false });
    // A branch merged by ancestry is still found.
    const g = made();
    integrate({ ...g, wt: g.wt }, 'merge');
    expect(state(old, g.spec).kind).toBe('merged');
  });

  it('finds uncommitted work first, then a HEAD that is off the branch, then commits', () => {
    const f = made();
    commit(f.wt, 'b.txt', 'b');
    sh(f.wt, 'switch', '-q', '--detach', 'main');
    expect(state(git, f.spec).kind).toBe('elsewhere');
    writeFileSync(join(f.wt, 'new.txt'), 'new');
    expect(state(git, f.spec).kind).toBe('changes');
  });

  it('finds a dirty submodule, which a plain status would leave out', () => {
    const f = fixture();
    const sub = join(f.root, 'sub');
    mkdirSync(sub);
    sh(sub, 'init', '-q', '-b', 'main');
    commit(sub, 's.txt', 's');
    sh(f.repo, 'submodule', 'add', '-q', sub, 'libs/sub');
    sh(f.repo, 'commit', '-q', '-m', 'add the submodule');
    create(git, f.spec, { lockReason: 'rein team run' });
    sh(f.spec.path, 'submodule', 'update', '--init', '-q');
    expect(state(git, f.spec).kind).toBe('merged');

    writeFileSync(join(f.spec.path, 'libs', 'sub', 'untracked.txt'), 'u');
    expect(state(git, f.spec)).toMatchObject({ kind: 'changes', changes: [' M libs/sub'] });
    rmSync(join(f.spec.path, 'libs', 'sub', 'untracked.txt'));
    commit(join(f.spec.path, 'libs', 'sub'), 's2.txt', 's2');
    expect(state(git, f.spec).kind).toBe('changes');
  });

  it('reads a worktree whose folder was deleted by hand from its branch', () => {
    const f = made();
    rmSync(f.wt, { recursive: true });
    expect(state(git, f.spec)).toMatchObject({ kind: 'merged', folderMissing: true, changes: [] });
    const g = made();
    commit(g.wt, 'b.txt', 'b');
    rmSync(g.wt, { recursive: true });
    expect(state(git, g.spec)).toMatchObject({ kind: 'commits', folderMissing: true });
  });

  it('throws for a branch that does not exist, and for a base that is gone when no other branch has the work', () => {
    const f = made();
    expect(() => state(git, { ...f.spec, branch: 'rein/run/nope' })).toThrow(/rein\/run\/nope/);
    commit(f.wt, 'b.txt', 'b');
    expect(() => state(git, { ...f.spec, base: 'nope' })).toThrow(/base branch nope does not exist \(renamed or deleted\?\)/);
    expect(() => state(git, { ...f.spec, base: 'nope' })).not.toThrow(/discard/);
  });

  it('reads a branch that was renamed as the base: another branch that has the work stands in', () => {
    const f = made();
    commit(f.wt, 'b.txt', 'b');
    sh(f.repo, 'merge', '-q', '--ff-only', f.spec.branch);
    sh(f.repo, 'branch', '-m', 'main', 'trunk');
    expect(state(git, f.spec)).toMatchObject({ kind: 'merged' });
  });

  it('prefers the checked-out branch as the stand-in for a base that is gone', () => {
    const f = made();
    commit(f.wt, 'b.txt', 'b');
    sh(f.repo, 'merge', '-q', '--ff-only', f.spec.branch);
    sh(f.repo, 'branch', 'a-feature'); // Sorts before `trunk`, and has the work too.
    sh(f.repo, 'branch', '-m', 'main', 'trunk');
    commit(f.repo, 'c.txt', 'c');
    expect(state(git, f.spec)).toMatchObject({ kind: 'merged', base: sh(f.repo, 'rev-parse', 'trunk') });
  });

  it('takes the base as a branch even when a tag has the same name', () => {
    const f = fixture();
    sh(f.repo, 'tag', 'main', 'HEAD');
    commit(f.repo, 'c.txt', 'c');
    create(git, f.spec, { lockReason: 'rein team run' });
    expect(sh(f.repo, 'rev-parse', `refs/heads/${f.spec.branch}`)).toBe(sh(f.repo, 'rev-parse', 'refs/heads/main'));
    expect(state(git, f.spec)).toMatchObject({ kind: 'merged' });
  });
});

describe('reset', () => {
  /** Resets a worktree whose branch was integrated by `how`, and checks it ends clean on the base. */
  function resetsAfter(how: 'merge' | 'squash' | 'cherry-pick'): void {
    const f = made();
    integrate(f, how);
    const checked = state(git, f.spec);
    expect(checked.kind).toBe('merged');
    expect(reset(git, f.spec, checked)).toEqual({ ok: true });
    const base = sh(f.repo, 'rev-parse', 'main');
    expect(sh(f.repo, 'rev-parse', f.spec.branch)).toBe(base);
    expect(sh(f.wt, 'rev-parse', 'HEAD')).toBe(base);
    expect(sh(f.wt, 'branch', '--show-current')).toBe(f.spec.branch);
    // The files are the base's: what the base gained after the merge is there, and nothing is left over.
    expect(readFileSync(join(f.wt, 'b.txt'), 'utf8')).toBe('b');
    expect(readFileSync(join(f.wt, 'c.txt'), 'utf8')).toBe('c');
    expect(status(f.wt)).toBe('');
    expect(state(git, f.spec)).toMatchObject({ kind: 'merged', tip: base, ancestor: true, ahead: 0 });
  }

  it('fast-forwards a branch that the base merged', () => resetsAfter('merge'));
  it.runIf(GIT_HAS_MERGE_TREE)('moves a squash-merged branch and its files to the base', () => resetsAfter('squash'));
  it.runIf(GIT_HAS_MERGE_TREE)('moves a rebase-merged branch and its files to the base', () => resetsAfter('cherry-pick'));

  it('removes a file that the branch had and the base dropped after the merge', () => {
    const f = made();
    integrate(f, 'squash');
    sh(f.repo, 'rm', '-q', 'a.txt');
    sh(f.repo, 'commit', '-q', '-m', 'drop a');
    const checked = state(git, f.spec);
    expect(checked.kind).toBe('merged');
    expect(reset(git, f.spec, checked)).toEqual({ ok: true });
    expect(existsSync(join(f.wt, 'a.txt'))).toBe(false);
    expect(readFileSync(join(f.wt, 'b.txt'), 'utf8')).toBe('b');
    expect(status(f.wt)).toBe('');
  });

  it('keeps ignored files and an untracked file the reset does not touch', () => {
    const f = fixture();
    commit(f.repo, '.gitignore', 'node_modules/\n');
    create(git, f.spec, { lockReason: 'rein team run' });
    const wt = f.spec.path;
    commit(wt, 'b.txt', 'b');
    mkdirSync(join(wt, 'node_modules'));
    writeFileSync(join(wt, 'node_modules', 'dep.js'), '1');
    sh(f.repo, 'merge', '-q', '--squash', f.spec.branch);
    sh(f.repo, 'commit', '-q', '-m', 'squash');
    const checked = state(git, f.spec);
    expect(reset(git, f.spec, checked)).toEqual({ ok: true });
    expect(readFileSync(join(wt, 'node_modules', 'dep.js'), 'utf8')).toBe('1');
  });

  it('refuses a worktree that state did not find merged', () => {
    const f = made();
    commit(f.wt, 'b.txt', 'b');
    const result = reset(git, f.spec, state(git, f.spec));
    expect(result).toEqual({ ok: false, reason: 'the worktree is not merged and clean (commits)' });
    writeFileSync(join(f.wt, 'new.txt'), 'n');
    expect(reset(git, f.spec, state(git, f.spec))).toMatchObject({ ok: false });
    expect(readFileSync(join(f.wt, 'new.txt'), 'utf8')).toBe('n');
  });

  it('keeps a commit made after the check, when the branch was merged by ancestry (B1)', () => {
    const f = made();
    integrate(f, 'merge');
    const checked = state(git, f.spec);
    const late = commit(f.wt, 'd.txt', 'd');
    const result = reset(git, f.spec, checked);
    expect(result).toMatchObject({ ok: false });
    expect(sh(f.repo, 'rev-parse', f.spec.branch)).toBe(late);
    expect(readFileSync(join(f.wt, 'd.txt'), 'utf8')).toBe('d');
    expect(status(f.wt)).toBe('');
  });

  it.runIf(GIT_HAS_MERGE_TREE)('keeps a commit made after the check, when the branch was squash-merged (B1)', () => {
    const f = made();
    integrate(f, 'squash');
    const checked = state(git, f.spec);
    const late = commit(f.wt, 'd.txt', 'd');
    expect(reset(git, f.spec, checked)).toMatchObject({ ok: false });
    expect(sh(f.repo, 'rev-parse', f.spec.branch)).toBe(late);
    expect(readFileSync(join(f.wt, 'd.txt'), 'utf8')).toBe('d');
    expect(readFileSync(join(f.wt, 'b.txt'), 'utf8')).toBe('b');
    expect(status(f.wt)).toBe('');
  });

  it.runIf(GIT_HAS_MERGE_TREE)('keeps a commit that lands between moving the files and moving the branch, and reverts nothing (N1)', () => {
    const f = made();
    integrate(f, 'squash');
    const checked = state(git, f.spec);
    const base = sh(f.repo, 'rev-parse', 'main');
    // The member commits right when the files are the base's and the branch is still at the old tip.
    const racing = interrupted('update-ref', () => commit(f.wt, 'd.txt', 'd'));
    const result = reset(racing, f.spec, checked);
    expect(result).toMatchObject({ ok: false });
    expect(result).toMatchObject({ reason: expect.stringContaining('moved during the reset') });
    const tip = sh(f.repo, 'rev-parse', f.spec.branch);
    expect(tip).not.toBe(base);
    expect(sh(f.repo, 'rev-parse', `${tip}^`)).toBe(checked.tip);
    // The commit holds the member's file and the base's, so it reverts neither.
    expect(sh(f.repo, 'ls-tree', '--name-only', tip).split('\n')).toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt']);
    expect(sh(f.repo, 'rev-parse', 'main')).toBe(base);
    expect(status(f.wt)).toBe('');
    expect(readFileSync(join(f.wt, 'd.txt'), 'utf8')).toBe('d');
  });

  it.runIf(GIT_HAS_MERGE_TREE)('refuses to overwrite a change made after the check, and moves nothing', () => {
    const f = made();
    integrate(f, 'squash');
    // The base goes on changing a.txt, so the reset has to rewrite it.
    commit(f.repo, 'a.txt', 'a from the base');
    const checked = state(git, f.spec);
    expect(checked.kind).toBe('merged');
    writeFileSync(join(f.wt, 'a.txt'), 'the member is editing');
    expect(reset(git, f.spec, checked)).toMatchObject({ ok: false });
    expect(sh(f.repo, 'rev-parse', f.spec.branch)).toBe(checked.tip);
    expect(readFileSync(join(f.wt, 'a.txt'), 'utf8')).toBe('the member is editing');
  });

  it.runIf(GIT_HAS_MERGE_TREE)('refuses to overwrite an untracked file that appeared after the check, and moves nothing', () => {
    const f = made();
    integrate(f, 'squash');
    const checked = state(git, f.spec);
    writeFileSync(join(f.wt, 'c.txt'), 'the member already has a c.txt');
    expect(reset(git, f.spec, checked)).toMatchObject({ ok: false });
    expect(sh(f.repo, 'rev-parse', f.spec.branch)).toBe(checked.tip);
    expect(readFileSync(join(f.wt, 'c.txt'), 'utf8')).toBe('the member already has a c.txt');
    expect(existsSync(join(f.wt, 'b.txt'))).toBe(true);
  });

  it('refuses to overwrite a change made after the check, when the branch was merged by ancestry', () => {
    const f = made();
    commit(f.wt, 'b.txt', 'b');
    sh(f.repo, 'merge', '-q', '--no-ff', '-m', 'merge dev', f.spec.branch);
    commit(f.repo, 'a.txt', 'a from the base');
    const checked = state(git, f.spec);
    writeFileSync(join(f.wt, 'a.txt'), 'the member is editing');
    expect(reset(git, f.spec, checked)).toMatchObject({ ok: false });
    expect(sh(f.repo, 'rev-parse', f.spec.branch)).toBe(checked.tip);
    expect(readFileSync(join(f.wt, 'a.txt'), 'utf8')).toBe('the member is editing');
  });
});

describe('remove', () => {
  it('removes a merged worktree and its branch, and unlocks it first', () => {
    const f = made();
    integrate(f, 'merge');
    expect(remove(git, f.spec)).toEqual({ removed: true });
    expect(existsSync(f.wt)).toBe(false);
    expect(worktrees(f.repo)).not.toContain(f.wt);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
  });

  it.runIf(GIT_HAS_MERGE_TREE)('removes a squash-merged worktree, whose branch is not an ancestor of the base', () => {
    const f = made();
    integrate(f, 'squash');
    expect(remove(git, f.spec)).toEqual({ removed: true });
    expect(existsSync(f.wt)).toBe(false);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
  });

  it('removes its ignored files with it, and names them in a warning', () => {
    const f = fixture();
    commit(f.repo, '.gitignore', 'node_modules/\n*.local\n');
    create(git, f.spec, { lockReason: 'rein team run' });
    mkdirSync(join(f.spec.path, 'node_modules'));
    writeFileSync(join(f.spec.path, 'node_modules', 'dep.js'), '1');
    writeFileSync(join(f.spec.path, 'notes.local'), 'hours of notes');
    const removed = remove(git, f.spec);
    expect(removed).toMatchObject({ removed: true, warning: expect.stringMatching(/ignored files.*node_modules\/, notes\.local/) });
    expect(existsSync(f.spec.path)).toBe(false);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
  });

  it('does not name the files that .worktreeinclude copied, or say anything when nothing ignored is there', () => {
    const f = fixture();
    commit(f.repo, '.gitignore', '.env\n');
    commit(f.repo, '.worktreeinclude', '.env\n');
    writeFileSync(join(f.repo, '.env'), 'SECRET=1\n');
    create(git, f.spec, { lockReason: 'rein team run' });
    expect(readFileSync(join(f.spec.path, '.env'), 'utf8')).toBe('SECRET=1\n');
    expect(remove(git, f.spec)).toEqual({ removed: true });
  });

  it('keeps a worktree whose submodule has commits that no remote has, and removes one whose submodule has none', () => {
    const f = fixture();
    const source = join(f.root, 'subsrc');
    mkdirSync(source);
    sh(source, 'init', '-q', '-b', 'main');
    commit(source, 's.txt', 's');
    sh(f.repo, 'submodule', 'add', '-q', source, 'sub');
    sh(f.repo, 'commit', '-qm', 'add sub');
    create(git, f.spec, { lockReason: 'rein team run' });
    sh(f.spec.path, 'submodule', 'update', '--init', '-q');
    // Nothing of the member's in the submodule yet: removing is safe.
    const other: WorktreeSpec = { ...f.spec, path: join(f.root, 'worktrees', 'run', 'dev2'), branch: 'rein/run/dev2' };
    create(git, other, { lockReason: 'rein team run' });
    sh(other.path, 'submodule', 'update', '--init', '-q');
    expect(remove(git, other)).toEqual({ removed: true });
    expect(existsSync(other.path)).toBe(false);

    const sub = join(f.spec.path, 'sub');
    sh(sub, 'checkout', '-q', '-b', 'work');
    const work = commit(sub, 'new.txt', 'member work in the submodule');
    sh(f.spec.path, 'add', 'sub');
    sh(f.spec.path, 'commit', '-qm', 'bump sub');
    sh(f.repo, 'merge', '-q', '--ff-only', f.spec.branch);
    const kept = remove(git, f.spec);
    expect(kept).toMatchObject({ removed: false, error: expect.stringMatching(/submodule sub has commits that no remote has/) });
    expect(existsSync(f.spec.path)).toBe(true);
    expect(sh(sub, 'rev-parse', 'HEAD')).toBe(work);
    expect(worktrees(f.repo)).toContain('locked');
    expect(branches(f.repo)).toContain(f.spec.branch);
  });

  it('removes the entry of a worktree whose folder was deleted by hand, and no other: the user\'s own stays listed', () => {
    const f = made();
    const mine = join(f.root, 'usb', 'mine');
    sh(f.repo, 'worktree', 'add', '-q', '-b', 'mine', mine);
    rmSync(join(f.root, 'usb'), { recursive: true });
    rmSync(f.wt, { recursive: true });
    expect(remove(git, f.spec)).toEqual({ removed: true });
    expect(worktrees(f.repo)).not.toContain(f.wt);
    expect(worktrees(f.repo)).toContain(mine);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
  });

  it('keeps a worktree with commits that the base lacks, with its branch', () => {
    const f = made();
    commit(f.wt, 'b.txt', 'b');
    const result = remove(git, f.spec);
    expect(result).toMatchObject({ removed: false, state: { kind: 'commits', ahead: 1 } });
    expect(readFileSync(join(f.wt, 'b.txt'), 'utf8')).toBe('b');
    expect(branches(f.repo)).toContain(f.spec.branch);
    expect(worktrees(f.repo)).toContain('locked');
  });

  it('keeps a worktree with uncommitted changes, an untracked file included', () => {
    const f = made();
    writeFileSync(join(f.wt, 'new.txt'), 'new');
    expect(remove(git, f.spec)).toMatchObject({ removed: false, state: { kind: 'changes', changes: ['?? new.txt'] } });
    expect(readFileSync(join(f.wt, 'new.txt'), 'utf8')).toBe('new');
    expect(branches(f.repo)).toContain(f.spec.branch);
  });

  it('removes a worktree with a submodule, and keeps one whose submodule is dirty (S4)', () => {
    const f = fixture();
    const sub = join(f.root, 'sub');
    mkdirSync(sub);
    sh(sub, 'init', '-q', '-b', 'main');
    commit(sub, 's.txt', 's');
    sh(f.repo, 'submodule', 'add', '-q', sub, 'libs/sub');
    sh(f.repo, 'commit', '-q', '-m', 'add the submodule');
    create(git, f.spec, { lockReason: 'rein team run' });
    sh(f.spec.path, 'submodule', 'update', '--init', '-q');
    // Plain git refuses to remove it, which is why the removal falls back to --force once it is clean.
    sh(f.repo, 'worktree', 'unlock', f.spec.path);
    expect(git(f.repo, ['worktree', 'remove', f.spec.path]).err).toMatch(/submodule/);
    sh(f.repo, 'worktree', 'lock', f.spec.path);

    writeFileSync(join(f.spec.path, 'libs', 'sub', 'work.txt'), 'unsaved');
    expect(remove(git, f.spec)).toMatchObject({ removed: false, state: { kind: 'changes' } });
    expect(readFileSync(join(f.spec.path, 'libs', 'sub', 'work.txt'), 'utf8')).toBe('unsaved');

    rmSync(join(f.spec.path, 'libs', 'sub', 'work.txt'));
    expect(remove(git, f.spec)).toEqual({ removed: true });
    expect(existsSync(f.spec.path)).toBe(false);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
  });

  it('drops a worktree whose folder was deleted by hand, with its branch when it is merged', () => {
    const f = made();
    rmSync(f.wt, { recursive: true });
    expect(worktrees(f.repo)).toContain(f.wt);
    expect(remove(git, f.spec)).toEqual({ removed: true });
    expect(worktrees(f.repo)).not.toContain(f.wt);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
  });

  it('keeps the branch of a worktree deleted by hand when it holds commits', () => {
    const f = made();
    commit(f.wt, 'b.txt', 'b');
    rmSync(f.wt, { recursive: true });
    expect(remove(git, f.spec)).toMatchObject({ removed: false, state: { kind: 'commits', folderMissing: true } });
    expect(branches(f.repo)).toContain(f.spec.branch);
  });

  it('puts the lock back when git refuses to remove it', () => {
    const f = made();
    const failing: Git = (cwd, args, input) =>
      args[0] === 'worktree' && args[1] === 'remove' ? { ok: false, out: '', err: 'fatal: nope' } : git(cwd, args, input);
    expect(remove(failing, f.spec)).toEqual({ removed: false, error: `git worktree remove ${f.wt}: fatal: nope` });
    expect(worktrees(f.repo)).toContain('locked rein team run');
    expect(branches(f.repo)).toContain(f.spec.branch);
  });

  it('says so when the worktree is gone but its branch could not be deleted', () => {
    const f = made();
    const failing: Git = (cwd, args, input) =>
      args[0] === 'update-ref' ? { ok: false, out: '', err: 'fatal: nope' } : git(cwd, args, input);
    expect(remove(failing, f.spec)).toEqual({ removed: true, warning: expect.stringContaining('git update-ref -d refs/heads/rein/run/dev failed: fatal: nope') });
    expect(existsSync(f.wt)).toBe(false);
  });

  it('looks again before it retries with --force for a submodule, and keeps what came in between', () => {
    const f = made();
    let forced = false;
    const racing: Git = (cwd, args, input) => {
      if (args[0] === 'worktree' && args[1] === 'remove' && !args.includes('--force')) {
        writeFileSync(join(f.wt, 'late.txt'), 'late');
        return { ok: false, out: '', err: 'fatal: working trees containing submodules cannot be moved or removed' };
      }
      if (args.includes('--force')) forced = true;
      return git(cwd, args, input);
    };
    const result = remove(racing, f.spec);
    expect(result).toMatchObject({ removed: false, state: { kind: 'changes' } });
    expect(forced).toBe(false);
    expect(readFileSync(join(f.wt, 'late.txt'), 'utf8')).toBe('late');
    expect(worktrees(f.repo)).toContain('locked rein team run');
  });

  it('keeps the branch when a commit landed on it after the check', () => {
    const f = made();
    let late = '';
    const racing: Git = (cwd, args, input) => {
      if (!late && args[0] === 'worktree' && args[1] === 'unlock') late = commit(f.wt, 'late.txt', 'late');
      return git(cwd, args, input);
    };
    expect(remove(racing, f.spec)).toEqual({ removed: true, kept: late });
    expect(existsSync(f.wt)).toBe(false);
    expect(sh(f.repo, 'rev-parse', f.spec.branch)).toBe(late);
  });

  it('is done when there is neither a branch nor a folder', () => {
    const f = fixture();
    expect(remove(git, f.spec)).toEqual({ removed: true });
  });

  it('stops for a commit made after an earlier check, since it checks again', () => {
    const f = made();
    integrate(f, 'merge');
    expect(state(git, f.spec).kind).toBe('merged');
    commit(f.wt, 'd.txt', 'd');
    expect(remove(git, f.spec)).toMatchObject({ removed: false, state: { kind: 'commits' } });
    expect(existsSync(f.wt)).toBe(true);
  });
});

describe('create: a step fails', () => {
  /** A hook in the repository that exits with `code`. */
  function hook(repo: string, name: string, code: number): void {
    const file = join(repo, '.git', 'hooks', name);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, `#!/bin/sh\nexit ${code}\n`);
    chmodSync(file, 0o755);
  }

  it('removes the worktree and the branch it made when a hook fails, so the name can be used again', () => {
    const f = fixture();
    hook(f.repo, 'post-checkout', 1);
    expect(() => create(git, f.spec, { lockReason: 'rein team run' })).toThrow(/git worktree add/);
    expect(existsSync(f.spec.path)).toBe(false);
    expect(worktrees(f.repo)).not.toContain(f.spec.path);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
    hook(f.repo, 'post-checkout', 0);
    create(git, f.spec, { lockReason: 'rein team run' });
    expect(existsSync(join(f.spec.path, '.git'))).toBe(true);
  });

  it.skipIf(process.getuid?.() === 0)('removes the worktree and the branch when a file of .worktreeinclude cannot be copied', () => {
    const f = fixture();
    commit(f.repo, '.gitignore', 'secret.env\n');
    commit(f.repo, '.worktreeinclude', 'secret.env\n');
    writeFileSync(join(f.repo, 'secret.env'), 'x');
    chmodSync(join(f.repo, 'secret.env'), 0o000);
    expect(() => create(git, f.spec, { lockReason: 'rein team run' })).toThrow();
    expect(existsSync(f.spec.path)).toBe(false);
    expect(worktrees(f.repo)).not.toContain(f.spec.path);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
    chmodSync(join(f.repo, 'secret.env'), 0o644);
    create(git, f.spec, { lockReason: 'rein team run' });
    expect(readFileSync(join(f.spec.path, 'secret.env'), 'utf8')).toBe('x');
  });

  it('also cleans up when the folder was there already, empty, and a hook fails', () => {
    const f = fixture();
    mkdirSync(f.spec.path, { recursive: true });
    hook(f.repo, 'post-checkout', 1);
    expect(() => create(git, f.spec, { lockReason: 'rein team run' })).toThrow();
    expect(worktrees(f.repo)).not.toContain(f.spec.path);
    expect(branches(f.repo)).not.toContain(f.spec.branch);
  });

  it('leaves a branch that was there before, and a folder it did not make', () => {
    const f = fixture();
    sh(f.repo, 'branch', f.spec.branch);
    hook(f.repo, 'post-checkout', 1);
    expect(() => create(git, f.spec, { lockReason: 'rein team run' })).toThrow();
    expect(branches(f.repo)).toContain(f.spec.branch);
  });
});
