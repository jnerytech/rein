/**
 * Errors the catalog words, and how to show any error in a language (ADR 0009, decisions 3 and 6). Not in errors.ts:
 * that file cannot import the texts, as the texts would import it back.
 */
import { RefusedError, UsageError, type Drawn, type Worded } from './errors.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import type { Message } from './message.js';

/** A usage error worded from the catalog: its `message` is the English text, and the CLI points at the help. */
export const usage = (worded: Worded): UsageError => new UsageError(worded(MENU_TEXTS.en), worded);

/** A worded error that the CLI shows as a message in parts, which has no line about the help. */
export const drawnError = (worded: Worded, drawn: Drawn): UsageError => new UsageError(worded(MENU_TEXTS.en), worded, drawn);

/** The same for a command used right that rein will not carry out. */
export const drawnRefused = (worded: Worded, drawn: Drawn): RefusedError => new RefusedError(worded(MENU_TEXTS.en), worded, drawn);

/**
 * A one-line error as a message for a terminal (ADR 0032): its mark in place of `rein:`, and the command it ends with,
 * or the one that shows the usage when `help` says so, alone on its line.
 */
export function errorShown(message: string, help: boolean, texts: MenuTexts): Message {
  // The command the message ends with: its usage line, or the help it sends to.
  const [, title, line] = /^(.*?[.?]) (?:Usage:|See(?= rein [a-z ]*--help)|Veja(?= rein [a-z ]*--help)) (.+?)\.?$/.exec(message) ?? [undefined, message, undefined];
  if (line) return { mark: 'failed', title: title!, next: [{ say: texts.commandErrors.usageSay, commands: [line] }] };
  return { mark: 'failed', title: title!, next: help ? [{ say: texts.commandErrors.helpSay, commands: ['rein help all'] }] : [] };
}

/** A command written another way than its `Usage:` line: the line is the same in every language, and the hint under it is the user's. */
export const badLine = (line: string): UsageError => usage(() => line);

/** The same for a command used right that rein will not carry out: no help is pointed at. */
export const refused = (worded: Worded): RefusedError => new RefusedError(worded(MENU_TEXTS.en), worded);

/** The same, shown as a message in parts; `message` is `text`, already in the language of the team. */
export const drawnRefusal = (text: string, drawn: Drawn): RefusedError => new RefusedError(text, () => text, drawn);

/** A refusal that is one message in every output; its sentence, for a log and a test, is the same words. */
export function refusedWhole(message: (texts: MenuTexts) => Message): RefusedError {
  return drawnRefused((t) => {
    const { title, text = [], next = [] } = message(t);
    const words = [title, ...text].map((one) => (typeof one === 'string' ? one : one.piped));
    return [...words, ...next.flatMap(({ say, commands }) => [say, ...commands])].join(' ');
  }, message);
}

/** A worded error of a class of its own, such as `FolderError`, which callers tell apart. */
export const errorOf = <E extends UsageError>(Kind: new (message: string, localized: Worded) => E, worded: Worded): E => new Kind(worded(MENU_TEXTS.en), worded);

/**
 * The name in the catalogue of the text `worded` reads, such as `contextErrors.link`, for the log (ADR 0035): it is run
 * with a stand-in for the texts that notes the first two names read. Undefined when it reads none, or one that is not
 * there, and whenever it cannot be run this way.
 */
export function textNameOf(worded: Worded): string | undefined {
  const read: string[] = [];
  const standIn = (depth: number): unknown =>
    new Proxy(function text() {}, {
      get: (_, key) => {
        // What turns a text into a string, as a template does.
        if (typeof key === 'symbol') return () => '';
        if (depth < 2 && read.length === depth) read.push(key);
        return standIn(depth + 1);
      },
      apply: () => '',
    });
  try {
    worded(standIn(0) as MenuTexts);
  } catch {
    // What it read before it failed is still its name.
  }
  const [group = '', entry = ''] = read;
  const texts = MENU_TEXTS.en as unknown as Record<string, object>;
  return Object.hasOwn(texts, group) && Object.hasOwn(texts[group]!, entry) ? `${group}.${entry}` : undefined;
}

/** What `err` says to a person who reads `texts`: its wording when the catalog has one, else its own message. */
export function saidIn(err: unknown, texts: MenuTexts): string {
  if (err instanceof UsageError && err.localized) return err.localized(texts);
  return err instanceof Error ? err.message : String(err);
}
