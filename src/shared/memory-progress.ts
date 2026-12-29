// Pure: copied into the hub plugin (ADR 0001). How far a run that looks after the memory is (ADR 0026, note of 2026-12-28,
// section 4): rein writes it in its private folder, and the hub shows it under the team or the session.

export interface MemoryProgress {
  /** Epoch ms. */
  startedAt: number;
  /** When rein last wrote it: it does every few seconds, so that a run that died is told from one that goes on. */
  at: number;
  /** `look`: the curator; `review`: the call that decides; `done`: it ended. */
  stage: 'look' | 'review' | 'done';
  /** The items the curator has, and those it has proposed for. */
  items: number;
  dealt: number;
  /** What the calls that ended cost, at list prices. */
  usd: number;
  endedAt?: number;
  /** The curator could not look; `rein memory status` says why. */
  noLook?: true;
  /** What it did, once it ended; nothing of it when it failed. */
  result?: { facts: number; discarded: number; left: number };
}

export const MAX_PROGRESS_BYTES = 4096;
/** How often the file is written while a run goes on, and how long after it the run counts as dead. */
export const BEAT_MS = 5000;
const DEAD_MS = 60_000;
/** How long its end stays on the screen. */
const SHOWN_MS = 10 * 60_000;

const MAX_TIME = 8.64e15;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const within = (value: unknown, most: number): value is number => typeof value === 'number' && value >= 0 && value <= most;
const count = (value: unknown): number => (Number.isInteger(value) && within(value, 9999) ? value : 0);

/** What the file says, when it is one of rein's and still worth a line at `now`. */
export function parseMemoryProgress(input: unknown, now: number): MemoryProgress | undefined {
  if (!isObject(input) || !within(input.startedAt, MAX_TIME)) return undefined;
  const { startedAt, stage, endedAt, result } = input;
  const at = within(input.at, MAX_TIME) ? input.at : startedAt;
  const usd = within(input.usd, 1000) ? input.usd : 0;
  const base = { startedAt, at, items: count(input.items), dealt: count(input.dealt), usd, ...(input.noLook === true ? { noLook: true as const } : {}) };
  if (stage === 'done') {
    if (!within(endedAt, MAX_TIME) || now - endedAt > SHOWN_MS) return undefined;
    return { ...base, stage, endedAt, ...(isObject(result) ? { result: { facts: count(result.facts), discarded: count(result.discarded), left: count(result.left) } } : {}) };
  }
  return (stage === 'look' || stage === 'review') && now - at <= DEAD_MS ? { ...base, stage } : undefined;
}

/** What `rein memory curate --start` answers the hub, one word: it started, or why not. */
export const CURATE_ANSWERS = ['started', 'nothing', 'often', 'quota', 'running'] as const;
export type CurateAnswer = (typeof CURATE_ANSWERS)[number];
