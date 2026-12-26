/**
 * The git rein asks, as a value its callers pass along, so that a test can answer in its place; and what rein switches
 * off where it runs git over files that others write (ADR 0005).
 */
import { runGit, type GitResult } from './locations.js';

/** Runs `git <args>` in `cwd`, with `input` on its standard input. Tests run real git in temporary repositories. */
export type Git = (cwd: string, args: readonly string[], input?: string, options?: { fetch?: boolean }) => GitResult;

/** The real git. Its messages are in English, since `remove` in `team/worktree.ts` reads one. */
export function realGit(env: NodeJS.ProcessEnv = process.env): Git {
  const gitEnv: NodeJS.ProcessEnv = { ...env, LC_ALL: 'C' };
  return (cwd, args, input, options) => runGit(cwd, args, { env: gitEnv, input, ...options });
}

/**
 * What rein switches off in every git that reads a member's worktree (ADR 0005, section 9.5) or copies a folder
 * (ADR 0023): the commands that git's settings name for it to run, and going into submodules.
 */
export const SWITCHED_OFF = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false'];
