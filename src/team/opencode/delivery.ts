/**
 * Puts the messages of a member's mail folder into its opencode (ADR 0021, section 2). A message is taken only when it can
 * be given at once, since a taken file is never offered again: at most once. The guards are asked before each one. A busy
 * opencode gets it between two steps; after a person interrupted it, later messages wait in rein's folder until it is idle.
 */
import { nextForProgram, finishMail, waitingMail } from '../mail.js';
import type { MemberGuards } from '../program.js';
import { readRun, stateDir } from '../registry.js';
import { ApiError, type Api } from './api.js';
import type { LeadNotice, SessionWatch } from './watch.js';

export interface DeliveryOptions {
  api: Api;
  session: string;
  run: string;
  member: string;
  env: NodeJS.ProcessEnv;
  watch: SessionWatch;
  guards: Pick<MemberGuards, 'check'>;
  /** Tells the lead that the guards hold the messages. */
  notify: (notice: LeadNotice) => void;
  /** Where rein says why a message is held. */
  say: (line: string) => void;
  everyMs: number;
  /** Whether nothing may be given now, because the team is stopped. */
  holds: () => boolean;
}

/** Delivers what waits, again every `everyMs`, until `stop`. */
export function startDelivery(options: DeliveryOptions): { stop: () => Promise<void> } {
  const { api, session, member, env, watch, guards, notify, say, holds } = options;
  /** When each sender wrote, for the limit by the hour: kept for as long as this process lives. */
  const sent = new Map<string, number[]>();
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let said: string | undefined;
  /** Whether the lead was told of the hold that is on now, and why telling failed, when it was said. */
  let toldLead = false;
  let untold: string | undefined;

  /** Once for each reason: it is written over opencode's screen. */
  const held = (why: string): void => {
    if (why !== said) say(`rein: messages for ${member} are held: ${why}`);
    said = why;
  };

  const tellLead = (): void => {
    // A notice that could not be written is tried again with the next look.
    if (!toldLead) {
      try {
        notify({ notice: 'messages-held', reason: 'push-not-blocked' });
        toldLead = true;
      } catch (err) {
        const failed = (err as Error).message;
        if (failed !== untold) say(`rein: the lead could not be told: ${failed}`);
        untold = failed;
      }
    }
  };

  const pass = async (): Promise<void> => {
    // Asked before a message is taken: a taken file is never offered again.
    while (!stopped && !holds() && watch.takesMessages() && waitingMail(options.run, member, env).length > 0) {
      const why = guards.check();
      if (why !== undefined) {
        held(why);
        tellLead();
        return;
      }
      toldLead = false;
      // Read for each message: a member added after this process started is a sender too.
      const run = readRun(options.run, stateDir(env));
      const message = nextForProgram(run, member, env, sent);
      if (!message) break;
      try {
        await api.call('POST', `/api/session/${session}/prompt`, { text: message.text, delivery: 'steer' });
      } catch (err) {
        // Only a 4xx says it was not accepted. With anything else it may or may not have arrived: it stays taken, which its
        // sender reads as unknown.
        if (!(err instanceof ApiError) || err.status === undefined || err.status < 400 || err.status >= 500) {
          say(`rein: a message may not have reached ${member}: ${(err as Error).message}`);
          return;
        }
        finishMail(run.run, member, message.id, { status: 'not-delivered', reason: `opencode refused it (HTTP ${err.status})` }, env);
        continue;
      }
      finishMail(run.run, member, message.id, { status: 'delivered' }, env);
    }
    said = undefined;
  };

  let work = Promise.resolve();
  const next = (): void => {
    work = pass()
      .catch((err: Error) => held(err.message))
      .then(() => {
        if (!stopped) timer = setTimeout(next, options.everyMs);
      });
  };
  next();

  return {
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      await work;
    },
  };
}
