/**
 * The review that runs by itself, asked for at a session's start and when a team's session writes a candidate (ADR 0026,
 * section 3): a process of its own, which nothing waits for, as the account of whoever asks. That process is
 * `rein memory curate --auto`, and it checks again, under its lock, whether it runs at all.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { insideSession, isAccountVar } from '../connection.js';
import type { CurateAnswer } from '../shared/memory-progress.js';
import { askedRun, claimStart, reviewDue } from './auto.js';

/** Who a review by itself asks as, and whether it may ask at all. */
export interface ReviewAccount {
  /** The `.env` profile of the session or the team (ADR 0018); left out, the user's own account. */
  profile?: string;
  /** A team whose quota limit says to stop. */
  overQuota?: boolean;
}

/** Starts `rein <args>` in `cwd` and does not wait for it. */
export type StartReview = (cwd: string, env: NodeJS.ProcessEnv, args: readonly string[]) => void;

const startProcess: StartReview = (cwd, env, args) => {
  const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
  spawn(process.execPath, [cli, ...args], { cwd, env, detached: true, stdio: 'ignore', windowsHide: true })
    .on('error', () => {})
    .unref();
};

const OF_A_SESSION = /^(?:CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SESSION_ID|REIN_TEAM_\w+|REIN_SOLO_\w+)$/;

/** A terminal's environment, from a session's: without what says it is one, and the account that was put in it. */
const outsideSession = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([name]) => !isAccountVar(name) && !OF_A_SESSION.test(name)));

/** Starts the run a person asked for in the panel, as `rein memory curate` in this session would, and says so in one word. */
export function startAsked(cwd: string, env: NodeJS.ProcessEnv, overQuota: boolean, now: Date = new Date(), start: StartReview = startProcess): CurateAnswer {
  const answer = askedRun(cwd, env, now, overQuota);
  if (answer === 'started') start(cwd, env, ['memory', 'curate']);
  return answer;
}

/** Starts the review of the project of `cwd` when one is due. Whatever fails, what asked goes on. */
export function reviewWhenDue(cwd: string, env: NodeJS.ProcessEnv, account: ReviewAccount, now: Date = new Date(), start: StartReview = startProcess): void {
  try {
    if (!reviewDue(cwd, env, now, account.overQuota) || !claimStart(cwd, env, now)) return;
    const own = insideSession(env) ? outsideSession(env) : env;
    start(cwd, own, ['memory', 'curate', '--auto', ...(account.profile ? ['--profile', account.profile] : ['--no-env'])]);
  } catch {
    // A start and a note never fail for the review.
  }
}
