/**
 * `rein team copy` (ADR 0023, section 3a): what is in a folder and in no commit, kept as a commit at a reference of its
 * own. git takes the files through an index of this command's, so the files, the branch and what is staged stay as they
 * are. A submodule gets a copy of its own, in its repository, under the same date and time.
 */
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { SECRET_NAME } from '../fs-util.js';
import { SWITCHED_OFF } from '../git-port.js';
import { runGit, type GitResult } from '../locations.js';
import { refused } from '../say.js';
import { type MenuTexts } from '../menu-texts.js';

export const COPY_REFS = 'refs/rein/paused';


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

/**
 * git here, with `SWITCHED_OFF`. Clean filters stay on by design, as for any `git add`: without them a copy would hold,
 * say, the files git-lfs stores elsewhere.
 */
function git(folder: string, args: readonly string[], options: GitOptions = {}): GitResult {
  // The warnings are read, so git writes them in English.
  return runGit(folder, [...SWITCHED_OFF, ...args], { env: { ...process.env, LC_ALL: 'C' }, ...options });
}

/** What a command of git was for, said when it fails. */
type Step = (steps: MenuTexts['teamErrors']['gitSteps']) => string;

/** `git`, whose failure ends the command. */
function must(folder: string, what: Step, args: readonly string[], options: GitOptions = {}): string {
  const run = git(folder, args, options);
  if (!run.ok) throw refused((t) => t.teamErrors.gitCouldNot(what(t.teamErrors.gitSteps), folder, run.err));
  return run.out;
}

/** The pieces of output that git ends with a NUL. */
const pieces = (out: string): string[] => out.split('\0').filter(Boolean);
const nulls = (paths: readonly string[]): string => paths.map((path) => `${path}\0`).join('');
const FROM_INPUT = ['--pathspec-from-file=-', '--pathspec-file-nul'];

interface Repository {
  folder: string;
  /** Submodules of it whose folder has files and is no repository of its own. */
  unopened: string[];
  /** Why git cannot work in this submodule. */
  broken?: string;
  /** The submodules of it where git cannot work. */
  brokenInside: string[];
}

/** The repository `cwd` is in, and every submodule checked out below it, outermost first. */
function repositories(cwd: string): Repository[] {
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  if (!top.ok) throw refused((t) => t.teamErrors.noRepository(cwd));
  return below(resolve(top.out.replace(/\r?\n$/, '')));
}

function below(folder: string): Repository[] {
  const unopened: string[] = [];
  const brokenInside: string[] = [];
  const inner: Repository[] = [];
  const links = pieces(must(folder, (s) => s.listFiles, ['ls-files', '-s', '-z'])).filter((entry) => entry.startsWith('160000 '));
  for (const path of new Set(links.map((entry) => entry.slice(entry.indexOf('\t') + 1)))) {
    const full = join(folder, path);
    if (!lstatSync(full, { throwIfNoEntry: false })?.isDirectory()) continue;
    // git alone makes `.git`, never a clone's files: without it, git would work on whatever the folder holds.
    if (existsSync(join(full, '.git'))) {
      try {
        inner.push(...below(full));
      } catch (err) {
        inner.push({ folder: full, unopened: [], brokenInside: [], broken: (err as Error).message });
        brokenInside.push(path);
      }
    } else if (readdirSync(full).length) unopened.push(path);
  }
  return [{ folder, unopened, brokenInside }, ...inner];
}

/** A copy of the index, for git to work on in place of the repository's. */
function ownIndex(folder: string, dir: string): string {
  const index = join(dir, 'index');
  const real = resolve(folder, must(folder, (s) => s.findIndex, ['rev-parse', '--git-path', 'index']).replace(/\r?\n$/, ''));
  if (existsSync(real)) {
    copyFileSync(real, index);
    // An earlier time than the original's: git then reads again every file changed as the index was written.
    const at = new Date(statSync(real).mtimeMs - 1000);
    utimesSync(index, at, at);
  }
  return index;
}

/** Whether the folder has something at `path` that can be looked at. One that is there and cannot be is named. */
function present(folder: string, path: string, left: Left[]): boolean {
  try {
    lstatSync(join(folder, path));
    return true;
  } catch (err) {
    if (!['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) left.push({ path, why: 'rein could not read it' });
    return false;
  }
}

/**
 * Makes git look again, in the copy's index, at the files it was told not to look at: they may hold changes. And names
 * each tracked file that cannot be looked at, as git takes some of those for unchanged without a word.
 */
function lookAtEveryFile(folder: string, index: string, left: Left[]): void {
  // `ls-files -v` writes a small letter for assume-unchanged, and `S` for skip-worktree.
  const entries = pieces(must(folder, (s) => s.listFiles, ['ls-files', '-v', '-z'], { index })).map((entry) => ({ tag: entry[0]!, path: entry.slice(2) }));
  const assumed = entries.filter((e) => /[a-z]/.test(e.tag)).map((e) => e.path);
  const there = new Set([...new Set(entries.map((e) => e.path))].filter((path) => present(folder, path, left)));
  // Not the ones that are absent: a sparse checkout leaves files out, and those are not deletions.
  const skipped = entries.filter((e) => /s/i.test(e.tag) && there.has(e.path)).map((e) => e.path);
  for (const [bit, paths] of [['--no-assume-unchanged', assumed], ['--no-skip-worktree', skipped]] as const) {
    if (paths.length) must(folder, (s) => s.prepare, ['update-index', bit, '-z', '--stdin'], { index, input: nulls(paths) });
  }
}

/**
 * git is told not to look at the files inside a submodule, which has its own copy: it then does not fail at a broken
 * submodule further down, and still takes the commit each submodule is at.
 */
const NOT_INSIDE = 'dirty';

/** One file as git has it: its mode and the name of its content. */
interface Version {
  mode: string;
  sha: string;
}

/** What is staged of each file, next to what the last commit has. */
function stagedChanges(folder: string, index: string): Map<string, { committed: Version; staged: Version }> {
  const raw = pieces(must(folder, (s) => s.readStaged, ['diff', '--cached', '--raw', '-z', '--no-renames', '--no-abbrev', `--ignore-submodules=${NOT_INSIDE}`], { index }));
  const found = new Map<string, { committed: Version; staged: Version }>();
  // Two pieces for each file: `:<mode> <mode> <sha> <sha> <letter>`, then its path.
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [from = '', to = '', was = '', is = ''] = raw[i]!.slice(1).split(' ');
    found.set(raw[i + 1]!, { committed: { mode: from, sha: was }, staged: { mode: to, sha: is } });
  }
  return found;
}

/** What is staged of `paths` that the copy, made of the files, does not hold. */
function stagedOnly(folder: string, index: string, paths: readonly string[], before: ReturnType<typeof stagedChanges>): Left[] {
  const copied = new Map<string, Version>();
  for (const entry of pieces(must(folder, (s) => s.listCopy, ['ls-files', '-s', '-z'], { index }))) {
    const [mode = '', sha = ''] = entry.split(' ');
    copied.set(entry.slice(entry.indexOf('\t') + 1), { mode, sha });
  }
  return paths.flatMap((path) => {
    const change = before.get(path);
    if (!change) return [];
    const { committed, staged } = change;
    const file = copied.get(path);
    if (staged.sha !== committed.sha && staged.sha !== file?.sha) return [{ path, why: 'what is staged differs from the file, and the staged version is not copied' }];
    if (staged.mode !== committed.mode && staged.mode !== file?.mode) return [{ path, why: `the file mode that is staged, ${staged.mode}, is not the file's and is not copied; the content is` }];
    return [];
  });
}

/** What is staged of a secret goes back to what the last commit has. */
function unstage(folder: string, index: string, head: string, secrets: readonly string[]): void {
  if (!secrets.length) return;
  const back = head ? ['reset', '-q', head] : ['rm', '--cached', '-q', '-f', '--ignore-unmatch'];
  must(folder, (s) => s.leaveSecrets, ['--literal-pathspecs', ...back, ...FROM_INPUT], { index, input: nulls(secrets) });
}

/** Whether the written `tree` is that of the last commit, or empty in a repository without one. */
function holdsNothingNew(folder: string, index: string, head: string, tree: string): boolean {
  if (head) return tree === must(folder, (s) => s.lastCommit, ['rev-parse', `${head}^{tree}`]).trim();
  return !must(folder, (s) => s.listCopy, ['ls-files'], { index }).trim();
}

/** Makes the commit of one repository's folder; undefined when the commits already hold it all. */
function commitFolder(folder: string, index: string, run: string, broken: readonly string[]): { commit?: string; left: Left[] } {
  const left: Left[] = [];
  const head = git(folder, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']).out.trim();
  lookAtEveryFile(folder, index, left);

  const status = git(folder, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', `--ignore-submodules=${NOT_INSIDE}`], { index });
  if (!status.ok) throw refused((t) => t.teamErrors.noState(folder, status.err));
  const changed = pieces(status.out).map((entry) => ({ state: entry.slice(0, 2), path: entry.slice(3) }));
  for (const [, path] of status.err.matchAll(/^warning: could not open directory '(.*)':/gm)) left.push({ path: path!, why: 'rein could not read it' });
  // With every untracked file listed, a folder is listed only when it is a repository.
  const nested = changed.filter((c) => c.state === '??' && c.path.endsWith('/')).map((c) => c.path);
  for (const path of nested) left.push({ path, why: 'a repository of its own' });
  // `git add` ends at a new file it cannot look at, so such a file is named here and left out of it.
  const unseen = changed.filter((c) => c.state === '??' && !c.path.endsWith('/') && !present(folder, c.path, left)).map((c) => c.path);
  const secrets = changed.map((c) => c.path).filter((path) => !path.endsWith('/') && SECRET_NAME.test(basename(path)));
  for (const path of secrets) left.push({ path, why: 'its name looks like a secret' });
  // The copy takes the file, so what was staged and then changed again is looked at before it is replaced.
  const twice = changed.filter((c) => /^[MAT][MTD]$/.test(c.state) && !secrets.includes(c.path)).map((c) => c.path);
  const before = twice.length ? stagedChanges(folder, index) : undefined;

  const out = [...nested.map((path) => path.slice(0, -1)), ...secrets, ...unseen, ...broken];
  // In a sparse checkout git passes over a file outside what is checked out, unless told otherwise (git 2.34).
  const sparse = git(folder, ['config', '--bool', 'core.sparseCheckout']).out.trim() === 'true' ? ['--sparse'] : [];
  // `core.safecrlf` would end the whole copy over one file's line endings.
  const add = ['-c', 'core.safecrlf=false', '-c', `diff.ignoreSubmodules=${NOT_INSIDE}`, 'add', '-A', '--ignore-errors', ...sparse, ...FROM_INPUT];
  const added = git(folder, add, { index, input: nulls(['.', ...out.map((path) => `:(exclude,literal)${path}`)]) });
  // 1: some file was not added, which is listed below. Anything else: nothing can be said to be copied.
  if (added.status !== 0 && added.status !== 1) throw refused((t) => t.teamErrors.notCopied(folder, added.err));
  unstage(folder, index, head, secrets);
  if (before) left.push(...stagedOnly(folder, index, twice, before));
  const differs = [
    ...pieces(must(folder, (s) => s.compare, ['diff', '--name-only', '-z', '--no-renames', `--ignore-submodules=${NOT_INSIDE}`], { index })),
    ...pieces(must(folder, (s) => s.compare, ['ls-files', '-o', '--exclude-standard', '-z'], { index })),
  ];
  const named = new Set([...secrets, ...nested, ...unseen]);
  for (const path of differs) if (!named.has(path)) left.push({ path, why: 'rein could not add it' });

  const tree = must(folder, (s) => s.writeCopy, ['write-tree'], { index }).trim();
  if (holdsNothingNew(folder, index, head, tree)) return { left };
  const commit = must(folder, (s) => s.commitCopy, ['-c', 'user.name=rein', '-c', 'user.email=rein@localhost', 'commit-tree', tree, ...(head ? ['-p', head] : []), '-m', `rein team copy: ${run}`]).trim();
  return { commit, left };
}

const exists = (folder: string, ref: string): boolean => git(folder, ['rev-parse', '-q', '--verify', ref]).ok;

function copyRepository(folder: string, run: string, ref: string, broken: readonly string[]): RepositoryCopy {
  const dir = mkdtempSync(join(tmpdir(), 'rein-copy-'));
  try {
    const { commit, left } = commitFolder(folder, ownIndex(folder, dir), run, broken);
    if (!commit) return { folder, left };
    // An empty old value: the reference must not be there, so no copy is ever replaced.
    must(folder, (s) => s.keepAt(ref), ['update-ref', ref, commit, '']);
    if (must(folder, (s) => s.readRef(ref), ['rev-parse', '--verify', ref]).trim() !== commit) throw refused((t) => t.teamErrors.notKept(ref, folder));
    return { folder, ref, left };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Copies the repository `cwd` is in, and each submodule with something in no commit. */
export function copyFolder(cwd: string, run: string, now: Date): RepositoryCopy[] {
  const all = repositories(cwd);
  const time = now.toISOString().replaceAll(/[-:]|\.\d+/g, '');
  let ref = `${COPY_REFS}/${run}/${time}`;
  // One name for every repository, so that the date and time name the whole of one pause's copy.
  let n = 2;
  while (all.some((r) => exists(r.folder, ref))) ref = `${COPY_REFS}/${run}/${time}-${n++}`;

  return all.flatMap(({ folder, unopened, broken, brokenInside }, i) => {
    if (broken) return [{ folder, left: [], failed: broken }];
    let made: RepositoryCopy;
    try {
      made = copyRepository(folder, run, ref, brokenInside);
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
  const found = repositories(cwd).filter((r) => !r.broken).flatMap(({ folder }) =>
    must(folder, (s) => s.listCopies, ['for-each-ref', '--format=%(objectname) %(refname)', prefix])
      .split('\n')
      .filter(Boolean)
      .map((line): StoredCopy => {
        const [commit = '', ref = ''] = line.trim().split(' ');
        return { folder, ref, commit, time: ref.slice(prefix.length) };
      }),
  );
  const only = new Set(found.map((c) => c.time)).size === 1;
  const deleted = found.filter((c) => (which.time ? c.time === which.time : which.all || only));
  for (const { folder, ref, commit } of deleted) must(folder, (s) => s.deleteRef(ref), ['update-ref', '-d', ref, commit]);
  return { found, deleted };
}

/** The runs with a copy in the repository `cwd` is in or in a submodule of it, in small letters; none outside git. */
export function copiedRuns(cwd: string): Set<string> {
  let folders = [cwd];
  try {
    folders = repositories(cwd)
      .filter((repository) => !repository.broken)
      .map((repository) => repository.folder);
  } catch {
    // Outside git there is none to find; a repository whose files git cannot list still answers for its references.
  }
  const refs = folders.flatMap((folder) => git(folder, ['for-each-ref', '--format=%(refname)', `${COPY_REFS}/`]).out.split('\n'));
  return new Set(refs.filter(Boolean).map((ref) => ref.slice(COPY_REFS.length + 1).split('/')[0]!.toLowerCase()));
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
