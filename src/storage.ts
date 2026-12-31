/**
 * Where a project keeps its own rein files: in its `.rein/` or outside the repository (ADR 0007,
 * ADR 0011). This module reads the choice from `.rein/config.json`, tells whether git ignores
 * `.rein/`, writes the `.gitignore` files rein keeps git out with, and checks a `.rein/` path before
 * rein writes there. Where the context and the ADRs go also depends on what this machine's user
 * chose to track (`projectStorage`, src/project.ts).
 */
import { linkSync, lstatSync, mkdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { RefusedError, type Worded } from './errors.js';
import { MENU_TEXTS } from './menu-texts.js';
import { reinPathProblem } from './rein-path.js';
import { isUnder } from './file-place.js';
import { git, gitPlace, ignoresAll, runGit } from './locations.js';
import { readRegular, removeFile, tempPathOf, writeFileAtomic, writeJsonAtomic, writeNewFile } from './fs-util.js';
import { refused } from './say.js';

/** `external`: rein's project files are in the user's folders (today's way); `repo`: in `.rein/` of the repository. */
export const STORAGE_MODES = ['external', 'repo'] as const;
export type StorageMode = (typeof STORAGE_MODES)[number];

export function isStorageMode(value: unknown): value is StorageMode {
  return (STORAGE_MODES as readonly unknown[]).includes(value);
}

/** The folder in a project that holds what the repository shares with rein. */
export const REIN_DIR = '.rein';

/** `<root>/.rein/config.json`: the project's choice, meant to be committed. */
export function storageFile(root: string): string {
  return join(root, REIN_DIR, 'config.json');
}

export interface StorageConfig {
  /**
   * What the file says. Without a file, or a `storage` key: `repo` in a git work tree, else
   * `external`. `external` too when the file cannot be used.
   */
  mode: StorageMode;
  /** Why the file was not used: it is there, but invalid. */
  error?: string;
  problem?: ConfigProblem;
}

/** Why `config.json` was not used, for the caller to word in the user's language. */
export type ConfigProblem = { file: string; kind: 'unreadable'; message: string } | { file: string; kind: 'json' | 'object' | 'value' | 'board' | 'specs' };

/** A `.rein` path that `assertReinPath` refuses: `link` (a symbolic link) or `leaves` (a real path outside the project). */
export class PathRefusal extends RefusedError {
  readonly kind: 'link' | 'leaves';
  readonly path: string;
  readonly root: string;
  readonly real?: string;

  constructor(worded: Worded, kind: 'link' | 'leaves', path: string, root: string, real?: string) {
    super(worded(MENU_TEXTS.en), worded);
    this.kind = kind;
    this.path = path;
    this.root = root;
    this.real = real;
  }
}

/** The file's JSON object: none when the file is missing; an error when it is anything else. */
function readConfig(file: string): { data?: Record<string, unknown>; error?: string; problem?: ConfigProblem } {
  let text: string;
  try {
    text = readRegular(file).toString('utf8');
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return {};
    return { error: `${file}: ${(err as Error).message}`, problem: { file, kind: 'unreadable', message: (err as Error).message } };
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { error: `${file}: not valid JSON`, problem: { file, kind: 'json' } };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: `${file}: not a JSON object`, problem: { file, kind: 'object' } };
  return { data: data as Record<string, unknown> };
}

/** Whether `root` is in a git work tree: not outside git, and not a bare repository. */
export function inWorkTree(root: string): boolean {
  return gitPlace(root, 'rev-parse', '--is-inside-work-tree') === 'true';
}

/** The storage mode of the project whose main checkout is `root`, as `<root>/.rein/config.json` has it. Writes nothing. */
export function readStorage(root: string): StorageConfig {
  const file = storageFile(root);
  const { data, error, problem } = readConfig(file);
  if (error) return { mode: 'external', error, problem };
  const value = data?.storage;
  if (value === undefined) return { mode: inWorkTree(root) ? 'repo' : 'external' };
  if (!isStorageMode(value)) return { mode: 'external', error: `${file}: "storage" must be "external" or "repo"`, problem: { file, kind: 'value' } };
  return { mode: value };
}

/**
 * Refuses to go on when `.rein`, or the folders and file below it that `parts` name, is a symbolic
 * link or has a real path outside `root`: git commits links, so a repository could point them
 * anywhere (ADR 0007, section 4). What does not exist yet is fine, since it is about to be made.
 */
export function assertReinPath(root: string, ...parts: string[]): void {
  const problem = reinPathProblem(root, ...parts);
  if (problem?.reason === 'link') {
    throw new PathRefusal((t) => t.contextErrors.link(problem.path), 'link', problem.path, root);
  }
  if (problem) {
    throw new PathRefusal((t) => t.contextErrors.leaves(problem.path, root, String(problem.real)), 'leaves', problem.path, root, problem.real);
  }
}

/** `assertReinPath` for the file `parts` name in a layer's folder, `<root>/.rein/<kind>` (`layerDir`). */
export function assertReinLayerPath(layerDir: string, ...parts: string[]): void {
  assertReinPath(dirname(dirname(layerDir)), basename(layerDir), ...parts);
}

/**
 * Records the mode in `<root>/.rein/config.json`, keeping every other key the file has. Refuses a
 * file that is not valid JSON (the user can fix it) and a `.rein` that `assertReinPath` refuses.
 */
export function writeStorage(root: string, mode: StorageMode): void {
  writeConfig(root, { storage: mode });
}

function writeConfig(root: string, fields: Record<string, string>): void {
  assertReinPath(root, 'config.json');
  const file = storageFile(root);
  const { data, problem } = readConfig(file);
  if (problem) {
    throw refused(({ contextErrors: t }) => {
      if (problem.kind === 'unreadable') return t.configUnread(file, problem.message);
      return problem.kind === 'json' ? t.configNotJson(file) : t.configNotObject(file);
    });
  }
  writeJsonAtomic(file, { ...data, ...fields });
}

export const BOARD_MODES = ['run', 'project'] as const;
export const SPECS_MODES = ['ignored', 'tracked'] as const;

/** Which board a team gets: its own, or the one the project's teams share (ADR 0011, section 4). */
export type BoardMode = (typeof BOARD_MODES)[number];
/** What git does with the specs (ADR 0011, section 3). */
export type SpecsMode = (typeof SPECS_MODES)[number];

export function isBoardMode(value: unknown): value is BoardMode {
  return BOARD_MODES.includes(value as BoardMode);
}

export function isSpecsMode(value: unknown): value is SpecsMode {
  return SPECS_MODES.includes(value as SpecsMode);
}

/** A key of `<root>/.rein/config.json` with a few values, the first of which is the default. */
function readChoice<T extends string>(root: string, key: 'board' | 'specs', values: readonly [T, ...T[]]): { mode: T; problem?: ConfigProblem } {
  const file = storageFile(root);
  // A file that cannot be read at all is `readStorage`'s to report.
  const value = readConfig(file).data?.[key];
  if (value === undefined) return { mode: values[0] };
  return values.includes(value as T) ? { mode: value as T } : { mode: values[0], problem: { file, kind: key } };
}

export const readBoardMode = (root: string): { mode: BoardMode; problem?: ConfigProblem } => readChoice(root, 'board', BOARD_MODES);
/** What the file asks for: whether git tracks the specs takes this machine's choice too (`specsTracked`). */
export const readSpecsMode = (root: string): { mode: SpecsMode; problem?: ConfigProblem } => readChoice(root, 'specs', SPECS_MODES);

/** Records the `board` or `specs` key, keeping every other one the file has. */
export function writeChoice(root: string, choice: { board: BoardMode } | { specs: SpecsMode }): void {
  writeConfig(root, choice);
}

/**
 * What git says about `.rein/`: `tracked` (rein's files show in `git status`, or the project is not
 * in git), `ignored`, or `ignored-tracked` (a rule ignores it, but some of its files are tracked
 * still, so edits to those show) (ADR 0007, section 3).
 */
export type IgnoreState = 'tracked' | 'ignored' | 'ignored-tracked';

/** Of the repository at `root`: `check-ignore --no-index` asks the rules even about a file that is tracked. */
export function ignoreState(root: string): IgnoreState {
  if (!git(root, 'check-ignore', '--no-index', '--', `${REIN_DIR}/config.json`)) return 'tracked';
  return tracksReinFiles(root) ? 'ignored-tracked' : 'ignored';
}

/**
 * Whether git would see `file` of `.rein/` once a switch wrote rein's `.gitignore` (`true`), removed it (`false`) or left
 * things as they are. With no file there, rein writes one before anything gets in, unless this machine tracks `.rein/`.
 */
export function gitWouldSee(root: string, file: string, gitignore: boolean | undefined, tracking: boolean): boolean {
  if (!inWorkTree(root)) return false;
  const path = relative(root, file);
  // A tracked file shows whatever a rule says, deleted ones too.
  if (git(root, '--literal-pathspecs', 'ls-files', '--', path)) return true;
  const ours = ignoreFileOf(root);
  // rein's file goes. A rule of another's that names the folder still hides it: one inside the folder does not answer for it.
  if (gitignore === false && ours === 'rein') return !git(root, 'check-ignore', '--', REIN_DIR) && !othersRule(root, path);
  if (ours === 'none' && (gitignore ?? !tracking)) return false;
  return !git(root, 'check-ignore', '--', path);
}

/**
 * The rule that ignores `.rein/`, as `file:line` (`git check-ignore -v`), or '' when none does or
 * git does not say. Used to tell the user whose rule it is when it is not rein's file.
 */
export function ignoreRule(root: string): string {
  return ruleFor(root, `${REIN_DIR}/config.json`);
}

/**
 * The rule that ignores `path`, as `file:line`, or ''. `-z` (which git takes only with `--stdin`) gives the file as it is
 * named: without it git quotes and escapes a name with a backslash, a quote or a letter beyond ASCII.
 */
function ruleFor(root: string, path: string): string {
  const run = runGit(root, ['check-ignore', '-v', '-z', '--no-index', '--stdin'], { input: `${path}\0` });
  const [file, line] = run.ok ? run.out.split('\0') : [];
  return file && line ? `${file}:${line}` : '';
}

/**
 * The rule that still hides `path` once rein takes its own away, as `file:line`, or ''. A `.gitignore` of rein's in
 * `.rein/` or in `.rein/specs/` goes with the change that asks; that of another folder, such as the logs', stays.
 */
export function othersRule(root: string, path: string): string {
  const run = runGit(root, ['check-ignore', '-v', '-z', '--no-index', '--stdin'], { input: `${path}\0` });
  const [file, line, pattern] = run.ok ? run.out.split('\0') : [];
  if (!file || !line || pattern?.startsWith('!')) return '';
  const isGoing = file === `${REIN_DIR}/.gitignore` || file === `${REIN_DIR}/specs/.gitignore`;
  return isGoing && isReinsFile(join(root, file)) ? '' : `${file}:${line}`;
}

/** A file rein wrote and nobody changed the first line of. */
function isReinsFile(file: string): boolean {
  try {
    return readRegular(file).toString('utf8').split('\n', 1)[0] === REIN_MARK;
  } catch {
    return false;
  }
}

/**
 * Whether a rule from `ignoreRule` (`file:line`) is local to this machine: git's own exclude file, or a global one
 * outside the repository. A `.gitignore` in the working tree travels with the repository.
 */
export function isLocalRule(root: string, rule: string): boolean {
  const file = rule.replace(/:\d+$/, '');
  if (!file) return false;
  const path = resolve(root, file);
  return !isUnder(root, path) || relative(root, path).split(sep).includes('.git');
}

/** The first line of every `.gitignore` rein writes: rein edits or deletes no file without it (ADR 0011, section 3). */
const REIN_MARK = '# Written by rein';

/** `.rein/.gitignore`: it ignores itself too, so it stays on this machine. */
const REIN_GITIGNORE = `${REIN_MARK}\n# git ignores .rein/ on this machine. To track it: rein project store --no-gitignore\n*\n`;

/** The same, but for the specs, which this machine chose to have git track (ADR 0011, section 3). */
const REIN_GITIGNORE_SPECS = `${REIN_GITIGNORE}!specs/\n!specs/**\n`;

/** The task boards of a project's runs, ignored by git whatever the rest of `.rein/` does. */
const RUNS_GITIGNORE = `${REIN_MARK}\n# Boards change all the time, so git never sees them.\n*\n`;

/** `.rein/specs/.gitignore`: ignored whatever the rest of `.rein/` does (ADR 0011, section 1). */
const SPECS_GITIGNORE = `${REIN_MARK}\n# git does not see the specs.\n*\n`;

/**
 * `.rein/memory/.gitignore`: the notes of sessions and the candidates stay on this machine; git sees the reviewed facts
 * where it sees `.rein/` at all (ADR 0026, section 1). `keepsOut` accepts this text alone of those that let a file in.
 */
const MEMORY_GITIGNORE =
  `${REIN_MARK}\n# git sees the reviewed facts of this folder, where it sees .rein/ at all, and nothing else.\n` +
  '*\n!.gitignore\n!.gitattributes\n!INDEX.md\n!facts/\n!facts/*.md\n!archive/\n!archive/*.md\n';
/** Two reviews on two branches add lines to the index, and both are kept. */
const MEMORY_GITATTRIBUTES = 'INDEX.md merge=union\n';
/** What of `.rein/memory/` a repository may have committed: what the reviews keep, and the two files that say so. */
const REVIEWED = /^\.rein\/memory\/(?:\.gitignore|\.gitattributes|INDEX\.md|(?:facts|archive)\/[a-z0-9][a-z0-9-]*\.md)$/;

/** `.rein/research/.gitignore`: the researcher's reports stay on this machine (ADR 0011, section 2). */
const RESEARCH_GITIGNORE = `${REIN_MARK}\n# git does not see the research reports.\n*\n`;

/** The folders of `.rein/` that git never sees, whatever it does with the rest (ADR 0011, section 1). */
const SELF_IGNORED = { specs: SPECS_GITIGNORE, boards: RUNS_GITIGNORE, board: RUNS_GITIGNORE, memory: MEMORY_GITIGNORE, research: RESEARCH_GITIGNORE } as const;

export type SelfIgnored = keyof typeof SELF_IGNORED;

export const SELF_IGNORED_FOLDERS = Object.keys(SELF_IGNORED) as SelfIgnored[];

/**
 * Makes git leave out what is in `folder`, `.rein/worktrees` (ADR 0005, section 9.6). Not one of `SELF_IGNORED`:
 * `rein project store` never moves the worktrees.
 */
export function ignoreWorktrees(folder: string): void {
  writeNew(join(folder, '.gitignore'), `${REIN_MARK}\n# git does not see the members' worktrees.\n*\n`);
}

/** `.rein/.gitignore`: not there, one rein wrote, or the user's own. */
export type IgnoreFile = 'none' | 'rein' | 'edited';

export function ignoreFileOf(root: string): IgnoreFile {
  try {
    return readRegular(join(root, REIN_DIR, '.gitignore')).toString('utf8').split('\n', 1)[0] === REIN_MARK ? 'rein' : 'edited';
  } catch {
    return 'none';
  }
}

/** Writes rein's `.rein/.gitignore` when there is none; false when one is there already. Refuses a link in the way. */
export function writeReinIgnore(root: string, specs = false): boolean {
  assertReinPath(root, '.gitignore');
  mkdirSync(join(root, REIN_DIR), { recursive: true });
  return writeNew(join(root, REIN_DIR, '.gitignore'), specs ? REIN_GITIGNORE_SPECS : REIN_GITIGNORE);
}

/** Has rein's own `.rein/.gitignore`, when there is one, leave the specs out or let git see them. */
export function syncReinIgnore(root: string, specs: boolean): void {
  assertReinPath(root, '.gitignore');
  if (ignoreFileOf(root) === 'rein') writeFileAtomic(join(root, REIN_DIR, '.gitignore'), specs ? REIN_GITIGNORE_SPECS : REIN_GITIGNORE);
}

/** Deletes rein's `.rein/specs/.gitignore`, so git sees the specs; one the user wrote stays. */
export function unignoreSpecs(root: string): void {
  assertReinPath(root, 'specs', '.gitignore');
  const file = join(root, REIN_DIR, 'specs', '.gitignore');
  let text: string;
  try {
    text = readRegular(file).toString('utf8');
  } catch {
    return;
  }
  if (text.split('\n', 1)[0] === REIN_MARK) unlinkSync(file);
}

/** The rule that keeps git from a new spec of `root`'s `.rein/specs`, as `file:line`, or '' when git would see it. */
export function specsIgnoreRule(root: string): string {
  const spec = `${REIN_DIR}/specs/SP-00-any.md`;
  if (!git(root, 'check-ignore', '--no-index', '--', spec)) return '';
  return ruleFor(root, spec) || REIN_DIR;
}

/** `git ls-files` of `paths` from `root`, each name as it is: without `-z` git quotes one with an accent, a quote or a backslash. */
function listTracked(root: string, ...paths: string[]): string[] {
  const run = runGit(root, ['ls-files', '-z', '--', ...paths]);
  return run.ok ? run.out.split('\0').filter(Boolean) : [];
}

/** Those of `files`, paths under `root`, that a rule keeps out of git. One git tracks is never among them. */
export function keptOutOfGit(root: string, files: readonly string[]): Set<string> {
  if (!files.length) return new Set();
  const names = files.map((file) => relative(root, file).split(sep).join('/'));
  const run = runGit(root, ['check-ignore', '-z', '--stdin'], { input: `${names.join('\0')}\0` });
  const ignored = new Set(run.out.split('\0'));
  return new Set(files.filter((_, at) => ignored.has(names[at]!)));
}

/** The files of `.rein/personas` that git tracks, from `root`. */
export function trackedPersonas(root: string): string[] {
  return listTracked(root, `${process.platform === 'win32' ? ':(icase)' : ''}${REIN_DIR}/personas`);
}

/** The files of `.rein/specs` that git tracks, from `root`. */
export function trackedSpecs(root: string): string[] {
  // On Windows git keeps the capitals a file was added with, while the disk finds it under any.
  return listTracked(root, `${process.platform === 'win32' ? ':(icase)' : ''}${REIN_DIR}/specs`);
}

/** The file or folder a path names, as the disk has it; undefined when there is none. */
function identity(path: string): string | undefined {
  try {
    const { dev, ino } = lstatSync(path, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return undefined;
  }
}

/**
 * What git tracks in `.rein/<name>`, as `.rein/<name>/<file>`; as `.rein/<name>` when it tracks the folder as a whole,
 * which a submodule at it or at `.rein` does. The disk says what is in the folder, not the spelling git has: some disks
 * open `.rein/Memory` as `.rein/memory`.
 */
function trackedIn(root: string, name: 'memory' | 'research'): string[] {
  const rein = identity(join(root, REIN_DIR));
  if (rein === undefined) return [];
  const folder = identity(join(root, REIN_DIR, name));
  const seen = new Map<string, boolean>();
  const isRein = (name: string): boolean => {
    let is = seen.get(name);
    if (is === undefined) {
      is = identity(join(root, name)) === rein;
      seen.set(name, is);
    }
    return is;
  };
  const whole = `${REIN_DIR}/${name}`;
  return listTracked(root).flatMap((path) => {
    const [first = '', second, ...rest] = path.split('/');
    if (!isRein(first)) return [];
    if (second === undefined) return [whole];
    if (folder === undefined || identity(join(root, first, second)) !== folder) return [];
    return [[whole, ...rest].join('/')];
  });
}

/** All git tracks in the memory: what a move of the project's files leaves where it is. */
export const trackedMemory = (root: string): string[] => trackedIn(root, 'memory');
/** What git tracks there that is not a reviewed fact's: with any of it, rein neither reads nor writes notes (ADR 0026, section 5). */
export const trackedNotes = (root: string): string[] => trackedMemory(root).filter((file) => !REVIEWED.test(file));
export const trackedResearch = (root: string): string[] => trackedIn(root, 'research');

/**
 * Writes `text` in `file` unless something is there: the user may have written it differently. False then.
 * The file appears with its text, by a hard link to a temporary file: another rein that reads a `.gitignore` while it
 * is created and still empty takes it to let git in, and puts its files in another folder. A disk with no hard links
 * gets the file written in place.
 */
export function writeNew(file: string, text: string, link: typeof linkSync = linkSync): boolean {
  if (lstatSync(file, { throwIfNoEntry: false })) return false;
  const tmp = tempPathOf(file);
  try {
    writeNewFile(tmp, text);
    try {
      link(tmp, file);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw err;
      writeNewFile(file, text);
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    return false;
  } finally {
    try {
      removeFile(tmp);
    } catch {
      // Never made, or Windows still holds it: nothing reads what is left, and the file is written.
    }
  }
}

/**
 * The files git tracks in `<root>/.rein/`, the specs apart: a project may track those alone, and
 * that says nothing of the rest (ADR 0011, section 3).
 */
export function trackedReinFiles(root: string): string[] {
  return listTracked(root, REIN_DIR, `:(exclude)${REIN_DIR}/specs`);
}

export function tracksReinFiles(root: string): boolean {
  return trackedReinFiles(root).length > 0;
}

/** Whether a rule makes git leave the file at `path` out: false for one git tracks already, and outside git. */
export function isIgnored(path: string): boolean {
  return git(dirname(path), 'check-ignore', '--', basename(path)) !== '';
}

/** Whether `workDir` is a run's folder under a project's `.rein/runs`, the kind `prepareRunDir` makes. */
export function isRepoRunDir(workDir: string): boolean {
  const runs = dirname(workDir);
  return basename(runs) === 'runs' && basename(dirname(runs)) === REIN_DIR;
}

/**
 * Makes a run's work folder `<root>/.rein/runs/<run>` (`workDir`), after the symbolic-link checks,
 * with the `.gitignore` of `.rein/runs/` that keeps boards out of commits (ADR 0007, section 4).
 */
export function prepareRunDir(workDir: string): void {
  if (!isRepoRunDir(workDir)) throw new Error(`${workDir} is not a run folder under .rein/runs`);
  const runs = dirname(workDir);
  const root = dirname(dirname(runs));
  assertReinPath(root, 'runs', basename(workDir));
  mkdirSync(workDir, { recursive: true });
  writeNew(join(runs, '.gitignore'), RUNS_GITIGNORE);
}

/** The folder of a project's runs in repo mode, `<root>/.rein/runs`, as `prepareRunDir` expects. */
export function runsDir(root: string): string {
  return resolve(root, REIN_DIR, 'runs');
}

/**
 * Whether git leaves out whatever rein puts in `folder`: it has no `.gitignore` yet, so rein writes its
 * own, or the one there ignores everything. A repository can commit another one (ADR 0011, section 2).
 */
export function keepsOut(folder: string): boolean {
  let text: string;
  try {
    text = readRegular(join(folder, '.gitignore')).toString('utf8');
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT';
  }
  if (basename(folder) === 'memory' && text.replaceAll('\r\n', '\n') === MEMORY_GITIGNORE) return true;
  return ignoresAll(text);
}

/** Whether `dir` is a project's `.rein/specs`, the folder `prepareSpecsDir` makes. */
export function isRepoSpecsDir(dir: string): boolean {
  return isAbsolute(dir) && resolve(dir) === dir && basename(dir) === 'specs' && basename(dirname(dir)) === REIN_DIR;
}

/**
 * Makes a project's `.rein/specs`, after the symbolic-link checks, with the `.gitignore` that keeps
 * git out of it, unless the specs are `tracked`.
 */
export function prepareSpecsDir(dir: string, tracked = false): void {
  if (!isRepoSpecsDir(dir)) throw new Error(`${dir} is not a project's .rein/specs folder`);
  const root = dirname(dirname(dir));
  if (!tracked) {
    prepareSelfIgnored(root, 'specs');
    return;
  }
  assertReinPath(root, 'specs');
  mkdirSync(dir, { recursive: true });
}

/** Whether `dir` is a project's `.rein/board`, the folder of the board its teams share. */
export function isRepoBoardDir(dir: string): boolean {
  return isAbsolute(dir) && resolve(dir) === dir && basename(dir) === 'board' && basename(dirname(dir)) === REIN_DIR;
}

/** Makes a project's `.rein/board`, after the symbolic-link checks, with the `.gitignore` that keeps git out of it. */
export function prepareBoardDir(dir: string): void {
  if (!isRepoBoardDir(dir)) throw new Error(`${dir} is not a project's .rein/board folder`);
  prepareSelfIgnored(dirname(dirname(dir)), 'board');
}

/** Makes `<root>/.rein/<folder>`, after the symbolic-link checks, with the `.gitignore` that keeps git out of it. */
export function prepareSelfIgnored(root: string, folder: SelfIgnored): string {
  assertReinPath(root, folder, '.gitignore');
  const dir = join(root, REIN_DIR, folder);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, '.gitignore');
  // The one rein wrote before the reviews hid the facts: rein's own file is replaced, and no other.
  if (!writeNew(file, SELF_IGNORED[folder]) && folder === 'memory' && isOlderOwn(file)) writeFileAtomic(file, MEMORY_GITIGNORE);
  if (folder === 'memory') {
    assertReinPath(root, folder, '.gitattributes');
    writeNew(join(dir, '.gitattributes'), MEMORY_GITATTRIBUTES);
  }
  return dir;
}

/** Whether the `.gitattributes` of a memory folder says something else than what rein writes there. */
export function editedAttributes(folder: string): boolean {
  try {
    return readRegular(join(folder, '.gitattributes')).toString('utf8').replaceAll('\r\n', '\n') !== MEMORY_GITATTRIBUTES;
  } catch {
    return false;
  }
}

function isOlderOwn(file: string): boolean {
  try {
    const text = readRegular(file).toString('utf8');
    return text.startsWith(`${REIN_MARK}\n`) && text.replaceAll('\r\n', '\n') !== MEMORY_GITIGNORE;
  } catch {
    return false;
  }
}
