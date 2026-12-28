/** The screen of one preference, answered with the arrows (ADR 0026, section 2). */
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropTypedInput } from '../../src/context-review.js';
import { askPreferenceTerminal } from '../../src/memory/preference-question.js';
import type { PreferenceAsked } from '../../src/memory/preferences.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { SELECT_INSTRUCTIONS } from '../../src/clack.js';

const UP = '\u001b[A';
const DOWN = '\u001b[B';
const ENTER = '\r';
const ASKED: PreferenceAsked = { preference: { name: 'reply-short', rule: 'Reply in a few lines.', source: 'the user said so', author: 'shop-lead-01' }, index: 3, total: 6 };

/** A terminal as Node makes one: it stops reading on the tick after it is paused. */
function terminal() {
  const input = new PassThrough() as PassThrough & { setRawMode: (raw: boolean) => void };
  const done: string[] = [];
  input.setRawMode = (raw) => void done.push(raw ? 'raw' : 'cooked');
  input.on('pause', () => process.nextTick(() => done.push('stopped')));
  let drawn = '';
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(input as unknown as typeof process.stdin);
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    drawn += String(chunk);
    return true;
  });
  const screen = (): string => stripVTControlCharacters(drawn);
  /** Types `keys`, one write each, once the question is on the screen. */
  const type = async (...keys: string[]): Promise<void> => {
    await vi.waitFor(() => expect(screen()).toContain('○'));
    for (const key of keys) input.write(key);
  };
  return { input, done, screen, type };
}

async function answer(keys: string[], asked: PreferenceAsked = ASKED, lang: 'en' | 'pt-BR' = 'en') {
  const t = terminal();
  const answered = askPreferenceTerminal(MENU_TEXTS[lang].memory, asked);
  await t.type(...keys);
  return { got: await answered, screen: t.screen(), done: t.done };
}

afterEach(() => vi.restoreAllMocks());

describe('the screen of a preference', () => {
  it.each([
    ['Enter alone', [ENTER], 'later'],
    ['two up and Enter', [UP, UP, ENTER], 'yes'],
    ['one up and Enter', [UP, ENTER], 'no'],
    ['down, round to the first', [DOWN, ENTER], 'yes'],
    ['y and Enter', ['y', ENTER], 'later'],
    ['Esc', ['\u001b'], 'leave'],
    ['Ctrl+C', ['\u0003'], 'cancel'],
    ['Ctrl+D', ['\u0004'], 'leave'],
  ])('takes %s as %j', async (_, keys, got) => {
    expect((await answer(keys)).got).toBe(got);
  });

  it('leaves the question when the input ends', async () => {
    const t = terminal();
    const answered = askPreferenceTerminal(MENU_TEXTS.en.memory, ASKED);
    await t.type();
    t.input.end();
    expect(await answered).toBe('leave');
  });

  it('shows which one of how many, the rule, what it replaces and where it comes from', async () => {
    const { screen } = await answer([ENTER], { ...ASKED, replaced: 'Reply at length.' });
    for (const words of ['Preference 3 of 6', '“Reply in a few lines.”', 'It replaces: “Reply at length.”', 'reply-short, proposed by shop-lead-01. Source: the user said so', 'Keep', 'Discard', 'Decide later', 'Esc: leave the rest for later']) {
      expect(screen).toContain(words);
    }
  });

  it('is in Portuguese too', async () => {
    const { screen, got } = await answer([UP, UP, ENTER], ASKED, 'pt-BR');
    expect(got).toBe('yes');
    for (const words of ['Preferência 3 de 6', 'Guardar', 'Descartar', 'Decidir depois', 'navegar', 'Esc: deixar o resto para depois']) expect(screen).toContain(words);
  });

  it('shows a control character of the proposal instead of obeying it', async () => {
    const preference = { ...ASKED.preference, rule: 'Be\u001b[2Jbrief.', author: 'a\u0007b' };
    const t = terminal();
    const answered = askPreferenceTerminal(MENU_TEXTS.en.memory, { ...ASKED, preference });
    await t.type(ENTER);
    await answered;
    expect(t.screen()).toContain('Be?[2Jbrief.');
    expect(t.screen()).toContain('a?b');
  });

  it('takes nothing typed before the question shows', async () => {
    const t = terminal();
    const answered = askPreferenceTerminal(MENU_TEXTS.en.memory, ASKED);
    for (const key of [UP, UP, ENTER]) t.input.write(key);
    await t.type(ENTER);
    expect(await answered).toBe('later');
  });

  it('stops reading before it leaves raw mode, and leaves the key hints of the menus as they were', async () => {
    const hints = [...SELECT_INSTRUCTIONS];
    const { done } = await answer([ENTER]);
    // A mode changed while a read runs makes Windows press Enter and move the cursor.
    expect(done).toEqual(['raw', 'stopped', 'cooked']);
    expect(SELECT_INSTRUCTIONS).toEqual(hints);
  });

  it('stops reading before it leaves raw mode where what was typed is dropped', async () => {
    const t = terminal();
    await dropTypedInput();
    expect(t.done).toEqual(['raw', 'stopped', 'cooked']);
  });
});
