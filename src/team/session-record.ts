import { readFileSync } from 'node:fs';
import { writeJsonAtomic } from '../fs-util.js';
import { parseSessionRecord, SESSION_SCHEMA_VERSION, sessionRecordPath, type SessionRecord } from '../shared/session-record.js';
import { stateDir } from './registry.js';

/**
 * Records what a session process started with, in its own file: atomic, and with no lock, since
 * only that session's process writes it. Replaces the session's previous record.
 */
export function writeSessionRecord(
  run: string,
  session: string,
  fields: { autocompact: string },
  dir: string = stateDir(),
  now: Date = new Date(),
): SessionRecord {
  const record: SessionRecord = { schemaVersion: SESSION_SCHEMA_VERSION, session, startedAt: now.toISOString(), autocompact: fields.autocompact };
  writeJsonAtomic(sessionRecordPath(dir, run, session), record);
  return record;
}

/** A session's record, or `undefined` when it has none (runs from before 0.15) or it is unreadable. */
export function readSessionRecord(run: string, session: string, dir: string = stateDir()): SessionRecord | undefined {
  try {
    return parseSessionRecord(JSON.parse(readFileSync(sessionRecordPath(dir, run, session), 'utf8')));
  } catch {
    return undefined;
  }
}
