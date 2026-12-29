/**
 * The file that says how far a run is, for the panel (ADR 0026, note of 2026-12-28, section 4). rein writes the figures;
 * no model does. Whatever fails here, the run goes on.
 */
import { join } from 'node:path';
import { writeJsonAtomic } from '../fs-util.js';
import { lookupProject } from '../project.js';
import type { MemoryProgress } from '../shared/memory-progress.js';
import { reviewDir } from './accepted.js';

/** Where the run of a project writes it: the hub is told this path (`HUB_MEMORY_ENV`). */
export const progressFile = (key: string, env: NodeJS.ProcessEnv = process.env): string => join(reviewDir(key, env), 'progress.json');

/** The variable that tells the hub of a session where its project's file is. */
export const HUB_MEMORY_ENV = 'REIN_HUB_MEMORY';
/** The Node that runs rein, for the hub to start it with: it may be on no PATH. */
export const HUB_NODE_ENV = 'REIN_HUB_NODE';

/** What the hub of a session in `cwd` is told, for its line and for `/curate`. */
export const memoryForHub = (cwd: string, env: NodeJS.ProcessEnv): Record<string, string> => ({ [HUB_MEMORY_ENV]: progressFile(lookupProject(cwd, env).key, env), [HUB_NODE_ENV]: process.execPath });

/** The same for a single session: nothing without a persona, as that one reads no memory of rein's. */
export const memoryForSolo = (persona: string | undefined, cwd: string, env: NodeJS.ProcessEnv): Record<string, string> => (persona ? memoryForHub(cwd, env) : {});

export interface Progress {
  /** The curator begins, with `items` to look at. */
  look(items: number): void;
  dealt(count: number): void;
  review(): void;
  cost(usd: number | undefined): void;
  /** With no result, it failed. Nothing where no call was made. */
  end(result?: MemoryProgress['result']): void;
}

export function progressOf(key: string, env: NodeJS.ProcessEnv): Progress {
  const file = progressFile(key, env);
  let now: MemoryProgress | undefined;
  let usd = 0;
  const write = (change: Partial<MemoryProgress>): void => {
    now = { startedAt: Date.now(), stage: 'look', items: 0, dealt: 0, ...now, usd, ...change };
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
    review: () => write({ stage: 'review' }),
    cost: (more = 0) => {
      usd += more;
    },
    end: (result) => {
      if (now && now.stage !== 'done') write({ stage: 'done', endedAt: Date.now(), ...(result ? { result } : {}) });
    },
  };
}
