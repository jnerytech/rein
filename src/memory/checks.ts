/**
 * What rein checks of a note with a subject, with no model (ADR 0026, section 1): whether it is "to check", because the
 * text of its `check` is gone, a commit changed its `paths`, or it is old. git is asked for what is committed, so no
 * link and nothing uncommitted is read, and a path is taken as it is written, never as a pattern.
 */
import { posix } from 'node:path';
import { isUnder } from '../file-place.js';
import { SECRET_NAME } from '../fs-util.js';
import { runGit } from '../locations.js';

export const FACT_TYPES = ['decision', 'learning', 'reference'] as const;
export type FactType = (typeof FACT_TYPES)[number];
/** After how many days a fact is to check; a decision holds until somebody changes it. */
const MAX_AGE_DAYS: Record<FactType, number | undefined> = { decision: undefined, learning: 90, reference: 180 };
export const MAX_PATHS = 10;
export const MAX_PATH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A file larger than this is not searched. */
const MAX_CHECKED_BYTES = 1024 * 1024;

export interface Check {
  file: string;
  text: string;
}

/** What of a note is checked. */
export interface Fact {
  name: string;
  /** As ISO 8601; '' when the note does not say, and then nothing is asked about its time. */
  modified: string;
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

/** The text of each of `files` as `HEAD` has it: plain files only, and none that by its name may hold a secret. */
function committed(root: string, files: readonly string[]): Map<string, string> {
  const texts = new Map<string, string>();
  const asked = files.filter((file) => !SECRET_NAME.test(posix.basename(file)));
  if (!asked.length) return texts;
  const tree = runGit(root, ['--literal-pathspecs', 'ls-tree', '-z', '-l', '--full-tree', 'HEAD', '--', ...asked]);
  const found = (tree.ok ? tree.out.split('\0') : []).flatMap((entry) => {
    const [, oid = '', size = '', path = ''] = /^100(?:644|755) blob (\S+) +(\d+)\t([\s\S]+)$/.exec(entry) ?? [];
    return asked.includes(path) && Number(size) <= MAX_CHECKED_BYTES ? [{ oid, path }] : [];
  });
  if (!found.length) return texts;
  const read = runGit(root, ['cat-file', '--batch'], { input: found.map(({ oid }) => `${oid}\n`).join('') });
  if (!read.ok) return texts;
  // One answer for each name asked, in order: its header line, then the file. Found by the headers, as the sizes are in bytes.
  const starts: number[] = [];
  for (const { oid } of found) starts.push(read.out.indexOf(`${oid} blob `, starts.at(-1) === undefined ? 0 : starts.at(-1)! + 1));
  found.forEach(({ path }, i) => {
    const from = read.out.indexOf('\n', starts[i]) + 1;
    texts.set(path, read.out.slice(from, starts[i + 1] ?? read.out.length));
  });
  return texts;
}

/** The commits of `HEAD` since `since` that changed one of `paths`: when each was made and what it changed. */
function changes(root: string, paths: readonly string[], since: number): { at: number; files: string[] }[] {
  const log = runGit(root, [
    '-c', 'log.showSignature=false', '--literal-pathspecs', 'log', '-z', '--name-only', '--no-renames',
    // What a merge brought in counts from the day of the merge.
    '--diff-merges=first-parent', '--format=%x01%ct', `--since=${new Date(since).toISOString()}`, 'HEAD', '--', ...paths,
  ]);
  return (log.ok ? log.out.split('\x01').slice(1) : []).map((commit) => {
    const [at = '', ...files] = commit.split('\0').map((part) => part.replace(/^\n/, ''));
    return { at: Number(at) * 1000, files: files.filter(Boolean) };
  });
}

/**
 * Why each of `facts` is to check, by name; a fact that is not named holds as far as rein can tell, which does not mean
 * that it is true. `root` is the repository they are about, undefined where there is none.
 */
export function toCheck(facts: readonly Fact[], root: string | undefined, now: Date): Map<string, string> {
  const why = new Map<string, string>();
  const written = (fact: Fact): number => Date.parse(fact.modified);
  const checks = facts.flatMap((fact) => (fact.check ? [fact.check.file] : []));
  const texts = root === undefined ? new Map<string, string>() : committed(root, [...new Set(checks)]);
  const watched = facts.filter((fact) => fact.paths?.length && !Number.isNaN(written(fact)));
  const commits =
    root === undefined || !watched.length ? [] : changes(root, [...new Set(watched.flatMap((fact) => fact.paths!))], Math.min(...watched.map(written)));
  for (const fact of facts) {
    const limit = MAX_AGE_DAYS[fact.type ?? 'learning'];
    const at = written(fact);
    if (fact.check && !texts.get(fact.check.file)?.includes(fact.check.text)) {
      why.set(fact.name, `its check does not find the text in ${fact.check.file} as committed`);
    } else if (commits.some((commit) => commit.at > at && commit.files.some((file) => fact.paths?.some((path) => isUnder(path, file, posix))))) {
      why.set(fact.name, 'a commit changed its paths since it was written');
    } else if (limit !== undefined && now.getTime() - at > limit * DAY_MS) {
      why.set(fact.name, `older than ${limit} days`);
    }
  }
  return why;
}
