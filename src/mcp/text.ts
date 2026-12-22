/**
 * The one function that cleans text crossing to or from another program, and the check of the names that are shown
 * (ADR 0020, sections 3 and 8). A member writes much of what rein reads, and the other program may act on it.
 */
import { basename } from 'node:path';

/** Terminal codes: `ESC [ … letter` and `ESC ] … BEL`, taken whole, or their tail would stay as text. */
const TERMINAL_CODES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\))/g;

/**
 * What does not show: controls, format, private and unassigned characters, lone surrogates, line and paragraph separators,
 * and everything Unicode marks as ignorable when shown (tag characters and variation selectors can write a hidden order).
 */
const UNSEEN = /(?!\n)[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

/** `text` with only what a person sees; line breaks stay, tabs become spaces. */
export function clean(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(TERMINAL_CODES, '').replace(UNSEEN, '');
}

/** What is shown in place of a name outside its pattern. */
export const INVALID_NAME = 'invalid name';

export function shownName(value: unknown, pattern: RegExp): string {
  return typeof value === 'string' && pattern.test(value) ? value : INVALID_NAME;
}

/** The name of the folder of a project, never its path: one short line. */
export function projectName(cwd: unknown): string {
  return typeof cwd === 'string' ? clean(basename(cwd)).replace(/\n/g, ' ').slice(0, 100) : '';
}
