import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WRITABLE_ENV } from '../hooks/lead-guard.js';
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

const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];

/** The folder a team's lead may write in: the private context of the project `cwd` is in, `projects/<key>`. */
export function leadWritableDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return projectPrivateDir(cwd, env);
}

/**
 * The folder the lead must not edit: the git repository `cwd` is in, so a team opened in
 * `repo/pkg` keeps the lead out of the whole repository; `cwd` itself outside git.
 */
export function projectRoot(cwd: string): string {
  try {
    const top = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return top || cwd;
  } catch {
    return cwd;
  }
}

/** The environment the lead's session needs for its guard. */
export function leadEnv(writable: string): Record<string, string> {
  return { [WRITABLE_ENV]: writable };
}

/** A word for `sh`, quoted only when it needs to be. */
function shWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/**
 * The `--settings` JSON that keeps a team's lead from editing the project (ADR 0004, section 2):
 * a hook that allows file edits only in the writable folder, deny rules on the project's files in
 * case hooks are off, and deny rules for integration commands. `root` is the project's absolute path;
 * `worktrees` is the folder of the run's members' worktrees (ADR 0005, section 6), when it has some.
 */
export function leadSettings(
  root: string,
  node: string = process.execPath,
  guard: string = fileURLToPath(new URL('../hooks/lead-guard.js', import.meta.url)),
  worktrees?: string,
): object {
  // Only exit 2 blocks a tool, so a guard that cannot run (gone after an update, say) must end in it.
  const command = `${shWord(node)} ${shWord(guard)} || exit 2`;
  // `//` marks an absolute path in a permission rule.
  const deny = (dir: string): string => `Edit(//${dir.replace(/^\/+/, '').replace(/\/+$/, '')}/**)`;
  return {
    hooks: {
      PreToolUse: [{ matcher: EDIT_TOOLS.join('|'), hooks: [{ type: 'command', command }] }],
    },
    permissions: {
      // One Edit rule covers every file-editing tool; Claude Code warns about Write(path) and NotebookEdit(path) rules.
      deny: [deny(root), ...(worktrees ? [deny(worktrees)] : []), ...LEAD_DENIED_COMMANDS.map((cmd) => `Bash(${cmd}:*)`)],
    },
  };
}
