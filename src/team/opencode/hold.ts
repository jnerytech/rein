/**
 * Holds a member on opencode while the team's ceiling in dollars does (ADR 0013, note of 2026-12-26, "opencode members";
 * ADR 0021). rein has no hooks inside it, so the process that keeps it acts through its server: it asks it to save at the
 * checkpoint, interrupts every session at the stop, and tells it to go on when the team continues. The windows of the
 * Claude account hold nobody here.
 */
import { isHeld, type QuotaLevel } from '../../shared/quota.js';
import type { Api } from './api.js';

/** What the member is still owed, kept in the record so a process that starts again knows: each the time of the level. */
export interface HoldMarks {
  /** It was asked to save. */
  asked?: number;
  /** Its turn was interrupted. */
  cut?: number;
}

export interface HoldOptions {
  api: Api;
  session: string;
  member: string;
  /**
   * The level of the window in dollars and when it was reached, and when the team was last let go (`wakeAt`), as the
   * record says now; nothing with no ceiling.
   */
  ceiling: () => { level?: QuotaLevel; since?: number; wakeAt?: number };
  /** What an earlier process of this member left. */
  marks: HoldMarks;
  keep: (marks: HoldMarks) => void;
  /** Why the member may not be given anything now (`MemberGuards.check`). */
  guards: { check: () => string | undefined };
  /** Sends the first message, to a session that has none. */
  greet: () => Promise<void>;
  /** What the member is told. */
  words: { save: string; wake: string };
  /** The member was not told to go on. */
  notWoken: () => void;
  say: (line: string) => void;
  everyMs: number;
}

export interface Hold {
  /** Greets the member unless the team is stopped, then looks every `everyMs`. */
  start: () => Promise<void>;
  /** Whether nothing may be given to the member now: the team is stopped, or the first message has still to go. */
  holds: () => boolean;
  stop: () => Promise<void>;
}

const data = (reply: unknown): unknown => (reply as { data?: unknown } | null)?.data ?? reply;

export function startHold(options: HoldOptions): Hold {
  const { api, session, member, ceiling, guards, say } = options;
  let marks = options.marks;
  let greeted = false;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let work = Promise.resolve();
  let said: string | undefined;

  const keep = (next: HoldMarks): void => {
    // Kept here too: a record that cannot be written must not have the member asked again at every look.
    marks = next;
    try {
      options.keep(next);
    } catch (err) {
      say(`rein: the record of ${member} could not be written: ${(err as Error).message}`);
    }
  };

  /** Every session the server runs now, its helpers' too: it lists no other server's. */
  const running = async (): Promise<string[]> => Object.keys((data(await api.call('GET', '/api/session/active')) as object | undefined) ?? {});

  const prompt = async (text: string): Promise<void> => {
    await api.call('POST', `/api/session/${session}/prompt`, { text, delivery: 'steer' });
  };

  /** Again at each look, until none runs: a helper that is interrupted wakes the member for one more call. */
  const interrupt = async (since: number): Promise<void> => {
    let failed: unknown;
    for (const id of await running()) {
      try {
        const reply = await api.call('POST', `/api/session/${encodeURIComponent(id)}/interrupt`);
        // Kept at once, before anything else can fail.
        if ((data(reply) as { interrupted?: unknown } | undefined)?.interrupted === true && marks.cut !== since) keep({ ...marks, cut: since });
      } catch (err) {
        // The sessions after it go on spending until they are interrupted too.
        failed ??= err;
      }
    }
    if (failed !== undefined) throw failed;
  };

  /** Once each time the level is reached, and only of a member with a session running: an idle one counts as saved. */
  const askToSave = async (since: number): Promise<void> => {
    if (marks.asked === since || (await running()).length === 0 || guards.check() !== undefined) return;
    await prompt(options.words.save);
    keep({ ...marks, asked: since });
  };

  const wake = async (): Promise<void> => {
    try {
      const why = guards.check();
      if (why !== undefined) throw new Error(why);
      await prompt(options.words.wake);
    } catch (err) {
      say(`rein: ${member} was not told to go on: ${(err as Error).message}`);
      options.notWoken();
    }
    keep({});
  };

  const greet = async (): Promise<void> => {
    await options.greet();
    greeted = true;
  };

  const look = async (): Promise<void> => {
    const { level = 'ok', since = 0, wakeAt = 0 } = ceiling();
    if (level === 'stopped') return interrupt(since);
    if (!greeted) return greet();
    // `--continue` at the checkpoint lets the team go and leaves the window as it is.
    const continued = wakeAt > since;
    const owed = marks.asked ?? marks.cut;
    // Also owed from before this level: only a changed limit takes a held level down, which lets the team go.
    if (owed !== undefined && (continued || !isHeld(level) || Math.max(marks.asked ?? 0, marks.cut ?? 0) < since)) return wake();
    if (isHeld(level) && !continued) return askToSave(since);
  };

  const next = (): void => {
    work = look()
      .then(() => {
        said = undefined;
      })
      .catch((err: Error) => {
        // Once for each reason: it is written over opencode's screen.
        if (err.message !== said) say(`rein: ${member} could not be held or let go: ${err.message}`);
        said = err.message;
      })
      .then(() => {
        if (!stopped) timer = setTimeout(next, options.everyMs);
      });
  };

  return {
    start: async () => {
      if (ceiling().level !== 'stopped') await greet();
      next();
    },
    holds: () => !greeted || ceiling().level === 'stopped',
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      await work;
    },
  };
}
