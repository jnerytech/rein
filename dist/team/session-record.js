import { readFileSync } from 'node:fs';
import { checkoutRoot, contextPaths, readContextFile } from '../context.js';
import { writeJsonAtomic } from '../fs-util.js';
import { lookupProject } from '../project.js';
import { contextDigest } from '../shared/context-digest.js';
import { parseSessionRecord, SESSION_SCHEMA_VERSION, sessionRecordPath } from '../shared/session-record.js';
import { stateDir } from './registry.js';
/** The digest of what `files` give a session now; one that cannot be used gives nothing, as at launch. */
function digestNow(files) {
    const taken = files.flatMap((path) => {
        try {
            const text = readContextFile(path);
            return text === undefined ? [] : [{ path, text }];
        }
        catch {
            return [];
        }
    });
    return contextDigest(taken);
}
/** The project context a session of `persona` in `cwd` takes if it starts now. */
export function sessionContext(cwd, persona, env = process.env) {
    const files = contextPaths(checkoutRoot(cwd), lookupProject(cwd, env).key, persona, env).map(([, path]) => path);
    return { files, digest: digestNow(files) };
}
/** Whether the files of a session's context give something else than when it started. */
export function isContextOutOfDate(context) {
    return context !== undefined && digestNow(context.files) !== context.digest;
}
/**
 * Records what a session process started with, in its own file: atomic, and with no lock, since
 * only that session's process writes it. Replaces the session's previous record.
 */
export function writeSessionRecord(run, session, fields, dir = stateDir(), now = new Date()) {
    const record = { schemaVersion: SESSION_SCHEMA_VERSION, session, startedAt: now.toISOString(), ...fields };
    writeJsonAtomic(sessionRecordPath(dir, run, session), record);
    return record;
}
/** A session's record, or `undefined` when it has none (runs from before 0.15) or it is unreadable. */
export function readSessionRecord(run, session, dir = stateDir()) {
    try {
        return parseSessionRecord(JSON.parse(readFileSync(sessionRecordPath(dir, run, session), 'utf8')));
    }
    catch {
        return undefined;
    }
}
