import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { absoluteRulePath, leadSettings, projectRoots } from '../../src/team/lead-settings.js';
import { tmpDir } from '../fakes/tmp.js';

describe('leadSettings', () => {
  const COMMANDS = ['git commit', 'git push', 'git merge', 'git rebase', 'git reset', 'git restore', 'git checkout', 'git stash', 'npm publish', 'npm version', 'gh pr merge', 'gh release'];
  const settings = leadSettings('/repos/my app') as { hooks?: unknown; permissions: { deny: string[] } };

  // The lead writes plans, handoffs and notes itself: no hook looks at its edits, and no rule covers the project.
  it('refuses the persona files of the project and no other file, with no guard hook', () => {
    expect(settings.hooks).toBeUndefined();
    // Edit(path) rules cover Write and NotebookEdit too.
    expect(settings.permissions.deny.filter((rule) => rule.startsWith('Edit('))).toEqual(['Edit(//repos/my app/.rein/personas/**)']);
  });

  it('denies integration and destructive git commands, and not git tag, whose rule would refuse listing the tags', () => {
    expect(settings.permissions.deny.slice(1)).toEqual([...COMMANDS.map((cmd) => `Bash(${cmd}:*)`), ...COMMANDS.map((cmd) => `PowerShell(${cmd} *)`)]);
  });

  it('denies edits to the persona folders of the user and of every project, and the old context folders (ADR 0017, section 5)', () => {
    const withConfig = leadSettings('/repos/shop', { dir: '/cfg/rein', key: 'shop-4d36aa06' }) as typeof settings;
    const rules = withConfig.permissions.deny.filter((rule) => rule.startsWith('Edit(//cfg/rein'));
    expect(rules).toEqual([
      'Edit(//cfg/rein/personas/**)',
      'Edit(//cfg/rein/projects/*/personas/**)',
      'Edit(//cfg/rein/projects/shop-4d36aa06/personas/**)',
      'Edit(//cfg/rein/context/**)',
      'Edit(//cfg/rein/projects/*/context/**)',
      'Edit(//cfg/rein/projects/shop-4d36aa06/context/**)',
    ]);
    expect(withConfig.permissions.deny).toContain('Edit(//repos/shop/.rein/personas/**)');
    expect(withConfig.permissions.deny).toContain('Bash(git commit:*)');
    expect(settings.permissions.deny.some((rule) => rule.includes('/cfg/'))).toBe(false);
  });
});

describe('projectRoots', () => {
  const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'ignore' });

  it('is the git repository a team opened in a subfolder is in, so the persona files at its root are denied', () => {
    const repo = realpathSync(tmpDir('rein-root-'));
    execFileSync('git', ['init', '-q', repo]);
    mkdirSync(join(repo, 'packages', 'app'), { recursive: true });
    expect(projectRoots(join(repo, 'packages', 'app'))).toEqual([repo]);
    expect(projectRoots(repo)).toEqual([repo]);
  });

  it('is the folder itself outside git, or when it does not exist', () => {
    const plain = realpathSync(tmpDir('rein-root-'));
    expect(projectRoots(plain)).toEqual([plain]);
    expect(projectRoots('/nonexistent/rein/project')).toEqual(['/nonexistent/rein/project']);
  });

  it('includes the main checkout when the team opened in a linked worktree, so its persona files are denied too', () => {
    const base = realpathSync(tmpDir('rein-root-'));
    const repo = join(base, 'main');
    const linked = join(base, 'linked');
    execFileSync('git', ['init', '-q', repo]);
    gitIn(repo, 'commit', '-q', '--allow-empty', '-m', 'first');
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'side', linked);
    mkdirSync(join(linked, 'pkg'));
    expect(projectRoots(join(linked, 'pkg'))).toEqual([linked, repo]);
    const deny = (leadSettings(projectRoots(linked)) as { permissions: { deny: string[] } }).permissions.deny;
    expect(deny).toContain(`Edit(${absoluteRulePath(repo)}/.rein/personas/**)`);
    expect(deny).toContain(`Edit(${absoluteRulePath(linked)}/.rein/personas/**)`);
  });

  it('asks about the folder, not about the repository GIT_DIR names', () => {
    const base = realpathSync(tmpDir('rein-root-'));
    const mine = join(base, 'mine');
    const other = join(base, 'other');
    execFileSync('git', ['init', '-q', mine]);
    execFileSync('git', ['init', '-q', other]);
    const saved = { dir: process.env.GIT_DIR, tree: process.env.GIT_WORK_TREE };
    process.env.GIT_DIR = join(other, '.git');
    process.env.GIT_WORK_TREE = other;
    try {
      expect(projectRoots(mine)).toEqual([mine]);
    } finally {
      for (const [name, value] of [['GIT_DIR', saved.dir], ['GIT_WORK_TREE', saved.tree]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
