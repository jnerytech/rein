/**
 * The file that says how far a run is, for the panel (ADR 0026, note of 2026-12-28, section 4). rein writes the figures;
 * no model does. Whatever fails here, the run goes on.
 */
import { join } from 'node:path';
import { safeRead, writeJsonAtomic } from '../fs-util.js';
import { lookupProject } from '../project.js';
import { BEAT_MS, type MemoryProgress, parseMemoryProgress } from '../shared/memory-progress.js';
import { reviewDir } from './accepted.js';

/** Where the run of a project writes it: the hub is told this path (`HUB_MEMORY_ENV`). */
export const progressFile = (key: string, env: NodeJS.ProcessEnv = process.env): string => join(reviewDir(key, env), 'progress.json');

/** The variable that tells the hub of a session where its project's file is. */
export const HUB_MEMORY_ENV = 'REIN_HUB_MEMORY';
/** The Node that runs rein, for the hub to start it with: it may be on no PATH. */
export const HUB_NODE_ENV = 'REIN_HUB_NODE';
/** The `.env` profile the session runs on (ADR 0018): a run it asks for is on the same one. Empty without one. */
export const HUB_PROFILE_ENV = 'REIN_HUB_PROFILE';

/** What the hub of a session in `cwd` is told, for its line and for `/curate`. */
export const memoryForHub = (cwd: string, profile: string | undefined, env: NodeJS.ProcessEnv): Record<string, string> => ({
  [HUB_MEMORY_ENV]: progressFile(lookupProject(cwd, env).key, env),
  [HUB_NODE_ENV]: process.execPath,
  [HUB_PROFILE_ENV]: profile ?? '',
});

/** The same for a single session: nothing without a persona, as that one reads no memory of rein's. */
export const memoryForSolo = ({ persona, profile }: { persona?: string; profile?: { name: string } }, cwd: string, env: NodeJS.ProcessEnv): Record<string, string> =>
  persona ? memoryForHub(cwd, profile?.name, env) : {};

export interface Progress {
  /** The curator begins, with `items` to look at. */
  look(items: number): void;
  dealt(count: number): void;
  /** The curator could not look. */
  noLook(): void;
  review(): void;
  cost(usd: number | undefined): void;
  /** With no result, it failed. Where no call was made, only what waits for the person is said. */
  end(result?: MemoryProgress['result']): void;
}

/** After the person answered: the end of a run that is still shown says what waits now. */
export function noteStillWaiting(key: string, env: NodeJS.ProcessEnv, left: number): void {
  const file = progressFile(key, env);
  try {
    const read = safeRead(file);
    if ('unreadable' in read) return;
    const ended = parseMemoryProgress(JSON.parse(read.text), Date.now());
    if (ended?.result && ended.result.left !== left) writeJsonAtomic(file, { ...ended, result: { ...ended.result, left } });
  } catch {
    // The panel keeps the number for its minutes.
  }
}

export function progressOf(key: string, env: NodeJS.ProcessEnv): Progress {
  const file = progressFile(key, env);
  let now: MemoryProgress | undefined;
  let usd = 0;
  let beat: NodeJS.Timeout | undefined;
  const write = (change: Partial<MemoryProgress>): void => {
    now = { startedAt: Date.now(), stage: 'look', items: 0, dealt: 0, ...now, at: Date.now(), usd, ...change };
    beat ??= setInterval(() => write({}), BEAT_MS).unref();
    try {
      writeJsonAtomic(file, now);
    } catch {
      // The panel shows nothing of this run.
    }
  };
  return {
    look: (items) => write({ stage: 'look', items }),
    dealt: (dealt) => {
      if (now && dealt !== now.dealt) write({ dealt });
    },
    noLook: () => write({ noLook: true }),
    review: () => write({ stage: 'review' }),
    cost: (more = 0) => {
      usd += more;
    },
    end: (result) => {
      if (now?.stage !== 'done' && (now || result?.left)) write({ stage: 'done', endedAt: Date.now(), ...(result ? { result } : {}) });
      clearInterval(beat);
    },
  };
}
