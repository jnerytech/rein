import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fsClaudeStore } from '../src/claude-store.js';
import { claudeKey } from './fakes/claude-key.js';
import { tmpDir } from './fakes/tmp.js';

const isTrusted = (cwd: string, configPath: string): boolean => fsClaudeStore(process.env, { configPath }).isTrusted(cwd);

describe('folder trust', () => {
  it('accepts a trusted folder or parent, refuses the rest', () => {
    const dir = tmpDir('rein-trust-');
    const config = join(dir, '.claude.json');
    writeFileSync(config, JSON.stringify({ projects: { '/repos/imgx': { hasTrustDialogAccepted: true }, '/repos/no': {} } }));
    expect(isTrusted('/repos/imgx', config)).toBe(true);
    expect(isTrusted('/repos/imgx/src', config)).toBe(true);
    expect(isTrusted('/repos/no', config)).toBe(false);
    expect(isTrusted('/elsewhere', config)).toBe(false);
    expect(isTrusted('/elsewhere', join(dir, 'missing.json'))).toBe(false);
  });
});

// What Claude Code 2.1.345 did when probed (a tmux session per folder, `claude` opened in each):
// inside a git repository only the repository's root counts, a worktree included, wherever it is;
// outside git the folder or a parent counts.
describe('folder trust in git', () => {
  function setup() {
    const base = realpathSync.native(tmpDir('rein-trust-git-'));
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' });
    const root = join(base, 'repos', 'shop');
    mkdirSync(join(root, 'pkg', 'deep'), { recursive: true });
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'init');
    const inside = join(root, 'wt-in');
    const outside = join(base, 'worktrees', 'dev');
    git(root, 'worktree', 'add', '-q', '-b', 'in', inside);
    git(root, 'worktree', 'add', '-q', '-b', 'out', outside);
    const plain = join(base, 'repos', 'notes', 'deeper');
    mkdirSync(plain, { recursive: true });
    const trust = (...folders: string[]) => {
      const config = join(base, '.claude.json');
      writeFileSync(config, JSON.stringify({ projects: Object.fromEntries(folders.map((f) => [claudeKey(f), { hasTrustDialogAccepted: true }])) }));
      return (cwd: string) => isTrusted(cwd, config);
    };
    return { base, root, inside, outside, plain, trust };
  }

  it('trusts the repository root, its subfolders and its worktrees, inside or outside it', () => {
    const { root, inside, outside, trust } = setup();
    const trusted = trust(root);
    expect(trusted(root)).toBe(true);
    expect(trusted(join(root, 'pkg'))).toBe(true);
    expect(trusted(join(root, 'pkg', 'deep'))).toBe(true);
    expect(trusted(inside)).toBe(true);
    expect(trusted(outside)).toBe(true);
  });

  it('does not trust a repository for a trusted parent folder', () => {
    const { base, root, inside, outside, trust } = setup();
    const trusted = trust(join(base, 'repos'), base);
    expect(trusted(root)).toBe(false);
    expect(trusted(join(root, 'pkg'))).toBe(false);
    expect(trusted(inside)).toBe(false);
    expect(trusted(outside)).toBe(false);
  });

  it('does not trust a repository for an entry of one of its subfolders, or of one of its worktrees', () => {
    const { root, outside, trust } = setup();
    expect(trust(join(root, 'pkg'))(root)).toBe(false);
    expect(trust(join(root, 'pkg'))(join(root, 'pkg'))).toBe(false);
    expect(trust(outside)(outside)).toBe(false);
    expect(trust(outside)(root)).toBe(false);
  });

  it('trusts a folder outside git through itself or a parent', () => {
    const { base, plain, trust } = setup();
    expect(trust(join(base, 'repos'))(plain)).toBe(true);
    expect(trust(plain)(plain)).toBe(true);
    expect(trust(join(base, 'worktrees'))(plain)).toBe(false);
  });
});

// What Claude Code 2.1.357 did on native Windows when probed: it reads one key, the folder with the names the disk has,
// the drive letter as the folder was opened (a junction's target's), and `/` throughout.
describe.skipIf(process.platform !== 'win32')('folder trust as Claude Code writes it on Windows', () => {
  function setup() {
    const base = realpathSync.native(tmpDir('rein-trust-win-'));
    const root = join(base, 'shop');
    const plain = join(base, 'notes');
    mkdirSync(join(root, 'pkg'), { recursive: true });
    mkdirSync(join(plain, 'deeper'), { recursive: true });
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' });
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'init');
    const worktree = join(base, 'worktrees', 'dev');
    git(root, 'worktree', 'add', '-q', '-b', 'dev', worktree);
    const config = join(base, '.claude.json');
    const answers = (projects: Record<string, boolean>) => {
      writeFileSync(config, JSON.stringify({ projects: Object.fromEntries(Object.entries(projects).map(([key, yes]) => [key, { hasTrustDialogAccepted: yes }])) }));
      return (cwd: string) => isTrusted(cwd, config);
    };
    return { base, root, plain, worktree, answers };
  }
  const otherDrive = (path: string): string => (path[0] === path[0]!.toUpperCase() ? path[0]!.toLowerCase() : path[0]!.toUpperCase()) + path.slice(1);

  it('finds the key written with /, in and outside git', () => {
    const { root, plain, worktree, answers } = setup();
    const trusted = answers({ [claudeKey(root)]: true, [claudeKey(plain)]: true });
    for (const cwd of [root, `${root}\\`, join(root, 'pkg'), worktree, plain, join(plain, 'deeper')]) expect(trusted(cwd), cwd).toBe(true);
  });

  it('reads no other form of the key: what Claude Code asks about is not trusted', () => {
    const { root, plain, answers } = setup();
    for (const folder of [root, plain]) {
      expect(answers({ [folder]: true })(folder)).toBe(false);
      expect(answers({ [otherDrive(claudeKey(folder))]: true })(folder)).toBe(false);
      // A "no" under the key it reads is not overruled by an old "yes" under another.
      expect(answers({ [claudeKey(folder)]: false, [folder]: true, [otherDrive(claudeKey(folder))]: true })(folder)).toBe(false);
      expect(answers({ [claudeKey(folder).toUpperCase()]: true })(folder)).toBe(false);
    }
  });

  it('takes the drive letter the folder was opened with, a worktree and a subfolder included', () => {
    const { root, plain, worktree, answers } = setup();
    const trusted = answers({ [otherDrive(claudeKey(root))]: true, [otherDrive(claudeKey(plain))]: true });
    for (const cwd of [root, join(root, 'pkg'), worktree, plain, join(plain, 'deeper')]) {
      expect(trusted(otherDrive(cwd)), cwd).toBe(true);
      expect(trusted(cwd), cwd).toBe(false);
    }
  });

  it('takes the names as the disk has them, however they were typed', () => {
    const { base, root, plain, answers } = setup();
    const trusted = answers({ [claudeKey(root)]: true, [claudeKey(plain)]: true });
    expect(trusted(join(base, 'SHOP'))).toBe(true);
    expect(trusted(join(base, 'Shop', 'PKG'))).toBe(true);
    expect(trusted(join(base, 'NOTES', 'Deeper'))).toBe(true);
  });

  it('keeps a short name as it was typed, which Claude Code does not expand', () => {
    const { base, answers } = setup();
    const long = join(base, 'averylongfoldername');
    mkdirSync(long);
    // The same name where the volume makes no short ones, and then there is nothing to tell apart.
    const short = execSync(`for %I in ("${long}") do @echo %~sI`, { encoding: 'utf8' }).trim();
    expect(answers({ [claudeKey(short)]: true })(short)).toBe(true);
  });

  it('follows a junction to the key of its target, and trusts no neighbour', () => {
    const { base, root, plain, answers } = setup();
    symlinkSync(root, join(base, 'shop-link'), 'junction');
    symlinkSync(plain, join(base, 'notes-link'), 'junction');
    const trusted = answers({ [claudeKey(root)]: true, [claudeKey(plain)]: true });
    expect(trusted(join(base, 'shop-link'))).toBe(true);
    expect(trusted(join(base, 'notes-link', 'deeper'))).toBe(true);
    expect(answers({ [claudeKey(join(base, 'shop-link'))]: true })(join(base, 'shop-link'))).toBe(false);
    const sibling = join(base, 'shop2');
    mkdirSync(sibling);
    expect(answers({ [claudeKey(root)]: true })(sibling)).toBe(false);
    expect(answers({ [claudeKey(root)]: true })(base)).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('a backslash outside Windows', () => {
  it('is part of a name', () => {
    const base = realpathSync(tmpDir('rein-trust-slash-'));
    mkdirSync(join(base, 'a\\b'));
    mkdirSync(join(base, 'a', 'b'), { recursive: true });
    const config = join(base, '.claude.json');
    writeFileSync(config, JSON.stringify({ projects: { [join(base, 'a\\b')]: { hasTrustDialogAccepted: true } } }));
    expect(isTrusted(join(base, 'a\\b'), config)).toBe(true);
    expect(isTrusted(join(base, 'a', 'b'), config)).toBe(false);
  });
});

