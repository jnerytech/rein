/**
 * What stops a team with a quota limit from starting: a setting that turns hooks off (ADR 0013, decision 5).
 * The limit's stop is a hook in every session's `--settings`; a user's `"disableAllHooks": true` turns it
 * off and rein does not override it, so the start and the resume say so and stop. src/claude-settings.ts reads
 * the files.
 */

import { UsageError } from '../errors.js';
import { hooksBlock, managedSettingsFile } from '../claude-settings.js';
import { claudeConfigDir } from '../claude-store.js';
import { textsFor } from '../menu-texts.js';

/**
 * Stops the start or the resume of a team with a quota limit when a setting turns its hooks off. A team
 * without a limit is not looked at. `claudeDir` is the team's Claude folder (its profile's, else the user's).
 */
export function refuseHooksOff(hasLimit: boolean, cwd: string, lang: string, env: NodeJS.ProcessEnv, claudeDir: string = claudeConfigDir(env), managed?: string, repoOnly?: boolean): void {
  if (!hasLimit) return;
  const found = hooksBlock(claudeDir, cwd, managed ?? managedSettingsFile(), repoOnly);
  if (!found) return;
  const t = textsFor(lang).quota;
  throw new UsageError(found.kind === 'disableAllHooks' ? t.hooksOff(found.file) : t.managedHooksOnly(found.file));
}
