/**
 * Where a project keeps its own rein files: outside the repository, or in its `.rein/` (ADR 0007).
 * This module reads the choice from `.rein/config.json`, tells whether git ignores `.rein/`, and
 * checks a `.rein/` path before rein writes there. Which mode rein is in also depends on what this
 * machine's user accepted (`projectStorage`, src/project.ts).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { RefusedError } from './args.js';
import { reinPathProblem } from './context.js';
import { git } from './locations.js';
import { writeJsonAtomic } from './fs-util.js';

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
  /** What the file says; `external` when it is missing, has no `storage` key, or cannot be used. */
  mode: StorageMode;
  /** Why the file was not used: it is there, but invalid. */
  error?: string;
  problem?: ConfigProblem;
}

/** Why `config.json` was not used, for the caller to word in the user's language. */
export type ConfigProblem = { file: string; kind: 'unreadable'; message: string } | { file: string; kind: 'json' | 'object' | 'value' };

/** A `.rein` path that `assertReinPath` refuses: `link` (a symbolic link) or `leaves` (a real path outside the project). */
export class PathRefusal extends RefusedError {
  constructor(
    message: string,
    readonly kind: 'link' | 'leaves',
    readonly path: string,
    readonly root: string,
    readonly real?: string,
  ) {
    super(message);
  }
}

/** The file's JSON object: none when the file is missing; an error when it is anything else. */
function readConfig(file: string): { data?: Record<string, unknown>; error?: string; problem?: ConfigProblem } {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return {};
    return { error: `${file}: ${(err as Error).message}`, problem: { file, kind: 'unreadable', message: (err as Error).message } };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: `${file}: not valid JSON`, problem: { file, kind: 'json' } };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: `${file}: not a JSON object`, problem: { file, kind: 'object' } };
  return { data: data as Record<string, unknown> };
}

/** The storage mode `<root>/.rein/config.json` asks for, where `root` is the project's main checkout. Writes nothing. */
export function readStorage(root: string): StorageConfig {
  const file = storageFile(root);
  const { data, error, problem } = readConfig(file);
  if (error) return { mode: 'external', error, problem };
  const value = data?.storage;
  if (value === undefined) return { mode: 'external' };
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
    throw new PathRefusal(`${problem.path} is a symbolic link, and rein does not write through one. Nothing changed.`, 'link', problem.path, root);
  }
  if (problem) {
    throw new PathRefusal(`${problem.path} leaves ${root} (it is ${problem.real}), and rein does not write there. Nothing changed.`, 'leaves', problem.path, root, problem.real);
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
  assertReinPath(root, 'config.json');
  const file = storageFile(root);
  const { data, error } = readConfig(file);
  if (error) throw new RefusedError(`${error}; fix or delete it. Nothing changed.`);
  writeJsonAtomic(file, { ...data, storage: mode });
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
  return git(root, 'ls-files', '--', REIN_DIR) ? 'ignored-tracked' : 'ignored';
}

/**
 * The rule that ignores `.rein/`, as `file:line` (`git check-ignore -v`), or '' when none does or
 * git does not say. Used to tell the user whose rule it is when it is not rein's file.
 */
export function ignoreRule(root: string): string {
  const found = /^(.*?):(\d+):[^\t]*\t/.exec(git(root, 'check-ignore', '-v', '--no-index', '--', `${REIN_DIR}/config.json`));
  return found ? `${found[1]}:${found[2]}` : '';
}

/**
 * Whether a rule from `ignoreRule` (`file:line`) is local to this machine: git's own exclude file, or a global one
 * outside the repository. A `.gitignore` in the working tree travels with the repository.
 */
export function isLocalRule(root: string, rule: string): boolean {
  const file = rule.replace(/:\d+$/, '');
  if (!file) return false;
  const inside = relative(root, resolve(root, file));
  return inside.startsWith('..') || isAbsolute(inside) || inside.split(sep).includes('.git');
}

/** The task boards of a project's runs, ignored by git whatever the rest of `.rein/` does. */
const RUNS_GITIGNORE = '# Written by rein: boards change all the time, so git never sees them.\n*\n';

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
  // Only when missing: the user may have written it differently.
  try {
    writeFileSync(join(runs, '.gitignore'), RUNS_GITIGNORE, { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}

/** The folder of a project's runs in repo mode, `<root>/.rein/runs`, as `prepareRunDir` expects. */
export function runsDir(root: string): string {
  return resolve(root, REIN_DIR, 'runs');
}
