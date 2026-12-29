/** How far a run is, as the panel reads it, and the run `/curate` starts (ADR 0026, note of 2026-12-28, section 4). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type AskedStart, startAsked, type StartReview } from '../../src/memory/background.js';
import { runReview, type ReviewOptions } from '../../src/memory/auto.js';
import { runMemory } from '../../src/memory/command.js';
import { preferencesDir, savePreference } from '../../src/memory/preferences.js';
import { askWaiting, type MemoryIo, reviewPreferences } from '../../src/memory/start.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { progressFile, progressOf } from '../../src/memory/progress.js';
import { parseMemoryProgress } from '../../src/shared/memory-progress.js';
import { memoryProject, wordsOf } from '../fakes/memory.js';

const NOW = new Date();

function project() {
  const p = memoryProject();
  const now = () => parseMemoryProgress(JSON.parse(readFileSync(progressFile(p.key, p.env), 'utf8')), Date.now());
  const run = (more: Partial<ReviewOptions> = {}) =>
    runReview({
      cwd: p.root,
      env: p.env,
      now: NOW,
      auto: false,
      fixedPrice: () => true,
      lock: () => () => {},
      reviewer: () => ({ program: 'claude', env: {} }),
      ask: async () => ({ decisions: [{ id: 'build', outcome: 'create' }], usd: 0.05 }),
      ...more,
    });
  const started: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const start: StartReview = (_cwd, env, args) => void started.push({ args: [...args], env });
  const asked = (more: NodeJS.ProcessEnv = {}, how: Partial<AskedStart> = {}) => startAsked(p.root, { ...p.env, ...more }, { overQuota: false, running: () => false, ...how }, NOW, start);
  return { ...p, now, run, started, asked };
}

describe('the progress of a run', () => {
  it('is seen while the review is asked, and says at the end what it did and cost', async () => {
    const p = project();
    p.put('inbox', 'build', 'npm run build');
    let during: ReturnType<typeof p.now>;
    await p.run({ ask: async () => ((during = p.now()), { decisions: [{ id: 'build', outcome: 'create' }], usd: 0.05 }) });
    expect(during).toMatchObject({ stage: 'review', usd: 0 });
    expect(p.now()).toMatchObject({ stage: 'done', usd: 0.05, result: { facts: 1, discarded: 0, left: 0 } });
    expect(wordsOf(...runMemory(['status'], p.root, p.env, NOW))).toContain(`Cost at list price: US$ 0.05 in ${NOW.toISOString().slice(0, 7)}.`);
  });

  it('ends with no result when the account cannot be used, and is not written when nothing is sent', async () => {
    const p = project();
    await p.run();
    expect(() => p.now()).toThrow('ENOENT');
    p.put('inbox', 'build', 'npm run build');
    await p.run({ reviewer: () => Promise.reject(new Error('no login')) }).catch(() => {});
    expect(p.now()).toMatchObject({ stage: 'done' });
    expect(p.now()).not.toHaveProperty('result');
  });

  it('says what waits for the person where nothing could be sent, so that who asked sees an end', async () => {
    const p = project();
    p.put('inbox', 'db', 'it is at 192.168.1.20');
    await p.run();
    expect(p.now()).toMatchObject({ stage: 'done', usd: 0, result: { facts: 0, left: 1 } });
  });

  it('counts all that waits for the person, a preference and an earlier run’s fact too, and follows the answers', async () => {
    const p = project();
    p.put('inbox', 'db', 'it is at 192.168.1.20');
    await p.run();
    savePreference(preferencesDir(p.key, p.env), 'waiting', { name: 'short', rule: 'Answer in short.', source: 'the user', author: 'lead' });
    p.put('inbox', 'build', 'npm run build');
    await p.run();
    expect(p.now()).toMatchObject({ result: { facts: 1, left: 2 } });
    const io: MemoryIo = { interactive: true, out: () => {}, show: () => {}, ask: async () => 'later', askPreference: async () => 'yes', askFacts: async () => 'later', askAgain: async () => 'later', askJudge: async () => 'later' };
    await askWaiting(p.root, p.env, MENU_TEXTS.en.memory, true, io);
    expect(p.now()).toMatchObject({ stage: 'done', usd: 0.05, result: { facts: 1, left: 1 } });
    await reviewPreferences(p.root, p.env, MENU_TEXTS.en.memory, { ...io, askJudge: async () => 'discard' });
    expect(p.now()).toMatchObject({ result: { facts: 1, left: 0 } });
  });

  it('says how many items the curator has dealt with', () => {
    const p = project();
    const progress = progressOf(p.key, p.env);
    progress.look(6);
    progress.dealt(3);
    expect(p.now()).toMatchObject({ stage: 'look', items: 6, dealt: 3 });
  });
});

describe('a run asked for in the panel', () => {
  it('starts one as the command would, and else says why not in one word', () => {
    const p = project();
    expect([p.asked(), p.started]).toEqual(['nothing', []]);
    p.put('inbox', 'build', 'npm run build');
    expect(p.asked({}, { overQuota: true })).toBe('quota');
    expect(p.asked({}, { running: () => true })).toBe('running');
    expect(p.started).toEqual([]);
    expect(p.asked()).toBe('started');
    expect(p.started.map((one) => one.args)).toEqual([['memory', 'curate', '--no-env']]);
  });

  it('runs on the profile of the session, as a terminal would, and else in the session, never on one saved', () => {
    const p = project();
    p.put('inbox', 'build', 'npm run build');
    const session = { CLAUDECODE: '1', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' };
    p.asked(session, { profile: 'aaa' });
    p.asked({ CLAUDECODE: '1', ANTHROPIC_API_KEY: 'k' });
    const [own, none] = p.started;
    expect(own!.args).toEqual(['memory', 'curate', '--profile', 'aaa']);
    expect([own!.env.CLAUDECODE, own!.env.ANTHROPIC_BASE_URL]).toEqual([undefined, undefined]);
    expect(none!.args).toEqual(['memory', 'curate', '--no-env']);
    expect(none!.env).toMatchObject({ CLAUDECODE: '1', ANTHROPIC_API_KEY: 'k' });
    // Out of the session, the run cannot count itself.
    p.asked(session, { profile: 'aaa' });
    p.asked(session, { profile: 'aaa' });
    expect(p.asked(session, { profile: 'aaa' })).toBe('often');
    expect(p.asked({}, { profile: 'aaa' })).toBe('started');
  });

  it('starts none after three from sessions in a day, of which only those that sent something count', async () => {
    const p = project();
    const env = { ...p.env, CLAUDECODE: '1' };
    for (let i = 0; i < 4; i++) expect(await p.run({ env })).toMatchObject({ ran: true });
    for (let i = 0; i < 3; i++) {
      p.put('inbox', 'build', `npm run build ${i}`);
      await p.run({ env, ask: async () => ({ decisions: [{ id: 'build', outcome: 'discard' }] }) });
    }
    p.put('inbox', 'build', 'npm run build again');
    expect(await p.run({ env })).toMatchObject({ ran: false, why: 'often' });
    expect(p.asked({ CLAUDECODE: '1' })).toBe('often');
  });
});
