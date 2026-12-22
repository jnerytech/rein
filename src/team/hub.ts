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
