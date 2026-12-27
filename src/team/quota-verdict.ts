/**
 * What a held team's state says about the automatic resume (ADR 0013, decision 6): the windows that hold it, when the
 * last of them resets, and whether the rein may free it by itself then. Pure, so that the watcher and what starts the
 * sessions again both read it without either importing the other.
 */
import { levelRank, QUOTA_WINDOWS, RESUME_GAP_MS, type QuotaOptions, type QuotaState, type ResumeBlock } from '../shared/quota.js';
import { DEFAULT_MAX_RESUMES, DEFAULT_MAX_WAIT_HOURS, DEFAULT_RESUME } from '../shared/quota.js';

/** The windows that hold the team: those whose own level is `checkpoint` or higher. */
export function causingWindows(state: QuotaState): { window: string; resetsAt?: number }[] {
  return QUOTA_WINDOWS.filter((w) => state.windows[w] && levelRank(state.windows[w]!.level) >= levelRank('checkpoint')).map((w) => ({ window: w, resetsAt: state.windows[w]!.resetsAt }));
}

/** When the last window that holds the team resets; undefined when one of them has no reset time (it cannot be waited for). */
export function latestReset(state: QuotaState): number | undefined {
  const causing = causingWindows(state);
  if (causing.length === 0 || causing.some((c) => c.resetsAt === undefined)) return undefined;
  return Math.max(...causing.map((c) => c.resetsAt!));
}

export type ResumeVerdict = { go: true } | { go: false; reason: ResumeBlock };

/**
 * Conditions 2 to 4 for a held `state` at time `at`: `resume: auto`, a wait of at most `maxWaitHours` from the stop to
 * the last reset, fewer than `maxResumes` resumes done, and more than 30 minutes since the last one. (Condition 1,
 * the reset itself, and 5, a process that is up, are the caller's.)
 */
export function resumeVerdict(state: QuotaState, quota: QuotaOptions, at: number): ResumeVerdict {
  // Money has no reset, so a team the ceiling holds, alone or with a window, is the user's to free.
  if (levelRank(state.windows.usd?.level ?? 'ok') >= levelRank('checkpoint')) return { go: false, reason: 'spent' };
  if ((quota.resume ?? DEFAULT_RESUME) === 'manual') return { go: false, reason: 'manual' };
  const reset = latestReset(state);
  const waitMs = (quota.maxWaitHours ?? DEFAULT_MAX_WAIT_HOURS) * 3_600_000;
  if (reset === undefined || reset - (state.since ?? at) > waitMs) return { go: false, reason: 'wait' };
  if ((state.resumes ?? 0) >= (quota.maxResumes ?? DEFAULT_MAX_RESUMES)) return { go: false, reason: 'resumes' };
  // A time in the future is not a resume that happened: it is ignored.
  if (state.lastResumeAt !== undefined && state.lastResumeAt <= at && at - state.lastResumeAt <= RESUME_GAP_MS) return { go: false, reason: 'recent' };
  return { go: true };
}
