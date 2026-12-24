/**
 * The automatic resume of a team's quota limit (ADR 0013, decision 6): when a held team's window resets, whether the
 * rein may free it by itself (the five conditions), and bringing back the members whose session was closed.
 * The verdict is pure; the watchers in `quota-watch.ts` write what it says into the record under the run's lock.
 */
import { levelRank, QUOTA_WINDOWS, RESUME_GAP_MS, type QuotaOptions, type QuotaState, type ResumeBlock } from '../shared/quota.js';
import { DEFAULT_MAX_RESUMES, DEFAULT_MAX_WAIT_HOURS, DEFAULT_RESUME } from '../shared/quota.js';
import { textsFor } from '../menu-texts.js';
import { loadPersonas, projectPersonaDir } from '../personas.js';
import { privatePersonasOf } from '../project.js';
import { checkTeamAccount } from './account.js';
import type { TeamPorts } from './ports.js';
import { checkPersonas, planResume, planResumeSteps } from './resume.js';
import { runPlan } from './plan.js';
import { sessionResumeId } from './session-args.js';
import { requireTrustedMembers } from './start.js';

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
  if ((quota.resume ?? DEFAULT_RESUME) === 'manual') return { go: false, reason: 'manual' };
  const reset = latestReset(state);
  const waitMs = (quota.maxWaitHours ?? DEFAULT_MAX_WAIT_HOURS) * 3_600_000;
  if (reset === undefined || reset - (state.since ?? at) > waitMs) return { go: false, reason: 'wait' };
  if ((state.resumes ?? 0) >= (quota.maxResumes ?? DEFAULT_MAX_RESUMES)) return { go: false, reason: 'resumes' };
  // A time in the future is not a resume that happened: it is ignored.
  if (state.lastResumeAt !== undefined && state.lastResumeAt <= at && at - state.lastResumeAt <= RESUME_GAP_MS) return { go: false, reason: 'recent' };
  return { go: true };
}

/**
 * Brings back the members whose session is closed (the hard brake, a reboot of one session), with the steps of
 * `rein team resume` and none of its questions: when it would ask one (the account, the network, a folder to trust),
 * nobody starts and `tell` says to run `rein team resume`. Only the lead's process calls it. Returns who started.
 * A team the user stopped is not brought back, whenever the stop came.
 */
export function reviveMembers(runId: string, ports: TeamPorts, tell: (message: string) => void): string[] {
  const run = ports.runs.read(runId);
  if (run.stoppedAt) return [];
  const t = textsFor(run.options.lang).quota.notice;
  const whole = planResume(run, undefined, ports);
  // A member on another program is not started yet (ADR 0021): it is left out of the plan, and the lead is told that.
  const other = whole.members.filter((p) => p.action !== 'keep' && p.member.program !== undefined);
  const decision = { ...whole, members: whole.members.filter((p) => !other.includes(p)) };
  const note = other.length > 0 ? t.reviveOtherProgram(other.map((p) => p.member.name).join(', ')) : undefined;
  // One message: tmux shows one at a time, and a second would cover the first.
  const say = (...messages: (string | undefined)[]): void => {
    const lines = [...messages, note].filter((line) => line !== undefined);
    if (lines.length > 0) tell(lines.join(' '));
  };
  const down = decision.members.filter((p) => p.action !== 'keep');
  if (down.length === 0) {
    say();
    return [];
  }
  const names = down.map((p) => p.member.name).join(', ');
  try {
    const catalog = loadPersonas(undefined, undefined, projectPersonaDir(), privatePersonasOf(process.cwd()));
    checkPersonas(run, catalog);
    // No terminal to answer in: a question that would be asked fails here instead.
    checkTeamAccount({ ...ports, ask: undefined }, { kind: 'resume', cwd: run.cwd, lang: run.options.lang, run });
    ports.host.check?.();
    requireTrustedMembers(run, down.map((p) => p.member), ports);
    const ids = new Map(down.map((p) => [p.member.name, sessionResumeId(run, p.member, ports)]));
    const result = runPlan(planResumeSteps(run, decision, catalog, ports.now().toISOString(), ids, ports, { automatic: true }), ports);
    // Stopped meanwhile: what the user did last is not answered with a report of a resume.
    if (result.stopped) return [];
    say(
      result.started.length > 0 ? t.revived(result.started.join(', ')) : undefined,
      result.unentered.length > 0 ? t.reviveFailed(result.unentered.map((u) => u.name).join(', ')) : undefined,
    );
    return result.started;
  } catch {
    say(t.reviveFailed(names));
    return [];
  }
}
