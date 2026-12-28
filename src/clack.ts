/**
 * The questions and frames of `@clack/prompts`, for every menu: the one module that imports it. A name, a path or a
 * description in a menu can come from a file of the repository, and a control character in it would redraw the screen or
 * hide what is asked (CWE-150), so each text is made safe here. The value of an option goes back as it is.
 */
import { styleText } from 'node:util';
import * as clack from '@clack/prompts';
import type { ConfirmOptions, MultiSelectOptions, Option, SelectOptions } from '@clack/prompts';
import { plain } from './fs-util.js';
import { visible } from './terminal.js';

export { box, isCancel, MULTISELECT_INSTRUCTIONS, S_BAR, S_STEP_CANCEL, S_STEP_SUBMIT, SELECT_INSTRUCTIONS, unicodeOr } from '@clack/prompts';
export type { Option } from '@clack/prompts';

type Validate = (value: string | undefined) => string | Error | undefined;
/** clack takes a schema as `validate` too; its words could not be made safe here, so rein's menus give a function. */
type Checked<T> = Omit<T, 'validate'> & { validate?: Validate };
type TextOptions = Checked<clack.TextOptions>;
type PasswordOptions = Checked<clack.PasswordOptions>;

/** The options of a list, each on its one line: a line break in a name would look like one more option. */
const safeOptions = <T>(options: readonly Option<T>[]): Option<T>[] =>
  options.map((option) => ({
    ...option,
    // clack shows the value of an option with no label.
    ...(option.label !== undefined || typeof option.value === 'string' ? { label: plain(option.label ?? String(option.value)) } : {}),
    ...(option.hint === undefined ? {} : { hint: plain(option.hint) }),
  })) as Option<T>[];

/** What is said of a wrong answer: it can repeat the answer, or a name of the repository. */
const safeValidate = (validate: Validate): Validate => (value) => {
  const wrong = validate(value);
  return typeof wrong === 'string' ? visible(wrong) : wrong;
};

/** `detail` is said under the message, dimmed: it is made safe before it is colored, which would undo the color. */
export function select<T>({ detail, ...options }: SelectOptions<T> & { detail?: string }): Promise<T | symbol> {
  const message = visible(options.message) + (detail === undefined ? '' : `\n${styleText('dim', visible(detail), { stream: process.stderr })}`);
  return clack.select<T>({ ...options, message, options: safeOptions(options.options) });
}

export const multiselect = <T>(options: MultiSelectOptions<T>): Promise<T[] | symbol> =>
  clack.multiselect<T>({ ...options, message: visible(options.message), options: safeOptions(options.options) });

export const confirm = (options: ConfirmOptions): Promise<boolean | symbol> => clack.confirm({ ...options, message: visible(options.message) });

/** The text a field starts with is made safe too: what is shown there is what Enter answers. */
export function text(options: TextOptions): Promise<string | symbol> {
  const safe: TextOptions = { ...options, message: visible(options.message) };
  for (const key of ['initialValue', 'defaultValue', 'placeholder'] as const) if (options[key] !== undefined) safe[key] = plain(options[key]);
  if (options.validate) safe.validate = safeValidate(options.validate);
  return clack.text(safe);
}

export const password = (options: PasswordOptions): Promise<string | symbol> =>
  clack.password({ ...options, message: visible(options.message), ...(options.validate ? { validate: safeValidate(options.validate) } : {}) });

export const note = (message: string, title?: string): void => clack.note(visible(message), title === undefined ? undefined : plain(title));
export const intro = (title: string): void => clack.intro(visible(title));
export const outro = (message: string): void => clack.outro(visible(message));
/** A line above the next question. */
export const say = (message: string): void => clack.log.message(visible(message));
