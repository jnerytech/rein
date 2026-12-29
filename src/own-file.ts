/**
 * Whether a file in which rein keeps an answer of the person's can be believed: the approvals of a repository's servers (ADR 0028,
 * section 4) and the list of what comes in from outside (ADR 0036, section 3).
 */
import { lstatSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isUnder } from './file-place.js';
import { checkoutRoot, physical, repositoryRoot } from './locations.js';

/** Whether no part of `file`, as written or with links followed, is inside the repository: it could bring an answer with it. */
export function outOfTheRepository(cwd: string, file: string): boolean {
  const checkouts = [checkoutRoot(cwd), repositoryRoot(cwd) ?? checkoutRoot(cwd)];
  return checkouts.every((checkout) => [resolve(file), physical(file)].every((path) => !isUnder(checkout, path) && !isUnder(physical(checkout), path)));
}

/** Whether only the user could have written and can read `file`. Windows has no such bits: there the place alone is checked. */
export function onlyTheirs(file: string): boolean {
  const own = lstatSync(file);
  if (!own.isFile()) return false;
  if (process.platform === 'win32') return true;
  const folder = statSync(dirname(file));
  const user = process.getuid!();
  return own.uid === user && folder.uid === user && (own.mode & 0o077) === 0 && (folder.mode & 0o022) === 0;
}
