/**
 * The files of one run of the memory curator (ADR 0026, note of 2026-12-28), in rein's private folder of the project. The run
 * gives its server the project's key and no path: both find the files here, so no argument chooses what the server reads or writes.
 */
import { basename, join, resolve, sep } from 'node:path';
import { safeRead } from '../fs-util.js';
import { projectKeyDir } from '../project.js';
import { reviewDir } from './accepted.js';
import type { Job } from './curator-tools.js';

const MAX_JOB_BYTES = 1 << 20;

export interface CuratorFiles {
  dir: string;
  job: string;
  persona: string;
  log: string;
}

/** Where the files of the project `key` are. A key is the name of one folder, with any character a folder's name may have. */
export function curatorFiles(key: string, env: NodeJS.ProcessEnv = process.env): CuratorFiles {
  if (['', '.', '..'].includes(key) || key.includes('\0') || key !== basename(key)) throw new Error('that is not the key of a project');
  const dir = resolve(reviewDir(key, env), 'curator');
  if (!dir.startsWith(resolve(projectKeyDir(key, env)) + sep)) throw new Error('that is not the key of a project');
  return { dir, job: join(dir, 'job.json'), persona: join(dir, 'persona.md'), log: join(dir, 'calls.jsonl') };
}

/** The job rein wrote for the run of `key`; the file of its calls is by the key too, whatever the job says. */
export function readJob(key: string, env: NodeJS.ProcessEnv = process.env): Job {
  const { job, log } = curatorFiles(key, env);
  const read = safeRead(job, MAX_JOB_BYTES);
  if (!('text' in read)) throw new Error(`the job of the run cannot be read (${read.unreadable})`);
  return { ...(JSON.parse(read.text) as Omit<Job, 'log'>), log };
}
