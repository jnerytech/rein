/**
 * What Claude Code runs around a compaction (ADR 0030). `before`, at `PreCompact`: prints the instructions for the
 * summary. `after [<folder> [<base>]]`, at `SessionStart` with the source `compact`: prints the state of git in the
 * folder, by default the one the session is in. It always exits 0: a 2 would stop the compaction.
 */
import { randomBytes } from 'node:crypto';
import { stateAfter, summaryInstructions } from '../compaction.js';

// Before `git` starts: Windows must not look for it, or for what it starts, in the project's folder.
if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath ??= '1';

const [when, folder, base] = process.argv.slice(2);
try {
  if (when === 'before') process.stdout.write(`${summaryInstructions()}\n`);
  if (when === 'after') process.stdout.write(stateAfter({ folder: folder ?? process.cwd(), base }, randomBytes(3).toString('hex')));
} catch {
  // The compaction goes on without it.
}
