/** The user's yes to the facts that wait (ADR 0026, sections 5 and 6): one question, and no file of a fact is touched. */
import { existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { factsOf } from '../../src/memory/accepted.js';
import { askFacts, type FactsAnswer, type FactsAsked } from '../../src/memory/fact-question.js';
import type { Answer } from '../../src/memory/preferences.js';
import { type MemoryIo, reviewPreferences } from '../../src/memory/start.js';
import { memoryProject, wordsOf } from '../fakes/memory.js';
import { sh } from '../fakes/repo.js';

const TEXTS = MENU_TEXTS.en.memory;
const NOW = new Date('2026-12-25T12:00:00Z');
const days = (n: number): Date => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000);

/** What a question lists, one line for each fact, and the folder. */
const listed = ({ facts, folder }: FactsAsked): string =>
  `${folder}\n${facts.map((fact) => `  ${fact.name}${fact.changed ? ' (changed)' : ''}: ${fact.summary} [${fact.from}]`).join('\n')}\n`;

function project() {
  const p = memoryProject();
  const said: string[] = [];
  const asked: string[] = [];
  const run = (answer?: FactsAnswer | (() => FactsAnswer), more: { now?: Date; all?: boolean } = {}) => {
    said.length = asked.length = 0;
    return askFacts(p.root, p.env, {
      texts: TEXTS,
      say: (line) => said.push(line),
      show: (message) => said.push(wordsOf(message)),
      ask: answer === undefined ? undefined : async (facts) => (asked.push(listed(facts)), typeof answer === 'function' ? answer() : answer),
      now: NOW,
      ...more,
    });
  };
  const accepted = () => factsOf(p.folder, p.key, p.env).accepted.map((fact) => fact.name);
  return { ...p, said, asked, run, accepted };
}

describe('the question about the facts that wait', () => {
  it('lists them with what they say and who committed them, and loads them after one yes', async () => {
    const p = project();
    rmSync(join(p.root, '.rein', '.gitignore'));
    rmSync(join(p.folder, '.gitignore'));
    p.put('facts', 'build', 'npm run build', { author: 'somebody' });
    sh(p.root, 'add', '.rein/memory/facts/build.md');
    sh(p.root, 'commit', '-q', '--author=Ana Lima <ana@example.com>', '-m', 'fact');
    p.put('facts', 'tests', 'npm test', { author: 'solo_dev' });
    const before = p.text('facts/tests.md');
    expect(await p.run('yes')).toBe(false);
    expect(p.asked).toHaveLength(1);
    expect(p.asked[0]).toMatch(/\n  build: about build \(.*\) \[In git, by "Ana Lima"\]\n/);
    expect(p.asked[0]).toMatch(/\n  tests: about tests \(.*\) \[Not in git: its file says by "solo_dev"\]\n/);
    expect(p.accepted()).toEqual(['build', 'tests']);
    expect(p.text('facts/tests.md')).toBe(before);
    expect(p.text('INDEX.md')).toContain('[build](facts/build.md)');
    await p.run('yes');
    expect([p.asked, p.said]).toEqual([[], []]);
  });

  it('tells a committed fact from one changed since, and runs no filter the repository configured', async () => {
    const p = project();
    rmSync(join(p.root, '.rein', '.gitignore'));
    rmSync(join(p.folder, '.gitignore'));
    p.put('facts', 'build', 'npm run build');
    p.put('facts', 'tests', 'npm test');
    p.put('facts', 'lines', 'one\ntwo');
    sh(p.root, 'add', '.rein/memory/facts');
    sh(p.root, 'commit', '-q', '--author=Ana Lima <ana@example.com>', '-m', 'facts');
    const ran = join(p.root, 'filter-ran');
    sh(p.root, 'config', 'filter.mark.clean', `touch '${ran.replaceAll('\\', '/')}'; cat`);
    writeFileSync(join(p.root, '.gitattributes'), '*.md filter=mark\n');
    // Only touched, so that telling whether it changed takes reading it.
    utimesSync(join(p.folder, 'facts', 'build.md'), new Date(0), new Date(0));
    // As a checkout with other line ends has it.
    const lines = join(p.folder, 'facts', 'lines.md');
    writeFileSync(lines, readFileSync(lines, 'utf8').replaceAll('\n', '\r\n'));
    p.put('facts', 'tests', 'npm test -- --changed');
    await p.run('later');
    expect(existsSync(ran)).toBe(false);
    expect(p.asked[0]).toMatch(/\n  build: .*\[In git, by "Ana Lima"\]\n/);
    expect(p.asked[0]).toMatch(/\n  lines: .*\[In git, by "Ana Lima"\]\n/);
    expect(p.asked[0]).toMatch(/\n  tests: .*\[In git by "Ana Lima", and changed on this machine since\]\n/);
  });

  it('on a no loads nothing, leaves the files as they are, and asks again only of one that changed or when asked to', async () => {
    const p = project();
    p.put('facts', 'build', 'x');
    const before = p.text('facts/build.md');
    await p.run('no');
    expect(p.accepted()).toEqual([]);
    expect(p.text('facts/build.md')).toBe(before);
    await p.run('yes', { now: days(100) });
    expect([p.asked, p.said]).toEqual([[], []]);
    await p.run('later', { all: true });
    expect(p.asked).toHaveLength(1);
    p.put('facts', 'build', 'another text');
    await p.run('yes', { now: days(100) });
    expect(p.accepted()).toEqual(['build']);
  });

  it('left for later waits 14 days, and a Ctrl+C cancels the start', async () => {
    const p = project();
    p.put('facts', 'build', 'x');
    expect(await p.run('later')).toBe(false);
    expect(p.said).toEqual([TEXTS.facts.later]);
    await p.run('yes', { now: days(13) });
    expect(p.asked).toEqual([]);
    expect(p.said).toEqual([wordsOf(TEXTS.facts.waiting(1))]);
    expect(await p.run('cancel', { now: days(15) })).toBe(true);
    expect(p.accepted()).toEqual([]);
  });

  it('after "only tell me" loads what changes and names it, with or without somebody to ask', async () => {
    const p = project();
    p.put('facts', 'build', 'x');
    await p.run('tell');
    expect(p.accepted()).toEqual(['build']);
    p.put('facts', 'build', 'changed');
    p.put('facts', 'new', 'y');
    await p.run(undefined);
    expect(p.accepted()).toEqual(['build', 'new']);
    expect(p.said).toEqual([TEXTS.facts.loaded('build, new')]);
  });

  it('after "only tell me" still keeps out what was said no to, until its text changes', async () => {
    const p = project();
    p.put('facts', 'build', 'refused');
    await p.run('no');
    p.put('facts', 'tests', 'x');
    await p.run('tell');
    await p.run(undefined);
    expect(p.accepted()).toEqual(['tests']);
    expect([p.asked, p.said]).toEqual([[], []]);
    await p.run('later', { all: true });
    expect(p.asked[0]).toContain('  build: about build (');
    expect(p.said).toEqual([TEXTS.facts.declined]);
    await p.run('yes', { now: days(100) });
    expect([p.asked, p.accepted()]).toEqual([[], ['tests']]);
    p.put('facts', 'build', 'another text');
    await p.run(undefined);
    expect(p.accepted()).toEqual(['build', 'tests']);
  });

  it('after "only tell me" leaves what was left for later waiting', async () => {
    const p = project();
    p.put('facts', 'build', 'x');
    await p.run('later');
    p.put('facts', 'tests', 'y');
    await p.run('tell');
    await p.run(undefined);
    expect(p.accepted()).toEqual(['tests']);
    expect(p.said).toEqual([wordsOf(TEXTS.facts.waiting(1))]);
    await p.run('yes', { now: days(15) });
    expect(p.accepted()).toEqual(['build', 'tests']);
  });

  it('forgets a no that a later yes took back', async () => {
    const p = project();
    p.put('facts', 'build', 'first');
    await p.run('no');
    await p.run('tell', { all: true });
    p.put('facts', 'build', 'second');
    await p.run(undefined);
    p.put('facts', 'build', 'first');
    await p.run(undefined);
    expect(p.accepted()).toEqual(['build']);
  });

  it('goes back to asking when the user says so in `rein memory`, and only in their terminal', async () => {
    const p = project();
    p.put('facts', 'build', 'x');
    await p.run('tell');
    const memory = async (answer: Answer, interactive = true) => {
      const asked: string[] = [];
      const io: MemoryIo = {
        interactive,
        out: () => {},
        ask: async () => answer,
        askPreference: async () => answer,
        askFacts: async (facts) => (asked.push(listed(facts)), answer),
        askAgain: async () => (asked.push('ask again?'), answer),
        askJudge: async () => 'later',
        show: async () => {},
      };
      await reviewPreferences(p.root, p.env, TEXTS, io);
      return asked;
    };
    expect(await memory('no')).toEqual(['ask again?']);
    expect(await memory('yes', false)).toEqual([]);
    p.put('facts', 'build', 'changed');
    await p.run(undefined);
    expect(p.accepted()).toEqual(['build']);
    p.put('facts', 'build', 'changed again');
    // The one that waits is asked about in the same run, and no longer loads by itself.
    const asked = await memory('yes');
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain('  build (changed): ');
    p.put('facts', 'new', 'y');
    await p.run(undefined);
    expect(p.accepted()).toEqual(['build']);
    expect(await memory('no')).not.toContain('ask again?');
  });

  it('accepts nothing by itself from inside a session, which could have changed the files', async () => {
    const p = project();
    p.put('facts', 'build', 'x');
    await p.run('tell');
    p.put('facts', 'build', 'written by a shell');
    p.env.CLAUDECODE = '1';
    await p.run(undefined);
    expect(p.accepted()).toEqual([]);
    expect(p.said).toEqual([wordsOf(TEXTS.facts.waiting(1))]);
  });

  it('with nobody to ask says one line and accepts nothing', async () => {
    const p = project();
    p.put('facts', 'build', 'x');
    await p.run(undefined);
    expect(p.said).toEqual([wordsOf(TEXTS.facts.waiting(1))]);
    expect(p.accepted()).toEqual([]);
  });

  it('asks of no fact with a key, and of a changed one says so', async () => {
    const p = project();
    p.put('facts', 'leak', `sk-ant-${'a'.repeat(30)}`);
    await p.run('yes');
    expect([p.asked, p.said]).toEqual([[], []]);
    p.put('facts', 'build', 'x');
    await p.run('yes');
    p.put('facts', 'build', 'y');
    await p.run('later');
    expect(p.asked[0]).toContain('  build (changed): about build (');
  });

  it('accepts what it showed, not what the file holds by the time of the answer', async () => {
    const p = project();
    p.put('facts', 'build', 'shown');
    await p.run(() => (p.put('facts', 'build', 'swapped in'), 'yes'));
    expect(p.accepted()).toEqual([]);
  });

  it('prints what a file says as one line of plain text', async () => {
    const p = project();
    p.put('facts', 'build', 'x', { description: 'ok\u001b[2J', author: 'a\u0007b' });
    await p.run('later');
    expect(p.asked[0]).not.toMatch(/[\u0007\u001b]/);
  });
});
