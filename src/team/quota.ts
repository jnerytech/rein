/**
 * A team's quota limit, first delivery (ADR 0013): the meter in each session's `--settings`, the notes at
 * the start, `rein team quota` to see and change the limit, and the one function that writes `options.quota`
 * of a running team. That function is where the rule lives that a Claude Code session, or a command with
 * no terminal to answer in, cannot loosen a limit: the menu and a saved team file reach the record through
 * it too, so none of them goes around the rule.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute, join } from 'node:path';
import { RefusedError, UsageError } from '../args.js';
import { insideSession } from '../connection.js';
import { safeRead } from '../fs-util.js';
import { reinStateDir } from '../locations.js';
import { textsFor } from '../menu-texts.js';
import { pathFolders } from '../program-path.js';
import {
  applyQuotaChange,
  cleanState,
  DEFAULT_MAX_RESUMES,
  DEFAULT_MAX_WAIT_HOURS,
  DEFAULT_RESUME,
  isHeld,
  levelRank,
  notWokenNow,
  loosening,
  marginsFor,
  normalizeQuota,
  QUOTA_WINDOWS,
  quotaLevel,
  QuotaError,
  thresholds,
  type QuotaChange,
  type QuotaOptions,
  type QuotaState,
} from '../shared/quota.js';
import { absoluteRulePath, scriptHook, shWord } from './lead-settings.js';
import type { TeamPorts } from './ports.js';
import { checkpointsDir, flagFile, quotaDir, readCheckpoint, readMeters, writeFlag } from './quota-files.js';
import { latestReset, resumeVerdict } from './quota-verdict.js';
import { GUARD_ENV } from '../hooks/quota-guard.js';
import { activeMembers, refuseOlder, type TeamRun } from './registry.js';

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
 * A status line has no form without a shell, so on Windows this one reads the same in Git Bash and in PowerShell:
 * `node` with no path (PowerShell would only print a quoted one), every other word in single quotes, which both take
 * as it is, and none empty, because Windows PowerShell 5.1 drops an empty word. A quote ends a word in one of them,
 * PowerShell takes the typographic ones too, and no line is written for such a path: the team does not run unmetered.
 */
function windowsLine(words: readonly string[], lang: string): string {
  const bad = words.find((word) => /['\u2018-\u201b\p{Cc}]/u.test(word));
  if (bad !== undefined) {
    const shown = bad.replace(/\p{Cc}/gu, (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`);
    throw new UsageError(textsFor(lang).quota.unquotable(shown));
  }
  return ['node', ...words.map((word) => `'${word || '-'}'`)].join(' ');
}

/**
 * The line to say when, on Windows, `PATH` has no `node`: the meter's status line names it with no path (`windowsLine`),
 * so nothing would be measured and the limit never reached. Undefined elsewhere, and without a limit.
 */
export function nodeMissing(run: TeamRun, ports: Pick<TeamPorts, 'env' | 'platform'>): string | undefined {
  if ((ports.platform ?? process.platform) !== 'win32' || !quotaOf(run)) return undefined;
  // `isAbsolute` of this system, not only a Windows path: the tests pass the platform in.
  const hasNode = pathFolders(ports.env, isAbsolute).some((folder) => existsSync(join(folder, 'node.exe')));
  return hasNode ? undefined : textsFor(run.options.lang).quota.noNode;
}

/**
 * The `--settings` that make a session measure the quota: its status line is the meter, run every
 * `REFRESH_SECONDS` seconds. The command line has absolute paths and the limits, no environment variable
 * and nothing of the account. Undefined without a limit: a team without one gets no status line, no file and no setting.
 */
export function meterSettings(run: TeamRun, member: string, ports: Pick<TeamPorts, 'env' | 'platform'>): object | undefined {
  const quota = quotaOf(run);
  if (!quota) return undefined;
  const script = fileURLToPath(new URL('../hooks/quota-meter.js', import.meta.url));
  const limits = QUOTA_WINDOWS.filter((window) => quota.limits[window] !== undefined).map((window) => `${window}=${quota.limits[window]}`);
  const platform = ports.platform ?? process.platform;
  const words = [script, quotaDir(run.run, ports.env), member, limits.join(','), run.options.profile?.dir ?? '', samplesFile(ports.env)];
  const command = platform === 'win32' ? windowsLine(words, run.options.lang) : [process.execPath, ...words].map(shWord).join(' ');
  return { statusLine: { type: 'command', command, refreshInterval: REFRESH_SECONDS }, ...guardSettings(run, member, ports.env, platform) };
}

/**
 * What keeps a session inside the stop level (ADR 0013, decision 5): the `PostToolBatch` hook that reads the flag file,
 * with its paths on the command line and in `env` (where a project's own settings cannot change them), and deny rules on
 * the files no session may write: the flag, the meter files and the watchers' and hook's folders, one by one. The
 * checkpoint folder stays writable. A member is also denied `rein team quota`, and suggests no next prompt.
 */
function guardSettings(run: TeamRun, member: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): object {
  const script = fileURLToPath(new URL('../hooks/quota-guard.js', import.meta.url));
  const dir = quotaDir(run.run, env);
  const values = { flag: flagFile(run.run, env), member, checkpoint: join(checkpointsDir(run.run, env), `${member}.md`) };
  // The hook fails open, as the flag it reads does: it is no guard (which would stop a team for a missing file).
  const hook = scriptHook([script, values.flag, values.member, values.checkpoint], { platform });
  const deny = (path: string, below = ''): string => `Edit(${absoluteRulePath(path)}${below})`;
  const commands = ['Bash(rein team quota*)', 'PowerShell(rein team quota*)'];
  return {
    hooks: { PostToolBatch: [{ hooks: [hook] }] },
    env: { [GUARD_ENV.flag]: values.flag, [GUARD_ENV.member]: values.member, [GUARD_ENV.checkpoint]: values.checkpoint },
    ...(member === 'lead' ? {} : { promptSuggestionEnabled: false }),
    permissions: { deny: [deny(values.flag), deny(dir, '/*.json'), deny(dir, '/watch/**'), deny(dir, '/seen/**'), ...(member === 'lead' ? [] : commands)] },
  };
}

/**
 * Two `--settings` objects as one: hooks of the same event and the allow and deny rules are joined, the rest of the
 * second wins. The first may be the user's own: a part of it that has not the shape Claude Code takes stays as it is,
 * for Claude Code to judge.
 */
export function mergeSettings(a: object | undefined, b: object | undefined): object | undefined {
  if (!a || !b) return a ?? b;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, Record<string, unknown[]> | undefined>;
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  const joined = (mine: unknown, more: unknown[]): unknown => (mine === undefined ? more : Array.isArray(mine) ? [...mine, ...more] : mine);

  let hooks: unknown = x.hooks ?? {};
  if (isObject(hooks)) {
    const all = { ...hooks };
    for (const [event, list] of Object.entries(y.hooks ?? {})) all[event] = joined(all[event], list);
    hooks = all;
  }
  let permissions = x.permissions;
  const second = y.permissions;
  if ((permissions === undefined || isObject(permissions)) && (permissions || second)) {
    const mine: Record<string, unknown> = permissions ?? {};
    const deny = joined(mine.deny, second?.deny ?? []);
    const allow = joined(mine.allow, second?.allow ?? []);
    permissions = { ...mine, ...second, deny, ...(Array.isArray(allow) && allow.length === 0 ? {} : { allow }) };
  }
  return {
    ...a,
    ...b,
    hooks,
    env: { ...(isObject(x.env) ? x.env : {}), ...y.env },
    ...(permissions !== undefined ? { permissions } : {}),
  };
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
 * The state `--continue` leaves: from the stop level, every window must be below its checkpoint line (the new limits
 * count), and the held windows are cleared; from the checkpoint levels the team stays `checkpointed`. Either way
 * `wakeAt` makes each member's process wake its own session. A refusal names the window that is still too high.
 */
function continuedState(current: TeamRun, quota: QuotaOptions, ports: TeamPorts): QuotaState {
  const t = textsFor(current.options.lang).quota;
  const held = cleanState(current.quotaState);
  if (!held || (held.level !== 'checkpoint' && held.level !== 'checkpointed' && held.level !== 'stopped')) throw new UsageError(t.continueNothing(current.run));
  const now = ports.now().getTime();
  if (held.level !== 'stopped') return { ...held, level: 'checkpointed', wakeAt: now };
  const fresh = quotaLevel(quota, readMeters(quotaDir(current.run, ports.env)).readings, now);
  for (const window of QUOTA_WINDOWS) {
    const seen = fresh.windows[window];
    if (!seen || seen.pct === undefined) continue;
    const line = thresholds(seen.limit, seen.margins)[1];
    if (seen.pct >= line) throw new UsageError(t.continueAbove(window, Math.round(seen.pct), line));
  }
  return { ...fresh, since: now, wakeAt: now, ...(held.pane ? { pane: held.pane } : {}) };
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
  let continued = false;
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
    if (change.continue && confined) throw new RefusedError(t.refused(t.loosens.continue));
    // A limit whose status line cannot be written would stop every later resume: refused here, with nothing written.
    if (next) meterSettings({ ...current, options: { ...current.options, quota: next } }, 'lead', ports);
    // Under the lock, with the new limits: what `--continue` makes of the state, or why it cannot.
    const resumed = next && change.continue ? continuedState(current, next, ports) : undefined;
    if (next === undefined) {
      delete current.options.quota;
      // Off frees a held team like `--continue`: the flag says `ok` now, and the members are woken. Without it
      // the hook would go on blocking every turn of a team that has no limit.
      const held = cleanState(current.quotaState);
      const now = ports.now().getTime();
      const free: QuotaState = { level: 'ok', windows: {}, since: now, ...(held && isHeld(held.level) ? { wakeAt: now } : {}), ...(held?.pane ? { pane: held.pane } : {}) };
      writeFlag(run.run, ports.env, free, held);
      current.quotaState = free;
    } else current.options.quota = next;
    if (resumed) {
      // The flag too, now: a woken member must not meet the old level at its first tool batch.
      writeFlag(run.run, ports.env, resumed, cleanState(current.quotaState));
      current.quotaState = resumed;
      continued = true;
    }
    // The user acted (`--continue`, a new limit or margins, `--resume`): the automatic resumes are counted from zero again.
    const acted = change.continue || change.limits || change.margins || change.windowMargins || change.resume !== undefined;
    // Only a person at a terminal does this: from a session, a change that keeps the limit would undo the brake.
    if (acted && !confined && current.quotaState) {
      const { resumes: _count, blocked: _why, ...rest } = current.quotaState;
      current.quotaState = rest;
    }
    measured = before === undefined && next !== undefined;
  });
  const quota = quotaOf(latest);
  if (continued) ports.out.info(t.continued(run.run));
  if (!continued || Object.keys(change).length > 1) ports.out.info(quota ? t.changed(run.run) : t.off(run.run));
  if (measured) ports.out.info(t.restart(run.run));
  return latest;
}

/** What the readings and the record say together: the record's level when it is higher (it knows `checkpointed`). */
function shownState(run: TeamRun, quota: QuotaOptions, ports: Pick<TeamPorts, 'env' | 'now'>): QuotaState {
  const recorded = cleanState(run.quotaState);
  const state = quotaLevel(quota, readMeters(quotaDir(run.run, ports.env)).readings, ports.now().getTime(), recorded);
  return recorded && levelRank(recorded.level) > levelRank(state.level) ? { ...state, level: recorded.level } : state;
}

/**
 * Why a held team is still held: the condition a watcher recorded or, once its window has reset and none did, the
 * condition that fails now, else that no process resumed it. Nothing for a team the user stopped.
 */
function stillHeld(run: TeamRun, quota: QuotaOptions, now: number): string | undefined {
  const t = textsFor(run.options.lang).quota;
  const recorded = cleanState(run.quotaState);
  if (recorded?.blocked) return t.blockedWhy[recorded.blocked];
  if (run.stoppedAt || !recorded || !isHeld(recorded.level)) return undefined;
  const reset = latestReset(recorded);
  if (reset === undefined || reset > now) return undefined;
  const verdict = resumeVerdict(recorded, quota, now);
  if (!verdict.go) return t.blockedWhy[verdict.reason];
  // The watchers look every 15 s: in the first minute after the reset, none is late.
  return now - reset < 60_000 ? undefined : t.notResumed(run.run, new Date(reset).toLocaleString(run.options.lang));
}

/** `5h 62/80 · 7d 31/60`, and the level: the line `rein team status` shows. Undefined without a limit. */
export function quotaStatus(run: TeamRun, ports: Pick<TeamPorts, 'env' | 'now'>): string | undefined {
  const quota = quotaOf(run);
  if (!quota) return undefined;
  const t = textsFor(run.options.lang).quota;
  const state = shownState(run, quota, ports);
  const cells = QUOTA_WINDOWS.filter((w) => state.windows[w]).map((w) => {
    const window = state.windows[w]!;
    return `${w} ${window.pct === undefined ? '–' : Math.round(window.pct)}/${window.limit}`;
  });
  const recorded = cleanState(run.quotaState);
  const why = stillHeld(run, quota, ports.now().getTime());
  const asleep = notWokenNow(recorded).map(([name, entry]) => ` · ${t.notWokenLine(name, t.notWokenWhy[entry.reason], new Date(entry.at).toLocaleTimeString(run.options.lang)).trim()}`);
  return `quota: ${cells.join(' · ')} (${t.levels[state.level]})${why ? ` · ${why}` : ''}${asleep.join('')}`;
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
  const state = shownState(run, quota, ports);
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
  const recorded = cleanState(run.quotaState);
  if (recorded?.since !== undefined) out.info(t.state(t.levels[state.level], new Date(recorded.since).toLocaleString(run.options.lang)));
  if (recorded?.tampered) out.warn(t.tampered);
  // What each member wrote when the checkpoint level came: shown here, never given to a model.
  if (state.level === 'checkpoint' || state.level === 'checkpointed' || state.level === 'stopped') {
    for (const member of activeMembers(run)) {
      const note = readCheckpoint(run.run, ports.env, member.name);
      if (note) out.info(t.checkpointLine(member.name, note.text));
    }
  }
  out.info(t.options(quota.resume ?? DEFAULT_RESUME, quota.maxResumes ?? DEFAULT_MAX_RESUMES, quota.maxWaitHours ?? DEFAULT_MAX_WAIT_HOURS));
  if (recorded && (recorded.resumes ?? 0) > 0) out.info(t.resumesLine(recorded.resumes!, quota.maxResumes ?? DEFAULT_MAX_RESUMES, quota.resume ?? DEFAULT_RESUME));
  const why = stillHeld(run, quota, ports.now().getTime());
  if (why) out.info(`  ${why}`);
  for (const [name, entry] of notWokenNow(recorded)) out.info(t.notWokenLine(name, t.notWokenWhy[entry.reason], new Date(entry.at).toLocaleString(run.options.lang)));
  for (const { file, why } of meters.problems) out.warn(t.ignored(file, t.unreadable[why === 'invalid' ? 'invalid' : why]));
  if (!meters.readings.some((r) => r.fiveHour || r.sevenDay)) out.info(t.noReadings);
}
