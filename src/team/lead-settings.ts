import { fileURLToPath } from 'node:url';
import { git, repositoryRoot } from '../locations.js';
import { MEMORY_ENV, WRITABLE_ENV } from '../hooks/lead-guard.js';
import { projectPrivateDir } from '../project.js';

/** Commands a team's lead may not run: integration and destructive git (ADR 0004, section 2). */
export const LEAD_DENIED_COMMANDS = [
  'git commit',
  'git push',
  'git merge',
  'git rebase',
  'git reset',
  'git restore',
  'git checkout',
  'git tag',
  'git stash',
  'npm publish',
  'npm version',
  'gh pr merge',
  'gh release',
];

export const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];

/**
 * The private context of the project `cwd` is in, `projects/<key>`: one of the two folders a team's
 * lead may write in, with Claude Code's memory (`claudeMemoryDir`).
 */
export function leadWritableDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return projectPrivateDir(cwd, env);
}

/**
 * The folders the lead must not edit: the checkout `cwd` is in and the repository's main checkout,
 * so a team opened in `repo/pkg`, or in a linked worktree, keeps the lead out of the whole repository;
 * `cwd` itself outside git. Git runs as it does for the rest of rein, in `cwd` and not where `GIT_DIR`
 * would point it.
 */
export function projectRoots(cwd: string): string[] {
  const roots = [git(cwd, 'rev-parse', '--show-toplevel'), repositoryRoot(cwd) ?? ''].filter(Boolean);
  return roots.length ? [...new Set(roots)] : [cwd];
}

/** The environment the lead's session needs for its guard. */
export function leadEnv(context: string, memory: string): Record<string, string> {
  return { [WRITABLE_ENV]: context, [MEMORY_ENV]: memory };
}

/** `path` as a permission rule writes an absolute one: `//` first, no trailing slash. */
export function absoluteRulePath(path: string): string {
  return `//${path.replace(/^\/+/, '').replace(/\/+$/, '')}`;
}

/** A word for `sh`, quoted only when it needs to be. */
export function shWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/**
 * The `--settings` JSON that keeps a team's lead from editing the project (ADR 0004, section 2):
 * a hook that allows file edits only in the writable folders, deny rules on the project's files in
 * case hooks are off, and deny rules for integration commands. `root` is the project's absolute path (each of them, for
 * a repository with linked worktrees);
 * `worktrees` is the folder of the run's members' worktrees (ADR 0005, section 6), when it has some.
 */
export function leadSettings(
  root: string | readonly string[],
  node: string = process.execPath,
  guard: string = fileURLToPath(new URL('../hooks/lead-guard.js', import.meta.url)),
  worktrees?: string,
): object {
  // Only exit 2 blocks a tool, so a guard that cannot run (gone after an update, say) must end in it.
  const command = `${shWord(node)} ${shWord(guard)} || exit 2`;
  const deny = (dir: string): string => `Edit(${absoluteRulePath(dir)}/**)`;
  return {
    hooks: {
      PreToolUse: [{ matcher: EDIT_TOOLS.join('|'), hooks: [{ type: 'command', command }] }],
    },
    permissions: {
      // One Edit rule covers every file-editing tool; Claude Code warns about Write(path) and NotebookEdit(path) rules.
      deny: [...[root].flat().map(deny), ...(worktrees ? [deny(worktrees)] : []), ...LEAD_DENIED_COMMANDS.map((cmd) => `Bash(${cmd}:*)`)],
    },
  };
}
