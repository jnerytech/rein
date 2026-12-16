/**
 * A team's quota limit, first delivery (ADR 0013): the meter in each session's `--settings`, the notes at
 * the start, `rein team quota` to see and change the limit, and the one function that writes `options.quota`
 * of a running team. That function is where the rule lives that a Claude Code session, or a command with
 * no terminal to answer in, cannot loosen a limit: the menu and a saved team file reach the record through
 * it too, so none of them goes around the rule.
 */
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { RefusedError, UsageError } from '../args.js';
import { insideSession } from '../connection.js';
import { safeRead } from '../fs-util.js';
import { reinStateDir } from '../locations.js';
import { textsFor } from '../menu-texts.js';
import {
  applyQuotaChange,
  cleanState,
  DEFAULT_MAX_RESUMES,
  DEFAULT_MAX_WAIT_HOURS,
  DEFAULT_RESUME,
  loosening,
  marginsFor,
  normalizeQuota,
  QUOTA_WINDOWS,
  quotaLevel,
  QuotaError,
  thresholds,
  type QuotaChange,
  type QuotaOptions,
} from '../shared/quota.js';
import { shWord } from './lead-settings.js';
import type { TeamPorts } from './ports.js';
import { quotaDir, readMeters } from './quota-files.js';
import { refuseOlder, type TeamRun } from './registry.js';

/** How often a session's status line runs while the session is idle, in seconds. */
const REFRESH_SECONDS = 30;

/** The run's quota options when they are usable; undefined for none, or for a record that holds nonsense. */
export function quotaOf(run: TeamRun): QuotaOptions | undefined {
  if (run.options.quota === undefined) return undefined;
  try {
    return normalizeQuota(run.options.quota);
  } catch {
    return undefined;
  }
}

/** Where the meter keeps its calibration samples: in rein's state folder, numbers only. */
export function samplesFile(env: NodeJS.ProcessEnv): string {
  return join(reinStateDir(env), 'quota-samples.jsonl');
}

/**
 * The `--settings` that make a session measure the quota: its status line is the meter, run every
 * `REFRESH_SECONDS` seconds. The command line has absolute paths and the limits, no environment variable
 * and nothing of the account. Undefined without a limit: a team without one gets no status line, no file and no setting.
 */
export function meterSettings(run: TeamRun, member: string, ports: Pick<TeamPorts, 'env'>): object | undefined {
  const quota = quotaOf(run);
  if (!quota) return undefined;
  const script = fileURLToPath(new URL('../hooks/quota-meter.js', import.meta.url));
  const limits = QUOTA_WINDOWS.filter((window) => quota.limits[window] !== undefined).map((window) => `${window}=${quota.limits[window]}`);
  const command = [process.execPath, script, quotaDir(run.run, ports.env), member, limits.join(','), run.options.profile?.dir ?? '', samplesFile(ports.env)]
    .map(shWord)
    .join(' ');
  return { statusLine: { type: 'command', command, refreshInterval: REFRESH_SECONDS } };
}

/** Whether the project's own settings set a status line, which `--settings` replaces while the limit is on. */
export function projectHasStatusLine(cwd: string): boolean {
  return ['settings.json', 'settings.local.json'].some((name) => {
    const read = safeRead(join(cwd, '.claude', name), 256 * 1024);
    if (!('text' in read)) return false;
    try {
      return (JSON.parse(read.text) as { statusLine?: unknown } | null)?.statusLine !== undefined;
    } catch {
      return false;
    }
  });
}

const limitsText = (quota: QuotaOptions): string => QUOTA_WINDOWS.filter((w) => quota.limits[w] !== undefined).map((w) => `${w} ${quota.limits[w]}%`).join(', ');

/**
 * What the start says before the sessions open, whether the limit came from the command line or from a
 * saved team's file (which a repository can hold): the limits that count, and that the project's status line is off.
 */
export function quotaNotes(run: TeamRun): string[] {
  const quota = quotaOf(run);
  if (!quota) return [];
  const t = textsFor(run.options.lang).quota;
  const margins = QUOTA_WINDOWS.filter((w) => quota.limits[w] !== undefined).map((w) => marginsFor(quota, w).join(','));
  return [
    t.limitLine(limitsText(quota), [...new Set(margins)].join(' / '), quota.resume ?? DEFAULT_RESUME),
    ...(projectHasStatusLine(run.cwd) ? [t.projectStatusLine] : []),
  ];
}

/**
 * Writes `options.quota` of a running team, under the run's lock. A change that loosens the limit is
 * refused inside a Claude Code session and with no terminal to answer in; a change that keeps or tightens
 * it works anywhere. The old value is read under the lock, so two commands at once cannot go around the check.
 */
export function setQuota(run: TeamRun, change: QuotaChange, ports: TeamPorts): TeamRun {
  refuseOlder(run);
  const t = textsFor(run.options.lang).quota;
  const confined = insideSession(ports.env) || ports.ask === undefined;
  let measured = false;
  const { run: latest } = ports.runs.update(run.run, (current) => {
    const before = current.options.quota;
    const prior = before === undefined ? undefined : quotaOf(current);
    let next: QuotaOptions | undefined;
    try {
      next = applyQuotaChange(prior, change);
    } catch (err) {
      if (err instanceof QuotaError) throw new UsageError(err.message);
      throw err;
    }
    if (before === undefined && next === undefined && !change.off) throw new UsageError(`Team ${run.run} has no quota limit: give one with --limit, such as --limit 5h=80,7d=60.`);
    // A record that holds nonsense cannot be compared: from a session, it is not changed either.
    const kind = before === undefined ? undefined : prior === undefined ? 'off' : loosening(prior, next);
    if (kind !== undefined && confined) throw new RefusedError(t.refused(t.loosens[kind]));
    if (next === undefined) delete current.options.quota;
    else current.options.quota = next;
    measured = before === undefined && next !== undefined;
  });
  const quota = quotaOf(latest);
  ports.out.info(quota ? t.changed(run.run) : t.off(run.run));
  if (measured) ports.out.info(t.restart(run.run));
  return latest;
}

/** `5h 62/80 · 7d 31/60`, and the level: the line `rein team status` shows. Undefined without a limit. */
export function quotaStatus(run: TeamRun, ports: Pick<TeamPorts, 'env' | 'now'>): string | undefined {
  const quota = quotaOf(run);
  if (!quota) return undefined;
  const t = textsFor(run.options.lang).quota;
  const state = quotaLevel(quota, readMeters(quotaDir(run.run, ports.env)).readings, ports.now().getTime(), cleanState(run.quotaState));
  const cells = QUOTA_WINDOWS.filter((w) => state.windows[w]).map((w) => {
    const window = state.windows[w]!;
    return `${w} ${window.pct === undefined ? '–' : Math.round(window.pct)}/${window.limit}`;
  });
  return `quota: ${cells.join(' · ')} (${t.levels[state.level]})`;
}

/** `rein team quota <run>` without a change: each window's limit, share, level and steps, and the files it ignored. */
export function showQuota(run: TeamRun, ports: TeamPorts): void {
  const t = textsFor(run.options.lang).quota;
  const { out } = ports;
  const quota = quotaOf(run);
  if (!quota) {
    out.info(t.noLimit(run.run));
    return;
  }
  const meters = readMeters(quotaDir(run.run, ports.env));
  const state = quotaLevel(quota, meters.readings, ports.now().getTime(), cleanState(run.quotaState));
  out.info(t.header(run.run));
  for (const window of QUOTA_WINDOWS) {
    const seen = state.windows[window];
    if (!seen) continue;
    const now = seen.pct === undefined ? t.noReading : `${Math.round(seen.pct * 10) / 10}%`;
    const resets = seen.resetsAt === undefined ? '' : `, ${t.resets(new Date(seen.resetsAt).toLocaleString(run.options.lang))}`;
    out.info(t.window(window, seen.limit, now, t.levels[seen.level]) + resets);
    const [warn, checkpoint, stop] = thresholds(seen.limit, seen.margins);
    out.info(t.steps(window, warn, checkpoint, stop));
  }
  const since = cleanState(run.quotaState)?.since;
  if (since !== undefined) out.info(t.state(t.levels[state.level], new Date(since).toLocaleString(run.options.lang)));
  out.info(t.options(quota.resume ?? DEFAULT_RESUME, quota.maxResumes ?? DEFAULT_MAX_RESUMES, quota.maxWaitHours ?? DEFAULT_MAX_WAIT_HOURS));
  for (const { file, why } of meters.problems) out.warn(t.ignored(file, t.unreadable[why === 'invalid' ? 'invalid' : why]));
  if (!meters.readings.some((r) => r.fiveHour || r.sevenDay)) out.info(t.noReadings);
}
