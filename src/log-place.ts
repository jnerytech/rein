/**
 * Where a project's logs go (ADR 0035): `logs/` of its `.rein/`, or of its private folder in external mode. rein makes
 * neither for the log: with none there, a run is logged in rein's state folder.
 */
import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lookupProject, projectKeyDir } from './project.js';
import { readStorage, REIN_DIR } from './storage.js';

/** Where the logs of the project of `cwd` go, whether or not its folder is there yet. */
export function projectLogsPlace(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  try {
    const { root, key } = lookupProject(cwd, env);
    return readStorage(root).mode === 'external' ? join(projectKeyDir(key, env), 'logs') : join(root, REIN_DIR, 'logs');
  } catch {
    return undefined;
  }
}

/** The same, once the `.rein/` or private folder it is in is there; a link too, which `prepareLogs` says and writes nothing through. */
export function projectLogsDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dir = projectLogsPlace(cwd, env);
  return dir !== undefined && lstatSync(dirname(dir), { throwIfNoEntry: false }) ? dir : undefined;
}
