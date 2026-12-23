import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { refusal } from '../../src/hooks/lead-guard.js';
import { absoluteRulePath, leadEnv, leadSettings, projectRoots, shWord } from '../../src/team/lead-settings.js';
import { tmpDir } from '../fakes/tmp.js';
import { SH } from '../fakes/machine.js';

describe('leadSettings', () => {
  const settings = leadSettings('/repos/my app', '/usr/bin/node', '/opt/rein/dist/hooks/lead-guard.js', undefined, undefined, 'linux') as {
    hooks: { PreToolUse: { matcher: string; hooks: { type: string; command: string }[] }[] };
    permissions: { deny: string[] };
  };

  it('runs the guard before every file edit', () => {
    expect(settings.hooks.PreToolUse).toEqual([
      { matcher: 'Edit|Write|NotebookEdit', hooks: [{ type: 'command', command: '/usr/bin/node /opt/rein/dist/hooks/lead-guard.js || exit 2' }] },
    ]);
  });

  it("denies edits to the project's files, by absolute path", () => {
    // Edit(path) rules cover Write and NotebookEdit too.
    expect(settings.permissions.deny[0]).toBe('Edit(//repos/my app/**)');
  });

  it('denies integration and destructive git commands', () => {
    expect(settings.permissions.deny.slice(1)).toEqual([
      'Bash(git commit:*)',
      'Bash(git push:*)',
      'Bash(git merge:*)',
      'Bash(git rebase:*)',
      'Bash(git reset:*)',
      'Bash(git restore:*)',
      'Bash(git checkout:*)',
      'Bash(git tag:*)',
      'Bash(git stash:*)',
      'Bash(npm publish:*)',
      'Bash(npm version:*)',
      'Bash(gh pr merge:*)',
      'Bash(gh release:*)',
      ...['git commit', 'git push', 'git merge', 'git rebase', 'git reset', 'git restore', 'git checkout', 'git tag', 'git stash', 'npm publish', 'npm version', 'gh pr merge', 'gh release'].map((cmd) => `PowerShell(${cmd} *)`),
    ]);
  });

  it("denies edits to the persona folders of the user and of every project, and the old context folders, for a Bash redirection too (ADR 0017, section 5)", () => {
    const withConfig = leadSettings('/repos/shop', '/usr/bin/node', '/opt/guard.js', undefined, { dir: '/cfg/rein', key: 'shop-4d36aa06' }, 'linux') as typeof settings;
    const rules = withConfig.permissions.deny.filter((rule) => rule.startsWith('Edit(//cfg/rein'));
    expect(rules).toEqual([
      'Edit(//cfg/rein/personas/**)',
      'Edit(//cfg/rein/projects/*/personas/**)',
      'Edit(//cfg/rein/projects/shop-4d36aa06/personas/**)',
      'Edit(//cfg/rein/context/**)',
      'Edit(//cfg/rein/projects/*/context/**)',
      'Edit(//cfg/rein/projects/shop-4d36aa06/context/**)',
    ]);
    // The project's files and the integration commands stay as they were.
    expect(withConfig.permissions.deny).toContain('Edit(//repos/shop/**)');
    expect(withConfig.permissions.deny).toContain('Bash(git commit:*)');
    // Without a config folder nothing is added.
    expect(settings.permissions.deny.some((rule) => rule.includes('personas'))).toBe(false);
  });

  it('quotes paths with spaces for the shell, and points at the built guard by default', () => {
    const quoted = leadSettings('/r', "/my node/node", "/it's/guard.js", undefined, undefined, 'linux') as typeof settings;
    expect(quoted.hooks.PreToolUse[0]!.hooks[0]!.command).toBe(`'/my node/node' '/it'\\''s/guard.js' || exit 2`);
    const command = (leadSettings('/r', undefined, undefined, undefined, undefined, 'linux') as typeof settings).hooks.PreToolUse[0]!.hooks[0]!.command;
    expect(command).toMatch(/[\\/]hooks[\\/]lead-guard\.js'? \|\| exit 2$/);
    expect(command.startsWith(shWord(process.execPath))).toBe(true);
  });

  it('refuses the edit when the guard cannot run: only exit 2 blocks a tool', () => {
    const status = (node: string, guard: string) => {
      const { command } = (leadSettings('/r', node, guard, undefined, undefined, 'linux') as typeof settings).hooks.PreToolUse[0]!.hooks[0]!;
      return spawnSync(SH, ['-c', command], { input: '{}', encoding: 'utf8' }).status;
    };
    expect(status(process.execPath, '/nonexistent/lead-guard.js')).toBe(2);
    expect(status('/nonexistent/node', '/nonexistent/lead-guard.js')).toBe(2);
    // A guard that runs and allows still allows.
    const allows = join(tmpDir('rein-guard-'), 'allows.js');
    writeFileSync(allows, '');
    expect(status(process.execPath, allows)).toBe(0);
  });

  it("gives the memory folder only, through the environment, and no folder for the project's context (ADR 0015, section 1)", () => {
    const memory = '/claude/projects/-shop/memory';
    expect(leadEnv(memory)).toEqual({ REIN_LEAD_MEMORY: memory });
    const edit = (file_path: string) => refusal({ tool_input: { file_path } }, memory);
    expect(edit(`${memory}/MEMORY.md`)).toBeUndefined();
    for (const path of ['/cfg/rein/projects/shop-4d36aa06/context/all.md', '/cfg/rein/projects/other-12345678/context/all.md', '/cfg/rein/context/all.md', '/cfg/rein/personas/en/all.md', '/cfg/rein/projects/shop-4d36aa06/personas/en/developer.md']) {
      expect(edit(path)).toContain('rein: the lead does not edit files');
    }
  });
});

describe('projectRoots', () => {
  const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'ignore' });

  it('is the git repository a team opened in a subfolder is in, so the whole repository is denied', () => {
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

  it('includes the main checkout when the team opened in a linked worktree, so the lead cannot edit it', () => {
    const base = realpathSync(tmpDir('rein-root-'));
    const repo = join(base, 'main');
    const linked = join(base, 'linked');
    execFileSync('git', ['init', '-q', repo]);
    gitIn(repo, 'commit', '-q', '--allow-empty', '-m', 'first');
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'side', linked);
    mkdirSync(join(linked, 'pkg'));
    expect(projectRoots(join(linked, 'pkg'))).toEqual([linked, repo]);
    const deny = (leadSettings(projectRoots(linked)) as { permissions: { deny: string[] } }).permissions.deny;
    expect(deny).toContain(`Edit(${absoluteRulePath(repo)}/**)`);
    expect(deny).toContain(`Edit(${absoluteRulePath(linked)}/**)`);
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
