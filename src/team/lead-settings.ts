import { fileURLToPath } from 'node:url';
import { git, repositoryRoot } from '../locations.js';
import { MEMORY_ENV } from '../hooks/lead-guard.js';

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
export function leadEnv(memory: string): Record<string, string> {
  return { [MEMORY_ENV]: memory };
}

/** `path` as a permission rule writes an absolute one: `//` first, no trailing slash; a Windows path as Claude Code matches it. */
export function absoluteRulePath(path: string): string {
  return `//${forwardSlashed(path).replace(/^\/+/, '').replace(/\/+$/, '')}`;
}

/**
 * A drive or network path of Windows as Claude Code matches it in a rule (`c/Users/…`, `//server/share/…`), the long
 * forms (`\\?\…`) included. Any other path as it is: on Linux a backslash is part of a name.
 */
function forwardSlashed(path: string): string {
  const short = path.replace(/^\\\\\?\\(UNC\\)?/i, (_, unc: string | undefined) => (unc ? '\\\\' : ''));
  if (!/^([A-Za-z]:[\\/]|\\\\)/.test(short)) return short;
  return short.replace(/\\/g, '/').replace(/^([A-Za-z]):\//, (_, drive: string) => `${drive.toLowerCase()}/`);
}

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

/** Deny rules for `commands` with any arguments, in each shell tool of Claude Code: on Windows there is `PowerShell` beside `Bash`. */
export function commandDenies(commands: readonly string[], platform: NodeJS.Platform = process.platform): string[] {
  return [...commands.map((cmd) => `Bash(${cmd}:*)`), ...(platform === 'win32' ? commands.map((cmd) => `PowerShell(${cmd} *)`) : [])];
}

/**
 * The user's persona folders and the old `context/` ones under rein's config folder `dir`: the user's own, every
 * project's (`*`, which Claude Code may not match in the middle of a path) and this project's by its key.
 */
export function configDenies(dir: string, key?: string): string[] {
  const folders = ['personas', 'context'];
  return folders.flatMap((folder) => [`${dir}/${folder}`, `${dir}/projects/*/${folder}`, ...(key ? [`${dir}/projects/${key}/${folder}`] : [])]);
}

/**
 * The `--settings` JSON that keeps a team's lead from editing the project (ADR 0004, section 2):
 * a hook that allows file edits only in Claude Code's memory folder, deny rules on the project's files in
 * case hooks are off, and deny rules for integration commands. `root` is the project's absolute path (each of them, for
 * a repository with linked worktrees);
 * `worktrees` is the folder of the run's members' worktrees (ADR 0005, section 6), when it has some. `config` is rein's
 * config folder and the project's key: the persona folders there (and the old `context/` ones) are denied too, so a
 * Bash redirection cannot write them (ADR 0017, section 5).
 */
export function leadSettings(
  root: string | readonly string[],
  node: string = process.execPath,
  guard: string = fileURLToPath(new URL('../hooks/lead-guard.js', import.meta.url)),
  worktrees?: string,
  config?: { dir: string; key?: string },
  platform: NodeJS.Platform = process.platform,
): object {
  const deny = (dir: string): string => `Edit(${absoluteRulePath(dir)}/**)`;
  const reinConfig = config ? configDenies(config.dir, config.key) : [];
  return {
    hooks: {
      // A guard that cannot run (gone after an update, say) still refuses.
      PreToolUse: [{ matcher: EDIT_TOOLS.join('|'), hooks: [scriptHook([guard], { node, guard: true, platform })] }],
    },
    permissions: {
      // One Edit rule covers every file-editing tool; Claude Code warns about Write(path) and NotebookEdit(path) rules.
      deny: [...[root].flat().map(deny), ...(worktrees ? [deny(worktrees)] : []), ...reinConfig.map(deny), ...commandDenies(LEAD_DENIED_COMMANDS, platform)],
    },
  };
}
