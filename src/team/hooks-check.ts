/**
 * What stops a team with a quota limit from starting: a setting that turns hooks off (ADR 0013, decision 5).
 * The limit's stop is a hook in every session's `--settings`; a user's `"disableAllHooks": true` turns it
 * off and rein does not override it, so the start and the resume say so and stop. src/claude-settings.ts reads
 * the files. A team without a limit starts, and is told where the guard of `.env` is off (ADR 0037).
 */

import { UsageError } from '../errors.js';
import { hooksBlock, managedSettingsFile } from '../claude-settings.js';
import { claudeConfigDir } from '../claude-store.js';
import { hooksOffMessage, hooksState } from '../hooks-off.js';
import { textsFor } from '../menu-texts.js';
import { secretsOn } from '../secret-switch.js';
import type { RunMember } from '../shared/run-record.js';
import { folderEnv, teamFolder } from './account.js';
import type { TeamPorts } from './ports.js';
import { memberCwd, type TeamRun } from './registry.js';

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

/**
 * Says where the guard of `.env` is off in the sessions a command starts: once for the team's folder, and by name for the
 * `members` whose own folder has a setting of its own. Said here, since nobody watches a member's own start.
 */
export function sayHooksOff(run: TeamRun, members: readonly RunMember[], ports: TeamPorts): void {
  if (!secretsOn(ports.env)) return;
  const { profile, lang, repoOnly } = run.options;
  const env = folderEnv(ports.env, profile ?? teamFolder(ports.env));
  const t = textsFor(lang).secret;
  const offIn = (cwd: string) => {
    const state = hooksState({ cwd, env, repoOnly });
    return state.kind === 'off' ? state.off : undefined;
  };
  const ofTeam = offIn(run.cwd);
  if (ofTeam) ports.out.show(hooksOffMessage(ofTeam, t));
  for (const member of members) {
    const cwd = memberCwd(run, member);
    if (member.program !== undefined || cwd === run.cwd) continue;
    const off = offIn(cwd);
    // The person's own file and a company's are the same for every folder.
    if (off && (off.whose === 'repository' ? ofTeam?.whose !== 'repository' : off.file !== ofTeam?.file)) ports.out.show(hooksOffMessage(off, t, member.name));
  }
}
