/**
 * Keeps what a member's sessions have cost, for a team with a ceiling in dollars (ADR 0013, note of 2026-12-26). The
 * database is shared by the members of a provider, so the sessions are the member's own, their helpers, and every other
 * one its own server was heard running: `/new` on the member's screen makes a session with no parent, and only the
 * server that runs a session tells its events.
 */
import { addProgramReading } from '../../shared/quota.js';
import { updateSpend } from '../../spend-file.js';
import { costOf } from './watch.js';
import { noteUnread } from '../../quota-marks.js';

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
  /** Writes what the sessions cost now; false when not all of it could be read and written. `read` gives a session and its helpers, at every depth. */
  keep(read: (session: string) => Promise<unknown[]>): Promise<boolean>;
}

/** Adds what a read gave; false when it should have answered and did not. */
async function readInto(found: Map<string, { usd: number; used: boolean }>, read: Promise<unknown[]>): Promise<boolean> {
  try {
    for (const one of await read) {
      const cost = costOf(one);
      if (cost && ID.test(cost.id)) found.set(cost.id, cost);
    }
    return true;
  } catch (err) {
    // What the file has of it stays. A session that is gone is no loss; with any other answer the sum may be late.
    return (err as { status?: number }).status === 404;
  }
}

/**
 * What the sessions of `ids` cost, one after the other for at most `ms`. `whole` is false when the time ran out, at
 * `stoppedAt`, or when a read that should have answered did not.
 */
async function costsOf(ids: readonly string[], read: (id: string) => Promise<unknown[]>, ms: number): Promise<{ found: Map<string, { usd: number; used: boolean }>; whole: boolean; stoppedAt?: string }> {
  const found = new Map<string, { usd: number; used: boolean }>();
  let missed = false;
  let over = false;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<unknown[]>((resolve) => {
    timer = setTimeout(() => {
      over = true;
      resolve([]);
    }, ms);
  });
  let stoppedAt: string | undefined;
  for (const id of ids) {
    // A helper of one already read was read with it.
    if (found.has(id)) continue;
    if (!(await readInto(found, Promise.race([read(id), late])))) missed = true;
    if (over) {
      stoppedAt = id;
      break;
    }
  }
  clearTimeout(timer);
  return { found, whole: stoppedAt === undefined && !missed, ...(stoppedAt === undefined ? {} : { stoppedAt }) };
}

/** The session an event of the server says ran, and whether what it cost may have changed. */
function sessionRan(input: unknown): { id: string; costs: boolean } | undefined {
  const event = (input ?? {}) as { type?: unknown; data?: { sessionID?: unknown } };
  const id = event.data?.sessionID;
  if (typeof event.type !== 'string' || !RAN.test(event.type) || typeof id !== 'string' || !ID.test(id)) return undefined;
  return { id, costs: COSTS.test(event.type) };
}

/** Puts what was read in the member's spend file; false when it could not be written. */
function writeCosts(quota: string, member: string, found: ReadonlyMap<string, { usd: number; used: boolean }>): boolean {
  return updateSpend(quota, member, (spend) => {
    for (const [id, { usd, used }] of found) addProgramReading(spend, id, usd, used);
  });
}

export function spendKeeper(quota: string, member: string, session: string, roundMs = ROUND_MS): SpendKeeper {
  const ran = new Set([session]);
  // Where a round starts: past the session being read when the last one ran out of time, so what hangs holds up no other.
  let from = 0;
  // Events that changed a cost, and how many of them the last whole round had heard. One until a round is whole.
  let events = 1;
  let covered = 0;
  const write = async (read: (id: string) => Promise<unknown[]>): Promise<boolean> => {
    const ids = [...ran];
    const { found, whole, stoppedAt } = await costsOf([...ids.slice(from), ...ids.slice(0, from)], read, roundMs);
    if (stoppedAt !== undefined) from = ids.indexOf(stoppedAt) + 1;
    return found.size === 0 ? whole : writeCosts(quota, member, found) && whole;
  };
  return {
    heard(input) {
      const seen = sessionRan(input);
      if (seen) ran.add(seen.id);
      if (seen?.costs) events++;
      return seen?.costs ?? false;
    },
    async keep(read) {
      const upTo = events;
      const kept = await write(read).catch(() => false);
      if (kept) covered = upTo;
      // With nothing owed, a failed round misses nothing: the last one of a member whose pane closes finds no server.
      if (kept || events > covered) noteUnread(quota, member, kept, Date.now());
      return kept;
    },
  };
}
