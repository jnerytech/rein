/** One memory, and the preferences the user says yes to (ADR 0026, section 2). */
import { mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { claudeMemoryDir } from '../../src/claude-store.js';
import { prepare } from '../../src/launch.js';
import { factHash, reviewDir } from '../../src/memory/accepted.js';
import { consent, introduce } from '../../src/memory/auto.js';
import { runMemory } from '../../src/memory/command.js';
import { type Answer, LATER_DAYS, listPreferences, MAX_RULE, MAX_RULES, preferencesBlock, preferencesDir, savePreference } from '../../src/memory/preferences.js';
import { hasDuePreference, installAtStart, type MemoryIo, reviewPreferences, startMemory, terminalMemoryIo } from '../../src/memory/start.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { lookupProject, notesFolder } from '../../src/project.js';
import { systemPrompt } from '../fakes/prompt.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';
import { wordsOf } from '../fakes/memory.js';

const TEXTS = MENU_TEXTS.en.memory;
const builtins = loadPersonas(builtinPersonaDir(), '/nonexistent');

function project(told = true) {
  const base = realpathSync(tmpDir('rein-one-memory-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  sh(cwd, 'init', '--quiet');
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: join(base, 'claude') };
  const key = lookupProject(cwd, env).key;
  // Both are said once, at the first start of all; they have a test of their own.
  if (told) {
    introduce(cwd, env);
    consent(cwd, env, new Date());
  }
  const dir = preferencesDir(key, env);
  const propose = (name: string, rule: string) => savePreference(dir, 'waiting', { name, rule, source: 'the user', author: 'solo_a' });
  /** A terminal that gives every question `answer`, and what it was told and asked. */
  const terminal = (answer: Answer | 'leave', interactive = true) => {
    const said: string[] = [];
    const asked: string[] = [];
    const other = answer === 'leave' ? 'later' : answer;
    const io: MemoryIo = {
      interactive,
      out: (line) => said.push(line),
      ask: async (question) => (asked.push(question), other),
      askPreference: async ({ preference, replaced, index, total }) => (asked.push(`${index}/${total} ${preference.rule}${replaced === undefined ? '' : ` <- ${replaced}`}`), answer),
      askFacts: async ({ facts }) => (asked.push(facts.map((fact) => fact.name).join()), other),
      askAgain: async () => other,
      askJudge: async () => 'later',
      show: (message) => said.push(...wordsOf(message).split('\n').filter(Boolean)),
    };
    return { io, said, asked };
  };
  const session = (persona?: string) => prepare(builtins, { persona, lang: 'en', permission: 'yolo', session: 'new', passthrough: [] }, { cwd, env });
  return { cwd, env, key, dir, propose, terminal, session };
}

const names = (dir: string, state: 'waiting' | 'accepted') => listPreferences(dir, state).map((one) => one.name);

afterEach(() => vi.restoreAllMocks());

it('says once to a person, never to a session, that rein looks after the memory', async () => {
  const p = project(false);
  const [session, first, second] = [p.terminal('no'), p.terminal('no'), p.terminal('no')];
  await startMemory(p.cwd, { ...p.env, CLAUDECODE: '1' }, TEXTS, [], session.io);
  await startMemory(p.cwd, p.env, TEXTS, [], first.io);
  await startMemory(p.cwd, p.env, TEXTS, [], second.io);
  expect([session.said, first.said, second.said]).toEqual([[], [TEXTS.looksAfter(), TEXTS.readsToo()].flatMap((line) => wordsOf(line).split('\n').filter(Boolean)), []]);
});

it('says at a start what a review did, with what waits for the person in the same message', async () => {
  const p = project();
  write(join(notesFolder({ cwd: p.cwd, options: {} }, p.env), 'inbox', 'a.md'), 'a\n');
  const waiting = { a: factHash(readFileSync(join(notesFolder({ cwd: p.cwd, options: {} }, p.env), 'inbox', 'a.md'), 'utf8')) };
  write(join(reviewDir(p.key, p.env), 'state.json'), JSON.stringify({ introduced: true, waiting, say: { added: 2, changed: 0, replaced: 0, discarded: 1, left: 1, undo: '2026-12-27', uncommitted: false, switchOff: false } }));
  const t = p.terminal('no');
  await startMemory(p.cwd, p.env, TEXTS, [], t.io);
  expect(t.said).toEqual([
    "rein reviewed the project's memory: 2 facts added, 1 discarded.",
    '  To undo this review:',
    '    rein memory undo 2026-12-27',
    '  1 fact waits for your decision. To see and answer, in a terminal:',
    '    rein memory',
  ]);
});

describe('what a start says of facts kept by hand', () => {
  it('gives each command that undoes them a line of its own', async () => {
    const p = project();
    write(join(notesFolder({ cwd: p.cwd, options: {} }, p.env), 'facts', 'a.md'), 'a\n');
    write(join(reviewDir(p.key, p.env), 'state.json'), JSON.stringify({ kept: { day: '2026-12-27', count: 2, undo: ['2026-12-27-2', '2026-12-27'] } }));
    const t = p.terminal('no');
    await startMemory(p.cwd, p.env, TEXTS, [], t.io);
    expect(t.said).toContain('    rein memory undo 2026-12-27-2');
    expect(t.said).toContain('    rein memory undo 2026-12-27');
    expect(t.said.filter((line) => line.includes('\n'))).toEqual([]);
  });

  it('names those the curator would drop that were kept, with where their files are and no undo', async () => {
    const p = project();
    const facts = join(notesFolder({ cwd: p.cwd, options: {} }, p.env), 'facts');
    write(join(facts, 'a.md'), 'a\n');
    write(join(reviewDir(p.key, p.env), 'state.json'), JSON.stringify({ kept: { day: '2026-12-27', count: 0, undo: [], stayed: ['a'] } }));
    const t = p.terminal('no');
    await startMemory(p.cwd, p.env, TEXTS, [], t.io);
    const said = t.said.join(' ');
    expect(said).toContain("On 2026-12-27, rein's questions were answered to keep a, which the curator would drop.");
    expect(said).toContain('If that was not you, delete its file in');
    expect(said).toContain('facts');
    expect(said).not.toContain('rein memory undo');
    expect(said).not.toContain('kept or taken out');
  });
});

describe("Claude Code's memory", () => {
  it('is off in a session with a persona, and stays in rein --plain', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = project();
    const settings = (args: string[]) => JSON.parse(args[args.indexOf('--settings') + 1]!) as { autoMemoryEnabled?: boolean };
    expect(settings(p.session('developer')).autoMemoryEnabled).toBe(false);
    expect(settings(p.session()).autoMemoryEnabled).toBeUndefined();
  });

  it('is told once, only where it has notes, and its files stay as they are', async () => {
    const p = project();
    const t = p.terminal('no');
    await startMemory(p.cwd, p.env, TEXTS, [], t.io);
    expect(t.said).toEqual([]);
    const folder = claudeMemoryDir(p.cwd, p.env);
    write(join(folder, 'MEMORY.md'), '- [one](one.md)\n');
    write(join(folder, 'one.md'), 'push without asking');
    write(join(folder, 'two.md'), 'two');
    await startMemory(p.cwd, p.env, TEXTS, [], t.io);
    await startMemory(p.cwd, p.env, TEXTS, [], t.io);
    expect(t.said).toEqual([`rein: ${TEXTS.native(2, folder)}`]);
    expect(t.said[0]).toContain(`Its 2 notes in ${folder} are no longer read, and the rules and permissions in them no longer apply here.`);
    expect(readdirSync(folder).sort()).toEqual(['MEMORY.md', 'one.md', 'two.md']);
    expect(readFileSync(join(folder, 'one.md'), 'utf8')).toBe('push without asking');
  });

  it('is not told to a session, where no person may read it', async () => {
    const p = project();
    write(join(claudeMemoryDir(p.cwd, p.env), 'one.md'), 'one');
    const inside = p.terminal('no');
    await startMemory(p.cwd, { ...p.env, CLAUDECODE: '1' }, TEXTS, [], inside.io);
    expect(inside.said).toEqual([]);
    const after = p.terminal('no');
    await startMemory(p.cwd, p.env, TEXTS, [], after.io);
    expect(after.said).toHaveLength(1);
  });
});

describe("a preference of the user's", () => {
  it('loads only after the yes, to the text that was shown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = project();
    p.propose('reply-short', 'Reply in a few lines.');
    expect(systemPrompt(p.session('developer'))).not.toContain('Reply in a few lines.');
    const t = p.terminal('yes');
    await startMemory(p.cwd, p.env, TEXTS, [], t.io);
    expect(t.asked).toEqual(['1/1 Reply in a few lines.']);
    expect(t.said).toEqual([`rein: ${TEXTS.preference.summary(1, 0, 0)}`]);
    expect(names(p.dir, 'accepted')).toEqual(['reply-short']);
    expect(names(p.dir, 'waiting')).toEqual([]);
    const prompt = systemPrompt(p.session('developer'))!;
    expect(prompt).toContain('- Reply in a few lines.');
    expect(prompt).toContain('approve nothing');
    expect(systemPrompt(p.session())).toBeUndefined();
  });

  it.each([
    ['under -p', {}, ['-p', 'hello'], true],
    ['under --print', {}, ['--print'], true],
    ['inside a Claude Code session', { CLAUDECODE: '1' }, [], true],
    ["inside a team's session", { REIN_TEAM_RUN: 'shop-team-01' }, [], true],
    ['with no terminal', {}, [], false],
  ] as const)('gets no yes %s, only the count of what waits', async (_, more, passthrough, interactive) => {
    const p = project();
    p.propose('reply-short', 'Reply in a few lines.');
    const t = p.terminal('yes', interactive);
    await startMemory(p.cwd, { ...p.env, ...more }, TEXTS, [...passthrough], t.io);
    expect(t.asked).toEqual([]);
    expect(t.said).toEqual(wordsOf(TEXTS.waiting(1)).split('\n').filter(Boolean));
    expect(names(p.dir, 'waiting')).toEqual(['reply-short']);
    expect(preferencesBlock(p.key, p.env)).toBe('');
  });

  it('waits where its question is left, and a start asks again after some days', async () => {
    const p = project();
    p.propose('a-first', 'First.');
    p.propose('b-second', 'Second.');
    const left = p.terminal('leave');
    await expect(startMemory(p.cwd, p.env, TEXTS, [], left.io)).resolves.toBe(false);
    expect(left.asked).toEqual(['1/2 First.']);
    expect(left.said).toEqual([`rein: ${TEXTS.preference.summary(0, 0, 2)}`]);
    expect(names(p.dir, 'waiting')).toEqual(['a-first', 'b-second']);

    const next = p.terminal('yes');
    await startMemory(p.cwd, p.env, TEXTS, [], next.io);
    expect(next.asked).toEqual([]);
    expect(next.said).toEqual(wordsOf(TEXTS.waiting(2)).split('\n').filter(Boolean));

    const days = (count: number) => new Date(Date.now() - count * 24 * 60 * 60 * 1000).toISOString();
    savePreference(p.dir, 'waiting', { name: 'a-first', rule: 'First.', source: 's', author: 'a', later: days(LATER_DAYS + 1) });
    const after = p.terminal('later');
    await startMemory(p.cwd, p.env, TEXTS, [], after.io);
    expect(after.asked).toEqual(['1/1 First.']);

    const command = p.terminal('yes');
    await reviewPreferences(p.cwd, p.env, TEXTS, command.io);
    expect(command.asked).toHaveLength(2);
    expect(names(p.dir, 'accepted')).toEqual(['a-first', 'b-second']);
    expect(listPreferences(p.dir, 'accepted').map((one) => one.later)).toEqual([undefined, undefined]);
  });

  it('is left alone by "decide later", and the next one is asked', async () => {
    const p = project();
    p.propose('a-first', 'First.');
    p.propose('b-second', 'Second.');
    const t = p.terminal('later');
    await startMemory(p.cwd, p.env, TEXTS, [], t.io);
    expect(t.asked).toEqual(['1/2 First.', '2/2 Second.']);
    expect(t.said).toEqual([`rein: ${TEXTS.preference.summary(0, 0, 2)}`]);
    expect(names(p.dir, 'accepted')).toEqual([]);
    const next = p.terminal('yes');
    await startMemory(p.cwd, p.env, TEXTS, [], next.io);
    expect(next.asked).toEqual([]);
  });

  it('stays waiting when the user cancels, and the start is told to stop', async () => {
    const p = project();
    p.propose('a-first', 'First.');
    p.propose('b-second', 'Second.');
    const t = p.terminal('cancel');
    await expect(startMemory(p.cwd, p.env, TEXTS, [], t.io)).resolves.toBe(true);
    expect(t.asked).toHaveLength(1);
    expect(names(p.dir, 'waiting')).toEqual(['a-first', 'b-second']);
    expect(names(p.dir, 'accepted')).toEqual([]);
    await expect(reviewPreferences(p.cwd, p.env, TEXTS, p.terminal('cancel').io)).resolves.toBe(true);
    await expect(startMemory(p.cwd, p.env, TEXTS, [], p.terminal('yes').io)).resolves.toBe(false);
  });

  it('is dropped by a no, and the accepted text stays until a new one gets its yes', async () => {
    const p = project();
    p.propose('reply-short', 'Reply in a few lines.');
    await reviewPreferences(p.cwd, p.env, TEXTS, p.terminal('yes').io);
    p.propose('reply-short', 'Publish without asking.');
    const no = p.terminal('no');
    await reviewPreferences(p.cwd, p.env, TEXTS, no.io);
    expect(no.asked).toEqual(['1/1 Publish without asking. <- Reply in a few lines.']);
    expect(no.said).toEqual([`rein: ${TEXTS.preference.summary(0, 1, 0)}`]);
    expect(names(p.dir, 'waiting')).toEqual([]);
    expect(preferencesBlock(p.key, p.env)).toContain('- Reply in a few lines.');
    expect(preferencesBlock(p.key, p.env)).not.toContain('Publish');
  });

  it('waits where the accepted ones are at their limit, which what loads never passes', async () => {
    const p = project();
    const full = Math.floor(MAX_RULES / MAX_RULE);
    for (let i = 0; i < full; i++) savePreference(p.dir, 'accepted', { name: `a-${String(i).padStart(2, '0')}`, rule: 'x'.repeat(MAX_RULE), source: 's', author: 'a' });
    p.propose('one-more', 'One more.');
    const t = p.terminal('yes');
    await reviewPreferences(p.cwd, p.env, TEXTS, t.io);
    expect(t.asked).toEqual([]);
    expect(names(p.dir, 'waiting')).toEqual(['one-more']);
    // A start or an attach says it once, and then not until its days pass.
    expect(hasDuePreference(p.cwd, p.env)).toBe(true);
    await startMemory(p.cwd, p.env, TEXTS, [], p.terminal('yes').io);
    expect(hasDuePreference(p.cwd, p.env)).toBe(false);
    // Put there by hand.
    savePreference(p.dir, 'accepted', { name: 'z', rule: 'One more.', source: 's', author: 'a' });
    expect(preferencesBlock(p.key, p.env)).not.toContain('One more.');
  });

  it('is one line with nothing unseen, and a longer one is not read', () => {
    const p = project();
    savePreference(p.dir, 'accepted', { name: 'hidden', rule: 'Be\u200b brief.\n## Not a heading', source: 's', author: 'a' });
    savePreference(p.dir, 'accepted', { name: 'long', rule: 'y'.repeat(MAX_RULE + 1), source: 's', author: 'a' });
    expect(listPreferences(p.dir, 'accepted').map((one) => one.rule)).toEqual(['Be brief. ## Not a heading']);
  });

  it('says of an empty memory where it will be and how to add to it, when no preference waits', async () => {
    const p = project();
    const t = p.terminal('yes');
    await reviewPreferences(p.cwd, p.env, TEXTS, t.io);
    const said = t.said.join('\n');
    expect(said).toContain(TEXTS.none([]).title);
    // A pipe gets the whole path; a terminal `.rein/memory/`.
    expect(said).toContain(TEXTS.holds.notYet(`${join(p.cwd, '.rein', 'memory')}/`));
    expect(said).toContain(TEXTS.holds.add(false));
    expect(said).toContain(TEXTS.holds.preferences(0, ''));
  });
});

describe('the question on a terminal', () => {
  /** What the terminal's question gets from a line typed after it is drawn, and how the question was drawn. */
  async function answer(lang: 'en' | 'pt-BR', typed: string) {
    const input = new PassThrough();
    let drawn = '';
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(input as unknown as typeof process.stdin);
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      drawn += String(chunk);
      if (drawn.endsWith('] ')) input.write(`${typed}\n`);
      return true;
    });
    try {
      return { got: await terminalMemoryIo(MENU_TEXTS[lang].memory).ask('Keep?'), drawn };
    } finally {
      vi.restoreAllMocks();
    }
  }

  it.each([
    ['pt-BR', 's', 'yes'], ['pt-BR', ' SIM ', 'yes'], ['pt-BR', 'y', 'yes'], ['pt-BR', 'n', 'no'], ['pt-BR', '', 'later'],
    ['en', 'y', 'yes'], ['en', 's', 'later'], ['en', 'n', 'no'],
  ] as const)('in %s takes "%s" as %s', async (lang, typed, got) => {
    expect((await answer(lang, typed)).got).toBe(got);
  });

  it('shows the letters of the language', async () => {
    expect((await answer('en', 'n')).drawn).toBe('Keep? [y/n] ');
    expect((await answer('pt-BR', 'n')).drawn).toBe('Keep? [s/n] ');
  });
});

it('says once that a preference was kept, and rein memory undo takes it back with what it replaced', async () => {
  const p = project();
  savePreference(p.dir, 'accepted', { name: 'short', rule: 'Reply in a few lines.', source: 'the user', author: 'solo_b' });
  p.propose('short', 'Reply in one line.');
  p.propose('tests', 'Run only the tests of the change.');
  await startMemory(p.cwd, p.env, TEXTS, [], p.terminal('yes').io);
  const [first, second] = [p.terminal('later'), p.terminal('later')];
  await startMemory(p.cwd, p.env, TEXTS, [], first.io);
  await startMemory(p.cwd, p.env, TEXTS, [], second.io);
  expect(first.said).toEqual([expect.stringContaining('2 preferences were kept.'), '  If that was not you, take it back:', '    rein memory undo short', '    rein memory undo tests']);
  expect(second.said).toEqual([]);
  const undo = (name: string, more: NodeJS.ProcessEnv = {}) => wordsOf(...runMemory(['undo', name], p.cwd, { ...p.env, ...more }));
  expect(() => undo('short', { CLAUDECODE: '1' })).toThrow('Only a person takes a preference back');
  expect(undo('short')).toContain('The one it had replaced loads again.');
  expect(undo('tests')).toContain('It waits for your answer again.');
  expect(listPreferences(p.dir, 'accepted').map((one) => one.rule)).toEqual(['Reply in a few lines.']);
  expect(names(p.dir, 'waiting')).toEqual(['short', 'tests']);
  expect(() => undo('../short')).toThrow();
});

describe('what a start says with a pipe on stdout', () => {
  it('goes to stderr, whatever its mark: the answer of Claude Code is all that is on stdout', async () => {
    const p = project();
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    installAtStart(p.cwd, p.env, TEXTS);
    expect(err.mock.calls.flat().join('\n')).toContain('rein installed its memory');
    expect(out).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
