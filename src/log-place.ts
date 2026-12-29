/**
 * Where a project's logs go (ADR 0035): `logs/` of its `.rein/`, or of its private folder in external mode. rein makes
 * neither for the log: with none there, a run is logged in rein's state folder.
 */
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { lookupProject, projectKeyDir } from './project.js';
import { readStorage, REIN_DIR } from './storage.js';

export function projectLogsDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  try {
    const { root, key } = lookupProject(cwd, env);
    if (readStorage(root).mode === 'external') {
      const own = projectKeyDir(key, env);
      return existsSync(own) ? join(own, 'logs') : undefined;
    }
    // A link too: `prepareLogs` says so, and writes nothing through it.
    return lstatSync(join(root, REIN_DIR), { throwIfNoEntry: false }) ? join(root, REIN_DIR, 'logs') : undefined;
  } catch {
    return undefined;
  }
}
