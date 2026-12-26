/**
 * Logins for publishing that a project holds in its own files (ADR 0021, section 5, item 6): a member on opencode would
 * read them in its folder, whatever is hidden of the home folder. One in a file git tracks refuses the start, since it is
 * in the history too; one in a file git does not track is rein's copy, and its login lines are taken out of it.
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RefusedError } from '../../errors.js';
import { plain, writeFileAtomic } from '../../fs-util.js';
import { runGit } from '../../locations.js';
import { textsFor } from './texts.js';

/** The files npm, yarn, twine and cargo read a login from, at any depth. */
const FILE = /(^|\/)(\.npmrc|\.yarnrc\.yml|\.pypirc|\.cargo\/credentials(\.toml)?)$/;
const OTHERS = /(^|\/)node_modules\//;

/** The settings that log in by themselves, in the spelling of each file: a name or an address alone does not. */
const KEY = /^(_authToken|_auth|_password|npmAuthToken|npmAuthIdent|password|token|secret-key)$/i;
const USER_IN_ADDRESS = /:\/\/[^/\s"'][^/\s"':]*:[^/\s"']*@/;
/** A value that only names variables is no login: they are not passed to a member. */
const REFERENCES = /^(\$\{[^}]*\})+$/;

/**
 * `url` without a login written in it: of an http address anything before the host, of another one a password. What is
 * left is its scheme, which as a rewrite of git's is still the longest one that takes the address.
 */
export const withoutLogin = (url: string): string => url.replace(/^(https?:\/\/)[^/]*@/is, '$1').replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/:]*:[^/]*@/is, '$1');

/** Whether a line of one of these files gives a login. */
export function givesLogin(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith(';')) return false;
  if (USER_IN_ADDRESS.test(trimmed)) return true;
  // `.` with the `s` flag takes any rest at once; a value across a line break of another kind is no setting.
  const found = /^([^=:]*(?::(?:[^=:]*:)+[^=:]*)?)[=:](.*)/s.exec(trimmed.replace(/^\/\/[^=]*:(?=_)/, ''));
  if (!found || /[\r\n\u2028\u2029]/.test(found[2]!)) return false;
  const key = found[1]!.trim().replaceAll(/^["']|["']$/g, '');
  const value = found[2]!.trim().replaceAll(/^["']|["']$/g, '');
  return KEY.test(key) && value !== '' && !REFERENCES.test(value);
}

/** The line, counted from 1, of the first login in `text`. */
const loginLine = (text: string): number | undefined => {
  const at = text.split('\n').findIndex(givesLogin);
  return at < 0 ? undefined : at + 1;
};

/** `text` without the lines that give a login. */
export const withoutLogins = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !givesLogin(line))
    .join('\n');

/** The files of `folder` with one of these names. No link is followed: what it leads to is not in the view. */
function found(folder: string, unread: (path: string) => never, under = ''): string[] {
  const here = join(folder, under);
  let entries;
  try {
    entries = readdirSync(here, { withFileTypes: true });
  } catch {
    return unread(here);
  }
  return entries.flatMap((entry) => {
    const path = under === '' ? entry.name : `${under}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === '.git' ? [] : found(folder, unread, path);
    return entry.isFile() && FILE.test(path) ? [path] : [];
  });
}

export interface ProjectFiles {
  /** The member's folder. */
  folder: string;
  /** The project's repository, where git is asked: never in the member's folder. */
  repository: string;
  /** The member's branch. */
  branch: string;
  lang?: string;
}

/** Takes the publishing logins out of the member's folder. Throws when git tracks one, saying where it is. */
export function removeProjectLogins({ folder, repository, branch, lang }: ProjectFiles): void {
  const t = textsFor(lang);
  const ref = `refs/heads/${branch}`;
  const listed = runGit(repository, ['ls-tree', '-r', '-z', '--full-tree', '--name-only', ref]);
  if (!listed.ok) throw new RefusedError(t.branchUnread(plain(branch), plain(listed.err)));
  const tracked = new Set(listed.out.split('\0').filter((path) => FILE.test(path) && !OTHERS.test(path)));
  const refuse = (path: string, line: number): never => {
    throw new RefusedError(t.trackedLogin(plain(path), line));
  };
  for (const path of tracked) {
    const content = runGit(repository, ['show', `${ref}:${path}`]);
    if (!content.ok) throw new RefusedError(t.branchUnread(plain(branch), plain(content.err)));
    const line = loginLine(content.out);
    if (line !== undefined) refuse(path, line);
  }
  const unread: (path: string) => never = (path) => {
    throw new RefusedError(t.pathUnread(plain(path)));
  };
  for (const path of found(folder, unread)) {
    const file = join(folder, path);
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      unread(file);
    }
    const line = loginLine(text);
    if (line === undefined) continue;
    if (tracked.has(path)) refuse(path, line);
    writeFileAtomic(file, withoutLogins(text), lstatSync(file).mode & 0o777);
  }
}
