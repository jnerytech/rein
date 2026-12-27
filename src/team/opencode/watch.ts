/**
 * What an opencode session is doing, from what its server says (ADR 0021, sections 2 and 3). No I/O. What the server
 * answers when asked (running or not, what it asks a person, how the last turn ended) survives a lost event. The events,
 * live only, say at once that a turn runs or ended, and add what no answer holds: that the provider refuses and when it is
 * tried again, the tools called and the tokens of the last step. Nothing is counted or priced that opencode does not say.
 */
import type { AgentState, AgentStateName, WaitingReason } from '../../shared/agent-state.js';
import type { Notice, NoticeReason } from '../../shared/mail.js';

/** What rein tells the lead by itself: codes from closed lists, never the provider's own words. */
export interface LeadNotice {
  notice: Notice;
  reason: NoticeReason;
}

/** How long the provider only refuses before the lead is told. */
export const REFUSALS_MS = 10 * 60_000;

/** The fields of the state file that come from the session. */
export type Figures = Pick<
  AgentState,
  'state' | 'stateSince' | 'waitingFor' | 'retryAt' | 'model' | 'effort' | 'sessionStartedAt' | 'contextTokens' | 'contextLimit' | 'outTokens' | 'costUsd' | 'sessionsRunning' | 'turns' | 'tools' | 'lastTool' | 'lastToolAt'
>;

type Fields = Record<string, unknown>;

const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {});
const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : []);
/** The tokens a session gave back. */
const output = (tokens: Fields): number => (number(tokens.output) ?? 0) + (number(tokens.reasoning) ?? 0);
const number = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);

/**
 * What a member spent, its helpers included: opencode counts each in a session of its own. Undefined when not known:
 * zero with tokens used is a subscription, a local model or a missing price.
 */
function spent(session: Fields, helpers: readonly Fields[]): number | undefined {
  if (number(session.cost) === undefined) return undefined;
  const all = [session, ...helpers];
  const cost = all.reduce((sum, each) => sum + (number(each.cost) ?? 0), 0);
  const used = all.some((each) => output(fields(each.tokens)) + (number(fields(each.tokens).input) ?? 0) > 0);
  return cost > 0 || !used ? cost : undefined;
}
/** What one session says it cost, and whether it has tokens; undefined for what is not a session with a cost. */
export function costOf(session: unknown): { id: string; usd: number; used: boolean } | undefined {
  const { id, cost, tokens } = fields(session);
  const usd = number(cost);
  if (typeof id !== 'string' || usd === undefined) return undefined;
  return { id, usd, used: output(fields(tokens)) + (number(fields(tokens).input) ?? 0) > 0 };
}
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** Why a turn ended in an error, from the error opencode records. */
export function errorReason(error: unknown): NoticeReason {
  const { type, status } = fields(error);
  if (type === 'provider.auth' || status === 401 || status === 403) return 'refused-key';
  if (status === 402 || (typeof type === 'string' && /^provider\.(quota|budget-limit|model-budget-limit|free-limit)$/.test(type))) return 'no-credit';
  if (type === 'provider.no-route' || status === 404) return 'model-not-found';
  if (type === 'provider.rate-limit' || status === 429) return 'too-many-requests';
  return 'other';
}

/** The tokens in the context at a step: what went in, the cached part included. */
function contextOf(tokens: unknown): number | undefined {
  const { input, cache } = fields(tokens);
  const read = number(fields(cache).read) ?? 0;
  const write = number(fields(cache).write) ?? 0;
  const sent = number(input);
  return sent === undefined || sent + read + write === 0 ? undefined : sent + read + write;
}

/** The events that only a running turn sends. */
const RUNS = /^session\.(execution\.started|step\.|text\.|reasoning\.|tool\.|retry\.)/;

/** The events of an answer: the provider is not refusing when one of them comes. `step.started` comes on every attempt. */
const ANSWERS = /^session\.(step\.(first-token|streamed|ended)|text\.|reasoning\.|tool\.)/;

const ENDS = /^session\.execution\.(succeeded|failed|interrupted)$/;

/** A step that fails ends its turn a moment later: it does not say the turn goes on. */
const STEP_FAILED = 'session.step.failed';

export interface SessionAnswers {
  /** `GET /api/session/{id}`. */
  session: unknown;
  /** Whether `GET /api/session/active` names it. */
  running: boolean;
  /** How many sessions it names, the member's helpers' among them. */
  sessions: number;
  /** Whether a permission or a form waits for a person. */
  asked: boolean;
}

export class SessionWatch {
  private refusal?: { reason: WaitingReason; at?: number };
  private refusingSince?: number;
  private refusalTold = false;
  /** The newest end of a turn that needs no telling: told, or there at the start. */
  private seenEnd?: string;
  /** How many events were heard, and which one last set each thing an older answer must not erase. */
  private count = 0;
  private heardAt = 0;
  private refusalAt = 0;
  private running = false;
  private sessions = 0;
  /** What an event said after the last answer: shown at once, and dropped when the server answers. */
  private heard?: { running: boolean; outcome?: string };
  private asked = false;
  private session: Fields = {};
  private helperSessions: Fields[] = [];
  /** Undefined before the server answers for the first time. */
  private reachable?: boolean;
  private current: { state: AgentStateName; waitingFor?: WaitingReason; since: number };
  private turns = 0;
  private tools = 0;
  private lastTool?: { name: string; at: number };
  private context?: number;
  private limit?: number;

  constructor(
    private readonly sessionId: string,
    private readonly now: () => number = Date.now,
  ) {
    this.current = { state: 'starting', since: now() };
  }

  /**
   * Counts the session from its messages, oldest first: at the start, and again after the events were lost, which they are
   * not repeated. A failure already there is not one to tell the lead.
   */
  history(messages: readonly unknown[]): void {
    this.turns = 0;
    this.tools = 0;
    this.lastTool = undefined;
    for (const message of messages.map(fields)) {
      if (message.type === 'idle') this.turns++;
      if (message.type !== 'assistant') continue;
      this.context = contextOf(message.tokens) ?? this.context;
      for (const part of list(message.content)) {
        if (part.type !== 'tool') continue;
        this.tools++;
        const name = text(part.name);
        if (name) this.lastTool = { name, at: number(fields(part.time).created) ?? this.now() };
      }
    }
    if (this.isRunning()) this.turns++;
  }

  /** The window of the session's model, from the server's model list. */
  models(models: unknown): void {
    const { providerID, id } = fields(this.session.model);
    const found = list(models).find((one) => one.providerID === providerID && one.id === id);
    this.limit = number(fields(found?.limit).context) || undefined;
  }

  /** Folds one event in; says whether the server should be asked again, since what it answers has changed. */
  event(input: unknown): boolean {
    const event = fields(input);
    const type = text(event.type) ?? '';
    const data = fields(event.data);
    const form = fields(data.form);
    if ((data.sessionID ?? form.sessionID) !== this.sessionId) return false;
    // The state follows at once: the answer asked for lands later, and until then the last one is out of date.
    const ended = ENDS.exec(type)?.[1];
    this.count++;
    if (ended) this.heard = { running: false, outcome: ended };
    else if (RUNS.test(type) && type !== STEP_FAILED) this.heard = { running: true };
    if (ended || RUNS.test(type)) this.heardAt = this.count;
    if (type === 'session.retry.scheduled') {
      const reason = errorReason(data.error) === 'too-many-requests' ? 'rate-limit' : 'provider';
      this.refusal = { reason, at: number(data.at) };
      this.refusalAt = this.count;
      this.refusingSince ??= this.now();
      return true;
    }
    if (ANSWERS.test(type) || ENDS.test(type)) this.answered();
    if (type === 'session.execution.started') this.turns++;
    if (type === 'session.step.ended') this.context = contextOf(data.tokens) ?? this.context;
    if (type === 'session.tool.input.started') {
      this.tools++;
      const name = text(data.name);
      if (name) this.lastTool = { name, at: number(event.created) ?? this.now() };
    }
    return ENDS.test(type) || /^(session\.(execution\.started|step\.ended|usage\.updated)|permission\.|form\.)/.test(type);
  }

  private answered(): void {
    this.refusal = undefined;
    this.refusingSince = undefined;
    this.refusalTold = false;
  }

  /** How far the events are: taken before the server is asked, and given back with its answer. */
  seq(): number {
    return this.count;
  }

  /**
   * What the server answers now; undefined when it does not. `since` is `seq()` from before it was asked: an event heard
   * after that is newer than the answer, which then does not take its place.
   */
  answers(answers: SessionAnswers | undefined, since: number = this.count): void {
    this.reachable = answers !== undefined;
    if (!answers) return;
    if (this.heardAt <= since) this.heard = undefined;
    this.session = fields(answers.session);
    this.running = answers.running;
    this.sessions = answers.sessions;
    this.asked = answers.asked;
    if (!answers.running && this.refusalAt <= since) this.answered();
  }

  /** The sessions of the member's helpers, as the server last listed them. */
  helpers(sessions: readonly unknown[]): void {
    this.helperSessions = sessions.map(fields);
  }

  /** The session as it is found at the start: a turn that already ended is not told. */
  first(messages: readonly unknown[], answers: SessionAnswers): void {
    this.answers(answers);
    this.history(messages);
    this.seenEnd = text(messages.map(fields).findLast((message) => message.type === 'idle')?.id);
  }

  /**
   * Tells the lead what there is to tell, each thing once: a turn that ended in an error, and a provider that has only
   * refused for `REFUSALS_MS`. `ends` gives the last ends of turns, newest first: the server keeps them, so a failure is
   * found however late it is looked for. A thing counts as told only once `notify` has returned.
   */
  async tell(ends: () => Promise<unknown[]>, notify: (notice: LeadNotice) => void): Promise<void> {
    if (this.refusingSince !== undefined && !this.refusalTold && this.now() - this.refusingSince >= REFUSALS_MS) {
      notify({ notice: 'provider-refuses', reason: this.refusal?.reason === 'rate-limit' ? 'too-many-requests' : 'other' });
      this.refusalTold = true;
    }
    const latest = (await ends()).map(fields);
    const seen = this.seenEnd === undefined ? -1 : latest.findIndex((end) => end.id === this.seenEnd);
    const fresh = seen < 0 ? latest : latest.slice(0, seen);
    const failed = fresh.find((end) => end.outcome === 'failed');
    if (failed) notify({ notice: 'turn-failed', reason: errorReason(failed.error) });
    this.seenEnd = text(fresh[0]?.id) ?? this.seenEnd;
  }

  private stateNow(): { state: AgentStateName; waitingFor?: WaitingReason } {
    if (this.reachable === undefined) return { state: 'starting' };
    if (!this.reachable) return { state: 'unknown' };
    if (this.asked) return { state: 'waiting', waitingFor: 'person' };
    if (this.isRunning()) return this.refusal ? { state: 'waiting', waitingFor: this.refusal.reason } : { state: 'busy' };
    return { state: (this.heard?.outcome ?? this.session.outcome) === 'failed' ? 'error' : 'idle' };
  }

  private isRunning(): boolean {
    return this.heard?.running ?? this.running;
  }

  /**
   * Whether a message can be given to it now. A session that runs takes one between two steps of its work, except after a
   * person interrupted it: opencode then holds its queue, and the outcome stays `interrupted` until that turn ends.
   */
  takesMessages(): boolean {
    return this.reachable === true && !(this.isRunning() && (this.heard?.outcome ?? this.session.outcome) === 'interrupted');
  }

  figures(): Figures {
    const next = this.stateNow();
    if (next.state !== this.current.state || next.waitingFor !== this.current.waitingFor) this.current = { ...next, since: this.now() };
    const model = fields(this.session.model);
    const [provider, id, variant] = [text(model.providerID), text(model.id), text(model.variant)];
    const tokens = fields(this.session.tokens);
    const out = output(tokens);
    const cost = spent(this.session, this.helperSessions);
    const created = number(fields(this.session.time).created);
    return {
      state: this.current.state,
      stateSince: this.current.since,
      ...(this.current.waitingFor ? { waitingFor: this.current.waitingFor } : {}),
      ...(this.current.waitingFor && this.current.waitingFor !== 'person' && this.refusal?.at !== undefined ? { retryAt: this.refusal.at } : {}),
      ...(provider && id ? { model: `${provider}/${id}` } : {}),
      ...(variant && variant !== 'default' ? { effort: variant } : {}),
      ...(created !== undefined ? { sessionStartedAt: created } : {}),
      ...(this.context !== undefined ? { contextTokens: this.context } : {}),
      ...(this.limit !== undefined ? { contextLimit: this.limit } : {}),
      ...(this.session.tokens !== undefined ? { outTokens: out } : {}),
      ...(cost !== undefined ? { costUsd: cost } : {}),
      // An event is newer than the last count: a session that just began to run is one.
      sessionsRunning: Math.max(this.sessions, this.isRunning() ? 1 : 0),
      turns: this.turns,
      tools: this.tools,
      ...(this.lastTool ? { lastTool: this.lastTool.name, lastToolAt: this.lastTool.at } : {}),
    };
  }
}
