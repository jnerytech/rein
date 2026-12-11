/**
 * Esc and Ctrl+C through the real clack prompts and Node's key decoding, which the menu tests
 * replace: the bytes a terminal sends go in on stdin.
 */
import { multiselect, select, text } from '@clack/prompts';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask, askStep, BACK, MenuCancelled, waitStep } from '../src/interactive.js';
import { MENU_TEXTS } from '../src/menu-texts.js';

const ESC = '\u001b';
const CTRL_C = '\u0003';
const press = (bytes: string) => process.stdin.emit('data', Buffer.from(bytes));
const options = [{ value: 'a' }, { value: 'b' }];

const prompts = {
  select: () => select<string>({ message: 'one', options, output: new PassThrough() as never }),
  multiselect: () => multiselect<string>({ message: 'many', options, output: new PassThrough() as never }),
  text: () => text({ message: 'type', output: new PassThrough() as never }),
};

beforeEach(() => {
  // The "Cancelled." line and the spinner.
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(Object.entries(prompts))('keys on a %s prompt', (_name, prompt) => {
  it('Esc goes back on a step, and leaves no listener behind', async () => {
    const before = process.stdin.listenerCount('keypress');
    const answer = askStep<unknown>(prompt(), MENU_TEXTS.en);
    press(ESC);
    expect(await answer).toBe(BACK);
    expect(process.stdin.listenerCount('keypress')).toBe(before);
  });

  it('an answered step leaves no listener behind', async () => {
    const before = process.stdin.listenerCount('keypress');
    const answer = askStep<unknown>(prompt(), MENU_TEXTS.en);
    // Space marks an option of the multiselect, which wants one; the others take it as they are.
    press(' \r');
    expect(await answer).not.toBe(BACK);
    expect(process.stdin.listenerCount('keypress')).toBe(before);
  });

  it('Ctrl+C cancels the menu on a step', async () => {
    const answer = askStep<unknown>(prompt(), MENU_TEXTS.en);
    press(CTRL_C);
    await expect(answer).rejects.toBeInstanceOf(MenuCancelled);
  });

  it('Esc cancels where there is nothing to go back to', async () => {
    const answer = ask<unknown>(prompt());
    press(ESC);
    await expect(answer).rejects.toBeInstanceOf(MenuCancelled);
  });
});

describe('keys while waiting under the spinner', () => {
  const written = () => vi.mocked(process.stdout.write).mock.calls.map(([chunk]) => String(chunk)).join('');
  const wait = (work: Promise<string>) => waitStep(work, 'Waiting', (value) => `Got ${value}`, MENU_TEXTS.en);
  const never = () => new Promise<string>(() => {});

  it('answers what arrives, saying so', async () => {
    expect(await wait(Promise.resolve('it'))).toBe('it');
    expect(written()).toContain('Got it');
  });

  it('Esc goes back', async () => {
    const answer = wait(never());
    press(ESC);
    expect(await answer).toBe(BACK);
  });

  it('Ctrl+C cancels the menu', async () => {
    const answer = wait(never());
    press(CTRL_C);
    await expect(answer).rejects.toBeInstanceOf(MenuCancelled);
    expect(written()).toContain('Cancelled.');
  });

  it('ignores other keys, and leaves no listener behind', async () => {
    const before = process.stdin.listenerCount('keypress');
    let arrive!: (value: string) => void;
    const answer = wait(new Promise<string>((resolve) => (arrive = resolve)));
    press('c\r');
    arrive('late');
    expect(await answer).toBe('late');
    expect(process.stdin.listenerCount('keypress')).toBe(before);
  });
});
