/**
 * What rein checks of a note with a subject, with no model (ADR 0026, section 1): whether it is "to check", because the
 * text of its `check` is gone, a commit changed its `paths`, or it is old. git is asked for what is committed, so no
 * link and nothing uncommitted is read, and a path is taken as it is written, never as a pattern.
 */
import { hostname, userInfo } from 'node:os';
import { posix } from 'node:path';
import { timeLeft } from '../deadline.js';
import { isUnder } from '../file-place.js';
import { SECRET_NAME } from '../fs-util.js';
import { git, home, runGit } from '../locations.js';

export const FACT_TYPES = ['decision', 'learning', 'reference'] as const;
export type FactType = (typeof FACT_TYPES)[number];
/** After how many days a fact is to check; a decision holds until somebody changes it. */
const MAX_AGE_DAYS: Record<FactType, number | undefined> = { decision: undefined, learning: 90, reference: 180 };
export const MAX_PATHS = 10;
export const MAX_PATH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A file larger than this is not searched. */
const MAX_CHECKED_BYTES = 1024 * 1024;
/** The longest one question to git holds up the start of a session. */
const GIT_TIMEOUT_MS = 5000;
const UNCHECKED = 'rein could not check it';

/**
 * git for what rein asks of a repository's history by itself: it fetches nothing from a server, as a partial clone would
 * and with it run a program the repository names, and it is not waited for.
 */
export const askGit = (root: string, args: readonly string[], input?: string) =>
  runGit(root, args, {
    input,
    // The second one also stops a git that does not know the first.
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    timeout: Math.min(GIT_TIMEOUT_MS, timeLeft() ?? GIT_TIMEOUT_MS),
  });

export interface Check {
  file: string;
  text: string;
}

/** What of a note is checked. */
export interface Fact {
  name: string;
  /** As ISO 8601; '' when the note does not say, and then nothing is asked about its time. */
  modified: string;
  /** When rein's own check of it last passed at a review; its age and its paths count from there. */
  verified?: string;
  type?: FactType;
  paths?: string[];
  check?: Check;
}

/** `written` as a path from the root of the repository, with `/`; undefined when it is not one. */
export function repositoryPath(written: string): string | undefined {
  const path = posix.normalize(written.trim().replaceAll('\\', '/')).replace(/\/$/, '');
  const leaves = path === '..' || path.startsWith('../') || posix.isAbsolute(path) || /^[a-z]:/i.test(path);
  return leaves || path === '.' || !written.trim() || /[\0\n\r]/.test(path) ? undefined : path;
}

/**
 * The text of each of `files` as `HEAD` has it: plain files only, and none that by its name may hold a secret; null for
 * one whose content is not here or is too large to search. Undefined when git could not be asked.
 */
function committed(root: string, files: readonly string[]): Map<string, string | null> | undefined {
  const texts = new Map<string, string | null>();
  const asked = files.filter((file) => !SECRET_NAME.test(posix.basename(file)));
  if (!asked.length) return texts;
  const tree = askGit(root, ['--literal-pathspecs', 'ls-tree', '-z', '-l', '--full-tree', 'HEAD', '--', ...asked]);
  if (!tree.ok) return undefined;
  const found = tree.out.split('\0').flatMap((entry) => {
    const [, oid = '', size = '', path = ''] = /^100(?:644|755) blob (\S+) +(\S+)\t([\s\S]+)$/.exec(entry) ?? [];
    if (!asked.includes(path)) return [];
    // A newer git names a file a partial clone does not have, with no size.
    if (!/^\d+$/.test(size) || Number(size) > MAX_CHECKED_BYTES) texts.set(path, null);
    return Number(size) <= MAX_CHECKED_BYTES ? [{ oid, path }] : [];
  });
  if (!found.length) return texts;
  const read = askGit(root, ['cat-file', '--batch'], found.map(({ oid }) => `${oid}\n`).join(''));
  if (!read.ok) return undefined;
  // One answer for each name asked, in order: its header line, then the file. Found by the headers, as the sizes are in bytes.
  const starts: number[] = [];
  for (const { oid } of found) starts.push(read.out.indexOf(`${oid} blob `, starts.at(-1) === undefined ? 0 : starts.at(-1)! + 1));
  if (starts.includes(-1)) return undefined;
  found.forEach(({ path }, i) => {
    const from = read.out.indexOf('\n', starts[i]) + 1;
    texts.set(path, read.out.slice(from, starts[i + 1] ?? read.out.length));
  });
  return texts;
}

/** How many lines around a check's text a review is shown, on each side. */
const EXCERPT_LINES = 3;

/** What a committed file says where a check looks: whether its text is there, and the lines around it. */
export interface Checked {
  found: boolean;
  lines?: string;
}

/**
 * The check of a note for a review to judge. Undefined when rein could not check, which says nothing of the text: there
 * is no repository, git did not answer, the content is not here, or it is a secret's file by its name, never read.
 */
export function committedCheck(root: string | undefined, check: Check): Checked | undefined {
  if (root === undefined || SECRET_NAME.test(posix.basename(check.file))) return undefined;
  const texts = committed(root, [check.file]);
  const text = texts?.get(check.file);
  if (!texts || text === null) return undefined;
  const at = text?.indexOf(check.text) ?? -1;
  if (text === undefined || at < 0) return { found: false };
  const first = text.slice(0, at).split('\n').length - 1;
  const last = first + check.text.split('\n').length - 1;
  return { found: true, lines: text.split('\n').slice(Math.max(0, first - EXCERPT_LINES), last + EXCERPT_LINES + 1).join('\n').slice(0, 2000) };
}

/**
 * The commits of `HEAD` since `since` that changed one of `paths`: when each was made and what it changed. Undefined when
 * git could not be asked.
 */
function changes(root: string, paths: readonly string[], since: number): { at: number; files: string[] }[] | undefined {
  const log = askGit(root, [
    '-c', 'log.showSignature=false', '--literal-pathspecs', 'log', '-z', '--name-only', '--no-renames',
    // What a merge brought in counts from the day of the merge.
    '--diff-merges=first-parent', '--format=%x01%ct', `--since=${new Date(since).toISOString()}`, 'HEAD', '--', ...paths,
  ]);
  if (!log.ok) return undefined;
  return log.out.split('\x01').slice(1).map((commit) => {
    const [at = '', ...files] = commit.split('\0').map((part) => part.replace(/^\n/, ''));
    return { at: Number(at) * 1000, files: files.filter(Boolean) };
  });
}

/** What of this machine and its user a fact must not carry into git (ADR 0026, section 3). */
export interface Personal {
  home: string;
  /** The name of the user's account. */
  user: string;
  host: string;
  /** git's `user.email`; any other address counts too. */
  email?: string;
}

const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PRIVATE_ADDRESS = /(?<![\d.])(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2})(?!\.?\d)|\bf[cd][0-9a-f]{2}:[0-9a-f:]*:[0-9a-f]+/i;
// Not the middle of a file's name, as in `settings.local.json` or `.env.local`.
const PRIVATE_HOST = /(?<![\w.-])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:local|internal|lan|corp)(?![\w-]|\.\w)/i;
// Not the `git@host:path` of a remote, which names no person.
const EMAIL = /(?<![\w.+-])(?!git@)[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i;

/** This machine and its user, as a check of `root`'s memory knows them. */
export function thisMachine(root: string): Personal {
  let user = '';
  try {
    user = userInfo().username;
  } catch {
    // An account with no entry in the system's list.
  }
  const email = git(root, 'config', 'user.email');
  return { home: home(), user, host: hostname(), ...(email ? { email } : {}) };
}

/** The first line of `text` with something personal that rein can recognise, counted from 1, and what it is; known forms only. */
export function personalLine(text: string, who: Personal): { line: number; what: string } | undefined {
  const forms: [what: string, form: RegExp | undefined][] = [
    // Both ways of writing it: a Windows path is often given with `/`.
    ['a home folder', who.home.length > 1 ? new RegExp(who.home.split(/[\\/]/).map(literal).join(String.raw`[\\/]+`), 'i') : undefined],
    // Below another folder or a drive: a folder of the root, as `/dev`, is not an account's.
    ['the name of your account in a path', who.user ? new RegExp(String.raw`(?<=[\w.~$-]|[a-z]:)[\\/]+${literal(who.user)}(?![\w.-])`, 'i') : undefined],
    ['an e-mail address', EMAIL],
    ['your git e-mail', who.email ? new RegExp(literal(who.email), 'i') : undefined],
    ['the name of this machine', who.host.length > 2 && who.host !== 'localhost' ? new RegExp(String.raw`(?<![\w-])${literal(who.host)}(?![\w-])`, 'i') : undefined],
    ['a private network address', PRIVATE_ADDRESS],
    ['a host name of a private network', PRIVATE_HOST],
  ];
  for (const [i, line] of text.split('\n').entries()) {
    const found = forms.find(([, form]) => form?.test(line));
    if (found) return { line: i + 1, what: found[0] };
  }
  return undefined;
}

/**
 * Why each of `facts` is to check, by name; a fact that is not named holds as far as rein can tell, which does not mean
 * that it is true. `root` is the repository they are about, undefined where there is none.
 */
export function toCheck(facts: readonly Fact[], root: string | undefined, now: Date): Map<string, string> {
  const why = new Map<string, string>();
  const written = (fact: Fact): number => Date.parse(fact.verified ?? fact.modified);
  const checks = facts.flatMap((fact) => (fact.check ? [fact.check.file] : []));
  const texts = root === undefined ? undefined : committed(root, [...new Set(checks)]);
  const watched = facts.filter((fact) => fact.paths?.length && !Number.isNaN(written(fact)));
  const asked = new Set(watched);
  const commits = !watched.length
    ? []
    : root === undefined
      ? undefined
      : changes(root, [...new Set(watched.flatMap((fact) => fact.paths!))], Math.min(...watched.map(written)));
  for (const fact of facts) {
    const limit = MAX_AGE_DAYS[fact.type ?? 'learning'];
    const at = written(fact);
    const text = fact.check && texts?.get(fact.check.file);
    if (fact.check && (!texts || text === null)) {
      why.set(fact.name, UNCHECKED);
    } else if (fact.check && !text?.includes(fact.check.text)) {
      why.set(fact.name, `its check does not find the text in ${fact.check.file} as committed`);
    } else if (commits?.some((commit) => commit.at > at && commit.files.some((file) => fact.paths?.some((path) => isUnder(path, file, posix))))) {
      why.set(fact.name, 'a commit changed its paths since it was written');
    } else if (limit !== undefined && now.getTime() - at > limit * DAY_MS) {
      why.set(fact.name, `older than ${limit} days`);
    } else if (!commits && asked.has(fact)) {
      why.set(fact.name, UNCHECKED);
    }
  }
  return why;
}
