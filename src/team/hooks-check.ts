/**
 * What stops a team with a quota limit from starting: a setting that turns hooks off (ADR 0013, decision 5).
 * The limit's stop is a hook in every session's `--settings`; a user's `"disableAllHooks": true` turns it
 * off and rein does not override it, so the start and the resume say so and stop. Pure reading of a few
 * files: nothing is written, and a file that is missing, too big or not JSON counts as "not set", and a
 * link is followed, as Claude Code does (dotfiles keep settings as links); one that leads nowhere is missing.
 */

import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError } from '../args.js';
import { claudeConfigDir } from '../claude-store.js';
import { safeRead } from '../fs-util.js';
import { textsFor } from '../menu-texts.js';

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

/** Rules in `permissions.allow` that let a tool run anywhere without asking. */
const BROAD_ALLOW = ['Bash', 'Bash(*)', 'Edit', 'Edit(*)', 'Write', 'Write(*)'];

/**
 * The broad rules the user's own settings allow (`Bash(*)`, `Edit(*)` and the like) and the file that has them. Under
 * `--setting-sources user` they still apply, so a `default` session stops asking for what they cover (ADR 0015); the
 * `--settings` deny rules of rein win over them. Undefined when there is none.
 */
export function broadAllow(claudeDir: string): { file: string; rules: string[] } | undefined {
  const file = join(claudeDir, 'settings.json');
  const permissions = settingsOf(file)?.permissions;
  const allow = typeof permissions === 'object' && permissions !== null ? (permissions as { allow?: unknown }).allow : undefined;
  const rules = Array.isArray(allow) ? BROAD_ALLOW.filter((rule) => allow.includes(rule)) : [];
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
