/** `rein team copy` (ADR 0023, section 3a), on real git repositories. */
import { chmodSync, existsSync, readFileSync, realpathSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { copyFolder, copyLines, deleteCopies, deleteLines } from '../../src/team/copy.js';
import { sh, write } from '../fakes/repo.js';
import { POSIX_MODES } from '../fakes/machine.js';
import { tmpDir } from '../fakes/tmp.js';

const RUN = 'shop-team-01';
const NOW = new Date('2026-12-23T17:00:00.000Z');
const STAMP = '20261223T170000Z';
const REF = `refs/rein/paused/${RUN}/${STAMP}`;

/** A repository with `a.txt` and `dir/b.txt` committed. */
function repo(): string {
  const root = realpathSync(tmpDir('rein-copy-test-'));
  sh(root, 'init', '--quiet', '-b', 'main');
  write(join(root, 'a.txt'), 'a\n');
  write(join(root, 'dir', 'b.txt'), 'b\n');
  commit(root);
  return root;
}

function commit(root: string): void {
  sh(root, 'add', '-A');
  sh(root, 'commit', '--quiet', '-m', 'c');
}

/** The files of a copy. */
const files = (root: string, ref = REF): string[] => sh(root, 'ls-tree', '-r', '--name-only', ref).split('\n').filter(Boolean);
const content = (root: string, path: string, ref = REF): string => sh(root, 'show', `${ref}:${path}`);
const refs = (root: string): string[] => sh(root, 'for-each-ref', '--format=%(refname)', 'refs/rein').split('\n').filter(Boolean);
const status = (root: string): string => sh(root, 'status', '--porcelain', '--untracked-files=all');
const index = (root: string): string => readFileSync(join(root, '.git', 'index')).toString('base64');

describe('rein team copy', () => {
  it('keeps what is in no commit, and leaves the files, the branch and what is staged', () => {
    const root = repo();
    write(join(root, 'a.txt'), 'staged\n');
    sh(root, 'add', 'a.txt');
    write(join(root, 'a.txt'), 'then changed\n');
    write(join(root, 'new dir', 'new.txt'), 'new\n');
    rmSync(join(root, 'dir', 'b.txt'));
    const before = { status: status(root), index: index(root), head: sh(root, 'rev-parse', 'HEAD') };
    const made = copyFolder(root, RUN, NOW);
    const staged = { path: 'a.txt', why: 'what is staged differs from the file, and the staged version is not copied' };
    expect(made).toEqual([{ folder: root, ref: REF, left: [staged] }]);
    expect(files(root)).toEqual(['a.txt', 'new dir/new.txt']);
    expect(content(root, 'a.txt')).toContain('then changed');
    expect(sh(root, 'rev-parse', `${REF}^`)).toBe(before.head);
    expect({ status: status(root), index: index(root), head: sh(root, 'rev-parse', 'HEAD') }).toEqual(before);
    const said = copyLines(made).join('\n');
    expect(said).toContain(`Copied ${root} to ${REF}`);
    expect(said).toContain('Files git ignores are in no copy');
  });

  it('copies the folder it is run in, from anywhere inside it', () => {
    const root = repo();
    write(join(root, 'new.txt'), 'new\n');
    expect(copyFolder(join(root, 'dir'), RUN, NOW)[0]!.folder).toBe(root);
    expect(files(root)).toContain('new.txt');
  });

  it('makes no copy of a folder with all in commits', () => {
    const root = repo();
    const made = copyFolder(root, RUN, NOW);
    expect(made).toEqual([{ folder: root, left: [] }]);
    expect(refs(root)).toEqual([]);
    expect(copyLines(made).join('\n')).toContain(`Nothing to copy in ${root}`);
  });

  it.each([
    ['is no longer in the folder', 'new.txt', (path: string) => rmSync(path)],
    ['is back to the last commit in the folder', 'a.txt', (path: string) => write(path, 'a\n')],
  ])('names what is staged and %s, and does not say that all is in commits', (_, name, after) => {
    const root = repo();
    write(join(root, name), 'only staged\n');
    sh(root, 'add', name);
    after(join(root, name));
    const made = copyFolder(root, RUN, NOW);
    expect(made).toEqual([{ folder: root, left: [{ path: name, why: expect.stringContaining('the staged version is not copied') }] }]);
    expect(copyLines(made).join('\n')).toContain('apart from what is named below');
  });

  it.each([['--skip-worktree'], ['--skip-worktree', '--assume-unchanged']])('copies a changed file marked %s %s, and leaves the mark', (...bits) => {
    const root = repo();
    for (const bit of bits) sh(root, 'update-index', bit, 'a.txt');
    write(join(root, 'a.txt'), 'kept to this machine\n');
    const before = sh(root, 'ls-files', '-v');
    expect(copyFolder(root, RUN, NOW)).toEqual([{ folder: root, ref: REF, left: [] }]);
    expect(content(root, 'a.txt')).toContain('kept to this machine');
    expect(sh(root, 'ls-files', '-v')).toBe(before);
  });

  it('does not take a file that is marked skip-worktree and absent as deleted', () => {
    const root = repo();
    sh(root, 'update-index', '--skip-worktree', 'a.txt', 'dir/b.txt');
    rmSync(join(root, 'a.txt'));
    // A file in the folder's place: the path below it is as absent.
    rmSync(join(root, 'dir'), { recursive: true });
    write(join(root, 'dir'), 'a file\n');
    copyFolder(root, RUN, NOW);
    expect(files(root)).toContain('a.txt');
  });

  it('copies what a sparse checkout has in the folder, and keeps in the copy what it left out', () => {
    const root = repo();
    write(join(root, 'out', 'c.txt'), 'c\n');
    write(join(root, 'out', 'd.txt'), 'd\n');
    commit(root);
    sh(root, 'sparse-checkout', 'set', 'dir');
    write(join(root, 'out', 'c.txt'), 'changed outside\n');
    write(join(root, 'out', 'new.txt'), 'new outside\n');
    expect(copyFolder(root, RUN, NOW)).toEqual([{ folder: root, ref: REF, left: [] }]);
    expect(files(root)).toEqual(['a.txt', 'dir/b.txt', 'out/c.txt', 'out/d.txt', 'out/new.txt']);
    expect(content(root, 'out/c.txt')).toContain('changed outside');
    expect(content(root, 'out/d.txt')).toContain('d');
  });

  it('copies a file whose line endings core.safecrlf refuses', () => {
    const root = repo();
    sh(root, 'config', 'core.autocrlf', 'true');
    sh(root, 'config', 'core.safecrlf', 'true');
    write(join(root, 'unix.txt'), 'one\n');
    expect(copyFolder(root, RUN, NOW)).toEqual([{ folder: root, ref: REF, left: [] }]);
    expect(content(root, 'unix.txt')).toContain('one');
  });

  it.runIf(POSIX_MODES).each([[[]], [['--skip-worktree']]])('names a changed file it cannot look at, marked %j', (bits: string[]) => {
    const root = repo();
    for (const bit of bits) sh(root, 'update-index', bit, 'dir/b.txt');
    write(join(root, 'dir', 'b.txt'), 'changed\n');
    write(join(root, 'dir', 'new.txt'), 'new\n');
    chmodSync(join(root, 'dir'), 0o600);
    try {
      const made = copyFolder(root, RUN, NOW);
      expect(made[0]!.left).toContainEqual({ path: 'dir/b.txt', why: 'rein could not read it' });
      expect(made[0]!.left.map((l) => l.path)).toContain('dir/new.txt');
    } finally {
      chmodSync(join(root, 'dir'), 0o755);
    }
  });

  it('copies the rest when git cannot work in a submodule, and names that submodule', () => {
    const root = repo();
    const inner = join(root, 'lib');
    sh(root, 'init', '--quiet', inner);
    write(join(inner, 'x.txt'), 'x\n');
    commit(inner);
    commit(root);
    rmSync(join(inner, '.git'), { recursive: true });
    write(join(inner, '.git'), 'gitdir: ../nowhere\n');
    write(join(root, 'new.txt'), 'new\n');
    const made = copyFolder(root, RUN, NOW);
    expect(made.map((m) => [m.folder, m.ref, Boolean(m.failed)])).toEqual([
      [root, REF, false],
      [inner, undefined, true],
    ]);
    expect(copyLines(made).join('\n')).toContain(`NOT copied: ${inner}`);
    expect(deleteCopies(root, RUN, {}).deleted).toHaveLength(1);
  });

  it('copies the rest when git cannot work two submodules down, and takes the commit the one between is at', () => {
    const root = repo();
    const mid = join(root, 'mid');
    const deep = join(mid, 'deep');
    sh(root, 'init', '--quiet', mid);
    sh(mid, 'init', '--quiet', deep);
    write(join(deep, 'x.txt'), 'x\n');
    commit(deep);
    commit(mid);
    commit(root);
    sh(mid, 'commit', '--quiet', '--allow-empty', '-m', 'moved');
    rmSync(join(deep, '.git'), { recursive: true });
    write(join(deep, '.git'), 'gitdir: ../nowhere\n');
    write(join(root, 'new.txt'), 'new\n');
    const made = copyFolder(root, RUN, NOW);
    expect(made.filter((m) => m.failed).map((m) => m.folder)).toEqual([deep]);
    expect(made[0]).toMatchObject({ folder: root, ref: REF });
    expect(sh(root, 'rev-parse', `${REF}:mid`)).toBe(sh(mid, 'rev-parse', 'HEAD'));
  });

  it.runIf(POSIX_MODES)('names a staged file mode that the file does not have, and not as other content', () => {
    const root = repo();
    sh(root, 'update-index', '--chmod=+x', 'a.txt');
    expect(copyFolder(root, RUN, NOW)).toEqual([{ folder: root, left: [{ path: 'a.txt', why: "the file mode that is staged, 100755, is not the file's and is not copied; the content is" }] }]);
  });

  it('never replaces an earlier copy', () => {
    const root = repo();
    write(join(root, 'new.txt'), 'one\n');
    copyFolder(root, RUN, NOW);
    write(join(root, 'new.txt'), 'two\n');
    expect(copyFolder(root, RUN, NOW)[0]!.ref).toBe(`${REF}-2`);
    expect(content(root, 'new.txt')).toContain('one');
    expect(content(root, 'new.txt', `${REF}-2`)).toContain('two');
  });

  it('leaves out, and names, the new or changed files whose name looks like a secret', () => {
    const root = repo();
    write(join(root, '.env.example'), 'KEY=\n');
    write(join(root, 'dir', 'old.pem'), 'old\n');
    commit(root);
    write(join(root, '.env.example'), 'KEY=changed\n');
    write(join(root, '.env'), 'KEY=1\n');
    write(join(root, 'dir', 'SERVER.KEY'), 'k\n');
    write(join(root, 'dir', 'id_rsa'), 'k\n');
    write(join(root, 'staged.pem'), 'k\n');
    sh(root, 'add', 'staged.pem', '.env.example');
    write(join(root, 'id_dir', 'plain.txt'), 'kept\n');
    const made = copyFolder(root, RUN, NOW);
    expect(files(root).sort()).toEqual(['.env.example', 'a.txt', 'dir/b.txt', 'dir/old.pem', 'id_dir/plain.txt']);
    expect(content(root, '.env.example')).not.toContain('changed');
    expect(made[0]!.left.map((l) => l.path).sort()).toEqual(['.env', '.env.example', 'dir/SERVER.KEY', 'dir/id_rsa', 'staged.pem']);
    expect(copyLines(made).join('\n')).toContain('".env": its name looks like a secret');
  });

  it.each(['merge', 'rebase'])('works in the middle of a %s with a conflict', (how) => {
    const root = repo();
    sh(root, 'checkout', '--quiet', '-b', 'other');
    write(join(root, 'a.txt'), 'other\n');
    commit(root);
    sh(root, 'checkout', '--quiet', 'main');
    write(join(root, 'a.txt'), 'main\n');
    commit(root);
    expect(() => sh(root, how, 'other')).toThrow();
    const before = { status: status(root), index: index(root) };
    copyFolder(root, RUN, NOW);
    expect(content(root, 'a.txt')).toContain('<<<<<<<');
    expect({ status: status(root), index: index(root) }).toEqual(before);
  });

  it('works where there is no commit yet', () => {
    const root = realpathSync(tmpDir('rein-copy-test-'));
    sh(root, 'init', '--quiet');
    write(join(root, 'new.txt'), 'new\n');
    write(join(root, '.env'), 'KEY=1\n');
    sh(root, 'add', '.env');
    const made = copyFolder(root, RUN, NOW);
    expect(files(root)).toEqual(['new.txt']);
    expect(made[0]!.left.map((l) => l.path)).toEqual(['.env']);
  });

  it('copies a changed file git was told not to look at', () => {
    const root = repo();
    sh(root, 'update-index', '--assume-unchanged', 'a.txt');
    write(join(root, 'a.txt'), 'kept here only\n');
    copyFolder(root, RUN, NOW);
    expect(content(root, 'a.txt')).toContain('kept here only');
    expect(sh(root, 'ls-files', '-v', 'a.txt')).toMatch(/^h /);
  });

  it('copies a file changed in the same moment the index was written, with the same size and time', () => {
    const root = repo();
    const then = new Date('2026-01-01T00:00:00.000Z');
    sh(root, 'config', 'core.trustctime', 'false');
    utimesSync(join(root, 'a.txt'), then, then);
    sh(root, 'update-index', '--refresh');
    utimesSync(join(root, '.git', 'index'), then, then);
    write(join(root, 'a.txt'), 'z\n');
    utimesSync(join(root, 'a.txt'), then, then);
    copyFolder(root, RUN, NOW);
    expect(content(root, 'a.txt')).toContain('z');
  });

  /** A repository with the submodule `lib`, itself a repository with `l.txt`. */
  function withSubmodule(): string {
    const lib = realpathSync(tmpDir('rein-copy-lib-'));
    sh(lib, 'init', '--quiet');
    write(join(lib, 'l.txt'), 'l\n');
    commit(lib);
    const root = repo();
    sh(root, 'submodule', '--quiet', 'add', lib, 'lib');
    commit(root);
    return root;
  }

  it('gives a changed submodule a copy of its own, under the same date and time', () => {
    const root = withSubmodule();
    write(join(root, 'lib', 'l.txt'), 'changed\n');
    write(join(root, 'new.txt'), 'new\n');
    const made = copyFolder(root, RUN, NOW);
    expect(made.map((m) => [m.folder, m.ref])).toEqual([
      [root, REF],
      [join(root, 'lib'), REF],
    ]);
    expect(content(join(root, 'lib'), 'l.txt')).toContain('changed');
  });

  it('says nothing of a clean submodule, and names one that is not checked out and holds files', () => {
    const root = withSubmodule();
    expect(copyFolder(root, RUN, NOW)).toEqual([{ folder: root, left: [] }]);
    rmSync(join(root, 'lib', '.git'), { force: true, recursive: true });
    expect(copyFolder(root, RUN, NOW)[0]!.left.map((l) => l.path)).toEqual(['lib']);
  });

  it('leaves out, and names, a repository inside, with a commit or without', () => {
    const root = repo();
    for (const name of ['empty', 'full']) {
      write(join(root, 'tools', name, 'f.txt'), 'f\n');
      sh(join(root, 'tools', name), 'init', '--quiet');
    }
    commit(join(root, 'tools', 'full'));
    write(join(root, 'new.txt'), 'new\n');
    const made = copyFolder(root, RUN, NOW);
    expect(files(root)).toEqual(['a.txt', 'dir/b.txt', 'new.txt']);
    expect(made[0]!.left).toEqual([
      { path: 'tools/empty/', why: 'a repository of its own' },
      { path: 'tools/full/', why: 'a repository of its own' },
    ]);
  });

  it.runIf(POSIX_MODES)('names what it cannot read, and copies the rest', () => {
    const root = repo();
    write(join(root, 'a.txt'), 'changed\n');
    write(join(root, 'locked.txt'), 'x\n');
    write(join(root, 'shut', 'f.txt'), 'x\n');
    write(join(root, 'new.txt'), 'new\n');
    chmodSync(join(root, 'locked.txt'), 0);
    chmodSync(join(root, 'shut'), 0);
    try {
      const made = copyFolder(root, RUN, NOW);
      expect(files(root)).toEqual(['a.txt', 'dir/b.txt', 'new.txt']);
      expect(made[0]!.left.map((l) => l.path).sort()).toEqual(['locked.txt', 'shut/']);
    } finally {
      chmodSync(join(root, 'locked.txt'), 0o644);
      chmodSync(join(root, 'shut'), 0o755);
    }
  });

  it('runs no hook and no fsmonitor of the repository', () => {
    const root = repo();
    const ran = join(root, '..', `${root.split(/[\\/]/).pop()}-ran`);
    const script = `#!/bin/sh\necho ran >> '${ran.replaceAll('\\', '/')}'\n`;
    write(join(root, '.git', 'hooks', 'post-index-change'), script);
    write(join(root, '.git', 'fsm'), script);
    chmodSync(join(root, '.git', 'hooks', 'post-index-change'), 0o755);
    chmodSync(join(root, '.git', 'fsm'), 0o755);
    write(join(root, 'new.txt'), 'new\n');
    sh(root, 'config', 'core.fsmonitor', '.git/fsm');
    rmSync(ran, { force: true });
    copyFolder(root, RUN, NOW);
    expect(existsSync(ran)).toBe(false);
  });

  it('says when the folder is in no repository', () => {
    expect(() => copyFolder(tmpDir('rein-copy-test-'), RUN, NOW)).toThrow(/is in no git repository/);
  });

  it('does not say copied when the reference cannot be made', () => {
    const root = repo();
    write(join(root, 'new.txt'), 'new\n');
    // A reference where the folder of the references would be.
    sh(root, 'update-ref', 'refs/rein', 'HEAD');
    expect(() => copyFolder(root, RUN, NOW)).toThrow(/git could not/);
  });
});

describe('rein team copy --delete', () => {
  /** A repository with a copy of this run at each of `times`, and one of another run. */
  function copied(times: string[]): string {
    const root = repo();
    for (const [i, time] of times.entries()) {
      write(join(root, 'new.txt'), `${i}\n`);
      copyFolder(root, RUN, new Date(time));
    }
    copyFolder(root, 'shop-team-02', NOW);
    return root;
  }
  const other = `refs/rein/paused/shop-team-02/${STAMP}`;

  it('deletes the only copy of the run, and says how to bring it back', () => {
    const root = copied([NOW.toISOString()]);
    const commitOf = sh(root, 'rev-parse', REF);
    const done = deleteCopies(root, RUN, {});
    expect(refs(root)).toEqual([other]);
    expect(deleteLines(done, RUN).join('\n')).toContain(`git -C "${root}" update-ref ${REF} ${commitOf}`);
  });

  it('with more than one, lists them and deletes nothing, unless one is named or all', () => {
    const root = copied(['2026-12-23T16:00:00.000Z', NOW.toISOString()]);
    const early = `refs/rein/paused/${RUN}/20261223T160000Z`;
    const listed = deleteCopies(root, RUN, {});
    expect(listed.deleted).toEqual([]);
    expect(refs(root)).toHaveLength(3);
    expect(deleteLines(listed, RUN).join('\n')).toContain('20261223T160000Z');
    expect(deleteCopies(root, RUN, { time: '20261223T180000Z' }).deleted).toEqual([]);
    expect(deleteCopies(root, RUN, { time: STAMP }).deleted.map((c) => c.ref)).toEqual([REF]);
    expect(refs(root)).toEqual([early, other]);
    deleteCopies(root, RUN, { all: true });
    expect(refs(root)).toEqual([other]);
  });

  it('deletes the copies of the submodules too', () => {
    const lib = realpathSync(tmpDir('rein-copy-lib-'));
    sh(lib, 'init', '--quiet');
    write(join(lib, 'l.txt'), 'l\n');
    commit(lib);
    const root = repo();
    sh(root, 'submodule', '--quiet', 'add', lib, 'lib');
    commit(root);
    write(join(root, 'lib', 'l.txt'), 'changed\n');
    write(join(root, 'new.txt'), 'new\n');
    copyFolder(root, RUN, NOW);
    expect(deleteCopies(root, RUN, {}).deleted.map((c) => c.folder)).toEqual([root, join(root, 'lib')]);
    expect(refs(join(root, 'lib'))).toEqual([]);
  });

  it('says when there is none', () => {
    const root = repo();
    expect(deleteLines(deleteCopies(root, RUN, {}), RUN)).toEqual([`There is no copy of team ${RUN} in this folder.`]);
  });
});
