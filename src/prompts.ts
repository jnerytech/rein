/**
 * The basic questions of the terminal, which every menu asks with: an answer or a cancel, Esc for one step back,
 * a wait that both keys leave, a walk over steps, and the key hints under a list.
 */
import { isCancel, MULTISELECT_INSTRUCTIONS, outro, S_BAR, S_STEP_CANCEL, S_STEP_SUBMIT, select, SELECT_INSTRUCTIONS, type Option, unicodeOr } from './clack.js';
import { emitKeypressEvents } from 'node:readline';
import { styleText } from 'node:util';
import { plain } from './fs-util.js';
import { InputClosed, MenuCancelled } from './errors.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';

export { InputClosed, MenuCancelled };

/** Unwraps a prompt answer, turning clack's cancel symbol into `MenuCancelled`. */
export async function ask<T>(answer: Promise<T>, texts: MenuTexts = MENU_TEXTS.en): Promise<Exclude<T, symbol>> {
  const value = await answer;
  if (isCancel(value)) {
    outro(texts.cancelled);
    throw new MenuCancelled();
  }
  return value as Exclude<T, symbol>;
}

/** What a step answers to go one step back: Esc. */
export const BACK = '\u0000back';

/**
 * `ask` for a step that has one before it: Esc answers `BACK`, Ctrl+C still cancels the menu.
 * clack reports both as the same cancel, and its aliases cannot be removed, so the key is read
 * from stdin, where clack itself reads it. clack's listener, added first, settles the prompt in that
 * same keypress dispatch; ours still runs before the `await` here resumes.
 */
export async function askStep<T>(answer: Promise<T>, texts: MenuTexts): Promise<Exclude<T, symbol> | typeof BACK> {
  let escaped = false;
  const watch = (_input: unknown, key?: { name?: string }): void => {
    escaped = key?.name === 'escape';
  };
  process.stdin.on('keypress', watch);
  try {
    const value = await answer;
    return isCancel(value) && escaped ? BACK : await ask(Promise.resolve(value), texts);
  } finally {
    process.stdin.off('keypress', watch);
  }
}

/**
 * Waits for `work` under a spinner, with the keys of a step: Esc stops waiting and answers `BACK`
 * (`work` goes on), Ctrl+C cancels the menu. clack's own spinner ends the process on either key.
 */
export async function waitStep<T>(
  work: Promise<T>,
  message: string,
  done: (value: T) => string,
  texts: MenuTexts,
): Promise<T | typeof BACK> {
  const { stdin, stdout } = process;
  const frames = [unicodeOr('◒', '•'), unicodeOr('◐', 'o'), unicodeOr('◓', 'O'), unicodeOr('◑', '0')];
  const draw = (symbol: string, words: string): boolean => stdout.write(`\r\u001b[K${symbol}  ${plain(words)}`);
  let frame = 0;
  const spin = (): boolean => draw(styleText('magenta', frames[frame++ % frames.length]!), message);

  let press!: (key: 'esc' | 'ctrl-c') => void;
  const pressed = new Promise<'esc' | 'ctrl-c'>((resolve) => (press = resolve));
  const watch = (_input: unknown, key?: { name?: string; ctrl?: boolean }): void => {
    if (key?.name === 'escape') press('esc');
    else if (key?.ctrl && key.name === 'c') press('ctrl-c');
  };
  emitKeypressEvents(stdin);
  stdin.on('keypress', watch);
  if (stdin.isTTY) stdin.setRawMode(true);
  stdin.resume();
  // The guide line above it and a hidden cursor, as clack draws its own.
  stdout.write(`\u001b[?25l${styleText('gray', S_BAR)}\n`);
  spin();
  const timer = setInterval(spin, 100);
  try {
    const first = await Promise.race([work.then((value) => ({ value })), pressed]);
    clearInterval(timer);
    if (typeof first !== 'string') {
      draw(styleText('green', S_STEP_SUBMIT), done(first.value));
      stdout.write('\n');
      return first.value;
    }
    draw(styleText('red', S_STEP_CANCEL), message);
    stdout.write('\n');
    if (first === 'esc') return BACK;
    outro(texts.cancelled);
    throw new MenuCancelled();
  } finally {
    clearInterval(timer);
    stdin.off('keypress', watch);
    if (stdin.isTTY) stdin.setRawMode(false);
    stdin.pause();
    stdout.write('\u001b[?25h');
  }
}

/** One step of a walk: it asks, and moves on, back, or is skipped (it does not apply). */
export type StepResult = 'next' | 'back' | 'skip';
/** `returning` is true when the user came back to this step from the next one. */
export type Step = (returning: boolean) => Promise<StepResult>;

/**
 * Runs `steps` in order. "Back" returns to the last step that asked something (skipped steps are
 * passed over); back from the first one ends the walk with 'back'. `fromEnd` starts on the last
 * step, as if every earlier one had been asked: how a walk nested in a step is returned to.
 */
export async function walk(steps: Step[], fromEnd = false): Promise<'done' | 'back'> {
  const asked: number[] = fromEnd ? steps.slice(0, -1).map((_, i) => i) : [];
  let i = fromEnd ? steps.length - 1 : 0;
  let returning = false;
  while (i < steps.length) {
    const result = await steps[i]!(returning);
    returning = result === 'back';
    if (result === 'back') {
      const previous = asked.pop();
      if (previous === undefined) return 'back';
      i = previous;
    } else {
      if (result === 'next') asked.push(i);
      i++;
    }
  }
  return 'done';
}

/**
 * clack words the key hints under a list in English; replacing its exported lists is how to change
 * them. `back` adds the Esc hint, for the lists where Esc goes one step back.
 */
export function wordKeyHints({ keys }: Pick<MenuTexts, 'keys'>, back = false): void {
  const navigate = `${styleText('dim', '↑/↓')} ${keys.navigate}`;
  const confirmKey = `${styleText('dim', keys.enter)} ${keys.confirm}`;
  const mark = `${styleText('dim', keys.space)} ${keys.select}`;
  const esc = back ? [`${styleText('dim', 'Esc:')} ${keys.back}`] : [];
  SELECT_INSTRUCTIONS.splice(0, SELECT_INSTRUCTIONS.length, navigate, confirmKey, ...esc);
  MULTISELECT_INSTRUCTIONS.splice(0, MULTISELECT_INSTRUCTIONS.length, navigate, mark, confirmKey, ...esc);
}

/** One line of a `choose` list. */
export interface Choice<T> {
  value: T;
  label: string;
  hint?: string;
  disabled?: boolean;
}

/** A select with a step before it: the answer, or `BACK` (Esc). */
export async function choose<T>(
  t: MenuTexts,
  message: string,
  options: Choice<T>[],
  initialValue?: T,
  maxItems?: number,
): Promise<T | typeof BACK> {
  return askStep(
    select<T>({
      message,
      options: options as Option<T>[],
      ...(initialValue !== undefined ? { initialValue } : {}),
      ...(maxItems ? { maxItems } : {}),
    }),
    t,
  );
}
