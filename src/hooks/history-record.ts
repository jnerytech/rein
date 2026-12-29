/**
 * Claude Code hook of the sessions rein starts with a persona, at `SessionStart`, `Stop` and `SessionEnd` (ADR 0026, note
 * of 2026-12-28, section 3): records who has seen the conversation so far. `argv[2]` is the project's key. It prints
 * nothing, and whatever fails the session goes on.
 */
import { readFileSync } from 'node:fs';
import { recordSession, type HookInput } from '../memory/history-record.js';

// Before `git` starts: Windows must not look for it, or for what it starts, in the project's folder.
if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath ??= '1';

try {
  const [key] = process.argv.slice(2);
  if (key) recordSession(key, JSON.parse(readFileSync(0, 'utf8')) as HookInput, process.env);
} catch {
  // A hook that fails would show an error at each answer. Without a record the conversation is not read.
}
