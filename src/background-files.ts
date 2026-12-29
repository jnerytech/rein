/**
 * The private files of a session that starts in the background (`--bg`, ADR 0036, section 2). Claude Code keeps their paths in
 * its job and reads them again each time it starts the session over, so they outlive the rein that wrote them. A later start of
 * rein deletes those that no job names any more. A job whose file is gone does not start, so nothing runs without its settings.
 */
import { createHash } from 'node:crypto';
import { type Dirent, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { isProcessAlive } from './claude-store.js';
import { physical, reinStateDir } from './locations.js';

/** A folder of each kind, so that two files of one session never get one name. */
const KINDS = ['settings', 'mcp-files'] as const;

/** Where the files of the background sessions of claude's folder `claudeDir` are kept, in rein's state folder. */
export function backgroundFilesDir(claudeDir: string, kind: (typeof KINDS)[number], env: NodeJS.ProcessEnv = process.env): string {
  return join(reinStateDir(env), 'background', createHash('sha256').update(physical(resolve(claudeDir))).digest('hex'), kind);
}

/** The state of each job of claude's folder, as text; undefined where they cannot all be read. */
function jobs(claudeDir: string): string[] | undefined {
  const folder = join(claudeDir, 'jobs');
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const states: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      states.push(readFileSync(join(folder, entry.name, 'state.json'), 'utf8'));
    } catch (err) {
      // A job with no state yet, or one being removed, names nothing.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return undefined;
    }
  }
  return states;
}

/** Whether a job names `file`: by its name alone, since JSON writes the folders of a Windows path another way. */
const names = (state: string, file: string): boolean => state.includes(basename(file));

/** The conversations of the jobs that were started with one of `files`. */
export function backgroundSessions(claudeDir: string, files: readonly string[]): string[] {
  const ids = (jobs(claudeDir) ?? [])
    .filter((state) => files.some((file) => names(state, file)))
    .flatMap((state) => {
      try {
        const { sessionId, resumeSessionId } = JSON.parse(state) as { sessionId?: unknown; resumeSessionId?: unknown };
        return [sessionId, resumeSessionId].filter((id) => typeof id === 'string');
      } catch {
        return [];
      }
    });
  return [...new Set(ids)];
}

/** The files of `folder` that a rein which is gone wrote. */
function leftIn(folder: string): string[] {
  try {
    return readdirSync(folder)
      .filter((name) => {
        const pid = /^(\d+)-\d+\.json$/.exec(name)?.[1];
        return pid !== undefined && !isProcessAlive(Number(pid));
      })
      .map((name) => join(folder, name));
  } catch {
    return [];
  }
}

const parses = (state: string): boolean => {
  try {
    JSON.parse(state);
    return true;
  } catch {
    return false;
  }
};

/** Deletes the files that no job of claude's folder names any more. Where the jobs cannot all be read, every file stays. */
export function removeGoneBackgroundFiles(claudeDir: string, env: NodeJS.ProcessEnv = process.env): void {
  const left = KINDS.flatMap((kind) => leftIn(backgroundFilesDir(claudeDir, kind, env)));
  const states = left.length > 0 ? jobs(claudeDir) : undefined;
  // A state caught half written may be the one that names a file.
  if (!states?.every(parses)) return;
  for (const file of left) {
    if (states.some((state) => names(state, file))) continue;
    try {
      rmSync(file, { force: true });
    } catch {
      // Not a file rein wrote, or one that cannot be deleted: no reason to stop the start.
    }
  }
}
