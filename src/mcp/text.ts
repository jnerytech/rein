/** The cleaner of text crossing to or from another program (shared/clean-text.ts), and the check of the names that are shown (ADR 0020). */
import { basename } from 'node:path';
import { clean } from '../shared/clean-text.js';

export { clean } from '../shared/clean-text.js';

/** What is shown in place of a name outside its pattern. */
export const INVALID_NAME = 'invalid name';

export function shownName(value: unknown, pattern: RegExp): string {
  return typeof value === 'string' && pattern.test(value) ? value : INVALID_NAME;
}

/** The name of the folder of a project, never its path: one short line. */
export function projectName(cwd: unknown): string {
  return typeof cwd === 'string' ? clean(basename(cwd)).replaceAll('\n', ' ').slice(0, 100) : '';
}
