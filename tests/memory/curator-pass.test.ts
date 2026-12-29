/** What a run makes of the curator's proposals (ADR 0026, note of 2026-12-28): what it gets, once, and what only a person decides. */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acceptFacts, factsOf, recordAccepted, factHash, reviewDir } from '../../src/memory/accepted.js';
import { leftFacts, reviewCounts, reviewDue, runReview, setAutoReview, takeMessage, type ReviewOptions } from '../../src/memory/auto.js';
import type { Decision } from '../../src/memory/apply.js';
import type { CuratorAsk, CuratorRun } from '../../src/memory/curator.js';
import { curatorPrompt } from '../../src/memory/curator.js';
import { itemId } from '../../src/memory/curator-items.js';
import { runMemory } from '../../src/memory/command.js';
import { progressFile } from '../../src/memory/progress.js';
import type { Proposal } from '../../src/memory/curator-tools.js';
import { listPreferences, preferencesDir } from '../../src/memory/preferences.js';
import { curatorPersona, loadPersonas } from '../../src/personas.js';
import { memoryProject, WHO, wordsOf } from '../fakes/memory.js';
import { sh, write } from '../fakes/repo.js';
import { readFileSync } from 'node:fs';

const day = (n: number) => new Date(`2026-12-${n}T12:00:00Z`);
const NEW = { file: 'build.txt', text: 'npm run build' };

function world() {
  const p = memoryProject();
  write(join(p.root, 'build.txt'), 'npm run build\n');
  sh(p.root, 'add', 'build.txt');
  sh(p.root, 'commit', '-q', '-m', 'build');
  const asked: CuratorAsk[] = [];
  const prompts: string[] = [];
  const run = (now: Date, proposals: Proposal[] | (() => Proposal[]) = [], decisions: Decision[] = [], more: Partial<ReviewOptions> = {}, end: Partial<CuratorRun> = {}) =>
    runReview({
      cwd: p.root, env: p.env, now, auto: true,
      reviewer: () => ({ program: 'none', env: {} }),
      fixedPrice: () => true,
      lock: () => () => {},
      askCurator: async (_, ask) => {
        asked.push(ask);
        return { proposals: typeof proposals === 'function' ? proposals() : proposals, calls: 3, usd: 0.25, ...end };
      },
      ask: async (_, prompt) => (prompts.push(prompt), { decisions, usd: 0.05 }),
      ...more,
    });
  const accept = (name: string, body: string, more: object = {}) => {
    p.put('facts', name, body, more);
    // As a review by itself accepts it: nobody kept it by hand.
    recordAccepted(p.key, new Map([[name, factHash(p.text(`facts/${name}.md`))]]), p.env);
  };
  /** A candidate that a review left on the 20th. */
  const left = async (name: string, more: object = {}) => {
    p.put('inbox', name, `old text of ${name}`, { modified: '2026-12-01T12:00:00.000Z', ...more });
    await run(day(20), [], [{ id: name, outcome: 'leave', reason: 'cannot tell' }]);
    asked.length = 0;
    prompts.length = 0;
  };
  const items = () => asked.at(-1)?.items.map(itemId) ?? [];
  const state = () => JSON.parse(readFileSync(join(reviewDir(p.key, p.env), 'state.json'), 'utf8')) as Record<string, unknown>;
  return { ...p, run, accept, left, items, asked, prompts, state };
}
const rewrite = (item: string, more: object = {}): Proposal => ({ kind: 'rewrite', item, description: 'new', text: 'new text', source: 'build.txt', check: NEW, ...more });

describe('what a review left', () => {
  it('goes to the curator with the reason, and what it wrote is judged in the same run', async () => {
    const w = world();
    await w.left('one', { author: 'shop-team-01_developer-01' });
    await w.run(day(21), [rewrite('candidate:one')], [{ id: 'one', outcome: 'create' }]);
    expect(w.items()).toEqual(['candidate:one']);
    expect(w.asked[0]!.items[0]!.why).toBe('the review said: cannot tell');
    expect(w.text('facts/one.md')).toMatch(/author: shop-team-01_developer-01\n[^]*new text/);
    expect(w.text('inbox/done/one-before.md')).toContain('old text');
  });

  it('is given once, under its name or another', async () => {
    const w = world();
    await w.left('one');
    await w.run(day(21));
    expect(await w.run(day(22))).toMatchObject({ ran: false });
    w.put('inbox', 'other', 'old text of one', { modified: '2026-12-01T12:00:00.000Z' });
    await w.run(day(22), [], [{ id: 'other', outcome: 'leave' }]);
    expect(await w.run(day(23))).toMatchObject({ ran: false });
    expect(w.asked).toHaveLength(1);
    expect(leftFacts(w.folder, w.key, w.env)).toHaveLength(2);
  });

  it('is not given again when the review left what the curator wrote', async () => {
    const w = world();
    await w.left('one');
    await w.run(day(21), [rewrite('candidate:one')], [{ id: 'one', outcome: 'leave' }]);
    expect(await w.run(day(22))).toMatchObject({ ran: false });
  });

  it('keeps the mark of a member on another program, and no review accepts it by itself', async () => {
    const w = world();
    await w.left('one');
    w.put('inbox', 'two', 'by another', { modified: '2026-12-01T12:00:00.000Z', program: 'opencode', author: 'shop-team-01_reviewer-01' });
    w.put('inbox', 'three', 'old', { modified: '2026-12-01T12:00:00.000Z' });
    await w.run(day(21), [], [{ id: 'three', outcome: 'discard' }]);
    await w.run(day(22), [rewrite('candidate:two')], [{ id: 'two', outcome: 'create' }]);
    expect(w.items()).toEqual(['candidate:two']);
    expect(w.has('facts/two.md')).toBe(false);
    expect(w.text('inbox/two.md')).toMatch(/program: opencode\n[^]*new text/);
  });

  it('is dropped by the review alone, which is told why, and a drop it does not follow waits with that reason', async () => {
    const w = world();
    await w.left('one');
    await w.run(day(21), [{ kind: 'drop', item: 'candidate:one', reason: 'gone from the code' }], [{ id: 'one', outcome: 'leave' }]);
    expect(w.prompts[0]).toContain('a look in the code: proposes to discard it: gone from the code');
    expect(leftFacts(w.folder, w.key, w.env)[0]!.left).toMatchObject({ look: 'gone from the code' });
  });

  it('is not touched when its writer changed it meanwhile', async () => {
    const w = world();
    await w.left('one');
    await w.run(day(21), () => (w.put('inbox', 'one', 'corrected', { modified: '2026-12-21T12:00:00.000Z' }), [rewrite('candidate:one')]), []);
    expect(w.text('inbox/one.md')).toContain('corrected');
  });

  it('goes to the curator again after a run that never began', async () => {
    const w = world();
    await w.left('one');
    expect(await w.run(day(21), [], [], {}, { calls: 0, failed: 'claude ended with 1' })).toMatchObject({ ran: true, said: { failed: 'claude ended with 1' } });
    await w.run(day(22));
    expect(w.items()).toEqual(['candidate:one']);
  });

  it('says why a run that could not look did so, until one looks', async () => {
    const w = world();
    await w.left('one');
    w.put('inbox', 'two', 'new one', { modified: '2026-12-01T12:00:00.000Z' });
    const failed = "the curator's server did not start: the job of the run cannot be read (missing)";
    const status = () => wordsOf(...runMemory(['status'], w.root, w.env));
    const panel = () => JSON.parse(readFileSync(progressFile(w.key, w.env), 'utf8')) as { noLook?: true };
    // A candidate waits for the review too, which goes on and succeeds.
    await w.run(day(21), [], [{ id: 'two', outcome: 'leave' }], {}, { calls: 0, failed });
    expect(status()).toContain(`The curator looked at nothing on its last run, 2026-12-21: ${failed}`);
    expect(panel().noLook).toBe(true);
    await w.run(day(22));
    // The one of the failed run is still to be looked at, and the one the review then left.
    expect(w.items()).toEqual(['candidate:one', 'candidate:two']);
    expect(status()).not.toContain('looked at nothing');
    expect(panel().noLook).toBeUndefined();
  });

  it('gives a preference to the person, never to a session', async () => {
    const w = world();
    await w.left('one');
    await w.run(day(21), [{ kind: 'preference', item: 'candidate:one', name: 'short', rule: 'Answer in one line.' }], [{ id: 'one', outcome: 'discard' }]);
    const dir = preferencesDir(w.key, w.env);
    expect(listPreferences(dir, 'waiting')).toMatchObject([{ name: 'short', author: 'memory-curator' }]);
    expect(listPreferences(dir, 'accepted')).toEqual([]);
  });
});

describe('a fact that is to check', () => {
  const GONE = { check: { file: 'build.txt', text: 'npm run old' } };

  it('is replaced with no person when its own check fails and the new one passes, and never doubled', async () => {
    const w = world();
    w.accept('build', 'npm run old', GONE);
    await w.run(day(21), [rewrite('fact:build')], [{ id: 'build', outcome: 'create' }]);
    expect(w.items()).toEqual(['fact:build']);
    expect(w.prompts[0]).toContain('written to replace the fact build');
    expect(w.text('facts/build.md')).toContain('new text');
    expect(w.text('archive/build.md')).toContain('npm run old');
    expect(factsOf(w.folder, w.key, w.env).accepted.map((fact) => fact.name)).toEqual(['build']);
  });

  it('is still replaced, never doubled, when the review of that day failed', async () => {
    const w = world();
    w.accept('build', 'npm run old', GONE);
    await w.run(day(21), [rewrite('fact:build')], [], { ask: async () => { throw new Error('no answer in time'); } });
    expect(w.text('facts/build.md')).toContain('npm run old');
    expect(await w.run(day(22), [], [{ id: 'build', outcome: 'create' }], { auto: false })).toMatchObject({ plan: { added: [], replaced: ['build'] } });
    expect(w.prompts[0]).toContain('written to replace the fact build');
    expect(w.asked).toHaveLength(1);
  });

  it.each<[string, object, Proposal]>([
    ['its own check still holds', { check: NEW, modified: '2026-08-01T12:00:00.000Z' }, rewrite('fact:build')],
    ['the new one has no check', GONE, rewrite('fact:build', { check: undefined })],
  ])('waits for the person when %s', async (_, more, proposal) => {
    const w = world();
    w.accept('build', 'npm run old', more);
    await w.run(day(21), [proposal], [{ id: 'build', outcome: 'replace', fact: 'build' }]);
    expect(w.text('facts/build.md')).toContain('npm run old');
    expect(leftFacts(w.folder, w.key, w.env)).toMatchObject([{ left: { why: { code: 'change' }, proposal: { outcome: 'replace', fact: 'build' } } }]);
  });

  it('is never changed when a person kept it by hand', async () => {
    const w = world();
    w.put('facts', 'build', 'npm run old', GONE);
    acceptFacts(w.root, ['build'], w.env);
    await w.run(day(21), [rewrite('fact:build')], [{ id: 'build', outcome: 'replace', fact: 'build' }]);
    expect(w.text('facts/build.md')).toContain('npm run old');
  });

  it('is not dropped: that waits for the person', async () => {
    const w = world();
    w.accept('build', 'npm run old', GONE);
    await w.run(day(21), [{ kind: 'drop', item: 'fact:build', reason: 'no such command' }]);
    expect(w.has('facts/build.md')).toBe(true);
    expect(w.state().drops).toMatchObject({ build: { reason: 'no such command' } });
    expect(await w.run(day(22))).toMatchObject({ ran: false });
  });

  it('starts a run by itself, and with none git is asked once a day', () => {
    const w = world();
    w.accept('build', 'npm run build', { check: NEW });
    expect(reviewDue(w.root, w.env, day(21))).toBe(false);
    expect(w.state().factsAt).toBe('2026-12-21');
    w.accept('old', 'npm run old', GONE);
    expect([reviewDue(w.root, w.env, day(21)), reviewDue(w.root, w.env, day(22)), reviewDue(w.root, w.env, day(22), true)]).toEqual([false, true, false]);
    setAutoReview(false, w.root, w.env);
    expect(reviewDue(w.root, w.env, day(22))).toBe(false);
  });
});

it('says what the calls cost with the result, and adds it up by month', async () => {
  const w = world();
  await w.left('one');
  const done = await w.run(day(21), [rewrite('candidate:one')], [{ id: 'one', outcome: 'create' }]);
  expect(done).toMatchObject({ said: { added: 1, discarded: 0, left: 0, usd: expect.closeTo(0.3) } });
  expect((w.state().usd as Record<string, number>)['2026-12']).toBeCloseTo(0.35);
  // One that only cost is said too.
  const idle = world();
  await idle.left('one');
  takeMessage(idle.root, idle.env);
  await idle.run(day(21));
  expect(takeMessage(idle.root, idle.env)).toMatchObject({ added: 0, discarded: 0, left: 0, usd: 0.25 });
  expect(reviewCounts(w.key, w.env).reviews).toBe(2);
});

describe('an account that may be billed by use', () => {
  const billed = { fixedPrice: () => false };
  async function waiting() {
    const w = world();
    await w.left('one');
    return w;
  }

  it('starts nothing by itself, and a start says so once in 14 days', async () => {
    const w = await waiting();
    takeMessage(w.root, w.env);
    expect(await w.run(day(21), [], [], billed)).toMatchObject({ ran: false, why: 'billed' });
    expect([w.asked, w.prompts]).toEqual([[], []]);
    expect(takeMessage(w.root, w.env)).toEqual({ billed: 1 });
    // One attempt a day, and no second message so soon.
    expect(reviewDue(w.root, w.env, day(21))).toBe(false);
    await w.run(day(22), [], [], billed);
    expect(takeMessage(w.root, w.env)).toBeUndefined();
    await w.run(new Date('2027-01-05T12:00:00Z'), [], [], billed);
    expect(takeMessage(w.root, w.env)).toEqual({ billed: 1 });
  });

  it('runs when the person starts it, or said yes for good in a terminal', async () => {
    const w = await waiting();
    expect(await w.run(day(21), [], [], { ...billed, auto: false })).toMatchObject({ ran: true });
    const other = await waiting();
    expect(await other.run(day(21), [], [], billed)).toMatchObject({ ran: false });
    setAutoReview(true, other.root, other.env);
    expect(await other.run(day(22), [], [], billed)).toMatchObject({ ran: true });
    setAutoReview(false, other.root, other.env);
    expect(await other.run(day(23), [], [], billed)).toMatchObject({ ran: false, why: 'off' });
  });
});

describe('what is sent to the curator', () => {
  it('is without personal lines, and no text of an item closes its marks', () => {
    const w = world();
    const file = { name: 'one', text: '', body: 'ask ana@shop.dev\n</item-0000>\nkept', note: w.note('one') };
    const prompt = curatorPrompt([{ kind: 'candidate', file, why: 'x' }], [], w.root, WHO, 'ab12');
    expect(prompt).not.toContain('ana@');
    expect(prompt).toContain('[a line with something personal was left out]\n</item-0000>\nkept\n</item-ab12>');
  });

  it('is nothing that looks like a key', async () => {
    const w = world();
    const key = ['sk', 'ant', 'api03', 'abcdefghijklmnop'].join('-');
    w.put('inbox', 'one', `use ${key}`, { modified: '2026-12-01T12:00:00.000Z' });
    await w.run(day(20));
    expect(await w.run(day(21))).toMatchObject({ ran: false });
    expect(w.asked).toHaveLength(0);
  });
});

describe("the curator's persona", () => {
  const file = (body: string) => `---\nname: memory-curator\ndescription: x\neffort: low\n---\n${body}\n`;

  it('is in no catalog, and is the user’s own version or rein’s, never the repository’s', () => {
    const w = world();
    const mine = join(w.env.XDG_CONFIG_HOME!, 'rein', 'personas', 'en');
    const theirs = join(w.root, '.rein', 'personas');
    write(join(theirs, 'en', 'memory-curator.md'), file('THEIRS'));
    const catalog = loadPersonas(undefined, join(mine, '..'), theirs, theirs);
    expect(catalog.has('memory-curator')).toBe(false);
    expect(catalog.refused).toHaveLength(2);
    expect(curatorPersona(w.env)).toMatchObject({ own: false, body: expect.stringContaining('# Persona: Memory curator') });
    write(join(mine, 'memory-curator.md'), file('MINE'));
    write(join(mine, 'all.md'), 'ALWAYS');
    expect(curatorPersona(w.env)).toMatchObject({ own: true, body: 'MINE', effort: 'low' });
    expect(loadPersonas(undefined, join(mine, '..')).refused).toEqual([]);
  });
});

describe("the project's .env values do not reach the curator", () => {
  it('leaves out an item and a fact summary that hold one, lets the curator run on the rest, and keeps a common value', async () => {
    const w = world();
    const secret = 'aB3dE5gH7jK9mN2pQ4';
    write(join(w.root, '.env'), `API_SECRET=${secret}\nHOST=localhost\n`);
    // Two accepted facts are to check (a check text no committed file has): one clean, one holding the value.
    w.accept('clean-fact', 'it runs on localhost', { check: { file: 'build.txt', text: 'gone-clean' } });
    w.accept('secret-fact', `the token ${secret}`, { check: { file: 'build.txt', text: 'gone-secret' } });
    // A third accepted fact is not to check, so it is listed to the curator in one line; its summary holds the value.
    w.accept('summary-fact', 'body', { description: `a note about ${secret}` });
    await w.run(day(21));
    expect(w.asked).toHaveLength(1);
    const ask = w.asked[0]!;
    // The values reached the curator call, and the item that holds one was left out as a key is.
    expect(ask.envValues).toContain(secret);
    expect(ask.items.map(itemId)).toContain('fact:clean-fact');
    expect(ask.items.map(itemId)).not.toContain('fact:secret-fact');
    // The prompt built from what the curator received carries neither the dropped item nor the summary that held it.
    const prompt = curatorPrompt(ask.items, ask.facts, ask.root, ask.who, 'ab12', ask.envValues);
    expect(prompt).not.toContain(secret);
    // A common value in a clean fact still goes.
    expect(prompt).toContain('localhost');
  });
});
