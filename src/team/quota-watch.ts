/**
 * The watcher of a team's quota (ADR 0013, decision 3): a tick every 15 s in each rein process that holds
 * a Claude session of the team, the lead's and every member's. It reads the meter files, keeps the level
 * in the run record's `quotaState` (written only when something changes, under the run's lock), tells the
 * user once per level, and marks that it is alive in `<run>/quota/watch/<name>`. This delivery measures and
 * tells; it stops nothing.
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_READING_AGE_MS, cleanState, levelRank, quotaLevel, QUOTA_WINDOWS, type QuotaLevel, type QuotaState } from '../shared/quota.js';
import { plain, safeRead } from '../fs-util.js';
import { textsFor } from '../menu-texts.js';
import type { TeamPorts } from './ports.js';
import { quotaOf } from './quota.js';
import { quotaDir, readMeters } from './quota-files.js';
import type { TeamRun } from './registry.js';

/** A watcher whose file is older than this is shown as silent. */
/** The same failure is told again after this long, if it lasts. */
export const WARN_AGAIN_MS = 10 * 60_000;

export const WATCH_STALE_MS = 60_000;
const WATCH_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

const watchDir = (run: string, env: NodeJS.ProcessEnv): string => join(quotaDir(run, env), 'watch');

/** Marks that this process looks: a time and nothing else. A folder that is not a real folder is not written. */
function markWatching(run: string, who: string, now: number, env: NodeJS.ProcessEnv): void {
  if (!WATCH_NAME.test(who)) return;
  // Neither `quota` nor `quota/watch` may be a link: the write would go where the link leads.
  const parent = lstatSync(quotaDir(run, env), { throwIfNoEntry: false });
  if (parent !== undefined && !parent.isDirectory()) return;
  const dir = watchDir(run, env);
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat === undefined) mkdirSync(dir, { recursive: true, mode: 0o700 });
  else if (!stat.isDirectory()) return;
  const tmp = join(dir, `.${who}.${process.pid}.tmp`);
  try {
    rmSync(tmp, { force: true });
    writeFileSync(tmp, String(now), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, join(dir, who));
  } catch {
    rmSync(tmp, { force: true });
  }
}

/** The watchers whose last mark is older than `WATCH_STALE_MS`, with the seconds since. Content that is not a time is ignored. */
export function silentWatchers(run: string, env: NodeJS.ProcessEnv, now: number): { who: string; seconds: number }[] {
  const dir = watchDir(run, env);
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) return [];
  const out: { who: string; seconds: number }[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!WATCH_NAME.test(name)) continue;
    const read = safeRead(join(dir, name), 64);
    const at = 'text' in read && /^\d{10,16}$/.test(read.text.trim()) ? Number(read.text.trim()) : undefined;
    if (at !== undefined && now - at > WATCH_STALE_MS) out.push({ who: name, seconds: Math.round((now - at) / 1000) });
  }
  return out;
}

/** The tmux socket and pane of `env`, when they are what tmux sets: `TMUX=<socket>,<pid>,<n>` and `TMUX_PANE=%<n>`. */
export function paneOf(env: NodeJS.ProcessEnv): { socket: string; pane: string } | undefined {
  const socket = env.TMUX?.split(',')[0];
  const pane = env.TMUX_PANE;
  return socket && pane && socket.startsWith('/') && /^%\d{1,9}$/.test(pane) ? { socket, pane } : undefined;
}

/** Whether `pane` may be written to: an absolute socket, of type socket, owned by the user, and a pane like `%12`. */
export function paneUsable(pane: { socket: string; pane: string }): boolean {
  if (!pane.socket.startsWith('/') || !/^%\d{1,9}$/.test(pane.pane)) return false;
  const stat = lstatSync(pane.socket, { throwIfNoEntry: false });
  return stat !== undefined && stat.isSocket() && stat.uid === process.getuid?.();
}

/** The text for tmux's `display-message`, which expands `#(…)` and `#{…}`: every `#` is doubled. */
export const forTmux = (text: string): string => text.replaceAll('#', '##');

/** Shows `text` in a tmux pane. Nothing of a member's goes in: the text is rein's own. */
export function displayInPane(pane: { socket: string; pane: string }, text: string): void {
  if (!paneUsable(pane)) return;
  execFileSync('tmux', ['-S', pane.socket, 'display-message', '-t', pane.pane, forTmux(text)], { stdio: 'ignore', timeout: 3000 });
}

/** The window with the highest level, and the highest share among them: what a notice names. */
function worst(state: QuotaState): { window: (typeof QUOTA_WINDOWS)[number]; pct: number; limit: number; resetsAt?: number } | undefined {
  let best: ReturnType<typeof worst>;
  let bestRank = -1;
  for (const window of QUOTA_WINDOWS) {
    const w = state.windows[window];
    if (!w) continue;
    const r = levelRank(w.level);
    if (r > bestRank || (r === bestRank && (w.pct ?? 0) > (best?.pct ?? 0))) {
      best = { window, pct: Math.round(w.pct ?? 0), limit: w.limit, ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : {}) };
      bestRank = r;
    }
  }
  return best;
}

/** The comparison that decides whether the record is written: what the numbers do not change every minute. */
const shape = (state: QuotaState | undefined): string =>
  JSON.stringify(state && { level: state.level, notified: state.notified, silent: state.silent, pane: state.pane, windows: Object.entries(state.windows).map(([k, w]) => [k, w.level, w.limit, w.margins, w.resetsAt]) });

/** What a tick tells the user, made under the lock. */
type Notice = { kind: 'level'; level: QuotaLevel; state: QuotaState } | { kind: 'silent' };

/**
 * One look of the process `who` (`lead` or a member's name). Every failure is shown as a warning and ends
 * the tick: the session goes on. `display` shows a message in a pane, and is replaced in tests.
 */
export function quotaTick(
  runId: string,
  who: string,
  ports: TeamPorts,
  display: (pane: { socket: string; pane: string }, text: string) => void = displayInPane,
  warn: (message: string) => void = (message) => ports.out.warn(message),
): 'on' | 'gone' {
  try {
    let run: TeamRun;
    try {
      run = ports.runs.read(runId);
    } catch (err) {
      // A record that is not there any more ends the watching; any other failure is told and tried again.
      if (/^No team run /.test((err as Error).message)) return 'gone'; // what `readRun` says of a record that is not there
      throw err;
    }
    const quota = quotaOf(run);
    if (!quota) return 'on';
    const now = ports.now().getTime();
    markWatching(runId, who, now, ports.env);
    const meters = readMeters(quotaDir(runId, ports.env)).readings;
    const fresh = meters.some((r) => (r.fiveHour || r.sevenDay) && now - r.at <= MAX_READING_AGE_MS && r.at <= now + MAX_READING_AGE_MS);
    const started = Date.parse(run.resumedAt ?? run.startedAt);
    const pane = who === 'lead' ? paneOf(ports.env) : undefined;
    /** The state the record should hold, with what to tell; undefined when the record is right as it is. */
    const next = (current: TeamRun): { state: QuotaState; notices: Notice[] } | undefined => {
      const was = cleanState(current.quotaState);
      const wasQuota = quotaOf(current);
      if (!wasQuota) return undefined;
      const level = quotaLevel(wasQuota, meters, now, was);
      const state: QuotaState = {
        ...level,
        since: was && was.level === level.level ? (was.since ?? now) : now,
        ...(was?.silent ? { silent: true } : {}),
        ...((pane ?? was?.pane) ? { pane: (pane ?? was?.pane)! } : {}),
      };
      const notices: Notice[] = [];
      // A level is told once: when it is higher than the one told last. It falls with the level.
      if (levelRank(level.level) > levelRank(was?.notified ?? 'ok')) notices.push({ kind: 'level', level: level.level, state });
      if (level.level === 'ok') delete state.notified;
      else state.notified = level.level;
      // No reading in ten minutes: told once; the next reading clears it.
      if (fresh) delete state.silent;
      else if (!state.silent && now - started > MAX_READING_AGE_MS) {
        state.silent = true;
        notices.push({ kind: 'silent' });
      }
      return shape(state) === shape(was) ? undefined : { state, notices };
    };
    // Looked at without the lock first: a team that stands still does not rewrite its record every 15 seconds.
    if (!next(run)) return 'on';
    let notices: Notice[] = [];
    const { run: latest } = ports.runs.update(runId, (current) => {
      const change = next(current);
      notices = change?.notices ?? [];
      if (change) current.quotaState = change.state;
    });
    const target = cleanState(latest.quotaState)?.pane;
    const t = textsFor(run.options.lang).quota.notice;
    for (const notice of notices) {
      const text = notice.kind === 'silent' ? t.silent : textOf(notice.level, notice.state, t, run.options.lang);
      if (text && target) display(target, text);
    }
    return 'on';
  } catch (err) {
    warn(`rein: quota watcher: ${plain((err as Error).message)}`);
    return 'on';
  }
}

function textOf(level: QuotaLevel, state: QuotaState, t: ReturnType<typeof textsFor>['quota']['notice'], lang: string): string | undefined {
  const w = worst(state);
  if (level === 'ok' || !w) return undefined;
  if (level === 'warn') return t.warn(w.window, w.pct, w.limit);
  if (level === 'checkpoint') return t.checkpoint(w.window, w.pct, w.limit);
  return t.stopped(w.window, w.pct, w.limit, w.resetsAt === undefined ? '?' : new Date(w.resetsAt).toLocaleString(lang));
}

/**
 * The tick for a process that holds a session of `runId`, or undefined when the team has no limit at this moment:
 * a team without one gets no timer. The tick is installed once, when the session opens.
 */
export function quotaWatcher(runId: string, who: string, ports: TeamPorts): (() => void) | undefined {
  try {
    if (!quotaOf(ports.runs.read(runId))) return undefined;
  } catch {
    return undefined;
  }
  // A failure is told once per message, and a record that is gone ends the looking: the screen is Claude Code's.
  let last: { message: string; at: number } | undefined;
  let gone = false;
  return () => {
    if (gone) return;
    const result = quotaTick(runId, who, ports, undefined, (message) => {
      const at = ports.now().getTime();
      if (last && last.message === message && at - last.at < WARN_AGAIN_MS) return;
      last = { message, at };
      ports.out.warn(message);
    });
    if (result === 'gone') gone = true;
  };
}
