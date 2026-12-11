import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isFolderTrusted } from '../../src/team/trust.js';

describe('folder trust', () => {
  it('accepts a trusted folder or parent, refuses the rest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-trust-'));
    const config = join(dir, '.claude.json');
    writeFileSync(config, JSON.stringify({ projects: { '/repos/imgx': { hasTrustDialogAccepted: true }, '/repos/no': {} } }));
    expect(isFolderTrusted('/repos/imgx', config)).toBe(true);
    expect(isFolderTrusted('/repos/imgx/src', config)).toBe(true);
    expect(isFolderTrusted('/repos/no', config)).toBe(false);
    expect(isFolderTrusted('/elsewhere', config)).toBe(false);
    expect(isFolderTrusted('/elsewhere', join(dir, 'missing.json'))).toBe(true);
  });
});

// What Claude Code 2.1.345 did when probed (a tmux session per folder, `claude` opened in each):
// inside a git repository only the repository's root counts, a worktree included, wherever it is;
// outside git the folder or a parent counts.
describe('folder trust in git', () => {
  function setup() {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-trust-git-')));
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
      writeFileSync(config, JSON.stringify({ projects: Object.fromEntries(folders.map((f) => [f, { hasTrustDialogAccepted: true }])) }));
      return (cwd: string) => isFolderTrusted(cwd, config);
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
