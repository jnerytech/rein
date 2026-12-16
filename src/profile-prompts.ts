/** The questions of `rein profile`, asked with `@clack/prompts`: the one place that touches the terminal, so the rest can be tested without one. */
import { confirm, password, select, text } from '@clack/prompts';
import { ask } from './interactive.js';
import type { MenuTexts } from './menu-texts.js';

/** What the commands ask the user. Each call ends with the answer, or throws `MenuCancelled` when the user leaves. */
export interface Prompter {
  text(message: string, options?: { initial?: string; validate?: (value: string) => string | undefined }): Promise<string>;
  select<T extends string>(message: string, options: Array<{ value: T; label: string }>, initial?: T): Promise<T>;
  confirm(message: string, initial: boolean): Promise<boolean>;
  /** A hidden field: what is typed is not shown. */
  password(message: string, options?: { validate?: (value: string) => string | undefined }): Promise<string>;
}

export function clackPrompter(texts: MenuTexts): Prompter {
  return {
    text: (message, options = {}) => ask(text({ message, ...(options.initial !== undefined ? { initialValue: options.initial } : {}), ...(options.validate ? { validate: (value) => options.validate!(value ?? '') } : {}) }), texts).then((value) => String(value)),
    select: async <T extends string>(message: string, options: Array<{ value: T; label: string }>, initial?: T) =>
      (await ask(select<string>({ message, options: options.map((option) => ({ value: option.value as string, label: option.label })), ...(initial !== undefined ? { initialValue: initial } : {}) }), texts)) as T,
    confirm: (message, initial) => ask(confirm({ message, initialValue: initial }), texts),
    password: (message, options = {}) => ask(password({ message, mask: '*', ...(options.validate ? { validate: (value) => options.validate!(value ?? '') } : {}) }), texts).then((value) => String(value)),
  };
}
