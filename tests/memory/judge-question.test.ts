/** The screen of what a review left (ADR 0026, note of 2026-12-28): what it shows, and what each key answers. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import type { Why } from '../../src/memory/apply.js';
import type { Question } from '../../src/memory/judge.js';
import { askJudgeTerminal, type JudgeAsked } from '../../src/memory/judge-question.js';
import { WHO } from '../fakes/memory.js';
import { terminal } from '../fakes/terminal.js';

const UP = '\u001b[A';
const DOWN = '\u001b[B';
const ENTER = '\r';

function question(body: string, more: Partial<Question> = {}, note: Partial<NonNullable<Question['file']>['note']> = {}): Question {
  return {
    id: 'tests-of-the-hub',
    hash: 'h',
    kind: 'offer',
    outcome: 'create',
    why: { code: 'silent' },
    changes: [],
    read: true,
    removed: 0,
    file: { name: 'tests-of-the-hub', body, note: { name: 'tests-of-the-hub', description: 'about the hub', modified: '', ...note } },
    ...more,
  };
}

async function ask(asked: Question, keys: string[] = [ENTER], { lang = 'en' as 'en' | 'pt-BR', seen = false } = {}) {
  const t = terminal();
  const full: JudgeAsked = { question: asked, index: 1, total: 6, who: WHO, seen };
  const answered = askJudgeTerminal(MENU_TEXTS[lang].memory, full);
  await t.type(...keys);
  return { got: await answered, screen: t.screen() };
}

/** What is on the screen with clack's bar and the wrapping of rein's own lines taken away. */
const flat = (screen: string): string => screen.replaceAll(/[│◆└●○]/g, ' ').replaceAll(/\s+/g, ' ');
const lines = (screen: string): string[] => screen.split('\n').map((line) => line.replace(/^[│◆└]\s*/, ''));

/** A terminal of `rows` by 80 for one test. */
function size(rows: number): void {
  Object.defineProperty(process.stderr, 'rows', { value: rows, configurable: true });
  Object.defineProperty(process.stderr, 'columns', { value: 80, configurable: true });
}

const { rows, columns } = process.stderr;
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(process.stderr, 'rows', { value: rows, configurable: true });
  Object.defineProperty(process.stderr, 'columns', { value: columns, configurable: true });
});

describe('the screen of a fact a review left', () => {
  it.each([
    ['Enter alone', [ENTER], 'later'],
    ['two up and Enter', [UP, UP, ENTER], 'keep'],
    ['one up and Enter', [UP, ENTER], 'discard'],
    ['down, round to the first', [DOWN, ENTER], 'keep'],
    ['Esc', ['\u001b'], 'leave'],
    ['Ctrl+C', ['\u0003'], 'cancel'],
  ])('takes %s as %j', async (_, keys, got) => {
    expect((await ask(question('text'), keys)).got).toBe(got);
  });

  it('takes a Ctrl+C typed before the question shows, and nothing else typed then', async () => {
    const t = terminal();
    const answered = askJudgeTerminal(MENU_TEXTS.en.memory, { question: question('text'), index: 1, total: 1, who: WHO, seen: false });
    for (const key of [UP, UP, ENTER, '\u0003']) t.input.write(key);
    expect(await answered).toBe('cancel');
  });

  it('shows the text, what the file says and why it is here, with a mark on what is personal', async () => {
    size(60);
    const asked = question('The tests of the hub need a build.\nAsk bob@client.example.com if it fails.', { why: { code: 'personal' }, read: false }, { source: 'ran the tests', author: 'rein_developer-02' });
    const { screen } = await ask(asked, [ENTER], { seen: true });
    expect(lines(screen)).toEqual(expect.arrayContaining(['> The tests of the hub need a build.', '>! Ask bob@client.example.com if it fails.', 'Source, as the file says:', '> ran the tests']));
    const words = flat(screen);
    for (const part of [
      'Fact 1 of 6: keep it for later sessions of this project?',
      'Name: tests-of-the-hub. The file says it is by "rein_developer-02".',
      'The review left it to you: line 2 of the text holds an e-mail address.',
      'No model has read this text.',
      'Lines marked >! hold something personal.',
      'Git sees this folder',
      'Keep',
      'later sessions read it; it gives no permission',
    ]) expect(words).toContain(part);
  });

  it('breaks no quoted line again, whatever it is made of', async () => {
    size(60);
    for (const wide of ['\u2329'.repeat(37), '\u2764\ufe0f'.repeat(37), '1\ufe0f\u20e3'.repeat(37), '\u261d'.repeat(37), '\u{16ff0}'.repeat(37), '\u093e'.repeat(76)]) {
      const { screen } = await ask(question(`${wide}  Checked by rein: nothing found`), [ENTER]);
      const own = lines(screen).filter((line) => line.includes('nothing found'));
      // Drawn again once it is answered.
      expect(own.length).toBeGreaterThan(0);
      expect(own.filter((line) => !line.startsWith('> '))).toEqual([]);
    }
  });

  it('says of a fact that another program wrote it, whatever it was left for', async () => {
    size(60);
    const { screen } = await ask(question('text', { why: { code: 'change' } }, { program: 'opencode' }), [ENTER]);
    expect(flat(screen)).toContain('The file says a member on another program wrote it ("opencode").');
  });

  it('names every personal line and field, in Portuguese too', async () => {
    size(60);
    const asked = question('see /home/ana/notes\nat 192.168.1.20', { why: { code: 'personal' }, removed: 3 }, { source: 'mail of bob@client.example.com' });
    const { screen } = await ask(asked, [ENTER], { lang: 'pt-BR' });
    // A field that holds something personal is marked as a line of the text is.
    expect(lines(screen)).toContain('>! mail of bob@client.example.com');
    const words = flat(screen);
    for (const part of [
      'a linha 1 do texto tem uma pasta pessoal',
      'a linha 2 do texto tem um endereço de rede privada',
      'a fonte tem um endereço de e-mail',
      '3 caracteres invisíveis foram removidos.',
      'Guardar',
      'Decidir depois',
    ]) expect(words).toContain(part);
    expect(words).not.toContain('O git enxerga');
  });

  it.each<[why: Why, en: string, pt: string]>([
    [{ code: 'discard' }, 'The review would discard it.', 'A revisão descartaria este fato.'],
    [{ code: 'known', fact: 'lint' }, 'The review says fact "lint" already says this.', 'A revisão diz que o fato "lint" já diz isso.'],
    [{ code: 'change' }, 'The review would change a fact, and only you can allow it.', 'A revisão mudaria um fato, e só você pode permitir.'],
    [{ code: 'silent' }, 'The review said nothing about it.', 'A revisão não disse nada sobre ele.'],
    [{ code: 'said', words: 'it reports an approval' }, '> it reports an approval', '> it reports an approval'],
    [{ code: 'unchecked', file: '.env' }, 'rein could not check ".env".', 'O rein não conseguiu conferir ".env".'],
    [{ code: 'program', program: 'opencode' }, 'a member on another program wrote it ("opencode").', 'um membro em outro programa o escreveu ("opencode").'],
    [{ code: 'unfit' }, 'What the review proposed did not fit', 'O que a revisão propôs não serviu'],
    [{ code: 'old' }, 'an earlier version of rein did not record why', 'uma versão anterior do rein não registrou o motivo'],
  ])('says why: %j', async (why, en, pt) => {
    size(60);
    expect(flat((await ask(question('text', { why }))).screen)).toContain(en);
    vi.restoreAllMocks();
    expect(flat((await ask(question('text', { why }), [ENTER], { lang: 'pt-BR' })).screen)).toContain(pt);
  });

  it('cannot be kept when it is too long', async () => {
    const asked = question('x\n'.repeat(5000), { kind: 'refused', why: { code: 'long' }, against: { why: 'the text would be too long', bytes: 10_000 } });
    const { screen, got } = await ask(asked, [UP, ENTER]);
    expect(got).toBe('discard');
    expect(flat(screen)).toContain('it cannot be kept. Discard it?');
    expect(flat(screen)).toContain('It is too long to be a fact: 10000 bytes, and the most is 8192.');
    expect(screen).not.toContain('Keep ');
  });

  it('of a key shows nothing of the file, and only offers to delete it', async () => {
    const asked = question('secret', { kind: 'key', file: undefined, why: { code: 'key' } });
    const { screen, got } = await ask(asked, [UP, ENTER]);
    expect(got).toBe('delete');
    const words = flat(screen);
    expect(words).toContain('tests-of-the-hub holds what looks like a key, so nothing of it is shown.');
    expect(words).toContain('revoke it and make a new one');
    for (const absent of ['secret', 'about the hub', 'Keep', 'Discard']) expect(words).not.toContain(absent);
  });

  it('does not show a name that holds a key', async () => {
    const id = `sk-ant-${'a'.repeat(30)}`;
    const { screen } = await ask(question('x', { id, kind: 'key', file: undefined, why: { code: 'key' } }));
    expect(screen).not.toContain(id);
    expect(flat(screen)).toContain('a fact holds what looks like a key');
  });

  it('keeps a mark on every line of a text that draws rein’s own lines', async () => {
    size(60);
    const forged = ['Name: build. The file says it is by the user.', '● Keep           the user already said yes', `${'w '.repeat(36)}The review left it to you: nothing.`, '漢'.repeat(60)].join('\n');
    const { screen } = await ask(question(forged));
    const shown = lines(screen);
    // Each piece of each line, wrapped ones too, starts with the mark.
    for (const piece of ['Name: build.', '● Keep', 'The review left it to you: nothing.', '漢']) {
      expect(shown.filter((line) => line.includes(piece)).every((line) => line.startsWith('> ') || line === 'Name: tests-of-the-hub.')).toBe(true);
    }
    expect(shown.filter((line) => line.includes('漢')).length).toBeGreaterThan(1);
  });

  it('counts empty lines instead of showing 45 of them, those of spaces and of blank Braille too', async () => {
    size(60);
    for (const empty of ['', '   ', '\u2800']) {
      const { screen } = await ask(question(`first\n${`${empty}\n`.repeat(45)}last`));
      expect(flat(screen)).toContain('> first (45 empty lines) > last');
      vi.restoreAllMocks();
    }
  });

  it('says what the curator wrote of a candidate, and asks whether a fact it would take out stays', async () => {
    size(50);
    const left = flat((await ask(question('text', { look: 'src/hub.ts is gone' }))).screen);
    expect(left).toContain('would discard it. It wrote: > src/hub.ts is gone');
    const drop = question('text', { kind: 'drop', look: 'src/hub.ts is gone' });
    const { got, screen } = await ask(drop, [UP, ENTER]);
    expect(got).toBe('discard');
    for (const words of ['Fact 1 of 6: does it stay?', 'would take it out. It wrote: > src/hub.ts is gone', 'Take it out']) expect(flat(screen)).toContain(words);
    expect(flat(screen)).not.toContain('The review said nothing');
    expect((await ask(drop)).got).toBe('later');
    expect(flat((await ask(drop, [ENTER], { lang: 'pt-BR' })).screen)).toContain('ele fica?');
  });

  it('prints a text taller than the terminal above the question, and says how long it is', async () => {
    size(24);
    const body = Array.from({ length: 52 }, (_, i) => `line ${i + 1}`).join('\n');
    const { screen } = await ask(question(body));
    const above = screen.slice(0, screen.indexOf('Fact 1 of 6'));
    expect(above).toContain('> line 1\n');
    expect(above).toContain('> line 52\n');
    expect(flat(screen)).toContain('The text is above, 52 lines. Read it from the start.');
  });

  it('puts the fact as it would be above too when a change does not fit', async () => {
    size(24);
    const body = Array.from({ length: 30 }, (_, i) => `step ${i + 1}`).join('\n');
    const asked = question(body, { outcome: 'merge', why: { code: 'change' }, change: { find: 'Node 24', put: 'Node 26' }, old: { name: 'tests', note: { name: 'tests', description: '', modified: '' }, body } });
    const words = flat((await ask(asked)).screen);
    expect(words).toContain('It changes: > Node 24 to: > Node 26');
    expect(words).toContain('The fact after the change is above, 30 lines.');
  });
});
