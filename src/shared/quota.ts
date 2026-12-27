/**
 * A team's quota limit (ADR 0013): the options the user chose, the readings of the account's usage
 * windows, and the one function that turns numbers into a level. Pure: no Node or DOM imports, so the
 * quota meter, the commands and the rein hub (through its generated copy) use the same rules. Every
 * time here is milliseconds; the status line's `resets_at` is in seconds and is converted on the way in.
 */
import { pairs } from './pairs.js';

/** The usage windows a limit can watch. */
export const QUOTA_WINDOWS = ['5h', '7d'] as const;
export type QuotaWindow = (typeof QUOTA_WINDOWS)[number];
/** What can have a limit and margins of its own: a window of the account, or the ceiling in dollars. */
export type QuotaTarget = QuotaWindow | 'usd';

/** Points below a limit for the three steps: the warning, the checkpoint request and the stop. */
export type Margins = readonly [number, number, number];

export const DEFAULT_MARGINS: Margins = [10, 5, 2];
export const DEFAULT_RESUME = 'auto';
export const DEFAULT_MAX_RESUMES = 2;
export const DEFAULT_MAX_WAIT_HOURS = 6;
/** How long each window lasts: its reset is never farther ahead than that. */
const WINDOW_MS: Record<QuotaWindow, number> = { '5h': 5 * 3_600_000, '7d': 7 * 86_400_000 };
/** What a reset time may be off by: the clocks differ, and the reset is a rounded time. */
const RESET_SLACK_MS = 3_600_000;
/** A reading older than this is missing. */
export const MAX_READING_AGE_MS = 10 * 60_000;
/** The longest wait for a reset that `auto` can be told to accept. */
export const MAX_WAIT_HOURS_LIMIT = 24 * 7;
export const MAX_RESUMES_LIMIT = 100;

/** What the user chose (`options.quota` of the run record). Absent: no limit, nothing is measured. */
export interface QuotaOptions {
  /** The limit of each window, in % (1 to 99). A window with no limit is not watched. */
  limits: Partial<Record<QuotaWindow, number>>;
  /** For every window; `DEFAULT_MARGINS` when absent. */
  margins?: Margins;
  /** For one window or the ceiling in dollars, over `margins`. */
  windowMargins?: Partial<Record<QuotaTarget, Margins>>;
  resume?: 'auto' | 'manual';
  maxResumes?: number;
  maxWaitHours?: number;
  /** A ceiling on what the team's sessions cost, in dollars, alone or with `limits` (ADR 0013, note of 2026-12-26). */
  usd?: number;
}

/** What a usage window had at a moment: the share spent and when it resets. */
export interface WindowReading {
  pct: number;
  resetsAt: number;
}

/** One meter reading: what a member's status line saw (`<run>/quota/<member>.json`). */
export interface QuotaReading {
  at: number;
  session?: string;
  fiveHour?: WindowReading;
  sevenDay?: WindowReading;
  costUsd?: number;
}

/**
 * The levels of a window or of the team. `checkpointed` is the team's only: `checkpoint` once every member
 * saved its work, and `resuming`, the moment after an automatic resume: both are set by the tick, not by numbers. The hook
 * allows them, as it allows `ok` and `warn`. The next reading sets the level.
 */
export type QuotaLevel = 'ok' | 'resuming' | 'warn' | 'checkpoint' | 'checkpointed' | 'stopped';
const LEVELS: readonly QuotaLevel[] = ['ok', 'resuming', 'warn', 'checkpoint', 'checkpointed', 'stopped'];

/** Whether the run's quota limit has stopped the team: nothing then starts a turn in a Claude session. Read as a stranger's. */
export const isStopped = (options: { quota?: unknown }, state: unknown): boolean => options.quota !== undefined && cleanState(state)?.level === 'stopped';

/** Whether the ceiling in dollars has stopped the team: nothing then starts a turn in a session of any program. Read as a stranger's. */
export const isSpendStopped = (options: { quota?: unknown }, state: unknown): boolean => usdOf(options.quota) !== undefined && cleanState(state)?.windows.usd?.level === 'stopped';

/** From these levels up a level is held: it does not go down by itself, not at a reset and not by a reading. */
export const isHeld = (level: QuotaLevel): boolean => level === 'checkpoint' || level === 'checkpointed' || level === 'stopped';

/** How far ahead of the last reading a climbing window is counted (ADR 0013, decision 4). */
export const CLIMB_AHEAD_MS = 120_000;
/** The readings the climb is measured over. */
export const CLIMB_SPAN_MS = 5 * 60_000;

/** What the team knows of one window: its level, and what the level came from. */
export interface WindowState {
  level: QuotaLevel;
  limit: number;
  margins: Margins;
  /** The highest share among the fresh readings; absent when none was fresh. */
  pct?: number;
  resetsAt?: number;
}

/**
 * The window of the ceiling in dollars (ADR 0013, note of 2026-12-26): its limit is the ceiling itself, 100, and it has no
 * reset, so only the user frees it.
 */
export interface SpendState extends WindowState {
  ceiling: number;
  /** What the sessions that count cost at the last look. */
  spent?: number;
  /** Some of what the team spends is not in the sum: a session with no known price, or a file that is full or cannot be read. */
  partial?: true;
  /** When this window got to its level, in milliseconds: the team's `since` can be of another window. */
  since?: number;
}

export type QuotaWindows = Partial<Record<QuotaWindow, WindowState>> & { usd?: SpendState };

export interface QuotaState {
  /** The highest level of the windows. */
  level: QuotaLevel;
  windows: QuotaWindows;
  /** When the level got where it is, in milliseconds. */
  since?: number;
  /** The highest level the user was told about since the team was last `ok`: each level is told once. */
  notified?: QuotaLevel;
  /** True once the user was told that no reading came for ten minutes; cleared by the next reading. */
  silent?: boolean;
  /** The lead's tmux socket and pane, for the one message of the notice. Checked before every use. */
  pane?: { socket: string; pane: string };
  /** The members that were idle when the `checkpoint` level began: they have nothing to save. */
  idleAtStart?: string[];
  /** When `--continue` last woke the team: each member's own process wakes its member once per value. */
  wakeAt?: number;
  /** True when the flag file was found deleted or changed and was written again (decision 5). */
  tampered?: boolean;
  /** Automatic resumes since the user last acted (`--continue`, a new limit, `--resume`). */
  resumes?: number;
  /** When the last automatic resume happened: two are never less than 30 minutes apart. */
  lastResumeAt?: number;
  /** The members whose wake line was not typed, by name, until the next wake (decision 6). */
  notWoken?: Record<string, NotWoken>;
  /** Why the window's reset did not resume the team, told once; cleared when the team leaves its held level. */
  blocked?: ResumeBlock;
  /** The members whose spending the user was told is not all in the sum: each is told once. */
  toldPartial?: string[];
  /** The sessions that have had a turn and show no amount, as the last look saw them: the count is incomplete. */
  noAmount?: string[];
}

/** Why a wake line was not typed into a member's session, as a short word. */
export type NotWokenReason = 'draft' | 'editor-mode' | 'dead' | 'screen' | 'unsent' | 'failed';
const NOT_WOKEN_REASONS: ReadonlySet<string> = new Set(['draft', 'editor-mode', 'dead', 'screen', 'unsent', 'failed']);

/** One member that was not woken: why, when it was first seen, for which wake, and whether the lead's pane said so. */
export interface NotWoken {
  reason: NotWokenReason;
  at: number;
  wakeAt: number;
  told?: true;
}

/** The members not woken for the wake the record holds now: an older entry is from a wake that was done with. */
export const notWokenNow = (state: QuotaState | undefined): [string, NotWoken][] =>
  Object.entries(state?.notWoken ?? {}).filter(([, entry]) => entry.wakeAt === state?.wakeAt);

/** What keeps the automatic resume from freeing a held team at a reset (ADR 0013, decision 6). */
export type ResumeBlock = 'spent' | 'manual' | 'resumes' | 'recent' | 'wait';
const BLOCKS: ReadonlySet<string> = new Set(['spent', 'manual', 'resumes', 'recent', 'wait']);

/** The least time between two automatic resumes. */
export const RESUME_GAP_MS = 30 * 60_000;

const WINDOW_NAMES = QUOTA_WINDOWS.join(' and ');

/** What can be wrong with a quota, in English; the texts hold the other languages under the same names. */
export const QUOTA_PROBLEMS = {
  limitText: (window: string | undefined, text: string): string => {
    const what = window ? `The limit of ${window}` : 'The limit';
    return `${what} must be a whole number from 1 to 99, not "${text}".`;
  },
  notPair: (part: string): string => `"${part}" is not <window>=<percent> or usd=<dollars>; the windows are ${WINDOW_NAMES}, for example 5h=80,7d=60 or usd=20.`,
  usdAmount: (text: string): string => `The limit in dollars is a number from 1 to ${MAX_USD} with at most two decimals, not "${text}".`,
  usdComma: (pointed: string): string => `Write the dollars with a point, not a comma: "usd=${pointed}".`,
  windowTwice: (window: string): string => `The ${window} window is given twice.`,
  notWindow: (name: string): string => `"${name}" is not a window; the windows are ${WINDOW_NAMES}.`,
  marginsText: (text: string): string => `The margins are three whole numbers, such as 10,5,2 (warning, checkpoint, stop), not "${text}".`,
  marginsFall: (window: string | undefined, margins: string): string => {
    const where = window ? `of ${window}` : 'of the team';
    return `The margins ${where} must fall: warning, then checkpoint, then stop, such as 10,5,2 (not ${margins}).`;
  },
  marginsNoLimit: (target: string): string => `There is no limit for ${target}, so there are no margins to set for it: set the limit too (${target}=<value>).`,
  marginsThree: (window: string | undefined): string => {
    const where = window ? `of ${window}` : 'of the team';
    return `The margins ${where} are three whole numbers, such as 10,5,2.`;
  },
  noLimits: (): string => 'The quota has no "limits".',
  limitWhole: (window: string): string => `The limit of ${window} must be a whole number from 1 to 99.`,
  noWindowLimit: (): string => 'The quota has no limit: set one for a window, or in dollars.',
  windowMarginsShape: (): string => '"windowMargins" is an object with a list per window.',
  resume: (): string => '"resume" is auto or manual.',
  maxResumes: (): string => `"maxResumes" is a whole number from 0 to ${MAX_RESUMES_LIMIT}.`,
  maxWaitHours: (): string => `"maxWaitHours" is a number above 0, up to ${MAX_WAIT_HOURS_LIMIT}.`,
  notObject: (): string => 'The quota is an object with "limits" or "usd".',
  tooLow: (window: string, limit: number, margins: string): string => `The limit of ${window} (${limit}) is too low for the margins ${margins}: the warning would start below 1%.`,
};

/** A refused or malformed quota setting; the message is for the person who typed it. `said` words it in a language. */
export class QuotaError extends Error {
  readonly said: (words: typeof QUOTA_PROBLEMS) => string;

  constructor(said: (words: typeof QUOTA_PROBLEMS) => string) {
    super(said(QUOTA_PROBLEMS));
    this.said = said;
  }
}

/** The window of a status line's JSON that a reading keeps it in. */
const READING_KEY = { '5h': 'fiveHour', '7d': 'sevenDay' } as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isWindow = (name: string): name is QuotaWindow => (QUOTA_WINDOWS as readonly string[]).includes(name);

/** The margins of `window`: its own, else the team's, else the default. */
export function marginsFor(options: QuotaOptions, window: QuotaTarget): Margins {
  return options.windowMargins?.[window] ?? options.margins ?? DEFAULT_MARGINS;
}

/** Where each step starts for a limit: `limit - margin`, in % (80 with 10, 5, 2 gives 70, 75, 78). */
export function thresholds(limit: number, margins: Margins): Margins {
  return [limit - margins[0], limit - margins[1], limit - margins[2]];
}

/** The level a share of a window has under a limit. */
export function levelFor(pct: number, limit: number, margins: Margins): QuotaLevel {
  const [warn, checkpoint, stop] = thresholds(limit, margins);
  if (pct >= stop) return 'stopped';
  if (pct >= checkpoint) return 'checkpoint';
  return pct >= warn ? 'warn' : 'ok';
}

/** 0 for `ok` up to 4 for `stopped`. */
export const levelRank = (level: QuotaLevel): number => LEVELS.indexOf(level);
const rank = levelRank;
const higher = (a: QuotaLevel, b: QuotaLevel): QuotaLevel => (rank(a) >= rank(b) ? a : b);

/** `window` is the one the limit is of; none for a limit of every window. */
function parseLimit(text: string, window?: QuotaWindow): number {
  if (!/^\d{1,2}$/.test(text) || Number(text) < 1 || Number(text) > 99) {
    throw new QuotaError((words) => words.limitText(window, text));
  }
  return Number(text);
}

function checkUsd(value: unknown): number {
  if (typeof value !== 'number' || !(value >= 1 && value <= MAX_USD) || Math.round(value * 100) / 100 !== value) {
    throw new QuotaError((words) => words.usdAmount(String(value)));
  }
  return value;
}

function parseUsd(text: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new QuotaError((words) => words.usdAmount(text));
  return checkUsd(Number(text));
}

/** One `<window>=<percent>` or `usd=<dollars>` of `--limit`; `before` is the pair it follows. */
function pairOf(part: string, before: string): [QuotaTarget, string] {
  const [name = '', value, ...extra] = part.split('=');
  // `usd=20,50`: the comma separates limits, so what is left of the amount is a number alone.
  if (value === undefined && /^\d+$/.test(name) && before.startsWith('usd=')) throw new QuotaError((words) => words.usdComma(`${before.slice('usd='.length)}.${name}`));
  if ((!isWindow(name) && name !== 'usd') || value === undefined || extra.length) throw new QuotaError((words) => words.notPair(part));
  return [name, value];
}

/**
 * `80` (every window), or `5h=80,7d=60`, with `usd=20` for a ceiling in dollars. With `allowRemoval`, an empty value
 * (`7d=`) takes the limit away, and is `null` in the result.
 */
export function parseLimits(text: string, allowRemoval = false): Partial<Record<QuotaTarget, number | null>> {
  const out: Partial<Record<QuotaTarget, number | null>> = {};
  if (/^\d/.test(text) && !text.includes('=')) {
    const limit = parseLimit(text.trim());
    for (const window of QUOTA_WINDOWS) out[window] = limit;
    return out;
  }
  let before = '';
  for (const part of pairs(text)) {
    const [name, value] = pairOf(part.trim(), before);
    before = part.trim();
    if (name in out) throw new QuotaError((words) => words.windowTwice(name));
    if (value === '' && allowRemoval) out[name] = null;
    else out[name] = name === 'usd' ? parseUsd(value.trim()) : parseLimit(value.trim(), name);
  }
  return out;
}

/** `10,5,2` (every window) or `7d=15,8,3` (one window). */
export function parseMargins(text: string): { window?: QuotaTarget; margins: Margins } {
  const at = text.indexOf('=');
  const window = at === -1 ? undefined : text.slice(0, at).trim();
  if (window !== undefined && !isWindow(window) && window !== 'usd') throw new QuotaError((words) => words.notWindow(window));
  const numbers = (at === -1 ? text : text.slice(at + 1)).split(',').flatMap((part) => part.trim().split(/\s+/));
  if (numbers.length !== 3 || !numbers.every((n) => /^\d{1,2}$/.test(n))) {
    throw new QuotaError((words) => words.marginsText(text));
  }
  return { ...(window !== undefined ? { window } : {}), margins: numbers.map(Number) as unknown as Margins };
}

function checkMargins(margins: Margins, window: string | undefined): void {
  const [a, b, c] = margins;
  if (!(a > b && b > c) || c < 0) throw new QuotaError((words) => words.marginsFall(window, margins.join(',')));
}

/** Three margins that fall: those of `window`, or the team's. */
function marginsTriple(value: unknown, window?: string): Margins {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((n) => Number.isInteger(n) && n >= 0 && n <= 99)) {
    throw new QuotaError((words) => words.marginsThree(window));
  }
  checkMargins(value as unknown as Margins, window);
  return [...value] as unknown as Margins;
}

/** The `limits` of a quota: a whole percentage for at least one window, or for none with a ceiling in dollars. */
function limitsOf(input: unknown, ceiling: boolean): QuotaOptions['limits'] {
  const limits: QuotaOptions['limits'] = {};
  if (ceiling && input === undefined) return limits;
  if (!isObject(input)) throw new QuotaError((words) => words.noLimits());
  for (const [name, value] of Object.entries(input)) {
    if (!isWindow(name)) throw new QuotaError((words) => words.notWindow(name));
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 99) throw new QuotaError((words) => words.limitWhole(name));
    limits[name] = value as number;
  }
  if (!ceiling && !QUOTA_WINDOWS.some((window) => limits[window] !== undefined)) throw new QuotaError((words) => words.noWindowLimit());
  return limits;
}

/** The `windowMargins` of a quota. */
function windowMarginsOf(input: unknown): NonNullable<QuotaOptions['windowMargins']> {
  if (!isObject(input)) throw new QuotaError((words) => words.windowMarginsShape());
  const out: NonNullable<QuotaOptions['windowMargins']> = {};
  for (const [name, value] of Object.entries(input)) {
    if (!isWindow(name) && name !== 'usd') throw new QuotaError((words) => words.notWindow(name));
    out[name] = marginsTriple(value, name);
  }
  return out;
}

/** The fields of a quota that say how a held team resumes: those given, checked. */
function resumeOptions(input: Record<string, unknown>): Pick<QuotaOptions, 'resume' | 'maxResumes' | 'maxWaitHours'> {
  const out: Pick<QuotaOptions, 'resume' | 'maxResumes' | 'maxWaitHours'> = {};
  if (input.resume !== undefined) {
    if (input.resume !== 'auto' && input.resume !== 'manual') throw new QuotaError((words) => words.resume());
    out.resume = input.resume;
  }
  if (input.maxResumes !== undefined) {
    if (!Number.isInteger(input.maxResumes) || (input.maxResumes as number) < 0 || (input.maxResumes as number) > MAX_RESUMES_LIMIT) {
      throw new QuotaError((words) => words.maxResumes());
    }
    out.maxResumes = input.maxResumes as number;
  }
  if (input.maxWaitHours !== undefined) {
    const hours = input.maxWaitHours;
    if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0 || hours > MAX_WAIT_HOURS_LIMIT) {
      throw new QuotaError((words) => words.maxWaitHours());
    }
    out.maxWaitHours = hours;
  }
  return out;
}

/**
 * Checks `options` and returns them cleaned, whatever they came from (a command line, a saved team's file,
 * a record): only the fields this version knows, only the right types. Throws `QuotaError` for what
 * cannot be a limit. The margins must fall and `limit - margins[0]` must be at least 1, so a team never
 * starts stopped.
 */
export function normalizeQuota(input: unknown): QuotaOptions {
  if (!isObject(input)) throw new QuotaError((words) => words.notObject());
  const usd = input.usd === undefined ? undefined : checkUsd(input.usd);
  const limits = limitsOf(input.limits, usd !== undefined);
  const out: QuotaOptions = { limits, ...(usd === undefined ? {} : { usd }) };
  if (input.margins !== undefined) out.margins = marginsTriple(input.margins);
  if (input.windowMargins !== undefined) out.windowMargins = windowMarginsOf(input.windowMargins);
  Object.assign(out, resumeOptions(input));
  for (const window of QUOTA_WINDOWS) {
    const limit = limits[window];
    if (limit !== undefined && limit - marginsFor(out, window)[0] < 1) {
      throw new QuotaError((words) => words.tooLow(window, limit, marginsFor(out, window).join(',')));
    }
  }
  return out;
}

/** What `rein team quota` changes. A limit of `null` takes the limit away, of a window or in dollars. */
export interface QuotaChange {
  limits?: Partial<Record<QuotaTarget, number | null>>;
  margins?: Margins;
  windowMargins?: Partial<Record<QuotaTarget, Margins>>;
  resume?: 'auto' | 'manual';
  maxResumes?: number;
  maxWaitHours?: number;
  /** Turn the limit off: nothing is measured or watched. */
  off?: boolean;
  /** Free a team held at the checkpoint or stop level and wake its members (`--continue`). */
  continue?: boolean;
}

const limited = (quota: Pick<QuotaOptions, 'limits' | 'usd'>, target: QuotaTarget): boolean => (target === 'usd' ? quota.usd : quota.limits[target]) !== undefined;

/** Margins for a target with no limit would wait, unseen, for the limit a person sets later, and move its steps (ADR 0013). */
export function refuseIdleMargins(margins: QuotaOptions['windowMargins'], quota: QuotaOptions): void {
  const idle = (Object.keys(margins ?? {}) as QuotaTarget[]).find((target) => !limited(quota, target));
  if (idle) throw new QuotaError((words) => words.marginsNoLimit(idle));
}

/** `quota` without the margins of what it no longer limits: a limit taken away takes its margins along. */
export function withoutIdleMargins(quota: QuotaOptions): QuotaOptions {
  const { windowMargins, ...rest } = quota;
  const kept = Object.entries(windowMargins ?? {}).filter(([target]) => limited(quota, target as QuotaTarget));
  return kept.length ? { ...rest, windowMargins: Object.fromEntries(kept) } : rest;
}

/** `options` with `change` applied and checked; `undefined` for `off`, or when nothing is left to watch. */
export function applyQuotaChange(options: QuotaOptions | undefined, change: QuotaChange): QuotaOptions | undefined {
  if (change.off) return undefined;
  const next: Record<string, unknown> = { ...options, limits: { ...options?.limits } };
  for (const [target, limit] of Object.entries(change.limits ?? {})) {
    const into = (target === 'usd' ? next : next.limits) as Record<string, unknown>;
    if (limit === null) delete into[target];
    else into[target] = limit;
  }
  if (change.margins) next.margins = change.margins;
  if (change.windowMargins) next.windowMargins = { ...options?.windowMargins, ...change.windowMargins };
  for (const field of ['resume', 'maxResumes', 'maxWaitHours'] as const) if (change[field] !== undefined) next[field] = change[field];
  if (!Object.keys(next.limits as object).length && next.usd === undefined) return undefined;
  return withoutIdleMargins(normalizeQuota(next));
}

/**
 * What a change loosens, or undefined when it only keeps or tightens the limit. `after` undefined is `off`.
 * A step that starts at a higher percentage or amount than before is looser, whether the limit or a margin moved it.
 */
export type Loosening = 'off' | 'limit-removed' | 'limit' | 'usd-removed' | 'usd' | 'margins' | 'resume' | 'max-resumes' | 'max-wait';

/** The amount each step of a ceiling in dollars starts at (20 with 10, 5, 2 gives 18, 19, 19.60). */
export function usdSteps(ceiling: number, margins: Margins): Margins {
  return thresholds(100, margins).map((pct) => (pct * ceiling) / 100) as unknown as Margins;
}

/** What a change does to the ceiling in dollars that loosens it. */
function looserCeiling(before: QuotaOptions, after: QuotaOptions): Loosening | undefined {
  if (before.usd === undefined) return undefined;
  if (after.usd === undefined) return 'usd-removed';
  if (after.usd > before.usd) return 'usd';
  const was = usdSteps(before.usd, marginsFor(before, 'usd'));
  return usdSteps(after.usd, marginsFor(after, 'usd')).some((step, i) => step > was[i]!) ? 'margins' : undefined;
}

export function loosening(before: QuotaOptions, after: QuotaOptions | undefined): Loosening | undefined {
  if (after === undefined) return 'off';
  const windows = looserWindows(before, after);
  if (windows === 'limit' || windows === 'limit-removed') return windows;
  // A higher ceiling is worded before the margins that moved with another limit.
  const money = looserCeiling(before, after);
  if (money === 'usd' || money === 'usd-removed') return money;
  return windows ?? money ?? looserResume(before, after);
}

/** What a change does to the windows that loosens them. */
function looserWindows(before: QuotaOptions, after: QuotaOptions): Loosening | undefined {
  let found: Loosening | undefined;
  for (const window of QUOTA_WINDOWS) {
    const was = before.limits[window];
    if (was === undefined) continue;
    const now = after.limits[window];
    if (now === undefined) return 'limit-removed';
    if (now > was) return 'limit';
    const was3 = thresholds(was, marginsFor(before, window));
    const now3 = thresholds(now, marginsFor(after, window));
    if (now3.some((step, i) => step > was3[i]!)) found ??= 'margins';
  }
  return found;
}

/** What a change does to how a stopped team resumes that loosens it. */
function looserResume(before: QuotaOptions, after: QuotaOptions): Loosening | undefined {
  if ((before.resume ?? DEFAULT_RESUME) === 'manual' && (after.resume ?? DEFAULT_RESUME) === 'auto') return 'resume';
  if ((after.maxResumes ?? DEFAULT_MAX_RESUMES) > (before.maxResumes ?? DEFAULT_MAX_RESUMES)) return 'max-resumes';
  if ((after.maxWaitHours ?? DEFAULT_MAX_WAIT_HOURS) > (before.maxWaitHours ?? DEFAULT_MAX_WAIT_HOURS)) return 'max-wait';
  return undefined;
}

/** The highest share of `window` among the fresh readings of `readings`, or undefined when none is fresh. */
export function freshPct(readings: readonly QuotaReading[], window: QuotaWindow, now: number): number | undefined {
  let best: number | undefined;
  for (const reading of readings) {
    const seen = reading[READING_KEY[window]];
    if (!seen || now - reading.at > MAX_READING_AGE_MS || reading.at > now + MAX_READING_AGE_MS || seen.resetsAt <= now) continue;
    if (best === undefined || seen.pct > best) best = seen.pct;
  }
  return best;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const validPct = (value: unknown): value is number => finite(value) && value >= 0 && value <= 100;
const SESSION = /^[A-Za-z0-9_-]{1,64}$/;

function windowOf(value: unknown, seconds: boolean): WindowReading | undefined {
  if (!isObject(value)) return undefined;
  const pct = value[seconds ? 'used_percentage' : 'pct'];
  const resets = value[seconds ? 'resets_at' : 'resetsAt'];
  if (!validPct(pct) || !finite(resets) || resets <= 0) return undefined;
  return { pct, resetsAt: seconds ? resets * 1000 : resets };
}

/**
 * A reading from the JSON Claude Code gives a status line: `rate_limits.five_hour` and `.seven_day`
 * (`used_percentage`, `resets_at` in seconds), `session_id` and `cost.total_cost_usd`. Only numbers and
 * a session id of a fixed pattern are kept; a window that is missing or not numbers is left out.
 */
export function readingFromStatusLine(input: unknown, now: number): QuotaReading {
  const data = isObject(input) ? input : {};
  const limits = isObject(data.rate_limits) ? data.rate_limits : {};
  const cost = isObject(data.cost) ? data.cost.total_cost_usd : undefined;
  const fiveHour = windowOf(limits.five_hour, true);
  const sevenDay = windowOf(limits.seven_day, true);
  return {
    at: now,
    ...(typeof data.session_id === 'string' && SESSION.test(data.session_id) ? { session: data.session_id } : {}),
    ...(fiveHour ? { fiveHour } : {}),
    ...(sevenDay ? { sevenDay } : {}),
    ...(finite(cost) && cost >= 0 ? { costUsd: cost } : {}),
  };
}

/** A meter file's reading, or undefined when it is not a valid one. Numbers in milliseconds, as `readingFromStatusLine` leaves them. */
export function parseReading(text: string): QuotaReading | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(data) || !finite(data.at) || data.at <= 0) return undefined;
  const fiveHour = windowOf(data.fiveHour, false);
  const sevenDay = windowOf(data.sevenDay, false);
  return {
    at: data.at,
    ...(typeof data.session === 'string' && SESSION.test(data.session) ? { session: data.session } : {}),
    ...(fiveHour ? { fiveHour } : {}),
    ...(sevenDay ? { sevenDay } : {}),
    ...(finite(data.costUsd) && data.costUsd >= 0 ? { costUsd: data.costUsd } : {}),
  };
}

/** The highest share of a window among the fresh readings, and the farthest reset they name for it. */
function freshReading(window: QuotaWindow, readings: readonly QuotaReading[], now: number): { best: WindowReading | undefined; farthest: number | undefined } {
  let best: WindowReading | undefined;
  const resets: number[] = [];
  for (const reading of readings) {
    const seen = reading[READING_KEY[window]];
    if (!seen || now - reading.at > MAX_READING_AGE_MS || reading.at > now + MAX_READING_AGE_MS || seen.resetsAt <= now) continue;
    if (best === undefined || seen.pct > best.pct) best = seen;
    // A time the window cannot have is not kept; the share of its reading still counts, as this clock may be the wrong one.
    if (seen.resetsAt <= now + WINDOW_MS[window] + RESET_SLACK_MS) resets.push(seen.resetsAt);
  }
  // The farthest reset the fresh readings name: a member can write a file, and an earlier time must not free a team
  // sooner. One a whole window past that of the highest share is the next window's, whose first answer can arrive
  // before this clock reaches the reset.
  const ofThisWindow = resets.filter((at) => at < (best?.resetsAt ?? 0) + WINDOW_MS[window] - RESET_SLACK_MS);
  return { best, farthest: ofThisWindow.length > 0 ? Math.max(...ofThisWindow) : undefined };
}

/** A window's state from its fresh readings and what was known of it; `ahead` is what a climbing share is counted ahead. */
function windowState(limit: number, margins: Margins, fresh: ReturnType<typeof freshReading>, was: WindowState | undefined, ahead: number): WindowState {
  const { best, farthest } = fresh;
  // A held level stays while the limit and the margins are the ones it was reached under: not at a reset
  // (only `--continue` or the automatic resume frees it) and not because a reading is old or missing.
  const kept = was !== undefined && isHeld(was.level) && was.limit === limit && was.margins.join() === margins.join() ? was : undefined;
  const level = best ? levelFor(Math.min(100, best.pct + ahead), limit, margins) : 'ok';
  // A held window keeps the time it got, and takes the first it can when it has none: its resume waits for that reset.
  const resetsAt = kept?.resetsAt ?? farthest;
  // With no fresh reading, a held window that has its time keeps what it had.
  const carried = kept?.resetsAt === undefined ? {} : { pct: kept.pct, resetsAt: kept.resetsAt };
  const figures = best ? { pct: best.pct, ...(resetsAt === undefined ? {} : { resetsAt }) } : carried;
  return { level: kept && rank(kept.level) > rank(level) ? kept.level : level, limit, margins, ...figures };
}

/** The dollars of the team's sessions that count, and whether that leaves some out. */
export interface Sum {
  spent: number;
  partial?: true;
}

const NOTHING_SPENT: Sum = { spent: 0 };

/** The ceiling in dollars as a window: the share of it that the team's sessions cost, `ahead` of it for a sum that climbs. */
function spendState(ceiling: number, margins: Margins, { spent, partial }: Sum, was: SpendState | undefined, ahead: number, now: number): SpendState {
  const pct = Math.min(100, (spent / ceiling) * 100);
  // As a window of the account: a held level stays while what it was reached under stays, whatever the files say now.
  const kept = was !== undefined && isHeld(was.level) && was.ceiling === ceiling && was.margins.join() === margins.join() ? was : undefined;
  const seen = levelFor(Math.min(100, pct + ahead), 100, margins);
  const level = kept && rank(kept.level) > rank(seen) ? kept.level : seen;
  return { level, limit: 100, margins, pct, spent, ceiling, since: was?.level === level ? (was.since ?? now) : now, ...(partial ? { partial } : {}) };
}

/**
 * The team's quota: for each window with a limit, the highest share among the readings of the last
 * `MAX_READING_AGE_MS` whose reset is still ahead (the highest is the safe one: a file rewritten to show
 * 0% does not count). `previous` is what was known before: a held level (`checkpoint` and up) only goes down when its limit or
 * margins changed, or by `--continue`; a warning goes by the numbers. A reading that is old, missing or not valid never lowers it,
 * so a stopped team does not come back because a member stopped answering.
 */
export function quotaLevel(
  options: QuotaOptions,
  readings: readonly QuotaReading[],
  now: number,
  previous?: QuotaState,
  /** Percentage points per millisecond each window climbed over the last readings: a climbing window is counted `CLIMB_AHEAD_MS` ahead. */
  climb: Partial<Record<QuotaWindow | 'usd', number>> = {},
  /** What the team's sessions cost; read only with a ceiling. */
  sum: Sum = NOTHING_SPENT,
): QuotaState {
  const windows: QuotaState['windows'] = {};
  let level: QuotaLevel = 'ok';
  for (const window of QUOTA_WINDOWS) {
    const limit = options.limits[window];
    if (limit === undefined) continue;
    const ahead = Math.max(0, climb[window] ?? 0) * CLIMB_AHEAD_MS;
    const state = windowState(limit, marginsFor(options, window), freshReading(window, readings, now), previous?.windows[window], ahead);
    windows[window] = state;
    level = higher(level, state.level);
  }
  if (options.usd !== undefined) {
    const ahead = Math.max(0, climb.usd ?? 0) * CLIMB_AHEAD_MS;
    windows.usd = spendState(options.usd, marginsFor(options, 'usd'), sum, previous?.windows.usd, ahead, now);
    level = higher(level, windows.usd.level);
  }
  return { level, windows };
}

const isLevel = (value: unknown): value is QuotaLevel => typeof value === 'string' && (LEVELS as readonly string[]).includes(value);

/** One window of a record; undefined when it has not the right shape. */
function cleanWindow(w: unknown): WindowState | undefined {
  if (!isObject(w) || !isLevel(w.level) || !finite(w.limit) || !Array.isArray(w.margins) || w.margins.length !== 3 || !w.margins.every(finite)) return undefined;
  return {
    level: w.level,
    limit: w.limit,
    margins: w.margins as unknown as Margins,
    ...(finite(w.pct) && w.pct >= 0 && w.pct <= 100 ? { pct: w.pct } : {}),
    ...(finite(w.resetsAt) ? { resetsAt: w.resetsAt } : {}),
  };
}

/** The window of the ceiling of a record; undefined when it has not the right shape. */
function cleanSpend(w: unknown): SpendState | undefined {
  const window = cleanWindow(w);
  if (window === undefined || !isObject(w) || !finite(w.ceiling) || w.ceiling <= 0) return undefined;
  return {
    ...window,
    ceiling: w.ceiling,
    ...(finite(w.spent) && w.spent >= 0 ? { spent: w.spent } : {}),
    ...(finite(w.since) ? { since: w.since } : {}),
    ...(w.partial === true ? { partial: true as const } : {}),
  };
}

/** The `windows` of a record; undefined when one of them has not the right shape. */
function cleanWindows(input: Record<string, unknown>): QuotaState['windows'] | undefined {
  const windows: QuotaState['windows'] = {};
  for (const window of QUOTA_WINDOWS) {
    if (input[window] === undefined) continue;
    const clean = cleanWindow(input[window]);
    if (clean === undefined) return undefined;
    windows[window] = clean;
  }
  if (input.usd !== undefined) {
    const clean = cleanSpend(input.usd);
    if (clean === undefined) return undefined;
    windows.usd = clean;
  }
  return windows;
}

const MEMBER_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The lists of session names in a record, which a member can write: the names of each that is a list. */
function nameLists(input: Record<string, unknown>): Pick<QuotaState, 'idleAtStart' | 'toldPartial' | 'noAmount'> {
  const out: Pick<QuotaState, 'idleAtStart' | 'toldPartial' | 'noAmount'> = {};
  for (const key of ['idleAtStart', 'toldPartial', 'noAmount'] as const) {
    const list = input[key];
    if (Array.isArray(list)) out[key] = list.filter((n): n is string => typeof n === 'string' && MEMBER_NAME.test(n)).slice(0, 64);
  }
  return out;
}

/** What a record says beside its level and windows: each mark only when it has the right shape. */
function cleanMarks(input: Record<string, unknown>): Omit<QuotaState, 'level' | 'windows'> {
  const pane = isObject(input.pane) && typeof input.pane.socket === 'string' && typeof input.pane.pane === 'string' ? { socket: input.pane.socket, pane: input.pane.pane } : undefined;
  return {
    ...(finite(input.since) ? { since: input.since } : {}),
    ...(isLevel(input.notified) ? { notified: input.notified } : {}),
    ...(input.silent === true ? { silent: true } : {}),
    ...(pane ? { pane } : {}),
    ...(finite(input.wakeAt) ? { wakeAt: input.wakeAt } : {}),
    ...nameLists(input),
    ...(input.tampered === true ? { tampered: true } : {}),
    ...(finite(input.resumes) && input.resumes >= 0 ? { resumes: Math.floor(input.resumes) } : {}),
    ...(finite(input.lastResumeAt) ? { lastResumeAt: input.lastResumeAt } : {}),
    ...notWokenOf(input.notWoken),
    ...(typeof input.blocked === 'string' && BLOCKS.has(input.blocked) ? { blocked: input.blocked as ResumeBlock } : {}),
  };
}

/**
 * A `quotaState` read from a run record, which a member can write: only what has the right shape, else
 * undefined. The tick and the notices act on the result, never on the raw record.
 */
export function cleanState(input: unknown): QuotaState | undefined {
  if (!isObject(input) || !isLevel(input.level) || !isObject(input.windows)) return undefined;
  const windows = cleanWindows(input.windows);
  return windows && { level: input.level, windows, ...cleanMarks(input) };
}

/** The `notWoken` of a record, which a member can write: only entries of the right shape. */
function notWokenOf(input: unknown): { notWoken: Record<string, NotWoken> } | Record<string, never> {
  if (!isObject(input)) return {};
  const out: Record<string, NotWoken> = {};
  for (const [name, entry] of Object.entries(input)) {
    if (!MEMBER_NAME.test(name) || !isObject(entry)) continue;
    if (typeof entry.reason !== 'string' || !NOT_WOKEN_REASONS.has(entry.reason) || !finite(entry.at) || !finite(entry.wakeAt)) continue;
    out[name] = { reason: entry.reason as NotWokenReason, at: entry.at, wakeAt: entry.wakeAt, ...(entry.told === true ? { told: true as const } : {}) };
  }
  return Object.keys(out).length > 0 ? { notWoken: out } : {};
}

/** The most dollars a ceiling can be. */
export const MAX_USD = 100_000;

/** An amount as rein writes it: `$20`, `$4.10`. */
export function dollars(usd: number): string {
  const cents = Math.round(usd * 100) / 100;
  return `$${Number.isInteger(cents) ? cents : cents.toFixed(2)}`;
}

/** The dollar ceiling of a quota as a record holds it; undefined when it has none. With one, what each session costs is kept. */
export const usdOf = (quota: unknown): number | undefined => (isObject(quota) && finite(quota.usd) && quota.usd > 0 && quota.usd <= MAX_USD ? quota.usd : undefined);

/** Why the amount of a session does not count: it runs on an account, its price is not known, or which it is is not yet known. */
export const SPEND_MARKS = ['subscription', 'unpriced', 'unknown'] as const;

export type SpendMark = (typeof SPEND_MARKS)[number];

export interface SessionSpend {
  /** The most the session was seen to cost; it never goes down. */
  usd: number;
  /** What it was first seen with. */
  first: number;
  /** Absent: it counts. */
  mark?: SpendMark;
}

/** The sessions of one member, by id. `full`: its file has no room for a new one, so later sessions are not counted. */
export type Spend = Map<string, SessionSpend> & { full?: true };

/** Where a spend file says that it is full: no session has such an id. */
const FULL = '!full';

/** A spend file larger than this is not read: room for some ten thousand sessions. */
export const MAX_SPEND_BYTES = 1024 * 1024;

/** The sessions a spend file holds that can be read; undefined when it is not one. */
export function parseSpend(text: string): Spend | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(data)) return undefined;
  const spend: Spend = new Map();
  if (data[FULL] === true) spend.full = true;
  for (const [session, one] of Object.entries(data)) {
    if (!SESSION.test(session) || !isObject(one) || !amount(one.usd) || !amount(one.first)) continue;
    const mark = SPEND_MARKS.find((known) => known === one.mark);
    spend.set(session, { usd: capped(one.usd), first: capped(one.first), ...(mark ? { mark } : {}) });
  }
  return spend;
}

/** What a spend file holds. */
export const spendText = (spend: Spend): string => JSON.stringify({ ...Object.fromEntries(spend), ...(spend.full ? { [FULL]: true } : {}) });

// Infinity is what JSON makes of a number too large to hold: it is an amount, and more than the most.
const amount = (value: unknown): value is number => typeof value === 'number' && value >= 0;
/** No amount counts for more than the largest ceiling, so that a sum stays a number. */
const capped = (usd: number): number => Math.min(usd, MAX_USD);

/**
 * Adds a reading of a Claude session. Claude Code gives a dollar amount on an account too, which nobody pays; the sign is
 * a usage window, which comes only with an answer, after the amount of a resumed session is already shown. So a session
 * starts `unknown` and counts, whole, once its amount rose at an earlier reading and this one still shows no window. A
 * window seen at any time takes it out for good. `priced` is false where the price of its model is not known.
 */
export function addClaudeReading(spend: Spend, session: string, usd: number, { window, priced }: { window: boolean; priced: boolean }): void {
  const was = spend.get(session);
  let mark: SpendMark | undefined = 'unknown';
  if (window || was?.mark === 'subscription') mark = 'subscription';
  else if (!priced) mark = 'unpriced';
  else if (was && (was.mark === undefined || was.usd > was.first)) mark = undefined;
  spend.set(session, { usd: capped(Math.max(was?.usd ?? 0, usd)), first: capped(was?.first ?? usd), ...(mark ? { mark } : {}) });
}

/**
 * Adds a reading of a session of another program, which says what it cost. `used` is whether it has tokens: with tokens
 * and no cost its price is not known (an account, a local model or a missing price all look so).
 */
export function addProgramReading(spend: Spend, session: string, usd: number, used: boolean): void {
  const was = spend.get(session);
  const most = capped(Math.max(was?.usd ?? 0, usd));
  spend.set(session, { usd: most, first: capped(was?.first ?? usd), ...(most === 0 && used ? { mark: 'unpriced' as const } : {}) });
}

export interface Spent {
  /** The dollars of the sessions that count. */
  usd: number;
  /** The members with a session that does not count, and why: once for each pair. */
  left: { member: string; why: SpendMark }[];
}

interface SeenSession {
  usd: number;
  marks: Set<SpendMark | undefined>;
  members: Set<string>;
}

/** One session id of several files as one: at its highest, with every mark and member seen for it. */
function bySession(files: readonly { member: string; spend: Spend }[]): Map<string, SeenSession> {
  const sessions = new Map<string, SeenSession>();
  for (const { member, spend } of files) {
    for (const [session, one] of spend) {
      const seen = sessions.get(session) ?? { usd: 0, marks: new Set(), members: new Set() };
      seen.usd = Math.max(seen.usd, one.usd);
      seen.marks.add(one.mark);
      seen.members.add(member);
      sessions.set(session, seen);
    }
  }
  return sessions;
}

/** Why a session with these marks does not count; undefined when it does. */
function whyNot(marks: ReadonlySet<SpendMark | undefined>): SpendMark | undefined {
  if (marks.has('subscription')) return 'subscription';
  if (marks.has(undefined)) return undefined;
  return marks.has('unpriced') ? 'unpriced' : 'unknown';
}

/** Each session of the files once, at its highest, and whether it counts. */
export function spendSessions(files: readonly { member: string; spend: Spend }[]): Map<string, { usd: number; counts: boolean }> {
  return new Map([...bySession(files)].map(([session, { usd, marks }]) => [session, { usd, counts: whyNot(marks) === undefined }]));
}

/**
 * The team's sum over every member's sessions. One session id in two files counts once, at its highest; a window seen for
 * it in either takes it out, and else one file that counts it is enough.
 */
export function sumSpend(files: readonly { member: string; spend: Spend }[]): Spent {
  let usd = 0;
  const left = new Map<string, Spent['left'][number]>();
  for (const { usd: most, marks, members } of bySession(files).values()) {
    const why = whyNot(marks);
    if (why === undefined) usd += most;
    else for (const member of members) left.set(`${member} ${why}`, { member, why });
  }
  return { usd, left: [...left.values()] };
}
