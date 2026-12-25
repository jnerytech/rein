import { fileURLToPath } from 'node:url';

/** Commands a team's lead may not run: integration and destructive git (ADR 0004, section 2). */
export const LEAD_DENIED_COMMANDS = [
  'git commit',
  'git push',
  'git merge',
  'git rebase',
  'git reset',
  'git restore',
  'git checkout',
  'git stash',
  'npm publish',
  'npm version',
  'gh pr merge',
  'gh release',
];

export const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];

export { absoluteRulePath } from '../claude-settings.js';

/** A word for `sh`, quoted only when it needs to be. */
export function shWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/**
 * A hook that runs one of rein's scripts with node; `words` are the script and its arguments. A `guard` that cannot run
 * refuses the tool: only exit 2 blocks, so the `sh` line ends in it. On Windows node is started with no shell, because
 * Claude Code uses PowerShell when it finds no Git Bash and PowerShell does not read that line; `onFailure` then blocks.
 */
export function scriptHook(words: readonly string[], opts: { node?: string; guard?: boolean; platform?: NodeJS.Platform } = {}): object {
  const { node = process.execPath, guard = false, platform = process.platform } = opts;
  if (platform === 'win32') return { type: 'command', command: node, args: [...words], ...(guard ? { onFailure: 'block' } : {}) };
  return { type: 'command', command: `${[node, ...words].map(shWord).join(' ')}${guard ? ' || exit 2' : ''}` };
}

/** Deny rules for `commands` with any arguments, in each shell tool of Claude Code: `PowerShell` may be there beside `Bash`, on any system. */
export function commandDenies(commands: readonly string[]): string[] {
  return [...commands.map((cmd) => `Bash(${cmd}:*)`), ...commands.map((cmd) => `PowerShell(${cmd} *)`)];
}

/**
 * The `--settings` JSON of a team's lead (ADR 0004, section 2): deny rules on the commands that integrate, which are
 * devops's. The lead writes files as any session does; its persona leaves product code to the members.
 */
export function leadSettings(): object {
  return { permissions: { deny: commandDenies(LEAD_DENIED_COMMANDS) } };
}
