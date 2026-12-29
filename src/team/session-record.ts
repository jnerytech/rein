import { readFileSync } from 'node:fs';
import { globalInstructions } from '../bring.js';
import { contextPaths, projectPersonaFiles, readContextFile, readPersonaText } from '../context.js';
import { checkoutRoot } from '../locations.js';
import { writeJsonAtomic } from '../fs-util.js';
import { lookupProject } from '../project.js';
import { contextDigest, contextText, type SessionContext } from '../shared/context-digest.js';
import { parseSessionRecord, SESSION_SCHEMA_VERSION, sessionRecordPath, type SessionRecord } from '../shared/session-record.js';
import { stateDir } from './registry.js';

/** The digest of what `files` give a session now; one that cannot be used gives nothing, as at launch. */
function digestNow(files: string[]): string {
  const taken = files.flatMap((path) => {
    try {
      // A persona file is taken as the hub takes any file of the record: trimmed.
      const text = readContextFile(path) ?? contextText(readPersonaText(path) ?? '');
      return text === undefined ? [] : [{ path, text }];
    } catch {
      return [];
    }
  });
  return contextDigest(taken);
}

/** The project context a session of `persona` in `cwd` takes if it starts now; with `repoOnly`, of the user's for every project only what they brought. */
export function sessionContext(cwd: string, persona: string, env: NodeJS.ProcessEnv = process.env, repoOnly = false): SessionContext {
  const checkout = checkoutRoot(cwd);
  const { key } = lookupProject(cwd, env);
  // A project's own persona is part of what its session is told: a change to its file is a change too.
  const own = projectPersonaFiles(checkout, key, env).filter((file) => file.name === persona);
  const files = [...contextPaths(checkout, key, persona, env, globalInstructions(repoOnly, cwd, env)).map(([, path]) => path), ...own.map((file) => file.path)];
  return { files, digest: digestNow(files) };
}

/** Whether the files of a session's context give something else than when it started. */
export function isContextOutOfDate(context: SessionContext | undefined): boolean {
  return context !== undefined && digestNow(context.files) !== context.digest;
}

/**
 * Records what a session process started with, in its own file: atomic, and with no lock, since
 * only that session's process writes it. Replaces the session's previous record.
 */
export function writeSessionRecord(
  run: string,
  session: string,
  fields: { autocompact: string; context?: SessionContext; otherPrograms?: true },
  dir: string = stateDir(),
  now: Date = new Date(),
): SessionRecord {
  const record: SessionRecord = { schemaVersion: SESSION_SCHEMA_VERSION, session, startedAt: now.toISOString(), ...fields };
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
