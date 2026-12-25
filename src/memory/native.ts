/**
 * Claude Code's own memory, which rein's sessions no longer read (ADR 0026, section 2): says so once for each project
 * that has notes there. Its files are never changed.
 */
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { claudeMemoryDir } from '../claude-store.js';
import { writeFileAtomic } from '../fs-util.js';
import { lookupProject, projectKeyDir } from '../project.js';

/** The index of Claude Code's memory, which is not one of its notes. */
const INDEX = 'MEMORY.md';

/** How many notes Claude Code's memory has in `folder`; an index with something in it counts as one where there is no other. */
function countNotes(folder: string): number {
  try {
    const notes = readdirSync(folder).filter((name) => name.endsWith('.md') && name !== INDEX).length;
    return notes || (statSync(join(folder, INDEX)).size > 0 ? 1 : 0);
  } catch {
    return 0;
  }
}

/** Calls `say` the first time the project of `cwd` is started with notes in Claude Code's memory. */
export function sayNativeMemory(cwd: string, env: NodeJS.ProcessEnv, say: (count: number, folder: string) => void): void {
  const dir = projectKeyDir(lookupProject(cwd, env).key, env);
  const told = join(dir, 'native-memory-told');
  if (existsSync(told)) return;
  const folder = claudeMemoryDir(cwd, env);
  const count = countNotes(folder);
  if (!count) return;
  say(count, folder);
  mkdirSync(dir, { recursive: true });
  writeFileAtomic(told, '');
}
