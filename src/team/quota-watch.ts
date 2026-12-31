/**
 * The watcher of a team's quota (ADR 0013, decision 3): a tick every 15 s in each rein process that holds
 * a Claude session of the team, the lead's and every member's. It reads the meter files, keeps the level
 * in the run record's `quotaState` (written only when something changes, under the run's lock), tells the
 * user once per level, and marks that it is alive in `<run>/quota/watch/<name>`. This delivery measures and
 * tells; it stops nothing.
 */
import { recordedTexts } from '../menu-language.js';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { byCode } from '../by-code.js';
import { normalizeLang } from '../lang.js';
import { DEFAULT_MAX_RESUMES, notWokenNow, type NotWoken, type NotWokenReason, type ResumeBlock, CLIMB_SPAN_MS, MAX_READING_AGE_MS, cleanState, freshPct, isSpendStopped, dollars, spendSessions, type Sum, isHeld, levelRank, quotaLevel, QUOTA_WINDOWS, type QuotaLevel, type QuotaOptions, type QuotaReading, type QuotaState, type QuotaWindow } from '../shared/quota.js';
import { plain, replaceFile, safeRead, writeNewFile } from '../fs-util.js';
import { textsFor } from '../menu-texts.js';
import { isSessionAlive } from '../claude-store.js';
import { TICK_MS } from '../launch.js';
import type { TeamPorts } from './ports.js';
import { quotaOf } from './quota.js';
import { amountStopped, flagFile, flagText, quotaDir, readCheckpoint, readMeters, readSpendFiles, showsAmount, sumOf, uncountedOf, writeFlag, type Uncounted } from './quota-files.js';
import { readAgentState } from './opencode/member-state.js';
import { readCounter } from '../hooks/model-calls-guard.js';
import { turnsDir } from '../run-paths.js';
import { isAgentStateCurrent } from '../shared/agent-state.js';
import { noteOwnPrompt } from '../memory/history-record.js';
import { activeMembers, type RunMember, type TeamRun } from './registry.js';
import { memberHost } from './ports.js';
import { tmuxProgram } from './tmux.js';
import { latestReset, resumeVerdict } from './quota-verdict.js';

/** Brings back the members whose session is closed (`reviveMembers`, in `quota-resume.ts`). */
type Revive = (runId: string, ports: TeamPorts, tell: (message: string) => void) => void;

// Given by `launch.ts`, not imported: it starts sessions, and starting the lead's installs this watcher.
let revive: Revive = () => {
  throw new Error('The automatic resume was not given to the quota watcher.');
};

export function reviveWith(given: Revive): void {
  revive = given;
}

/** The same failure is told again after this long, if it lasts. */
export const WARN_AGAIN_MS = 10 * 60_000;
/** A watcher whose file is older than this is shown as silent. */
export const WATCH_STALE_MS = 60_000;
/** A member still busy this long after the stop level is closed by the lead's process (ADR 0013, decision 5). */
export const BRAKE_MS = 2 * 60_000;
/** A wake that could not be typed (member busy) is given up after this long. */
const WAKE_GIVE_UP_MS = 10 * 60_000;
/** Readings closer in time than this say nothing about a climb. */
const CLIMB_MIN_MS = 60_000;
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
    writeNewFile(tmp, String(now), 0o600);
    replaceFile(tmp, join(dir, who));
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
  for (const name of readdirSync(dir).toSorted(byCode)) {
    if (!WATCH_NAME.test(name)) continue;
    const read = safeRead(join(dir, name), 64);
    const at = 'text' in read && /^\d{10,16}$/.test(read.text.trim()) ? Number(read.text.trim()) : undefined;
    if (at !== undefined && now - at > WATCH_STALE_MS) out.push({ who: name, seconds: Math.round((now - at) / 1000) });
  }
  return out;
}

/**
 * Whether the lead's process is looking: it left a mark in the last `WATCH_STALE_MS`. One that left none never looked,
 * as a lead opened before the team had a limit; one with an old mark is gone or stuck; and a mark from further ahead
 * than that was left before the clock was set back.
 */
function leadWatches(run: string, env: NodeJS.ProcessEnv, now: number): boolean {
  const dir = watchDir(run, env);
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return false;
  const read = safeRead(join(dir, 'lead'), 64);
  return 'text' in read && /^\d{10,16}$/.test(read.text.trim()) && Math.abs(now - Number(read.text.trim())) <= WATCH_STALE_MS;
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
  execFileSync(tmuxProgram(), ['-S', pane.socket, 'display-message', '-t', pane.pane, forTmux(text)], { stdio: 'ignore', timeout: 3000 });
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
  JSON.stringify(state && { level: state.level, notified: state.notified, resumes: state.resumes, lastResumeAt: state.lastResumeAt, blocked: state.blocked, notWoken: state.notWoken, silent: state.silent, toldPartial: state.toldPartial, noAmount: state.noAmount, tampered: state.tampered, idleAtStart: state.idleAtStart, wakeAt: state.wakeAt, pane: state.pane, windows: Object.entries(state.windows).map(([k, w]) => [k, w.level, w.limit, w.margins, w.resetsAt]), ceiling: state.windows.usd?.ceiling, partial: state.windows.usd?.partial });

/** What one process remembers between its ticks: the numbers that changed in the last minutes and the last wake it acted on. */
export interface WatchMemory {
  /** Each change seen in what a session shows, oldest first, of the last `CLIMB_SPAN_MS`. */
  samples: { at: number; key: string; pct: Partial<Record<QuotaWindow | 'usd', number>> }[];
  /** What each session had cost at the last look, and the dollars seen to be added since the first. */
  costs?: { seen: Map<string, number>; added: number };
  /** What each session showed at the last look, by session, window and reset (`key`). */
  shown?: Map<string, number>;
  woken?: number;
  /** The last automatic resume the lead's process brought the closed members back for, or left as it is. */
  reopened?: number;
  /** When each session that shows no amount was first seen at work. */
  atWork?: Map<string, number>;
  /** The members whose leftovers the brake is ending. */
  ending?: Set<string>;
}

/** What a watch knows before its first look. */
const noMemory = (): WatchMemory => ({ samples: [] });

/** How fast each window climbs, in percentage points per millisecond, from the first to the last of `samples`. */
export function climbOf(samples: Pick<WatchMemory['samples'][number], 'at' | 'pct'>[]): Partial<Record<QuotaWindow | 'usd', number>> {
  const out: Partial<Record<QuotaWindow | 'usd', number>> = {};
  for (const window of [...QUOTA_WINDOWS, 'usd' as const]) {
    const seen = samples.filter((s) => s.pct[window] !== undefined);
    const first = seen[0];
    const last = seen.at(-1);
    if (!first || !last || last.at - first.at < CLIMB_MIN_MS) continue;
    out[window] = (last.pct[window]! - first.pct[window]!) / (last.at - first.at);
  }
  return out;
}

/** The highest fresh number each session shows, per window and per stretch of it (its reset). */
function shownNow(meters: readonly QuotaReading[], now: number): Map<string, { window: QuotaWindow; pct: number }> {
  const out = new Map<string, { window: QuotaWindow; pct: number }>();
  for (const reading of meters) {
    for (const window of QUOTA_WINDOWS) {
      const pct = freshPct([reading], window, now);
      if (pct === undefined) continue;
      const key = `${reading.session ?? ''} ${window} ${(window === '5h' ? reading.fiveHour : reading.sevenDay)!.resetsAt}`;
      if (pct >= (out.get(key)?.pct ?? 0)) out.set(key, { window, pct });
    }
  }
  return out;
}

/**
 * The fastest climb of one session's number, per window, counting from the changes this process saw. What a session
 * shows when first seen is of no known age: an idle one writes the number of its last answer again, with the time of
 * now. So a higher number from another session, or the first one after a rest, is not a climb.
 */
function climbNow(memory: WatchMemory, meters: readonly QuotaReading[], now: number): Partial<Record<QuotaWindow, number>> {
  const current = shownNow(meters, now);
  memory.shown ??= new Map();
  memory.samples = memory.samples.filter((s) => now - s.at <= CLIMB_SPAN_MS);
  const out: Partial<Record<QuotaWindow, number>> = {};
  for (const [key, { window, pct }] of current) {
    const before = memory.shown.get(key);
    if (before !== undefined && before !== pct) memory.samples.push({ at: now, key, pct: { [window]: pct } });
    memory.shown.set(key, pct);
    const rate = climbOf([...memory.samples.filter((s) => s.key === key), { at: now, pct: { [window]: pct } }])[window];
    if (rate !== undefined) out[window] = Math.max(out[window] ?? 0, rate);
  }
  return out;
}

/**
 * How fast the team's sum climbs, in percent of the ceiling per millisecond. What a session has when first seen is of no
 * known age, so it is no climb; nor is an amount that only now starts to count.
 */
function spendClimb(memory: WatchMemory, sessions: ReturnType<typeof spendSessions>, ceiling: number, now: number): number | undefined {
  memory.costs ??= { seen: new Map(), added: 0 };
  let more = 0;
  for (const [session, { usd, counts }] of sessions) {
    const before = memory.costs.seen.get(session);
    if (counts && before !== undefined && usd > before) more += usd - before;
    memory.costs.seen.set(session, usd);
  }
  memory.costs.added += more;
  if (more > 0) memory.samples.push({ at: now, key: 'usd', pct: { usd: memory.costs.added } });
  const rate = climbOf([...memory.samples.filter((s) => s.key === 'usd'), { at: now, pct: { usd: memory.costs.added } }]).usd;
  return rate === undefined ? undefined : (rate * 100) / ceiling;
}

/** How long after a session is first seen at work its amount is waited for: two status lines of a session at rest, and a look. */
const AMOUNT_SETTLE_MS = 90_000;

/**
 * The sessions that have had a turn and show no amount (ADR 0013): what they spend is not in the sum. A turn is seen by
 * a session at work at a look, or by the call counter its hook writes. One named stays so until an amount of it comes.
 */
function silentSessions(run: TeamRun, files: ReturnType<typeof readSpendFiles>['files'], memory: WatchMemory, now: number, ports: TeamPorts): string[] {
  const atWork = (memory.atWork ??= new Map<string, number>());
  const named = new Set(cleanState(run.quotaState)?.noAmount);
  const turns = turnsDir(run.run, ports.env);
  const sessions = [{ name: 'lead', session: run.lead.session, program: undefined }, ...activeMembers(run)];
  const silent = sessions.flatMap(({ name, session, program }) => {
    if (showsAmount(files, name)) return [];
    const working = program ? sessionsOf(run.run, name, now, ports) > 0 : (ports.claude.liveState(session) ?? 'idle') !== 'idle';
    if (!atWork.has(name) && (working || readCounter(turns, name))) atWork.set(name, now);
    const since = atWork.get(name);
    return named.has(name) || (since !== undefined && now - since >= AMOUNT_SETTLE_MS) ? [name] : [];
  });
  // Removed members too: what one spent and did not show stays missing from the sum.
  const stopped = ['lead', ...run.members.map((member) => member.name)].filter((name) => amountStopped(files, quotaDir(run.run, ports.env), name, now));
  return [...new Set([...silent, ...stopped])];
}

/** What the team's sessions cost, how fast that climbs and who is not all in the sum; nothing is read without a ceiling. */
function spendNow(run: TeamRun, ceiling: number | undefined, memory: WatchMemory, now: number, ports: TeamPorts): { sum: Sum; climb?: number; noAmount: string[]; uncounted: Uncounted[] } {
  if (ceiling === undefined) return { sum: { spent: 0 }, noAmount: [], uncounted: [] };
  const read = readSpendFiles(quotaDir(run.run, ports.env));
  const noAmount = silentSessions(run, read.files, memory, now, ports);
  return { sum: sumOf(read, noAmount), climb: spendClimb(memory, spendSessions(read.files), ceiling, now), noAmount, uncounted: uncountedOf(run, read, noAmount) };
}

/** What a tick tells the user, made under the lock. */
type Notice =
  | { kind: 'level'; level: QuotaLevel; state: QuotaState }
  | { kind: 'silent' }
  | { kind: 'forecast'; state: QuotaState }
  | { kind: 'resumed'; state: QuotaState }
  | { kind: 'blocked'; reason: ResumeBlock; at: number }
  | ({ kind: 'uncounted' } & Uncounted)
  | { kind: 'notWoken'; member: string; reason: NotWokenReason };

/** What one look of a process saw, as the next state is made from it. */
interface Look {
  who: string;
  now: number;
  meters: readonly QuotaReading[];
  climb: Partial<Record<QuotaWindow | 'usd', number>>;
  /** What the team's sessions cost. */
  sum: Sum;
  uncounted: readonly Uncounted[];
  noAmount: readonly string[];
  /** There is a reading from the last ten minutes, or no window to read. */
  fresh: boolean;
  /** When the team started, or was last resumed. */
  started: number;
  /** The lead's own pane, in the lead's process. */
  pane: QuotaState['pane'];
  /** Whether this process may resume a team that the limit holds. */
  mayResume: boolean;
  live(member: { session: string }): string | undefined;
  /** How many sessions a member on another program runs. */
  sessionsOf(member: string): number;
}

/** How many sessions the server of a member on another program runs, from what its supervisor wrote; 0 when nothing of it can be believed. */
function sessionsOf(runId: string, member: string, now: number, ports: TeamPorts): number {
  const state = readAgentState(runId, member, ports.env);
  if (!state || !isAgentStateCurrent(state, now, (one) => isSessionAlive(one.pid, one.start))) return 0;
  return state.sessionsRunning ?? 0;
}

function lookAt(run: TeamRun, runId: string, who: string, ports: TeamPorts, memory: WatchMemory, quota: QuotaOptions): Look {
  const now = ports.now().getTime();
  markWatching(runId, who, now, ports.env);
  const meters = readMeters(quotaDir(runId, ports.env)).readings;
  // With a ceiling in dollars alone there is no window to read, so none is missed.
  const unread = Object.keys(quota.limits).length === 0;
  const fresh = unread || meters.some((r) => (r.fiveHour ?? r.sevenDay) && now - r.at <= MAX_READING_AGE_MS && r.at <= now + MAX_READING_AGE_MS);
  const started = Date.parse(run.resumedAt ?? run.startedAt);
  // First the windows: they drop the samples that are too old.
  const climbed = climbNow(memory, meters, now);
  const spend = spendNow(run, quota.usd, memory, now, ports);
  const climb = { ...climbed, ...(spend.climb === undefined ? {} : { usd: spend.climb }) };
  // At the first look, only a resume of the last two minutes is acted on.
  if (memory.reopened === undefined) {
    const at = cleanState(run.quotaState)?.lastResumeAt ?? 0;
    memory.reopened = now - at > 2 * 60_000 ? at : 0;
  }
  const live = (member: { session: string }): string | undefined => ports.claude.liveState(member.session);
  const pane = who === 'lead' ? paneOf(ports.env) : undefined;
  // The lead's process resumes the team; a member's does it only when the lead's is not looking (condition 5).
  const mayResume = who === 'lead' || !leadWatches(runId, ports.env, now);
  return { who, now, meters, climb, sum: spend.sum, noAmount: spend.noAmount, uncounted: spend.uncounted, fresh, started, pane, mayResume, live, sessionsOf: (member) => sessionsOf(runId, member, now, ports) };
}

/**
 * What the reset of every window that held the team does, by the five conditions of decision 6: this process resumes it;
 * a team the user stopped is only freed (decision 3: only the level goes, for a lead that is still open); or why it cannot.
 */
function atReset(was: QuotaState, quota: QuotaOptions, stopped: boolean, { now, mayResume }: Look): 'resume' | 'free' | { blocked: ResumeBlock } | undefined {
  const verdict = resumeVerdict(was, quota, now);
  if (!verdict.go) return { blocked: verdict.reason };
  if (!mayResume) return undefined;
  return stopped ? 'free' : 'resume';
}

/** The state of a team that resumes by itself. */
function resumedState(was: QuotaState, released: QuotaState, { now, pane }: Look): QuotaState {
  const shownIn = pane ?? was.pane;
  return {
    ...released,
    level: 'resuming',
    since: now,
    resumes: (was.resumes ?? 0) + 1,
    lastResumeAt: now,
    wakeAt: now,
    ...(was.tampered ? { tampered: true } : {}),
    ...(was.toldPartial ? { toldPartial: was.toldPartial } : {}),
    ...(shownIn ? { pane: shownIn } : {}),
  };
}

/**
 * Since when the level holds. Checkpoint and checkpointed are one stretch: the Claude sessions save, and the team is
 * `checkpointed` once every one has, which this writes in `level`.
 */
function stretchOf(
  current: TeamRun,
  { was, held }: { was: QuotaState | undefined; held: QuotaState | undefined },
  level: QuotaState,
  { now, live, sessionsOf }: Look,
  env: NodeJS.ProcessEnv,
): { since: number; idleAtStart?: string[] } {
  if (level.level !== 'checkpoint') return { since: held?.level === level.level ? (held.since ?? now) : now };
  // The windows measure the Claude account: a member on another program goes on (ADR 0021) and saves nothing for them.
  // The ceiling in dollars holds it too: it has saved once nothing of it runs.
  const spending = levelRank(level.windows.usd?.level ?? 'ok') >= levelRank('checkpoint');
  const members = activeMembers(current).filter((m) => m.program === undefined);
  const programs = spending ? activeMembers(current).filter((m) => m.program !== undefined) : [];
  // The lead works too, and saves like a member; one whose session is not open has nothing to save.
  const lead = { name: 'lead', session: current.lead.session };
  const waited = live(lead) === undefined ? members : [lead, ...members];
  const entering = !held || levelRank(held.level) < levelRank('checkpoint');
  const since = !entering && held ? (held.since ?? now) : now;
  const idleAtStart = entering ? waited.filter((m) => live(m) === 'idle').map((m) => m.name) : held?.idleAtStart;
  const saved = (m: { name: string; session: string }): boolean =>
    idleAtStart?.includes(m.name) === true || (live(m) === 'idle' && (readCheckpoint(current.run, env, m.name)?.at ?? 0) > since);
  if (was?.level === 'checkpointed' || (waited.every(saved) && programs.every((m) => sessionsOf(m.name) === 0))) level.level = 'checkpointed';
  return { since, idleAtStart };
}

/** The level with what the state before it keeps. */
function heldState(
  level: QuotaState,
  was: QuotaState | undefined,
  { since, idleAtStart, notWoken, blocked, pane }: { since: number; idleAtStart?: string[]; notWoken: [string, NotWoken][]; blocked?: ResumeBlock; pane: QuotaState['pane'] },
): QuotaState {
  const shownIn = pane ?? was?.pane;
  return {
    ...level,
    since,
    ...(idleAtStart ? { idleAtStart } : {}),
    ...(was?.wakeAt !== undefined ? { wakeAt: was.wakeAt } : {}),
    ...(was?.resumes !== undefined ? { resumes: was.resumes } : {}),
    ...(was?.lastResumeAt !== undefined ? { lastResumeAt: was.lastResumeAt } : {}),
    ...(notWoken.length > 0 ? { notWoken: Object.fromEntries(notWoken) } : {}),
    ...(blocked && isHeld(level.level) ? { blocked } : {}),
    ...(was?.tampered && level.level !== 'ok' ? { tampered: true } : {}),
    ...(was?.silent ? { silent: true } : {}),
    ...(was?.toldPartial ? { toldPartial: was.toldPartial } : {}),
    ...(shownIn ? { pane: shownIn } : {}),
  };
}

/** The lead's pane says once, per member and wake, that a member was not woken: those it has not said yet. */
function untoldNotWoken(notWoken: [string, NotWoken][]): Notice[] {
  const notices: Notice[] = [];
  for (const [member, entry] of notWoken) {
    if (entry.told) continue;
    entry.told = true;
    notices.push({ kind: 'notWoken', member, reason: entry.reason });
  }
  return notices;
}

/** The lead's pane says once, by name, that what a member spends is not all in the sum. */
function untoldUncounted(state: QuotaState, uncounted: readonly Uncounted[]): Notice[] {
  const notices: Notice[] = [];
  for (const { member, why } of uncounted) {
    if (state.toldPartial?.includes(member)) continue;
    state.toldPartial = [...(state.toldPartial ?? []), member];
    notices.push({ kind: 'uncounted', member, why });
  }
  return notices;
}

/** What there is to tell of the change from `was` to `state`; what was told is noted in `state`. */
function noticesOf(
  was: QuotaState | undefined,
  state: QuotaState,
  { stopped, reset, notWoken }: { stopped: boolean; reset: number | undefined; notWoken: [string, NotWoken][] },
  { who, now, fresh, started, uncounted }: Look,
): Notice[] {
  const notices: Notice[] = who === 'lead' ? [...untoldNotWoken(notWoken), ...untoldUncounted(state, uncounted)] : [];
  // A level is told once: when it is higher than the one told last. It falls with the level.
  const higher = levelRank(state.level) > levelRank(was?.notified ?? 'ok');
  if (higher) notices.push({ kind: 'level', level: state.level, state });
  if (state.blocked && was?.blocked !== state.blocked) notices.push({ kind: 'blocked', reason: state.blocked, at: reset! });
  // What the ceiling in dollars stopped, its own notice says whole: there is no reset to forecast.
  if (!stopped && state.level === 'stopped' && higher && state.windows.usd?.level !== 'stopped') notices.push({ kind: 'forecast', state });
  if (state.level === 'ok') delete state.notified;
  else state.notified = state.level;
  // No reading in ten minutes: told once; the next reading clears it.
  if (fresh) delete state.silent;
  else if (!state.silent && now - started > MAX_READING_AGE_MS) {
    state.silent = true;
    notices.push({ kind: 'silent' });
  }
  return notices;
}

/** `state` with who shows no amount at this look. */
const withNoAmount = (state: QuotaState, { noAmount }: Look): QuotaState => (noAmount.length ? { ...state, noAmount: [...noAmount] } : state);

/** The state the record should hold after this look, with what to tell; undefined when the record is right as it is. */
function nextState(current: TeamRun, look: Look, env: NodeJS.ProcessEnv): { state: QuotaState; notices: Notice[] } | undefined {
  const was = cleanState(current.quotaState);
  const quota = quotaOf(current);
  if (!quota) return undefined;
  const { now, meters, climb, sum } = look;
  const stopped = Boolean(current.stoppedAt);
  const reset = was && isHeld(was.level) ? latestReset(was) : undefined;
  // Every window that holds the team has passed its reset.
  const due = was && reset !== undefined && reset <= now ? atReset(was, quota, stopped, look) : undefined;
  if (due === 'resume') {
    const state = withNoAmount(resumedState(was!, quotaLevel(quota, meters, now, undefined, climb, sum), look), look);
    return { state, notices: [{ kind: 'resumed', state }] };
  }
  // What still holds: nothing of a stretch that ended, so a level reached again is timed from now.
  const held = due === 'free' ? undefined : was;
  const level = quotaLevel(quota, meters, now, held, climb, sum);
  const notWoken = notWokenNow(was).map(([name, entry]): [string, NotWoken] => [name, { ...entry }]);
  const stretch = stretchOf(current, { was, held }, level, look, env);
  const state = withNoAmount(heldState(level, was, { ...stretch, notWoken, blocked: typeof due === 'object' ? due.blocked : undefined, pane: look.pane }), look);
  // A held level that went down did so because the limit or the margins changed: that frees the team like `--continue`.
  if (!stopped && was && isHeld(was.level) && levelRank(state.level) < levelRank(was.level)) state.wakeAt = now;
  const notices = noticesOf(was, state, { stopped, reset, notWoken }, look);
  return shape(state) === shape(was) ? undefined : { state, notices };
}

/** A limit turned off: the flag says `ok` (sessions already running read it) and held members are woken. */
function lookUnlimited(run: TeamRun, runId: string, who: string, ports: TeamPorts, memory: WatchMemory): void {
  const state = cleanState(run.quotaState);
  const text = safeRead(flagFile(runId, ports.env));
  const stale = 'text' in text && !/"level":"ok"/.test(text.text);
  if (stale) ports.runs.update(runId, (current) => {
    writeFlag(runId, ports.env, { level: 'ok', windows: {} }, cleanState(current.quotaState));
  });
  wakeMember(run, who, state, memory, ports, (member) => ports.claude.liveState(member.session));
}

/** Whether the flag file says what the record says. */
function flagAgrees(runId: string, recorded: QuotaState | undefined, env: NodeJS.ProcessEnv): boolean {
  const read = safeRead(flagFile(runId, env));
  return 'text' in read ? recorded !== undefined && read.text === flagText(recorded) : recorded === undefined;
}

/** Writes in the record, and in the flag file, what this look saw. */
function record(runId: string, look: Look, ports: TeamPorts): { latest: TeamRun; notices: Notice[] } {
  let notices: Notice[] = [];
  const { run: latest } = ports.runs.update(runId, (current) => {
    const change = nextState(current, look, ports.env);
    notices = change?.notices ?? [];
    const state = change?.state ?? cleanState(current.quotaState);
    if (!state) return;
    // Inside the lock the file and the record agree unless somebody changed the file.
    const flag = writeFlag(runId, ports.env, state, cleanState(current.quotaState));
    if (flag.tampered && state.level !== 'ok') state.tampered = true;
    if (change || state.tampered) current.quotaState = state;
  });
  return { latest, notices };
}

/** The words of a notice. `latest` is the record as it is now, for the members a resume leaves closed. */
function noticeLine(notice: Notice, latest: TeamRun, quota: QuotaOptions, who: string, ports: TeamPorts): string | undefined {
  const { lang } = latest.options;
  const words = textsFor(lang).quota;
  const t = words.notice;
  const when = (at: number | undefined): string => (at === undefined ? '?' : new Date(at).toLocaleString(normalizeLang(lang)));
  switch (notice.kind) {
    case 'silent':
      return t.silent;
    case 'level':
      return textOf(notice.level, notice.state, t, lang, activeMembers(latest).some((m) => m.program !== undefined));
    case 'resumed': {
      const text = t.resumed(notice.state.resumes ?? 1, quota.maxResumes ?? DEFAULT_MAX_RESUMES);
      // A member's process resumed: no lead's process is looking, and only that one reopens a closed member.
      const closed = who === 'lead' ? [] : activeMembers(latest).filter((m) => memberHost(m, ports).probe(m.host.id) !== 'running');
      return closed.length > 0 ? `${text} ${t.closedNoLead(closed.map((m) => m.name).join(', '))}` : text;
    }
    case 'notWoken':
      return t.notWoken(notice.member, words.notWokenWhy[notice.reason]);
    case 'blocked':
      return blockedText(notice, latest, words, when);
    case 'uncounted':
      return t.usdUncounted(notice.member, words.notCountedWhy[notice.why]);
    default:
      return forecastText(notice.state, quota, words, when, ports);
  }
}

type QuotaWords = ReturnType<typeof textsFor>['quota'];
type When = (at: number | undefined) => string;

/** Why a team is still held after a reset; for the ceiling in dollars, with the sum and what frees it. */
function blockedText(notice: Extract<Notice, { kind: 'blocked' }>, latest: TeamRun, words: QuotaWords, when: When): string {
  const spent = notice.reason === 'spent' ? sumAndCeiling(cleanState(latest.quotaState)) : undefined;
  return spent ? words.notice.usdBlocked(when(notice.at), ...spent) : words.notice.blocked(when(notice.at), words.blockedWhy[notice.reason]);
}

/** What comes of a stop at the reset, said at the stop. */
function forecastText(state: QuotaState, quota: QuotaOptions, words: QuotaWords, when: When, ports: TeamPorts): string {
  const at = latestReset(state);
  // What the ceiling holds has no reset to be judged at.
  const verdict = at === undefined && quota.usd === undefined ? undefined : resumeVerdict(state, quota, at ?? ports.now().getTime());
  if (verdict?.go) return words.notice.forecastAt(when(at));
  const spent = verdict?.reason === 'spent' ? sumAndCeiling(state) : undefined;
  return spent ? words.notice.usdStays(...spent) : words.notice.forecastStays(words.blockedWhy[verdict?.reason ?? 'wait']);
}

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
  memory: WatchMemory = noMemory(),
): 'on' | 'gone' {
  try {
    let run: TeamRun;
    try {
      run = ports.runs.read(runId);
    } catch (err) {
      // A record that is not there any more ends the watching; any other failure is told and tried again.
      if ((err as Error).message.startsWith('No team run ')) return 'gone'; // what `readRun` says of a record that is not there
      throw err;
    }
    const quota = quotaOf(run);
    if (!quota) {
      lookUnlimited(run, runId, who, ports, memory);
      return 'on';
    }
    const look = lookAt(run, runId, who, ports, memory, quota);
    const { now, live } = look;
    // Looked at without the lock first: a team that stands still does not rewrite its record every 15 seconds.
    // The flag file is looked at too: it must say what the record says.
    const recorded = cleanState(run.quotaState);
    const flagOk = flagAgrees(runId, recorded, ports.env);
    if (!nextState(run, look, ports.env) && flagOk) {
      brake(run, who, now, memory, { ...ports, out: { ...ports.out, warn } }, live);
      wakeMember(run, who, recorded, memory, ports, live);
      reopen(run, who, memory, ports, display);
      return 'on';
    }
    const { latest, notices } = record(runId, look, ports);
    brake(latest, who, now, memory, { ...ports, out: { ...ports.out, warn } }, live);
    wakeMember(latest, who, cleanState(latest.quotaState), memory, ports, live);
    const target = cleanState(latest.quotaState)?.pane;
    for (const notice of notices) {
      const text = noticeLine(notice, latest, quota, who, ports);
      if (text && target) display(target, text);
    }
    reopen(latest, who, memory, ports, display);
    return 'on';
  } catch (err) {
    warn(`rein: quota watcher: ${plain((err as Error).message)}`);
    return 'on';
  }
}

/** The sum and the ceiling in dollars, as the notices say them; undefined with no ceiling. */
const sumAndCeiling = (state: QuotaState | undefined): [string, string] | undefined => {
  const money = state?.windows.usd;
  // `+`: not all of what the team spends is in the sum.
  return money && [`${dollars(money.spent ?? 0)}${money.partial ? '+' : ''}`, dollars(money.ceiling)];
};

/** The words of a level the ceiling in dollars holds the team at, as much as any window does: it has no reset. */
function spentText(level: Exclude<QuotaLevel, 'ok' | 'resuming'>, state: QuotaState, t: ReturnType<typeof textsFor>['quota']['notice']): string {
  const words = { warn: t.usdWarn, checkpoint: t.usdCheckpoint, checkpointed: t.usdCheckpointed, stopped: t.usdStopped }[level];
  return words(...sumAndCeiling(state)!);
}

function textOf(level: QuotaLevel, state: QuotaState, t: ReturnType<typeof textsFor>['quota']['notice'], lang: string, othersGoOn: boolean): string | undefined {
  const w = worst(state);
  if (level === 'ok' || level === 'resuming') return undefined;
  const money = levelRank(state.windows.usd?.level ?? 'ok');
  if (money > 0 && money >= levelRank(w ? state.windows[w.window]!.level : 'ok')) return spentText(level, state, t);
  if (!w) return undefined;
  if (level === 'warn') return t.warn(w.window, w.pct, w.limit);
  if (level === 'checkpoint') return t.checkpoint(w.window, w.pct, w.limit);
  if (level === 'checkpointed') {
    const resets = w.resetsAt === undefined ? '?' : new Date(w.resetsAt).toLocaleString(normalizeLang(lang));
    return othersGoOn ? t.claudeCheckpointed(resets) : t.checkpointed(resets);
  }
  return t.stopped(w.window, w.pct, w.limit, w.resetsAt === undefined ? '?' : new Date(w.resetsAt).toLocaleString(normalizeLang(lang)));
}

/** Ends what a braked member left, without holding the tick back; a member is looked at once at a time. */
function endLeftBehind(run: TeamRun, member: RunMember, memory: WatchMemory, ports: TeamPorts): void {
  const ending = (memory.ending ??= new Set());
  if (ending.has(member.name)) return;
  ending.add(member.name);
  // Loaded only here: most of what reads this module ends no member, and need not load what runs one.
  void import('./leftovers.js')
    .then(({ endLeftoverServers }) => endLeftoverServers(run, [member], ports))
    .catch((err: Error) => ports.out.warn(`rein: quota watcher: ${plain(err.message)}`))
    .finally(() => ending.delete(member.name));
}

/**
 * The hard brake: two minutes after the stop level, the lead's process closes the sessions of the members that
 * are still working. A member that hooks do not reach (a long tool call, hooks turned off) cannot spend past the line.
 */
function brake(run: TeamRun, who: string, now: number, memory: WatchMemory, ports: TeamPorts, live: (member: { session: string }) => string | undefined): void {
  const state = cleanState(run.quotaState);
  if (who !== 'lead' || state?.level !== 'stopped') return;
  const late = (since: number | undefined): boolean => now - (since ?? now) >= BRAKE_MS;
  // A member on another program is held only by the ceiling in dollars, and is timed from when that stopped it.
  const spent = isSpendStopped(run.options, run.quotaState) && late(state.windows.usd?.since);
  const working = (member: RunMember): boolean => {
    if (member.program !== undefined) return spent && sessionsOf(run.run, member.name, now, ports) > 0;
    const status = live(member);
    return late(state.since) && status !== undefined && status !== 'idle';
  };
  const closed: string[] = [];
  for (const member of activeMembers(run)) {
    if (!working(member)) continue;
    if (memberHost(member, ports).stop(member.host.id)) closed.push(member.name);
    // Closing its session does not end a member that is stuck: what it left is ended.
    if (member.program !== undefined) endLeftBehind(run, member, memory, ports);
  }
  const target = state.pane;
  if (closed.length > 0 && target) displayInPane(target, recordedTexts(run.options).quota.notice.braked(closed.join(', ')));
}

/**
 * After `--continue` (`wakeAt` in the record) each member's own process types one line into its own idle session, once.
 * Not at start (the first tick only learns the value), and never in the lead's: the person is there.
 */
function wakeMember(run: TeamRun, who: string, state: QuotaState | undefined, memory: WatchMemory, ports: TeamPorts, live: (member: { session: string }) => string | undefined): void {
  // Nor any of a team the user stopped: one whose session could not be closed stays as it is.
  if (who === 'lead' || run.stoppedAt) return;
  const at = state?.wakeAt ?? 0;
  if (memory.woken === undefined) {
    // At start the wake already seen is not acted on, but one from the last two minutes is: a member that was just brought back asks for it.
    memory.woken = ports.now().getTime() - at > 2 * 60_000 ? at : 0;
    if (memory.woken === at) return;
  }
  if (at <= memory.woken) return;
  const member = activeMembers(run).find((m) => m.name === who);
  // A member on another program is woken by the process that keeps it, through its server: nothing is typed for it.
  if (!member || member.program !== undefined) return;
  const now = ports.now().getTime();
  const { wakeText } = textsFor(run.options.lang).quota;
  const idle = live(member) === 'idle';
  // Typed for the member, and so marked as the person's in its conversation.
  if (idle) noteOwnPrompt(wakeText, run.cwd, ports.env);
  const sent = idle ? memberHost(member, ports).send?.(member.host.id, wakeText) : undefined;
  const result = sent === 'text' ? 'failed' : sent;
  if (result === 'sent' || now - at > WAKE_GIVE_UP_MS) memory.woken = at;
  // A refusal is written to the record, so the lead's pane, `status` and `quota` say that this member sleeps; a success clears it.
  const noted = state?.notWoken?.[who];
  if (result === 'sent' ? noted !== undefined : result !== undefined && (noted?.reason !== result || noted.wakeAt !== at)) {
    ports.runs.update(run.run, (current) => {
      const latest = cleanState(current.quotaState);
      if (latest?.wakeAt !== at) return;
      const { [who]: _gone, ...rest } = latest.notWoken ?? {};
      const notWoken = result === 'sent' ? rest : { ...rest, [who]: { reason: result as NotWokenReason, at: now, wakeAt: at } };
      const { notWoken: _old, ...others } = latest;
      current.quotaState = Object.keys(notWoken).length > 0 ? { ...others, notWoken } : others;
    });
  }
}

/**
 * The lead's process brings back the members whose session was closed after an automatic resume, its own or one a
 * member's process made while it was not looking; a member's cannot.
 */
function reopen(run: TeamRun, who: string, memory: WatchMemory, ports: TeamPorts, display: (pane: { socket: string; pane: string }, text: string) => void): void {
  const state = cleanState(run.quotaState);
  const at = state?.lastResumeAt;
  // A time ahead of the clock is not a resume that happened: remembered, it would hide every one that does.
  if (who !== 'lead' || !state || isHeld(state.level) || at === undefined || at <= memory.reopened! || at > ports.now().getTime()) return;
  memory.reopened = at;
  const target = state.pane;
  revive(run.run, ports, (message) => (target ? display(target, message) : ports.out.warn(message)));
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
  const memory = noMemory();
  return () => {
    if (gone) return;
    const result = quotaTick(runId, who, ports, undefined, (message) => {
      const at = ports.now().getTime();
      if (last?.message === message && at - last.at < WARN_AGAIN_MS) return;
      last = { message, at };
      ports.out.warn(message);
    }, memory);
    if (result === 'gone') gone = true;
  };
}

/**
 * The tick of a member on another program, on a timer of its own as the launcher of `claude` gives it to the others:
 * what stops it. It warns through `say`, as the screen is the program's.
 */
export function startQuotaWatch(runId: string, who: string, ports: TeamPorts, say: (line: string) => void): () => void {
  const tick = quotaWatcher(runId, who, { ...ports, out: { ...ports.out, warn: say } });
  if (!tick) return () => {};
  const timer = setInterval(tick, TICK_MS).unref();
  return () => clearInterval(timer);
}
