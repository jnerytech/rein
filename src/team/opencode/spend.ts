/**
 * Keeps what a member's sessions have cost, for a team with a ceiling in dollars (ADR 0013, note of 2026-12-26). The
 * database is shared by the members of a provider, so the sessions are the member's own, their helpers, and every other
 * one its own server was heard running: `/new` on the member's screen makes a session with no parent, and only the
 * server that runs a session tells its events.
 */
import { addProgramReading } from '../../shared/quota.js';
import { updateSpend } from '../../spend-file.js';
import { costOf } from './watch.js';

/** The events of a session the server is running; one merely opened on the screen sends none of them. */
const RAN = /^session\.(execution|step|usage)\./;
const COSTS = /^session\.(step\.ended|usage\.updated|execution\.(succeeded|failed|interrupted))$/;
/** An id goes into an address. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** For one round over all the sessions: a server that hangs holds neither the next look nor the end of the member for long. */
const ROUND_MS = 10_000;

export interface SpendKeeper {
  /** Notes the session of an event of the server. True when what it cost may have changed. */
  heard(event: unknown): boolean;
  /** Writes what the sessions cost now; false when it could not. `read` gives a session and its helpers, at every depth. */
  keep(read: (session: string) => Promise<unknown[]>): Promise<boolean>;
}

export function spendKeeper(quota: string, member: string, session: string, roundMs = ROUND_MS): SpendKeeper {
  const ran = new Set([session]);
  return {
    heard(input) {
      const event = (input ?? {}) as { type?: unknown; data?: { sessionID?: unknown } };
      const id = event.data?.sessionID;
      if (typeof event.type !== 'string' || !RAN.test(event.type) || typeof id !== 'string' || !ID.test(id)) return false;
      ran.add(id);
      return COSTS.test(event.type);
    },
    async keep(read) {
      const found = new Map<string, { usd: number; used: boolean }>();
      let over = false;
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<unknown[]>((resolve) => {
        timer = setTimeout(() => {
          over = true;
          resolve([]);
        }, roundMs);
      });
      for (const id of ran) {
        if (over) break;
        // A helper of one already read was read with it.
        if (found.has(id)) continue;
        try {
          for (const one of await Promise.race([read(id), late])) {
            const cost = costOf(one);
            if (cost && ID.test(cost.id)) found.set(cost.id, cost);
          }
        } catch {
          // Gone, or the server does not answer: what the file has of it stays.
        }
      }
      clearTimeout(timer);
      if (found.size === 0) return true;
      return updateSpend(quota, member, (spend) => {
        for (const [id, { usd, used }] of found) addProgramReading(spend, id, usd, used);
      });
    },
  };
}
