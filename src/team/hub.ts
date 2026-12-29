import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hubEnabled } from '../command.js';

/** The rein hub mod shipped with rein: a table above the lead's prompt showing the team. */
export function hubDir(): string {
  // Works from both src/team/ (tests) and dist/team/ (installed), which sit two levels below mods/.
  return fileURLToPath(new URL('../../mods/rein-hub', import.meta.url));
}

/**
 * The `claude` arguments that load the hub into the lead: none when `REIN_HUB=off`, or when
 * the mod is missing (the team works without it).
 */
export function hubPluginArgs(env: NodeJS.ProcessEnv = process.env, dir: string = hubDir(), exists = existsSync): string[] {
  if (!hubEnabled(env) || !exists(dir)) return [];
  return ['--plugin-dir', dir];
}

/** The skill `/rein:setup` shipped with rein (ADR 0033): the lead and a single session with a persona have it, a member never. */
export function setupSkillArgs(dir: string = fileURLToPath(new URL('../../mods/rein', import.meta.url)), exists = existsSync): string[] {
  return exists(dir) ? ['--plugin-dir', dir] : [];
}

/** Where the hub reads: the run records, and the Claude Code folder of the lead (mods/rein-hub/hooks/data.ts). */
export const HUB_TEAMS_ENV = 'REIN_HUB_TEAMS_DIR';
export const HUB_CLAUDE_ENV = 'REIN_HUB_CLAUDE_DIR';

/**
 * The folders the hub is told, as rein resolved them for the lead: a mod has no `os.homedir()`, Windows sets no HOME, and
 * a Git Bash sets one of its own.
 */
export function hubFolders(teams: string, claude: string): Record<string, string> {
  return { [HUB_TEAMS_ENV]: teams, [HUB_CLAUDE_ENV]: claude };
}
