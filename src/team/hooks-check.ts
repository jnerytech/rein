/**
 * What stops a team with a quota limit from starting: a setting that turns hooks off (ADR 0013, decision 5).
 * The limit's stop is a hook in every session's `--settings`; a user's `"disableAllHooks": true` turns it
 * off and rein does not override it, so the start and the resume say so and stop. Pure reading of a few
 * files: nothing is written, and a file that is missing, too big or not JSON counts as "not set", and a
 * link is followed, as Claude Code does (dotfiles keep settings as links); one that leads nowhere is missing.
 */

import { realpathSync } from 'node:fs';
import { join, posix } from 'node:path';
import { UsageError } from '../args.js';
import { claudeConfigDir } from '../claude-store.js';
import { home } from '../locations.js';
import { safeRead } from '../fs-util.js';
import { textsFor } from '../menu-texts.js';
import { absoluteRulePath } from './lead-settings.js';

/** A settings file is a few KB; 256 KB is far above any real one and keeps a huge file from being read. */
const MAX_SETTINGS_BYTES = 256 * 1024;

/** Claude Code's managed settings file of this platform, where it has one that rein knows. */
export function managedSettingsFile(platform: NodeJS.Platform = process.platform): string | undefined {
  if (platform === 'linux') return '/etc/claude-code/managed-settings.json';
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
  return undefined;
}

/** The settings a file holds, or undefined when it is not a readable regular file with a JSON object. */
function settingsOf(file: string): Record<string, unknown> | undefined {
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    return undefined;
  }
  const read = safeRead(real, MAX_SETTINGS_BYTES);
  if (!('text' in read)) return undefined;
  try {
    const data: unknown = JSON.parse(read.text);
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** What turns the quota's hooks off, and in which file. */
export type HooksBlock = { kind: 'disableAllHooks' | 'allowManagedHooksOnly'; file: string };

/**
 * The first setting that would keep the quota hooks from running: `disableAllHooks: true` in the Claude
 * folder's, the project's or the managed settings, or `allowManagedHooksOnly: true` in the managed file.
 * `claudeDir` is the folder the team's Claude Code uses; `managed` the managed file (none: not checked). Without `cwd` the
 * project's files are not read: a session started with `--setting-sources user` does not read them either.
 */
export function hooksBlock(claudeDir: string, cwd: string | undefined, managed: string | undefined = managedSettingsFile()): HooksBlock | undefined {
  const project = cwd === undefined ? [] : [join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'settings.local.json')];
  const files = [join(claudeDir, 'settings.json'), ...project, ...(managed ? [managed] : [])];
  for (const file of files) {
    if (settingsOf(file)?.disableAllHooks === true) return { kind: 'disableAllHooks', file };
  }
  if (managed && settingsOf(managed)?.allowManagedHooksOnly === true) return { kind: 'allowManagedHooksOnly', file: managed };
  return undefined;
}

/** The tools whose `allow` rules can write a file. */
const WRITE_TOOLS = ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit'];
/** Commands that write or run code: a wildcard after one of them lets it write anywhere (an open list, a known limit). */
const WRITING_COMMANDS = ['echo', 'printf', 'tee', 'cat', 'cp', 'mv', 'sed', 'dd', 'install', 'sh', 'bash', 'node', 'python', 'perl'];

/** Whether the path pattern of a rule covers something inside one of `folders` (a literal path inside, or a wildcard above). */
function coversFolder(pattern: string, folders: readonly string[], root: string | undefined): boolean {
  // Both sides as a rule writes a path, with forward slashes and `/c/…` for `C:\…`.
  const slashed = (path: string): string => absoluteRulePath(path).slice(1);
  let path = pattern.replace(/^\/\//, '/').replace(/^~(?=\/)/, () => slashed(home()));
  if (!path.startsWith('/') && root !== undefined) path = posix.join(slashed(root), path.replace(/^\.\//, ''));
  const literal = path.split('*')[0] ?? '';
  const wild = path.includes('*');
  return folders.some((written) => {
    // Windows does not tell capitals apart in a path, the drive letter included.
    const fold = /^(?:[A-Za-z]:|\\\\)/.test(written) ? (text: string) => text.toLowerCase() : (text: string) => text;
    const folder = fold(slashed(written));
    return (wild && `${folder}/`.startsWith(fold(literal))) || fold(literal).startsWith(`${folder}/`) || fold(path) === folder;
  });
}

/**
 * Whether one rule of `permissions.allow` is broad (ADR 0017, section 9): of `Bash`, `PowerShell`, `Edit`, `Write` or `NotebookEdit`, and (a)
 * with no pattern, or `*`; (b) a `Bash` pattern with a wildcard after a command that writes or runs code (`Bash(echo:*)`);
 * or (c) a path pattern that covers a persona folder.
 */
function isBroad(rule: string, folders: readonly string[], root: string | undefined): boolean {
  const match = /^(\w+)(?:\((.*)\))?$/s.exec(rule.trim());
  if (!match || !WRITE_TOOLS.includes(match[1]!)) return false;
  const tool = match[1]!;
  const pattern = match[2]?.trim();
  if (pattern === undefined || pattern === '' || pattern === '*') return true;
  // A PowerShell pattern is a command, never a path; only the rule that allows every command is told.
  if (tool === 'PowerShell') return false;
  if (tool === 'Bash') {
    const command = pattern.split(/[\s:]/)[0] ?? '';
    return WRITING_COMMANDS.includes(command) && pattern.includes('*');
  }
  return coversFolder(pattern, folders, root);
}

/**
 * The broad rules the user's own settings allow (`Bash(*)`, `Edit(*)`, `Bash(echo:*)`, a path in a persona folder, and the
 * like) and the file that has them. Under `--setting-sources user` they still apply, so a `default` session stops asking
 * for what they cover (ADR 0015); the `--settings` deny rules of rein win over them. `folders` are the persona folders
 * and `root` the project's: a path rule is read against them. Undefined when there is none.
 */
export function broadAllow(claudeDir: string, folders: readonly string[] = [], root?: string): { file: string; rules: string[] } | undefined {
  const file = join(claudeDir, 'settings.json');
  const permissions = settingsOf(file)?.permissions;
  const allow = typeof permissions === 'object' && permissions !== null ? (permissions as { allow?: unknown }).allow : undefined;
  const rules = Array.isArray(allow) ? allow.filter((rule): rule is string => typeof rule === 'string' && isBroad(rule, folders, root)) : [];
  return rules.length ? { file, rules } : undefined;
}

/**
 * Stops the start or the resume of a team with a quota limit when a setting turns its hooks off. A team
 * without a limit is not looked at. `claudeDir` is the team's Claude folder (its profile's, else the user's).
 */
export function refuseHooksOff(hasLimit: boolean, cwd: string, lang: string, env: NodeJS.ProcessEnv, claudeDir: string = claudeConfigDir(env), managed?: string): void {
  if (!hasLimit) return;
  const found = hooksBlock(claudeDir, cwd, managed ?? managedSettingsFile());
  if (!found) return;
  const t = textsFor(lang).quota;
  throw new UsageError(found.kind === 'disableAllHooks' ? t.hooksOff(found.file) : t.managedHooksOnly(found.file));
}
