/**
 * `rein team copy` (ADR 0023, section 3a): what is in a folder and in no commit, kept as a commit at a reference of its
 * own. git takes the files through an index of this command's, so the files, the branch and what is staged stay as they
 * are. A submodule gets a copy of its own, in its repository, under the same date and time.
 */
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { RefusedError } from '../args.js';
import { runGit, type GitResult } from '../locations.js';

export const COPY_REFS = 'refs/rein/paused';

/** What rein switches off in every git it runs here: the programs that git's settings name for it to run. */
const SWITCHED_OFF = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false'];

/** A file that by its name may hold a secret. */
const SECRET_NAME = /^(\.env.*|.*\.pem|.*\.key|id_.*)$/i;

/** What a folder of one repository has in no copy. */
export interface Left {
  path: string;
  why: string;
}

export interface RepositoryCopy {
  folder: string;
  /** The reference that holds the copy; none when the commits already hold what it would. */
  ref?: string;
  left: Left[];
  /** Why this submodule has no copy. */
  failed?: string;
}

interface GitOptions {
  input?: string;
  index?: string;
}

function git(folder: string, args: readonly string[], options: GitOptions = {}): GitResult {
  // The warnings are read, so git writes them in English.
  return runGit(folder, [...SWITCHED_OFF, ...args], { env: { ...process.env, LC_ALL: 'C' }, ...options });
}

/** `git`, whose failure ends the command. */
function must(folder: string, what: string, args: readonly string[], options: GitOptions = {}): string {
  const run = git(folder, args, options);
  if (!run.ok) throw new RefusedError(`git could not ${what} in ${folder}: ${run.err}`);
  return run.out;
}

/** The pieces of output that git ends with a NUL. */
const pieces = (out: string): string[] => out.split('\0').filter(Boolean);
const nulls = (paths: readonly string[]): string => paths.map((path) => `${path}\0`).join('');
const FROM_INPUT = ['--pathspec-from-file=-', '--pathspec-file-nul'];

/** The repository `cwd` is in, and every submodule checked out below it, outermost first. */
function repositories(cwd: string): { folder: string; unopened: string[] }[] {
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  if (!top.ok) throw new RefusedError(`${cwd} is in no git repository, or in one with no files of its own.`);
  return below(resolve(top.out.replace(/\r?\n$/, '')));
}

function below(folder: string): { folder: string; unopened: string[] }[] {
  const unopened: string[] = [];
  const inner: { folder: string; unopened: string[] }[] = [];
  const links = pieces(must(folder, 'list the files', ['ls-files', '-s', '-z'])).filter((entry) => entry.startsWith('160000 '));
  for (const path of new Set(links.map((entry) => entry.slice(entry.indexOf('\t') + 1)))) {
    const full = join(folder, path);
    if (!lstatSync(full, { throwIfNoEntry: false })?.isDirectory()) continue;
    // git alone makes `.git`, never a clone's files: without it, git would work on whatever the folder holds.
    if (existsSync(join(full, '.git'))) inner.push(...below(full));
    else if (readdirSync(full).length) unopened.push(path);
  }
  return [{ folder, unopened }, ...inner];
}

/** A copy of the index, for git to work on in place of the repository's. */
function ownIndex(folder: string, dir: string): string {
  const index = join(dir, 'index');
  const real = resolve(folder, must(folder, 'find the index', ['rev-parse', '--git-path', 'index']).replace(/\r?\n$/, ''));
  if (existsSync(real)) {
    copyFileSync(real, index);
    // An earlier time than the original's: git then reads again every file changed as the index was written.
    const at = new Date(statSync(real).mtimeMs - 1000);
    utimesSync(index, at, at);
  }
  return index;
}

/** Makes the commit of one repository's folder; undefined when the commits already hold it all. */
function commitFolder(folder: string, index: string, run: string): { commit?: string; left: Left[] } {
  const left: Left[] = [];
  const head = git(folder, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']).out.trim();
  // A file git was told to take as unchanged may have changes that no commit has.
  const assumed = pieces(must(folder, 'list the files', ['ls-files', '-v', '-z'], { index })).filter((entry) => /^[a-z] /.test(entry));
  if (assumed.length) must(folder, 'prepare the copy', ['update-index', '--no-assume-unchanged', '-z', '--stdin'], { index, input: nulls(assumed.map((e) => e.slice(2))) });

  const status = git(folder, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames'], { index });
  if (!status.ok) throw new RefusedError(`git could not read the state of ${folder}: ${status.err}`);
  const changed = pieces(status.out).map((entry) => ({ state: entry.slice(0, 2), path: entry.slice(3) }));
  for (const [, path] of status.err.matchAll(/^warning: could not open directory '(.*)':/gm)) left.push({ path: path!, why: 'rein could not read it' });
  // With every untracked file listed, a folder is listed only when it is a repository.
  const nested = changed.filter((c) => c.state === '??' && c.path.endsWith('/')).map((c) => c.path);
  for (const path of nested) left.push({ path, why: 'a repository of its own' });
  const secrets = changed.map((c) => c.path).filter((path) => !path.endsWith('/') && SECRET_NAME.test(basename(path)));
  for (const path of secrets) left.push({ path, why: 'its name looks like a secret' });

  const out = [...nested.map((path) => path.slice(0, -1)), ...secrets];
  const added = git(folder, ['add', '-A', '--ignore-errors', ...FROM_INPUT], { index, input: nulls(['.', ...out.map((path) => `:(exclude,literal)${path}`)]) });
  // 1: some file was not added, which is listed below. Anything else: nothing can be said to be copied.
  if (added.status !== 0 && added.status !== 1) throw new RefusedError(`git could not copy ${folder}: ${added.err}`);
  // What is staged of a secret goes back to what the last commit has.
  if (secrets.length) {
    const back = head ? ['reset', '-q', head] : ['rm', '--cached', '-q', '-f', '--ignore-unmatch'];
    must(folder, 'leave the secrets out', ['--literal-pathspecs', ...back, ...FROM_INPUT], { index, input: nulls(secrets) });
  }
  const differs = [
    ...pieces(must(folder, 'compare the copy', ['diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=dirty'], { index })),
    ...pieces(must(folder, 'compare the copy', ['ls-files', '-o', '--exclude-standard', '-z'], { index })),
  ];
  for (const path of differs) if (!secrets.includes(path) && !nested.includes(path)) left.push({ path, why: 'rein could not add it' });

  const tree = must(folder, 'write the copy', ['write-tree'], { index }).trim();
  const same = head ? tree === must(folder, 'read the last commit', ['rev-parse', `${head}^{tree}`]).trim() : !must(folder, 'list the copy', ['ls-files'], { index }).trim();
  if (same) return { left };
  const commit = must(folder, 'commit the copy', ['-c', 'user.name=rein', '-c', 'user.email=rein@localhost', 'commit-tree', tree, ...(head ? ['-p', head] : []), '-m', `rein team copy: ${run}`]).trim();
  return { commit, left };
}

const exists = (folder: string, ref: string): boolean => git(folder, ['rev-parse', '-q', '--verify', ref]).ok;

function copyRepository(folder: string, run: string, ref: string): RepositoryCopy {
  const dir = mkdtempSync(join(tmpdir(), 'rein-copy-'));
  try {
    const { commit, left } = commitFolder(folder, ownIndex(folder, dir), run);
    if (!commit) return { folder, left };
    // An empty old value: the reference must not be there, so no copy is ever replaced.
    must(folder, `keep the copy at ${ref}`, ['update-ref', ref, commit, '']);
    if (must(folder, `read ${ref}`, ['rev-parse', '--verify', ref]).trim() !== commit) throw new RefusedError(`git could not keep the copy at ${ref} in ${folder}.`);
    return { folder, ref, left };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Copies the repository `cwd` is in, and each submodule with something in no commit. */
export function copyFolder(cwd: string, run: string, now: Date): RepositoryCopy[] {
  const all = repositories(cwd);
  const time = now.toISOString().replace(/[-:]|\.\d+/g, '');
  let ref = `${COPY_REFS}/${run}/${time}`;
  // One name for every repository, so that the date and time name the whole of one pause's copy.
  for (let n = 2; all.some((r) => exists(r.folder, ref)); n++) ref = `${COPY_REFS}/${run}/${time}-${n}`;

  return all.flatMap(({ folder, unopened }, i) => {
    let made: RepositoryCopy;
    try {
      made = copyRepository(folder, run, ref);
    } catch (err) {
      if (i === 0) throw err;
      return [{ folder, left: [], failed: (err as Error).message }];
    }
    made.left.push(...unopened.map((path) => ({ path, why: 'a submodule that is not checked out' })));
    return i === 0 || made.ref || made.left.length ? [made] : [];
  });
}

/** What `copyFolder` did, in lines. Paths are quoted: a file's name is not rein's text. */
export function copyLines(copies: readonly RepositoryCopy[]): string[] {
  const lines: string[] = [];
  for (const { folder, ref, left, failed } of copies) {
    if (failed) lines.push(`NOT copied: ${folder}. ${failed}`);
    else if (ref) lines.push(`Copied ${folder} to ${ref}. Its files, branch and what is staged are as they were.`);
    else lines.push(`Nothing to copy in ${folder}: ${left.length ? 'apart from what is named below, ' : ''}it is all in commits.`);
    if (left.length) lines.push(`In no copy, in ${folder}:`, ...left.map(({ path, why }) => `  - ${JSON.stringify(path)}: ${why}`));
  }
  lines.push('Files git ignores are in no copy either.');
  if (copies.some((c) => c.ref)) lines.push('A copy stays on this machine: rein sends none, and `git push --all` and `--tags` leave it out; `--mirror` would not.');
  return lines;
}

export interface StoredCopy {
  folder: string;
  ref: string;
  commit: string;
  /** Its date and time, the last part of the reference. */
  time: string;
}

export interface Deletion {
  found: StoredCopy[];
  deleted: StoredCopy[];
}

/** Deletes the copies of run `run`: the one there is, the one of `time`, or all. With several and neither, none. */
export function deleteCopies(cwd: string, run: string, which: { time?: string; all?: boolean }): Deletion {
  const prefix = `${COPY_REFS}/${run}/`;
  const found = repositories(cwd).flatMap(({ folder }) =>
    must(folder, 'list the copies', ['for-each-ref', '--format=%(objectname) %(refname)', prefix])
      .split('\n')
      .filter(Boolean)
      .map((line): StoredCopy => {
        const [commit = '', ref = ''] = line.trim().split(' ');
        return { folder, ref, commit, time: ref.slice(prefix.length) };
      }),
  );
  const only = new Set(found.map((c) => c.time)).size === 1;
  const deleted = found.filter((c) => (which.time ? c.time === which.time : which.all || only));
  for (const { folder, ref, commit } of deleted) must(folder, `delete ${ref}`, ['update-ref', '-d', ref, commit]);
  return { found, deleted };
}

export function deleteLines({ found, deleted }: Deletion, run: string): string[] {
  if (!found.length) return [`There is no copy of team ${run} in this folder.`];
  if (!deleted.length) {
    return [
      `Nothing was deleted. Team ${run} has these copies; name the date and time of one, or pass --all:`,
      ...found.map((c) => `  - ${c.time}  in ${c.folder}`),
    ];
  }
  return [
    ...deleted.map((c) => `Deleted ${c.ref} in ${c.folder} (commit ${c.commit}). To bring it back: git -C "${c.folder}" update-ref ${c.ref} ${c.commit}`),
    'That works until git removes what nothing points to.',
  ];
}
