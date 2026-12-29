/**
 * What a review left for the person (ADR 0026, note of 2026-12-28): what is asked, what each answer writes and when it
 * is not written.
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import type { Message } from '../../src/message.js';
import { acceptFacts, factHash, factsOf, keptByHand, reviewDir } from '../../src/memory/accepted.js';
import type { Decision, Why } from '../../src/memory/apply.js';
import { judgeNotices, leftFacts, reviewCounts } from '../../src/memory/auto.js';
import { judgeLeft, type JudgeIo } from '../../src/memory/judge.js';
import type { JudgeAnswer, JudgeAsked } from '../../src/memory/judge-question.js';
import { listCandidates } from '../../src/memory/inbox.js';
import { askWaiting, type MemoryIo } from '../../src/memory/start.js';
import { listReviews, undoReview } from '../../src/memory/undo.js';
import { takeLock } from '../../src/file-lock.js';
import { memoryProject, WHO } from '../fakes/memory.js';
import { write } from '../fakes/repo.js';

const TEXTS = MENU_TEXTS.en.memory;
const NOW = new Date('2026-12-28T12:00:00Z');
const KEY = `sk-ant-${'b'.repeat(30)}`;

type More = Parameters<ReturnType<typeof memoryProject>['put']>[3];

function project() {
  const p = memoryProject();
  const asked: JudgeAsked[] = [];
  const shown: Message[] = [];
  const waiting: Record<string, unknown> = {};
  const state = join(reviewDir(p.key, p.env), 'state.json');
  const drops: Record<string, unknown> = {};
  const save = (): void => write(state, JSON.stringify({ waiting, drops }));
  /** A fact that loads, which the curator would take out. */
  const drop = (name: string, reason = 'the file is gone', body = 'old text') => {
    drops[name] = { hash: fact(name, body), reason };
    save();
  };
  /** A candidate that a review left, with why and with what it proposed. */
  const left = (name: string, body = 'new text', { why = { code: 'silent' }, read = true, proposal, target, ...more }: More & { why?: Why; read?: boolean; proposal?: Decision; target?: string } = {}) => {
    p.put('inbox', name, body, { author: 'developer-02', source: 'a test', ...more });
    const file = listCandidates(p.folder).find((one) => one.name === name)!;
    waiting[name] = { hash: factHash(file.text), why, read, ...(proposal ? { proposal } : {}), ...(target ? { target } : {}) };
    save();
  };
  /** A fact that is accepted, and the hash a review would keep of it. */
  const fact = (name: string, body = 'text'): string => {
    p.put('facts', name, body, { source: 'docs' });
    acceptFacts(p.root, [name], p.env);
    return factHash(factsOf(p.folder, p.key, p.env).accepted.find((one) => one.name === name)!.text);
  };
  /** Runs the questions, answering in order; an answer may first change what is on disk. */
  const run = async (...answers: (JudgeAnswer | (() => JudgeAnswer))[]) => {
    asked.length = shown.length = 0;
    const io: JudgeIo = {
      texts: TEXTS,
      show: (message) => void shown.push(message),
      ask: async (one) => {
        asked.push(one);
        const answer = answers.shift() ?? 'later';
        return typeof answer === 'function' ? answer() : answer;
      },
    };
    return judgeLeft(p.root, p.env, io, NOW);
  };
  const facts = (): string[] => factsOf(p.folder, p.key, p.env).accepted.map((one) => one.name);
  const inbox = (): string[] => listCandidates(p.folder).map((one) => one.name);
  const stillLeft = (): string[] => leftFacts(p.folder, p.key, p.env).map((one) => one.candidate.name);
  return { ...p, asked, shown, left, drop, fact, run, facts, inbox, stillLeft, titles: () => shown.map((message) => message.title) };
}

describe('what is asked about', () => {
  it('asks only about what a review left and nobody wrote since', async () => {
    const p = project();
    p.left('seen');
    p.left('rewritten');
    p.put('inbox', 'rewritten', 'another text');
    p.put('inbox', 'never-reviewed');
    await p.run();
    expect(p.asked.map((one) => [one.question.id, one.index, one.total])).toEqual([['seen', 1, 1]]);
  });

  it('with no way to ask, or nothing left, shows nothing', async () => {
    const p = project();
    await p.run();
    expect([p.asked, p.shown]).toEqual([[], []]);
    p.left('a');
    await judgeLeft(p.root, p.env, { texts: TEXTS, show: (message) => void p.shown.push(message) }, NOW);
    expect([p.shown, p.stillLeft()]).toEqual([[], ['a']]);
  });

  it('while a review runs asks nothing and says so', async () => {
    const p = project();
    p.left('a');
    const release = takeLock(join(reviewDir(p.key, p.env), 'review.lock'), () => new Error('held'));
    try {
      await p.run('keep');
    } finally {
      release();
    }
    expect([p.asked, p.titles()]).toEqual([[], [TEXTS.judge.running]]);
  });

  it('writes nothing when a review starts while a question is open', async () => {
    const p = project();
    p.left('a');
    let release = (): void => {};
    try {
      await p.run(() => {
        release = takeLock(join(reviewDir(p.key, p.env), 'review.lock'), () => new Error('held'));
        return 'keep';
      });
    } finally {
      release();
    }
    expect([p.facts(), p.stillLeft(), p.titles()]).toEqual([[], ['a'], [TEXTS.judge.runningAtAnswer]]);
  });

  it('gives a key a question that can only delete it, wherever the key is', async () => {
    const p = project();
    p.left('in-text', `use ${KEY}`);
    p.left('in-source', 'x', { source: KEY });
    p.left('split', `use sk-ant-\u200b${'b'.repeat(30)}`);
    p.left('by-review', 'x', { why: { code: 'key' } });
    await p.run();
    expect(p.asked.map((one) => [one.question.id, one.question.kind])).toEqual([['by-review', 'offer'], ['in-source', 'key'], ['in-text', 'key'], ['split', 'key']]);
    for (const { question } of p.asked.filter((one) => one.question.kind === 'key')) expect([question.file, question.changes]).toEqual([undefined, []]);
  });

  it('asks only the first of two proposals for one fact, and the other the next time', async () => {
    const p = project();
    const target = p.fact('tests', 'npm test');
    p.left('a', 'npm t', { proposal: { id: 'a', outcome: 'replace', fact: 'tests' }, target });
    p.left('b', 'npm run test', { proposal: { id: 'b', outcome: 'replace', fact: 'tests' }, target });
    await p.run('keep');
    expect(p.asked.map((one) => one.question.id)).toEqual(['a']);
    await p.run('later');
    // The fact is no longer as the review saw it.
    expect(p.asked.map((one) => [one.question.id, one.question.outcome, one.question.targetChanged])).toEqual([['b', 'create', true]]);
  });

  it('offers as new a change that would make the fact too long or hold a key', async () => {
    const p = project();
    const target = p.fact('tests', 'run npm test');
    p.left('long', 'x', { why: { code: 'long' }, proposal: { id: 'long', outcome: 'merge', fact: 'tests', find: 'npm test', with: 'y'.repeat(9000) }, target });
    await p.run();
    p.left('long', 'x', { why: { code: 'key' }, proposal: { id: 'long', outcome: 'merge', fact: 'tests', find: 'npm test', with: KEY }, target });
    const first = p.asked[0]!.question;
    await p.run();
    for (const { kind, outcome, why, file } of [first, p.asked[0]!.question]) expect([kind, outcome, why.code, file!.body]).toEqual(['offer', 'create', 'unfit', 'x']);
  });

  it('offers as new what was proposed for a fact that changed since, or that does not fit', async () => {
    const p = project();
    const target = p.fact('tests', 'npm test');
    p.left('a', 'npm t', { proposal: { id: 'a', outcome: 'replace', fact: 'tests' }, target });
    p.fact('tests', 'edited since');
    p.left('b', 'x', { proposal: { id: 'b', outcome: 'merge', fact: 'tests', find: 'not there', with: 'y' }, target: p.fact('tests', 'edited since') });
    p.left('c', 'y', { proposal: { id: 'c', outcome: 'create', name: '../../up' } });
    await p.run();
    expect(p.asked.map(({ question }) => [question.id, question.outcome, question.why.code, Boolean(question.targetChanged)])).toEqual([
      ['a', 'create', 'silent', true],
      ['b', 'create', 'unfit', false],
      ['c', 'create', 'unfit', false],
    ]);
  });

  it('offers as new, under its own name, a new fact whose chosen name cannot be one', async () => {
    const p = project();
    const target = p.fact('tests', 'npm test');
    p.left('a-new-one', 'a good text', { why: { code: 'unfit' }, proposal: { id: 'a-new-one', outcome: 'create', name: 'Bad Name!' } });
    p.left('a-replacement', 'another text', { proposal: { id: 'a-replacement', outcome: 'replace', fact: 'tests', name: 'Bad Name!' }, target });
    p.fact('tests', 'edited since');
    await p.run('keep', 'keep');
    expect(p.asked.map(({ question }) => [question.id, question.kind, question.outcome, question.file!.name])).toEqual([
      ['a-new-one', 'offer', 'create', 'a-new-one'],
      ['a-replacement', 'offer', 'create', 'a-replacement'],
    ]);
    expect(p.facts()).toEqual(['a-new-one', 'a-replacement', 'tests']);
  });

  it('shows what is too long to be a fact with no way to keep it', async () => {
    const p = project();
    p.left('long', 'x'.repeat(9000), { why: { code: 'long' } });
    await p.run('discard');
    expect(p.asked[0]!.question).toMatchObject({ kind: 'refused', why: { code: 'long' }, changes: [], file: { body: 'x'.repeat(9000) } });
    expect([p.inbox(), p.has('inbox/done/long.md')]).toEqual([[], true]);
  });

  it('gives two proposals of one new name two names, and keeps both', async () => {
    const p = project();
    p.left('a', 'first', { proposal: { id: 'a', outcome: 'create', name: 'build' } });
    p.left('b', 'second', { proposal: { id: 'b', outcome: 'create', name: 'build' } });
    await p.run('keep', 'keep');
    expect(p.asked.map((one) => one.question.file!.name)).toEqual(['build', 'build-2']);
    expect(p.facts()).toEqual(['build', 'build-2']);
  });
});

describe('the answers', () => {
  it('writes on Keep the bytes that were shown, without what does not show', async () => {
    const p = project();
    p.left('a', 'the\u200b tests\u{e0041} need a build', { description: 'about\u202e it' });
    await p.run('keep');
    const { question } = p.asked[0]!;
    expect([question.removed, question.file!.body]).toEqual([3, 'the tests need a build']);
    expect(p.text('facts/a.md')).toBe(question.changes[0]!.after);
    expect(p.facts()).toEqual(['a']);
    expect([p.inbox(), p.stillLeft(), p.has('inbox/done/a.md')]).toEqual([[], [], true]);
    expect(p.shown).toEqual([
      expect.objectContaining({
        mark: 'done',
        title: 'Facts: 1 kept, 0 discarded, 0 waiting.',
        next: [
          { say: TEXTS.judge.undo, commands: ['rein memory undo 2026-12-28'] },
          { say: TEXTS.judge.gone(join(p.folder, 'inbox', 'done')), commands: [] },
        ],
      }),
    ]);
  });

  it('discards, deletes and leaves for later', async () => {
    const p = project();
    p.left('a');
    p.left('b', KEY);
    p.left('c');
    await p.run('discard', 'delete', 'later');
    expect([p.facts(), p.inbox(), p.stillLeft()]).toEqual([[], ['c'], ['c']]);
    expect([p.has('inbox/done/a.md'), p.has('inbox/done/b.md'), p.has('inbox/b.md')]).toEqual([true, false, false]);
    expect(p.titles()).toEqual(['Facts: 0 kept, 2 discarded, 1 waiting.']);
    expect(p.shown[0]!.next!.at(-1)).toEqual({ say: TEXTS.judge.seeWaiting, commands: ['rein memory'] });
  });

  it.each(['leave', 'cancel'] as const)('writes what was answered before %s, and leaves the rest', async (stop) => {
    const p = project();
    p.left('a');
    p.left('b');
    p.left('c');
    expect(await p.run('keep', stop)).toBe(stop === 'cancel');
    expect(p.asked).toHaveLength(2);
    expect([p.facts(), p.stillLeft()]).toEqual([['a'], ['b', 'c']]);
  });

  it('makes one entry for undo of all that one run kept, and its undo is no count against the reviews', async () => {
    const p = project();
    for (const name of ['a', 'b', 'c']) p.left(name, name);
    await p.run('keep', 'keep', 'keep');
    expect(listReviews(p.key, p.env)).toHaveLength(1);
    const done = undoReview(p.folder, p.key, WHO, undefined, p.env);
    expect(done).toMatchObject({ person: true });
    expect([p.facts(), reviewCounts(p.key, p.env).undone]).toEqual([[], 0]);
  });

  it('writes none of an answer whose files changed while the question was open', async () => {
    const p = project();
    p.left('a', 'shown');
    p.left('b', 'b');
    p.left('c', 'c', { proposal: { id: 'c', outcome: 'create', name: 'taken' } });
    await p.run(
      () => (p.put('inbox', 'a', 'swapped in'), 'keep'),
      'keep',
      () => (p.put('facts', 'taken', 'put by hand'), 'keep'),
    );
    expect(p.facts()).toEqual(['b']);
    expect(p.text('facts/taken.md')).toContain('put by hand');
    expect(p.titles().slice(0, 2)).toEqual([TEXTS.judge.changed('a'), TEXTS.judge.changed('c')]);
    // Another candidate waits for the next review; one whose name was taken stays in the list.
    expect([p.inbox(), p.stillLeft()]).toEqual([['a', 'c'], ['c']]);
  });

  it('says nothing was written without printing a name that looks like a key', async () => {
    const p = project();
    p.left(KEY.toLowerCase().replaceAll('_', '-'), 'shown');
    await p.run(() => (p.put('inbox', KEY.toLowerCase().replaceAll('_', '-'), 'swapped in'), 'keep'));
    expect(p.titles()[0]).toBe(TEXTS.judge.changed(TEXTS.judge.noName));
  });

  it('replaces a fact and keeps the old one in the archive', async () => {
    const p = project();
    const target = p.fact('tests', 'npm test');
    p.left('new', 'npm run check', { why: { code: 'change' }, proposal: { id: 'new', outcome: 'replace', fact: 'tests' }, target });
    await p.run('keep');
    expect(p.asked[0]!.question).toMatchObject({ outcome: 'replace', old: { body: 'npm test' }, file: { name: 'tests', body: 'npm run check' } });
    expect([p.text('facts/tests.md').includes('npm run check'), p.text('archive/tests.md').includes('npm test')]).toEqual([true, true]);
  });

  it('applies a change of one piece', async () => {
    const p = project();
    const target = p.fact('tests', 'run npm test on Node 24');
    p.left('node', 'Node 26', { why: { code: 'change' }, proposal: { id: 'node', outcome: 'merge', fact: 'tests', find: 'Node 24', with: 'Node 26' }, target });
    await p.run('keep');
    expect(p.asked[0]!.question).toMatchObject({ outcome: 'merge', change: { find: 'Node 24', put: 'Node 26' }, old: { body: 'run npm test on Node 24' }, file: { name: 'tests', body: 'run npm test on Node 26' } });
    expect(p.text('facts/tests.md')).toContain('run npm test on Node 26');
  });
});

describe('a fact the curator would take out', () => {
  it('is asked about after what a review left, with its reason, and a yes archives it under one undo', async () => {
    const p = project();
    p.drop('hub', 'src/hub.ts is gone');
    p.left('new');
    expect(await p.run('keep', 'discard')).toBe(false);
    expect(p.asked.map((one) => [one.question.id, one.question.kind, one.question.look])).toEqual([['new', 'offer', undefined], ['hub', 'drop', 'src/hub.ts is gone']]);
    expect([p.facts(), p.has('facts/hub.md'), p.has('archive/hub.md')]).toEqual([['new'], false, true]);
    expect(p.titles()).toEqual(['Facts: 1 kept, 1 discarded, 0 waiting.']);
    undoReview(p.folder, p.key, WHO, '2026-12-28', p.env);
    expect(p.facts()).toEqual(['hub']);
    expect(p.has('archive/hub.md')).toBe(false);
    await p.run();
    expect(p.asked).toEqual([]);
  });

  it('stays when the person says so, is theirs from then on, and is not asked again', async () => {
    const p = project();
    p.drop('hub');
    await p.run('keep');
    expect(p.facts()).toEqual(['hub']);
    expect(listReviews(p.key, p.env)).toEqual([]);
    const [there] = factsOf(p.folder, p.key, p.env).accepted;
    expect(keptByHand(p.key, p.env)(there!)).toBe(true);
    await p.run();
    expect(p.asked).toEqual([]);
  });

  it('is told of at the next start, once, beside what has an undo', async () => {
    const p = project();
    p.drop('ci');
    p.drop('hub');
    p.left('new');
    await p.run('later', 'keep', 'later');
    await p.run('keep', 'keep');
    const { kept } = judgeNotices(p.root, p.env, false, NOW);
    expect(kept).toMatchObject({ count: 1, undo: ['2026-12-28'] });
    expect(kept?.stayed?.toSorted()).toEqual(['ci', 'hub']);
    expect(judgeNotices(p.root, p.env, false, NOW)).toEqual({ waiting: 0 });
  });

  it('waits when nobody decides, and is not asked about once it changed or while another answer would change it', async () => {
    const p = project();
    p.drop('hub', 'gone', 'Node 24');
    p.drop('other');
    await p.run('later', 'later');
    expect(p.asked).toHaveLength(2);
    expect(judgeNotices(p.root, p.env, true, NOW)).toEqual({ waiting: 2 });
    p.put('facts', 'other', 'written again');
    p.left('node', 'Node 26', { proposal: { id: 'node', outcome: 'merge', fact: 'hub', find: 'Node 24', with: 'Node 26' }, target: factHash(p.text('facts/hub.md')) });
    await p.run();
    expect(p.asked.map((one) => one.question.id)).toEqual(['node']);
  });

  it('is left alone when it changed while the question was open, and shows no reason with a key', async () => {
    const p = project();
    p.drop('hub', `use ${KEY}`);
    await p.run(() => (p.put('facts', 'hub', 'changed'), 'discard'));
    expect(p.asked[0]!.question.look).toBeUndefined();
    expect(p.text('facts/hub.md')).toContain('changed');
    expect(p.titles()[0]).toBe(TEXTS.judge.changed('hub'));
  });
});

describe('what a start says of them', () => {
  const notices = (p: ReturnType<typeof project>, reviewed = false, now = NOW) => judgeNotices(p.root, p.env, reviewed, now);
  const later = (days: number) => new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000);

  it('how many wait, with a review’s message and then every 14 days', () => {
    const p = project();
    expect(notices(p)).toEqual({ waiting: 0 });
    p.left('a');
    expect(notices(p)).toEqual({ waiting: 1 });
    expect(notices(p, false, later(13))).toEqual({ waiting: 0 });
    expect(notices(p, true, later(13))).toEqual({ waiting: 1 });
    expect(notices(p, false, later(28))).toEqual({ waiting: 1 });
    rmSync(join(p.folder, 'inbox', 'a.md'));
    expect(notices(p, true, later(60))).toEqual({ waiting: 0 });
  });

  it('tells of each run that kept something with its own undo', async () => {
    const p = project();
    p.left('a');
    p.left('b');
    await p.run('keep', 'later');
    await p.run('keep');
    expect(notices(p)).toMatchObject({ kept: { day: '2026-12-28', count: 2, undo: ['2026-12-28-2', '2026-12-28'] } });
  });

  it('tells once what was kept by hand', async () => {
    const p = project();
    p.left('a');
    p.left('b');
    await p.run('keep', 'later');
    expect(notices(p)).toMatchObject({ kept: { day: '2026-12-28', count: 1, undo: ['2026-12-28'] } });
    expect(notices(p)).toEqual({ waiting: 0 });
  });
});

describe('what a lead that opens again asks', () => {
  const io = (answer: JudgeAnswer): MemoryIo => ({ interactive: true, out: () => {}, show: () => {}, ask: async () => 'later', askPreference: async () => 'later', askFacts: async () => 'later', askAgain: async () => 'later', askJudge: async () => answer });

  it('a fact a review left, only for a /restart, and says yes when one was kept', async () => {
    const p = project();
    p.left('seen');
    const ask = (all: boolean, answer: JudgeAnswer = 'later') => askWaiting(p.root, p.env, TEXTS, all, io(answer));
    expect(await ask(false)).toBe('none');
    expect(await ask(true)).toBe('later');
    expect(await ask(true, 'cancel')).toBe('cancel');
    expect(await ask(true, 'keep')).toBe('yes');
    expect(p.facts()).toEqual(['seen']);
    expect(await ask(true)).toBe('none');
  });

  it('one discarded changes nothing that loads', async () => {
    const p = project();
    p.left('seen');
    expect(await askWaiting(p.root, p.env, TEXTS, true, io('discard'))).toBe('later');
    expect(p.stillLeft()).toEqual([]);
  });
});
