/**
 * Claude Code `SessionStart` hook of a team's sessions (ADR 0023, section 1b) and of a single session with a persona
 * (ADR 0024): prints what the session loads of the project's notes, at a start, a resume, a `/clear` and after a
 * compaction. `argv[2]` is the notes folder, `argv[3]` is `solo` in a single session.
 */
import { randomBytes } from 'node:crypto';
import { loadedNotes } from '../notes.js';

// Before `git` starts: Windows must not look for it, or for what it starts, in the project's folder.
if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath ??= '1';

const [folder, reader] = process.argv.slice(2);
try {
  if (folder) process.stdout.write(loadedNotes(folder, randomBytes(3).toString('hex'), reader === 'solo' ? 'solo' : 'team'));
} catch {
  // A hook that fails would show an error at each start: the prompt names the folder, too.
}
