import { describe, expect, it } from 'vitest';
import { errorReason, REFUSALS_MS, SessionWatch, type SessionAnswers } from '../../../src/team/opencode/watch.js';

const SESSION = 'ses_1';
const session = (change: Record<string, unknown> = {}) => ({
  id: SESSION,
  model: { providerID: 'fake', id: 'm1', variant: 'default' },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 5, updated: 5 },
  ...change,
});
const answers = (change: Partial<SessionAnswers> = {}): SessionAnswers => ({ session: session(), running: false, sessions: 0, asked: false, ...change });
const event = (type: string, data: Record<string, unknown> = {}) => ({ type, created: 700, data: { sessionID: SESSION, ...data } });
/** One end of a turn, as the session's messages hold it; a list of them is newest first. */
const end = (id: string, outcome = 'succeeded', error?: unknown) => ({ id, type: 'idle', outcome, error });

/** What the watch tells the lead now, given the last ends of turns. */
async function told(watch: SessionWatch, ...ends: unknown[]) {
  const notices: unknown[] = [];
  await watch.tell(
    async () => ends,
    (notice) => notices.push(notice),
  );
  return notices;
}

/** A watch and the clock it reads. */
function watching(first = answers(), messages: unknown[] = []) {
  const clock = { now: 1_000 };
  const watch = new SessionWatch(SESSION, () => clock.now);
  watch.first(messages, first);
  return { watch, clock };
}

const REFUSED = event('session.retry.scheduled', { at: 9_000, error: { type: 'provider.rate-limit', status: 429 } });

describe('the state of an opencode session', () => {
  it('is starting before the server answers, and unknown when it stops answering', () => {
    const watch = new SessionWatch(SESSION);
    expect(watch.figures().state).toBe('starting');
    watch.answers(answers());
    expect(watch.figures().state).toBe('idle');
    watch.answers(undefined);
    expect(watch.figures().state).toBe('unknown');
  });

  it('is busy while it runs, waiting while it asks a person, and says since when', () => {
    const { watch, clock } = watching();
    clock.now = 2_000;
    watch.answers(answers({ running: true }));
    expect(watch.figures()).toMatchObject({ state: 'busy', stateSince: 2_000 });
    clock.now = 3_000;
    watch.answers(answers({ running: true }));
    expect(watch.figures().stateSince).toBe(2_000);
    watch.answers(answers({ running: true, asked: true }));
    expect(watch.figures()).toMatchObject({ state: 'waiting', waitingFor: 'person', stateSince: 3_000 });
    expect(watch.figures()).not.toHaveProperty('retryAt');
  });

  it('is in error after a failed turn, until the next one runs', () => {
    const { watch } = watching();
    watch.answers(answers({ session: session({ outcome: 'failed', time: { idle: 8 } }) }));
    expect(watch.figures().state).toBe('error');
    watch.answers(answers({ session: session({ outcome: 'failed' }), running: true }));
    expect(watch.figures().state).toBe('busy');
  });

  it('follows a turn from the events, before the server is asked again', () => {
    const { watch } = watching();
    watch.event(event('session.execution.started'));
    expect(watch.figures().state).toBe('busy');
    watch.event(event('session.tool.called'));
    watch.event(event('session.step.failed'));
    watch.event(event('session.execution.failed'));
    expect(watch.figures().state).toBe('error');
    watch.event(event('session.execution.started'));
    watch.event(event('session.execution.succeeded'));
    expect(watch.figures().state).toBe('idle');
  });

  it('waits for the provider from a refusal until an answer comes, not until the next attempt', () => {
    const { watch } = watching(answers({ running: true }));
    expect(watch.event(REFUSED)).toBe(true);
    expect(watch.figures()).toMatchObject({ state: 'waiting', waitingFor: 'rate-limit', retryAt: 9_000 });
    watch.event(event('session.step.started'));
    watch.answers(answers({ running: true }));
    expect(watch.figures().state).toBe('waiting');
    watch.event(event('session.step.first-token'));
    expect(watch.figures().state).toBe('busy');
    watch.event(event('session.retry.scheduled', { at: 1, error: { type: 'provider.internal', status: 529 } }));
    expect(watch.figures()).toMatchObject({ waitingFor: 'provider' });
    watch.answers(answers());
    expect(watch.figures().state).toBe('idle');
  });

  it('does not hear the events of another session', () => {
    const { watch } = watching(answers({ running: true }));
    expect(watch.event({ type: 'session.retry.scheduled', data: { sessionID: 'ses_2', at: 1 } })).toBe(false);
    expect(watch.figures().state).toBe('busy');
  });

  it('takes no message before the server answers, nor in a turn that follows an interruption', () => {
    expect(new SessionWatch(SESSION).takesMessages()).toBe(false);
    const { watch } = watching();
    expect(watch.takesMessages()).toBe(true);
    watch.answers(answers({ running: true }));
    expect(watch.takesMessages()).toBe(true);
    watch.answers(answers({ session: session({ outcome: 'interrupted' }) }));
    expect(watch.takesMessages()).toBe(true);
    watch.answers(answers({ session: session({ outcome: 'interrupted' }), running: true }));
    expect(watch.takesMessages()).toBe(false);
    watch.event(event('session.execution.succeeded'));
    expect(watch.takesMessages()).toBe(true);
    watch.answers(undefined);
    expect(watch.takesMessages()).toBe(false);
  });

  it('does not let an answer asked before an event take its place', async () => {
    const { watch, clock } = watching(answers({ running: true }));
    const since = watch.seq();
    watch.event(REFUSED);
    watch.answers(answers(), since);
    expect(watch.figures().state).toBe('waiting');
    clock.now += REFUSALS_MS;
    expect(await told(watch)).toHaveLength(1);
    watch.answers(answers(), watch.seq());
    expect(watch.figures().state).toBe('idle');
  });

  it('counts turns, tools and the last tool from the messages and then from the events', () => {
    const { watch } = watching();
    watch.history([
      { type: 'user' },
      { type: 'assistant', tokens: { input: 100, cache: { read: 20, write: 3 } }, content: [{ type: 'tool', name: 'read', time: { created: 11 } }, { type: 'text' }] },
      { type: 'idle', outcome: 'succeeded' },
    ]);
    expect(watch.figures()).toMatchObject({ turns: 1, tools: 1, lastTool: 'read', lastToolAt: 11, contextTokens: 123 });
    watch.event(event('session.execution.started'));
    watch.event(event('session.tool.input.started', { name: 'shell' }));
    watch.event(event('session.step.ended', { tokens: { input: 500, cache: { read: 0, write: 0 } } }));
    expect(watch.figures()).toMatchObject({ turns: 2, tools: 2, lastTool: 'shell', lastToolAt: 700, contextTokens: 500 });
    // After the events were lost, counted again, not on top: the two that ended and the one that runs.
    watch.history([{ type: 'idle' }, { type: 'idle' }]);
    expect(watch.figures()).toMatchObject({ turns: 3, tools: 0 });
    watch.event(event('session.execution.succeeded'));
    watch.history([{ type: 'idle' }, { type: 'idle' }, { type: 'idle' }]);
    expect(watch.figures()).toMatchObject({ turns: 3 });
  });

  it('gives the model, its variant and the window only as the server says them', () => {
    const { watch } = watching();
    expect(watch.figures()).toMatchObject({ model: 'fake/m1', sessionStartedAt: 5 });
    expect(watch.figures()).not.toHaveProperty('effort');
    expect(watch.figures()).not.toHaveProperty('contextLimit');
    watch.answers(answers({ session: session({ model: { providerID: 'fake', id: 'm1', variant: 'high' } }) }));
    watch.models([{ providerID: 'other', id: 'm1', limit: { context: 1 } }, { providerID: 'fake', id: 'm1', limit: { context: 128_000 } }]);
    expect(watch.figures()).toMatchObject({ effort: 'high', contextLimit: 128_000 });
  });

  it.each([
    ['a price', 0.5, { input: 10, output: 5 }, 0.5],
    ['nothing used yet', 0, { input: 0, output: 0 }, 0],
    ['zero with tokens used', 0, { input: 10, output: 5 }, undefined],
  ])('says the cost with %s', (_name, cost, tokens, shown) => {
    const { watch } = watching();
    const reasoning = tokens.output ? 2 : 0;
    watch.answers(answers({ session: session({ cost, tokens: { ...tokens, reasoning } }) }));
    expect(watch.figures().costUsd).toBe(shown);
    expect(watch.figures().outTokens).toBe(tokens.output + reasoning);
  });
});

describe('what rein tells the lead', () => {
  it.each([
    [{ type: 'provider.auth', status: 401 }, 'refused-key'],
    [{ type: 'provider.error', status: 403 }, 'refused-key'],
    [{ type: 'provider.quota' }, 'no-credit'],
    [{ status: 402 }, 'no-credit'],
    [{ type: 'provider.no-route' }, 'model-not-found'],
    [{ type: 'provider.rate-limit', status: 429 }, 'too-many-requests'],
    [{ type: 'provider.internal', status: 500, message: 'secret text' }, 'other'],
    [undefined, 'other'],
  ])('gives a reason from a closed list for %j', (error, reason) => {
    expect(errorReason(error)).toBe(reason);
  });

  it('tells a failed turn once, and not one that was already there at the start', async () => {
    const old = end('msg_1', 'failed');
    const { watch } = watching(answers(), [old]);
    expect(await told(watch, old)).toEqual([]);
    const next = end('msg_2', 'failed', { type: 'provider.auth' });
    expect(await told(watch, next, old)).toEqual([{ notice: 'turn-failed', reason: 'refused-key' }]);
    expect(await told(watch, next, old)).toEqual([]);
    expect(await told(watch, end('msg_3', 'interrupted'), next)).toEqual([]);
  });

  it('tells a failure that other turns came after before it was looked for', async () => {
    const { watch } = watching(answers(), [end('msg_1')]);
    watch.event(event('session.execution.failed'));
    watch.event(event('session.execution.started'));
    expect(await told(watch, end('msg_3'), end('msg_2', 'failed', { status: 402 }), end('msg_1'))).toEqual([{ notice: 'turn-failed', reason: 'no-credit' }]);
    expect(await told(watch, end('msg_3'), end('msg_2', 'failed'))).toEqual([]);
  });

  it('counts a thing as told only once it was', async () => {
    const { watch } = watching();
    const ends = async () => [end('msg_1', 'failed')];
    await expect(watch.tell(ends, () => { throw new Error('disk full'); })).rejects.toThrow('disk full');
    await expect(watch.tell(async () => { throw new Error('no server'); }, () => {})).rejects.toThrow('no server');
    expect(await told(watch, end('msg_1', 'failed'))).toEqual([{ notice: 'turn-failed', reason: 'other' }]);
  });

  it('tells once that the provider has only refused for 10 minutes, and again for a later run of refusals', async () => {
    const { watch, clock } = watching(answers({ running: true }));
    watch.event(REFUSED);
    clock.now += REFUSALS_MS - 1;
    watch.event(REFUSED);
    expect(await told(watch)).toEqual([]);
    clock.now += 1;
    await expect(watch.tell(async () => [], () => { throw new Error('disk full'); })).rejects.toThrow('disk full');
    expect(await told(watch)).toEqual([{ notice: 'provider-refuses', reason: 'too-many-requests' }]);
    clock.now += REFUSALS_MS;
    expect(await told(watch)).toEqual([]);
    watch.event(event('session.text.delta'));
    watch.event(event('session.retry.scheduled', { at: 1, error: { status: 500 } }));
    clock.now += REFUSALS_MS;
    expect(await told(watch)).toEqual([{ notice: 'provider-refuses', reason: 'other' }]);
  });

  it('says nothing of refusals that an answer ended before the 10 minutes', async () => {
    const { watch, clock } = watching(answers({ running: true }));
    watch.event(REFUSED);
    clock.now += REFUSALS_MS / 2;
    watch.event(event('session.step.first-token'));
    watch.event(REFUSED);
    clock.now += REFUSALS_MS / 2;
    expect(await told(watch)).toEqual([]);
  });
});
