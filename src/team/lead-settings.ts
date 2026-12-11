import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WRITABLE_ENV } from '../hooks/lead-guard.js';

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

/** The folder a team's lead may write in. */
export function leadWritableDir(env: NodeJS.ProcessEnv = process.env): string {
  const configHome = env.XDG_CONFIG_HOME || join(homedir(), '.config');
  // TODO(ADR 0003, step 2): this project's folder only, `projects/<basename>-<hash8>`.
  return join(configHome, 'rein', 'projects');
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
 * case hooks are off, and deny rules for integration commands. `root` is the project's absolute path.
 */
export function leadSettings(
  root: string,
  node: string = process.execPath,
  guard: string = fileURLToPath(new URL('../hooks/lead-guard.js', import.meta.url)),
): object {
  // `//` marks an absolute path in a permission rule.
  const files = `//${root.replace(/^\/+/, '').replace(/\/+$/, '')}/**`;
  return {
    hooks: {
      PreToolUse: [{ matcher: EDIT_TOOLS.join('|'), hooks: [{ type: 'command', command: `${shWord(node)} ${shWord(guard)}` }] }],
    },
    permissions: {
      // One Edit rule covers every file-editing tool; Claude Code warns about Write(path) and NotebookEdit(path) rules.
      deny: [`Edit(${files})`, ...LEAD_DENIED_COMMANDS.map((cmd) => `Bash(${cmd}:*)`)],
    },
  };
}
