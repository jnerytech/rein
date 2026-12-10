import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hubEnabled } from '../command.js';
/** The rein hub mod shipped with rein: a pane beside the coordinator's chat showing the team. */
export function hubDir() {
    // Works from both src/team/ (tests) and dist/team/ (installed), which sit two levels below mods/.
    return fileURLToPath(new URL('../../mods/rein-hub', import.meta.url));
}
/**
 * The `claude` arguments that load the hub into the coordinator: none when `REIN_HUB=off`, or when
 * the mod is missing (the team works without it).
 */
export function hubPluginArgs(env = process.env, dir = hubDir(), exists = existsSync) {
    if (!hubEnabled(env) || !exists(dir))
        return [];
    return ['--plugin-dir', dir];
}
