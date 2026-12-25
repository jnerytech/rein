/**
 * `<run>/lead-end.json`: how the lead in tmux ended, written by its process and read by the terminal that waits on it
 * (ADR 0027, sections 2 and 5). A member can write the file, so little is taken from it.
 */
import { existsSync, rmSync } from 'node:fs';
import { constants } from 'node:os';
import { join } from 'node:path';
import { safeRead, writeJsonAtomic } from '../fs-util.js';
import type { SessionEnd } from '../launch.js';
import { runDir } from './registry.js';

/** The signals that end a session; a name outside them is not taken. */
const SIGNALS: readonly NodeJS.Signals[] = ['SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGABRT', 'SIGKILL', 'SIGSEGV', 'SIGPIPE', 'SIGTERM'];

const endFile = (run: string, env: NodeJS.ProcessEnv): string => join(runDir(run, env), 'lead-end.json');

/** Writes nothing for a run that is gone. Best effort: a lead ends all the same. */
export function writeLeadEnd(run: string, end: SessionEnd, now: Date, env: NodeJS.ProcessEnv): void {
  try {
    if (existsSync(runDir(run, env))) writeJsonAtomic(endFile(run, env), { ...end, at: now.toISOString() });
  } catch {
    // The terminal then says it does not know how the lead ended.
  }
}

/** Before a lead starts: what an earlier one left says nothing of this one. */
export function removeLeadEnd(run: string, env: NodeJS.ProcessEnv): void {
  rmSync(endFile(run, env), { force: true });
}

/**
 * The exit code the lead ended with, 128 plus its number for a signal: never a signal to raise on this rein.
 * Undefined when the file does not say, or is not a file rein would write.
 */
export function readLeadEnd(run: string, env: NodeJS.ProcessEnv): number | undefined {
  const read = safeRead(endFile(run, env));
  if (!('text' in read)) return undefined;
  let end: { code?: unknown; signal?: unknown };
  try {
    end = JSON.parse(read.text) ?? {};
  } catch {
    return undefined;
  }
  const signal = SIGNALS.find((name) => name === end.signal);
  if (signal) return 128 + constants.signals[signal];
  const { code } = end;
  return typeof code === 'number' && Number.isInteger(code) && code >= 0 && code <= 255 ? code : undefined;
}
