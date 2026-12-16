/**
 * The files of a team's quota meter (ADR 0013): `<run>/quota/<member>.json`, which each session's status
 * line writes and every rein process reads. A member can write there, so a file is read only as a regular
 * file of a few bytes: never through a link, never a named pipe (opening one for reading would block).
 */
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { plain, safeRead, type Unreadable } from '../fs-util.js';
import { parseReading, type QuotaReading } from '../shared/quota.js';
import { runDir } from './registry.js';

/** `<run>/quota`, next to the run's record. */
export function quotaDir(run: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(runDir(run, env), 'quota');
}

export interface Meters {
  readings: QuotaReading[];
  /** The files that were ignored and why, for the person to see. File names are made safe to show. */
  problems: { file: string; why: Unreadable | 'invalid' }[];
}

/**
 * The readings of the meter files in `dir`, one per member. A file that is not a regular file, is too big or
 * is not a valid reading is ignored and listed in `problems`. A folder that is not a real folder is
 * not read at all.
 */
export function readMeters(dir: string): Meters {
  const out: Meters = { readings: [], problems: [] };
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat === undefined) return out;
  if (!stat.isDirectory()) {
    out.problems.push({ file: plain(dir), why: 'not-a-file' });
    return out;
  }
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const read = safeRead(join(dir, name));
    if ('unreadable' in read) {
      out.problems.push({ file: plain(name), why: read.unreadable });
      continue;
    }
    const reading = parseReading(read.text);
    if (reading) out.readings.push(reading);
    else out.problems.push({ file: plain(name), why: 'invalid' });
  }
  return out;
}
