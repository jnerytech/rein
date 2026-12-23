/**
 * The model-call limit of a turn (ADR 0014): how many model calls one member may make inside ONE prompt before
 * rein warns it and, later, ends its turn. It catches the endless loop that the hourly `turns` count of the hub
 * cannot, because a loop is a single turn. Pure: no Node or DOM imports, so the hook, the commands and the hub
 * (through its generated copy) read the same rules.
 */

/** Where a member is warned and where its turn is ended, in model calls of one turn. */
export const DEFAULT_MODEL_CALLS = { warn: 100, stop: 200 } as const;
/** No number above this is a limit: it would never be reached. */
const MAX_CALLS = 100_000;

/** What the user chose (`options.modelCalls` of the run record). Absent: the defaults. `off`: no limit. */
export interface ModelCallsOptions {
  warn?: number;
  stop?: number;
  off?: true;
}

/** The two numbers that count, or `undefined` when the limit is off. */
export interface ModelCallsLimits {
  warn: number;
  stop: number;
}

export class ModelCallsError extends Error {}

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_CALLS;

/** The limits that `options` mean: the defaults when absent or not usable (a damaged record limits, it does not free), `undefined` for off. */
export function limitsOf(options: unknown): ModelCallsLimits | undefined {
  if (options === undefined || options === null || typeof options !== 'object') return { ...DEFAULT_MODEL_CALLS };
  const raw = options as Record<string, unknown>;
  if (raw.off === true) return undefined;
  const warn = whole(raw.warn) ? raw.warn : DEFAULT_MODEL_CALLS.warn;
  const stop = whole(raw.stop) ? raw.stop : DEFAULT_MODEL_CALLS.stop;
  return warn < stop ? { warn, stop } : { ...DEFAULT_MODEL_CALLS };
}

/**
 * Reads `off` or `warn=100,stop=200` (either key alone changes only that one) over `base`, the limits of now.
 * Wrong text is an error that says what is wrong; so is a warning that is not below the stop.
 */
export function parseModelCalls(text: string, base: ModelCallsLimits | undefined): ModelCallsOptions {
  const body = text.trim();
  if (body === 'off') return { off: true };
  const now: ModelCallsLimits = base ?? { ...DEFAULT_MODEL_CALLS };
  let { warn, stop } = now;
  const seen = new Set<string>();
  // Commas, or spaces between the two: PowerShell hands on an unquoted `warn=1,stop=2` as `warn=1 stop=2`.
  for (const part of body.split(/\s*,\s*|\s+(?=[\w-]+=)/)) {
    const [key, number, ...extra] = part.split('=').map((s) => s.trim());
    if ((key !== 'warn' && key !== 'stop') || number === undefined || extra.length > 0 || seen.has(key)) {
      throw new ModelCallsError(`The model-call limit is "warn=100,stop=200" (one or both) or "off", not "${text}".`);
    }
    seen.add(key);
    if (!/^\d{1,6}$/.test(number) || !whole(Number(number))) throw new ModelCallsError(`${key} is a whole number of calls from 1 to ${MAX_CALLS}, not "${number}".`);
    if (key === 'warn') warn = Number(number);
    else stop = Number(number);
  }
  if (warn >= stop) throw new ModelCallsError(`The warning (${warn}) must be below the stop (${stop}).`);
  return { warn, stop };
}

/** A saved team's `modelCalls` as options, or an error: `{ off: true }`, or `warn` and `stop` (either or both) with the warning below the stop. */
export function normalizeModelCalls(raw: unknown): ModelCallsOptions {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new ModelCallsError('"modelCalls" is an object such as {"warn": 100, "stop": 200} or {"off": true}.');
  const r = raw as Record<string, unknown>;
  const unknown = Object.keys(r).filter((k) => k !== 'warn' && k !== 'stop' && k !== 'off');
  if (unknown.length > 0) throw new ModelCallsError(`"modelCalls" has no field "${unknown[0]}": it holds warn, stop or off.`);
  if (r.off !== undefined) {
    if (r.off !== true || r.warn !== undefined || r.stop !== undefined) throw new ModelCallsError('"modelCalls" is {"off": true} alone, or warn and stop.');
    return { off: true };
  }
  for (const key of ['warn', 'stop'] as const) if (r[key] !== undefined && !whole(r[key])) throw new ModelCallsError(`"modelCalls.${key}" is a whole number of calls from 1 to ${MAX_CALLS}.`);
  const warn = (r.warn as number | undefined) ?? DEFAULT_MODEL_CALLS.warn;
  const stop = (r.stop as number | undefined) ?? DEFAULT_MODEL_CALLS.stop;
  if (warn >= stop) throw new ModelCallsError(`The warning (${warn}) must be below the stop (${stop}).`);
  return { ...(r.warn !== undefined ? { warn } : {}), ...(r.stop !== undefined ? { stop } : {}) };
}

/** What a change would loosen, so that a Claude Code session or a command with no terminal can be refused. */
export type ModelCallsLoosening = 'off' | 'warn' | 'stop';

/** Whether `after` lets a turn go further than `before`: it is off, or one of its numbers is higher. */
export function modelCallsLoosening(before: ModelCallsLimits | undefined, after: ModelCallsLimits | undefined): ModelCallsLoosening | undefined {
  if (before === undefined) return undefined;
  if (after === undefined) return 'off';
  if (after.stop > before.stop) return 'stop';
  if (after.warn > before.warn) return 'warn';
  return undefined;
}

/**
 * What a session's hook keeps in `<run>/turns/member-<member>.json` (numbers and a turn id, never text): the turn it counts,
 * the calls so far, whether the warning was given, and, once the turn passed the stop, the time it did (`over`).
 * `streak` counts the turns in a row that passed the stop; at `PAUSE_AFTER` the member is `paused`: in the next
 * turn it may only message the lead (`pauseTurn`), and after that turn the streak starts again.
 */
export interface TurnCounter {
  turn: string;
  calls: number;
  warned?: true;
  over?: number;
  streak?: number;
  paused?: true;
  pauseTurn?: string;
}

/** Turns in a row that pass the stop before the member is paused and the person is told. */
export const PAUSE_AFTER = 3;

/** The id of a turn (the `prompt_id` Claude Code gives the hook): short and made of safe characters. */
export const TURN_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MEMBER = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const isMemberName = (name: unknown): name is string => typeof name === 'string' && MEMBER.test(name);

const count = (value: unknown): number | undefined => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined);

/** The counter that `raw` holds, or undefined when it is not one. Anything else in it is dropped. */
export function cleanCounter(raw: unknown): TurnCounter | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.turn !== 'string' || !TURN_ID.test(r.turn)) return undefined;
  const calls = count(r.calls);
  if (calls === undefined) return undefined;
  const over = count(r.over);
  const streak = count(r.streak);
  const pauseTurn = typeof r.pauseTurn === 'string' && TURN_ID.test(r.pauseTurn) ? r.pauseTurn : undefined;
  return {
    turn: r.turn,
    calls,
    ...(r.warned === true ? { warned: true as const } : {}),
    ...(over !== undefined ? { over } : {}),
    ...(streak !== undefined ? { streak: Math.min(streak, 1000) } : {}),
    ...(r.paused === true ? { paused: true as const } : {}),
    ...(pauseTurn !== undefined ? { pauseTurn } : {}),
  };
}

/** What the lead's process copies into the run record for the hub and `status`: who went over the stop, when, and who is paused. */
export type ModelCallsOver = Record<string, { at: number; paused?: true }>;

/** `raw` as a `ModelCallsOver`: only valid member names, finite times. */
export function cleanOver(raw: unknown): ModelCallsOver {
  const out: ModelCallsOver = {};
  if (raw === null || typeof raw !== 'object') return out;
  for (const [name, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!isMemberName(name) || entry === null || typeof entry !== 'object') continue;
    const at = count((entry as { at?: unknown }).at);
    if (at !== undefined) out[name] = { at, ...((entry as { paused?: unknown }).paused === true ? { paused: true as const } : {}) };
  }
  return out;
}
