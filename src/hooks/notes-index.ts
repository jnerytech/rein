/**
 * Claude Code `SessionStart` hook of a team's sessions (ADR 0023, section 1b) and of a single session with a persona
 * (ADR 0024): prints what the session loads of the project's notes, at a start, a resume, a `/clear` and after a
 * compaction. `argv[2]` is the notes folder, `argv[3]` is `solo` in a single session, whose Bash commands it also tells
 * the session's id. `argv[4]` is the project's key, by which the facts this machine accepted are told apart: they are
 * printed before the notes, and no other (ADR 0026, section 5).
 */
import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { loadedFacts } from '../memory/accepted.js';
import { loadedNotes, SOLO_SESSION_ENV } from '../notes.js';

// Before `git` starts: Windows must not look for it, or for what it starts, in the project's folder.
if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath ??= '1';

const [folder, reader, key] = process.argv.slice(2);
// Claude Code runs this file before each Bash command of the session. Where it gives none, `rein note` checks no id.
const envFile = process.env.CLAUDE_ENV_FILE;
if (reader === 'solo' && envFile) {
  try {
    const { session_id: id } = JSON.parse(readFileSync(0, 'utf8')) as { session_id?: unknown };
    // A shell runs the line: only what is no more than a name goes in it.
    if (typeof id === 'string' && /^[\w-]+$/.test(id)) appendFileSync(envFile, `export ${SOLO_SESSION_ENV}=${id}\n`);
  } catch {
    // The notes are still to be printed.
  }
}
try {
  if (folder && key) process.stdout.write(loadedFacts(folder, key, randomBytes(3).toString('hex')));
} catch {
  // As below: without them the session still has its notes.
}
try {
  if (folder) process.stdout.write(loadedNotes(folder, randomBytes(3).toString('hex'), reader === 'solo' ? 'solo' : 'team'));
} catch {
  // A hook that fails would show an error at each start: the prompt names the folder, too.
}
