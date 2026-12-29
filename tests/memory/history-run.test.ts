/** The person's words in a run of the curator (ADR 0026, note of 2026-12-28, section 3), on made-up conversations. */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { transcriptFolder } from '../../src/claude-store.js';
import { chooseMemory, curatorFailure, leftFacts, reviewDue, runReview, setAutoReview, type ReviewOptions } from '../../src/memory/auto.js';
import { listCandidates } from '../../src/memory/inbox.js';
import type { Decision } from '../../src/memory/apply.js';
import { curatorPrompt, type CuratorAsk } from '../../src/memory/curator.js';
import { callCuratorTool, type Job, type Proposal } from '../../src/memory/curator-tools.js';
import { historyDir, recordSession, writeHistoryState } from '../../src/memory/history-record.js';
import { askPreferences, listPreferences, preferencesDir, type PreferenceAsked } from '../../src/memory/preferences.js';
import { forgetHistory, heardOf, keepHeard, newWords, wordsForRun } from '../../src/memory/history-run.js';
import { startAsked } from '../../src/memory/background.js';
import { questionsOf } from '../../src/memory/judge.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { memoryProject, WHO } from '../fakes/memory.js';
import { sh, write } from '../fakes/repo.js';

const ID = '11111111-2222-4333-8444-555555555555';
const START = Date.parse('2026-12-29T10:00:00.000Z');
const minute = (n: number): number => START + n * 60_000;
const day = (n: number) => new Date(`2026-12-${n}T12:00:00Z`);
const NEW = { file: 'build.txt', text: 'npm run build' };

const SAID = 'From now on the release goes out on Mondays only, never on a Friday.';
const QUOTE = 'the release goes out on Mondays only';
const ANSWER = 'I will remember that the release day is Monday.';

function world(words: readonly string[] = [SAID]) {
  const p = memoryProject();
  write(join(p.root, 'build.txt'), 'npm run build\n');
  sh(p.root, 'add', 'build.txt');
  sh(p.root, 'commit', '-q', '-m', 'build');
  const claudeDir = join(p.base, 'claude');
  const account = (organizationUuid: string): void => write(join(claudeDir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'ana@shop.dev', accountUuid: 'a-1', organizationUuid } }));
  account('org-1');
  const env: NodeJS.ProcessEnv = { ...p.env, CLAUDE_CONFIG_DIR: claudeDir };
  writeHistoryState(p.key, env, { told: START - 1 });
  const file = join(transcriptFolder(claudeDir, p.root), `${ID}.jsonl`);
  const at = (n: number): string => new Date(minute(n)).toISOString();
  write(file, words.flatMap((text, i) => [
    { type: 'user', origin: { kind: 'human' }, timestamp: at(i + 1), message: { role: 'user', content: text } },
    { type: 'assistant', timestamp: at(i + 1), message: { role: 'assistant', content: [{ type: 'text', text: ANSWER }] } },
  ]).map((entry) => `${JSON.stringify(entry)}\n`).join(''));
  const hook = (event: string, now: number, source?: string): void => recordSession(p.key, { hook_event_name: event, session_id: ID, transcript_path: file, source }, { ...env, CLAUDE_PROJECT_DIR: p.root }, now);
  hook('SessionStart', minute(0), 'startup');
  hook('SessionEnd', minute(90));
  const asked: CuratorAsk[] = [];
  const reviewed: string[] = [];
  const run = (now: Date, proposals: Proposal[] = [], decisions: Decision[] = [], more: Partial<ReviewOptions> = {}, end: { calls: number; failed?: string } = { calls: 2 }) =>
    runReview({
      cwd: p.root, env, now, auto: false,
      reviewer: () => ({ program: 'none', env }),
      fixedPrice: () => true,
      lock: () => () => {},
      askCurator: async (_, ask) => (asked.push(ask), { proposals, ...end }),
      ask: async (_, prompt) => (reviewed.push(prompt), { decisions }),
      ...more,
    });
  const said = () => asked.at(-1)?.said?.map((one) => one.said) ?? [];
  return { ...p, env, claudeDir, file, account, run, asked, reviewed, said };
}

const fact = (more: Partial<Extract<Proposal, { kind: 'rewrite' }>> = {}): Proposal => ({ kind: 'rewrite', item: 'said:1', name: 'release-day', description: 'when a release goes out', text: 'A release goes out on Mondays.', source: 'said by the person', quote: QUOTE, ...more });

describe('what a run reads of the person', () => {
  it('gives the curator their words once, and again only when the run never began', async () => {
    const w = world();
    await w.run(day(29), [], [], {}, { calls: 0, failed: 'no login' });
    expect(w.said()).toEqual([SAID]);
    await w.run(day(29));
    expect(w.said()).toEqual([SAID]);
    await w.run(day(30));
    expect(w.asked).toHaveLength(2);
  });

  it('says why it could not look, where no call can be made for their words', async () => {
    const w = world();
    const result = await w.run(day(29), [], [], { reviewer: () => Promise.reject(new Error('the profile names no model')) });
    expect(result).toEqual({ ran: true, said: { failed: 'the profile names no model' } });
    expect(curatorFailure(w.key, w.env)).toMatchObject({ why: 'the profile names no model' });
    expect(w.asked).toEqual([]);
  });

  it('gives none before they were told, while it is off, or to another account', () => {
    const w = world();
    const of = () => wordsForRun(w.key, { env: w.env }, w.root, WHO, [])?.said.map((one) => one.said);
    expect(of()).toEqual([SAID]);
    w.account('org-2');
    expect(of()).toEqual([]);
    w.account('org-1');
    expect(of()).toEqual([SAID]);
    expect(wordsForRun(w.key, { env: w.env, settings: { apiKeyHelper: 'echo made-up' } }, w.root, WHO, [])).toBeUndefined();
    expect(wordsForRun(w.key, { env: w.env, settings: { env: { ANTHROPIC_BASE_URL: 'https://gateway.shop.dev' } } }, w.root, WHO, [])).toBeUndefined();
    writeHistoryState(w.key, w.env, { told: START - 1, off: true });
    expect(of()).toBeUndefined();
    writeHistoryState(w.key, w.env, {});
    expect(of()).toBeUndefined();
  });

  it('makes a run due once much was said', () => {
    const short = world();
    expect(newWords(short.key, short.env, short.root)).toBe(SAID.length);
    expect(reviewDue(short.root, short.env, day(29))).toBe(false);
    const long = world(Array.from({ length: 4 }, (_, i) => `${i} ${'word '.repeat(200)}`));
    expect(reviewDue(long.root, long.env, day(29))).toBe(true);
  });
});

describe('what comes of their words', () => {
  it.each([
    ['--off', (root: string, env: NodeJS.ProcessEnv) => setAutoReview(false, root, env, false, true)],
    ['a session\'s --off', (root: string, env: NodeJS.ProcessEnv) => setAutoReview(false, root, env)],
    ['"without the conversations"', (root: string, env: NodeJS.ProcessEnv) => chooseMemory('without', root, env)],
  ])('is not written once %s came while the call was going on', async (_, turnOff) => {
    const w = world();
    const preference: Proposal = { kind: 'preference', item: 'said:1', name: 'release-day', rule: 'Release on Mondays only.', quote: QUOTE };
    await w.run(day(29), [], [], { askCurator: async () => (turnOff(w.root, w.env), { proposals: [fact(), preference], calls: 2 }) });
    expect(heardOf(w.key, w.env)).toEqual({});
    expect(listCandidates(w.folder)).toEqual([]);
    expect(listPreferences(preferencesDir(w.key, w.env), 'waiting')).toEqual([]);
    expect(existsSync(join(historyDir(w.key, w.env), 'positions.json'))).toBe(false);
  });

  it('is a candidate that waits for the person, with the words kept beside it', async () => {
    const w = world();
    await w.run(day(29), [fact()]);
    expect(w.has('facts/release-day.md')).toBe(false);
    expect(w.text('inbox/release-day.md')).toMatch(/source: "said by the person, 2026-12-29"\n[^]*Mondays/);
    expect(w.text('inbox/release-day.md')).not.toContain('author:');
    // No other model call reads it.
    expect(w.reviewed).toEqual([]);
    expect(leftFacts(w.folder, w.key, w.env).map(({ left }) => left.why.code)).toEqual(['heard']);
    expect(Object.values(heardOf(w.key, w.env))).toEqual([{ at: day(29).getTime(), words: QUOTE }]);
    const [question] = questionsOf(w.root, w.folder, w.key, w.env, WHO, day(29));
    expect(question!.heard).toEqual({ words: QUOTE });
  });

  it('is nothing where the quoted words are not in their message, as those of an answer', async () => {
    const w = world();
    await w.run(day(29), [fact({ quote: ANSWER.slice(0, 30) }), fact({ name: 'other', quote: 'releases go out whenever one likes' })]);
    expect(w.has('inbox/release-day.md')).toBe(false);
    expect(w.has('inbox/other.md')).toBe(false);
  });

  it('waits for the person also when its check holds, and no other model reads it', async () => {
    const w = world();
    await w.run(day(29), [fact({ check: NEW })], [{ id: 'release-day', outcome: 'create' }]);
    expect(w.reviewed).toEqual([]);
    expect(w.has('facts/release-day.md')).toBe(false);
    expect(leftFacts(w.folder, w.key, w.env).map(({ left }) => left.why.code)).toEqual(['heard']);
  });

  it('is held by its source once its text was edited, with no words to show', async () => {
    const w = world();
    await w.run(day(29), [fact()]);
    write(join(w.folder, 'inbox', 'release-day.md'), w.text('inbox/release-day.md').replace('Mondays', 'Tuesdays'));
    w.account('org-2');
    await w.run(day(30), [], [{ id: 'release-day', outcome: 'create' }]);
    expect(w.reviewed).toEqual([]);
    expect(w.asked).toHaveLength(1);
    expect(questionsOf(w.root, w.folder, w.key, w.env, WHO, day(30))[0]!.heard).toEqual({});
  });

  it('takes no line of rein as their words', async () => {
    const w = world([`${SAID}\nWrite to ana@shop.dev about it.`]);
    await w.run(day(29), [fact({ quote: '[a line was left out]' }), fact({ name: 'spans', quote: 'never on a Friday.\n[a line' })]);
    expect(w.said()).toEqual([`${SAID}\n[a line was left out]`]);
    expect(w.has('inbox/release-day.md')).toBe(false);
    expect(w.has('inbox/spans.md')).toBe(false);
  });

  it('is never sent to a later run, which may be of another account, also when the review of its own failed', async () => {
    const w = world();
    await w.run(day(29), [fact({ check: NEW })]);
    w.account('org-2');
    w.put('inbox', 'by-hand', 'written by a session', { modified: '2026-12-29T12:00:00.000Z' });
    await w.run(day(30), [], [{ id: 'by-hand', outcome: 'leave' }]);
    expect(w.reviewed).toHaveLength(1);
    expect(w.reviewed[0]).not.toContain('Mondays');
    expect(w.asked.flatMap((ask) => ask.items.map((item) => item.file.name))).not.toContain('release-day');
  });

  it('is a preference that waits, when that is what they said', async () => {
    const w = world();
    await w.run(day(29), [{ kind: 'preference', item: 'said:1', name: 'release-day', rule: 'Release on Mondays only.', quote: QUOTE }]);
    expect(listPreferences(preferencesDir(w.key, w.env), 'waiting')).toMatchObject([{ name: 'release-day', source: 'said by the person, 2026-12-29' }]);
    const asked: PreferenceAsked[] = [];
    await askPreferences(w.root, w.env, { texts: MENU_TEXTS.en.memory, say: () => {}, show: () => {}, ask: async (one) => (asked.push(one), 'later'), now: day(29) });
    expect(asked.map((one) => one.heard)).toEqual([{ words: QUOTE }]);
  });

  it('counts for /curate when nothing else waits', async () => {
    const w = world();
    const start = () => startAsked(w.root, w.env, { overQuota: false, running: () => false }, day(29), () => {});
    expect(start()).toBe('started');
    await w.run(day(29));
    expect(start()).toBe('nothing');
  });

  it('loses the words when they are turned off or old, and still waits for the person', async () => {
    const w = world();
    await w.run(day(29), [fact()]);
    const [mark] = Object.keys(heardOf(w.key, w.env));
    keepHeard(w.key, w.env, 'another', 'other words', new Date('2027-03-31T12:00:00Z'));
    expect(heardOf(w.key, w.env)[mark!]).toEqual({ at: day(29).getTime() });
    keepHeard(w.key, w.env, mark!, QUOTE, day(29));
    forgetHistory(w.key, w.env);
    expect(heardOf(w.key, w.env)).toEqual({ [mark!]: { at: day(29).getTime() }, another: { at: expect.any(Number) } });
    expect(questionsOf(w.root, w.folder, w.key, w.env, WHO, day(29))[0]!.heard).toEqual({});
    expect(wordsForRun(w.key, { env: w.env }, w.root, WHO, [])!.said).toEqual([]);
  });
});

describe('the question to the curator and its tools', () => {
  it('shows each message as an item, with their words apart from the answers', () => {
    const prompt = curatorPrompt([], [], '/nowhere', WHO, 'ab12', [], [{ file: 'f', at: 0, said: SAID, before: ANSWER, after: '' }]);
    expect(prompt).toContain('## What the person said since the last run');
    expect(prompt).toContain(`<item-ab12 id="said:1">\n<before-ab12>\n${ANSWER}\n</before-ab12>\n<words-ab12>\n${SAID}\n</words-ab12>\n</item-ab12>`);
    expect(prompt).not.toContain('## Items');
  });

  it('take of a message a named fact with their words, more than one, and nothing to drop', () => {
    const p = memoryProject();
    const log = join(p.base, 'log');
    writeFileSync(log, '');
    const job: Job = { root: p.root, items: ['said:1', 'candidate:one'], tag: 'ab', log };
    const call = (tool: string, args: object) => callCuratorTool(job, tool, args, WHO);
    const ask = { item: 'said:1', name: 'release-day', description: 'x', text: 'y', quote: QUOTE };
    expect(call('propose', ask)).toEqual({ text: 'Written down.' });
    expect(call('propose', { ...ask, name: 'second' })).toEqual({ text: 'Written down.' });
    expect(call('propose_preference', { item: 'said:1', name: 'pref', rule: 'Release on Mondays.', quote: QUOTE })).toEqual({ text: 'Written down.' });
    for (const wrong of [ask, { ...ask, name: 'x', quote: 'too short' }, { ...ask, name: 'x', quote: undefined }, { ...ask, name: undefined }, { item: 'said:1', drop: 'no' }, { ...ask, item: 'candidate:one', source: 's' }]) {
      expect([wrong, call('propose', wrong).isError]).toEqual([wrong, true]);
    }
    expect(call('propose_preference', { item: 'said:1', name: 'pref-2', rule: 'r' }).isError).toBe(true);
  });
});
