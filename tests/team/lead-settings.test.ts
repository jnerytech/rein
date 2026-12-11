import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { refusal } from '../../src/hooks/lead-guard.js';
import { leadEnv, leadSettings, leadWritableDir, projectRoot } from '../../src/team/lead-settings.js';

describe('leadSettings', () => {
  const settings = leadSettings('/repos/my app', '/usr/bin/node', '/opt/rein/dist/hooks/lead-guard.js') as {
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
    ]);
  });

  it('quotes paths with spaces for the shell, and points at the built guard by default', () => {
    const quoted = leadSettings('/r', "/my node/node", "/it's/guard.js") as typeof settings;
    expect(quoted.hooks.PreToolUse[0]!.hooks[0]!.command).toBe(`'/my node/node' '/it'\\''s/guard.js' || exit 2`);
    const command = (leadSettings('/r') as typeof settings).hooks.PreToolUse[0]!.hooks[0]!.command;
    expect(command).toMatch(/\/hooks\/lead-guard\.js \|\| exit 2$/);
    expect(command.startsWith(process.execPath)).toBe(true);
  });

  it('refuses the edit when the guard cannot run: only exit 2 blocks a tool', () => {
    const status = (node: string, guard: string) => {
      const { command } = (leadSettings('/r', node, guard) as typeof settings).hooks.PreToolUse[0]!.hooks[0]!;
      return spawnSync('sh', ['-c', command], { input: '{}', encoding: 'utf8' }).status;
    };
    expect(status(process.execPath, '/nonexistent/lead-guard.js')).toBe(2);
    expect(status('/nonexistent/node', '/nonexistent/lead-guard.js')).toBe(2);
    // A guard that runs and allows still allows.
    const allows = join(mkdtempSync(join(tmpdir(), 'rein-guard-')), 'allows.js');
    writeFileSync(allows, '');
    expect(status(process.execPath, allows)).toBe(0);
  });

  it("gives the writable folder, this project's only, through the environment", () => {
    const writable = leadWritableDir('/nonexistent/src/shop', { XDG_CONFIG_HOME: '/cfg' });
    expect(writable).toBe('/cfg/rein/projects/shop-4d36aa06');
    expect(leadEnv(writable)).toEqual({ REIN_LEAD_WRITABLE: writable });
    // Not another project's folder, nor the user's context for every project (ADR 0003, D4).
    const edit = (file_path: string) => refusal({ tool_input: { file_path } }, writable);
    expect(edit(`${writable}/context/all.md`)).toBeUndefined();
    for (const path of ['/cfg/rein/projects/other-12345678/context/all.md', '/cfg/rein/context/all.md', '/cfg/rein/projects/x.md']) {
      expect(edit(path)).toContain('rein: the lead does not edit files');
    }
  });
});

describe('projectRoot', () => {
  it('is the git repository a team opened in a subfolder is in, so the whole repository is denied', () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'rein-root-')));
    execFileSync('git', ['init', '-q', repo]);
    mkdirSync(join(repo, 'packages', 'app'), { recursive: true });
    expect(projectRoot(join(repo, 'packages', 'app'))).toBe(repo);
    expect(projectRoot(repo)).toBe(repo);
  });

  it('is the folder itself outside git, or when it does not exist', () => {
    const plain = realpathSync(mkdtempSync(join(tmpdir(), 'rein-root-')));
    expect(projectRoot(plain)).toBe(plain);
    expect(projectRoot('/nonexistent/rein/project')).toBe('/nonexistent/rein/project');
  });
});
