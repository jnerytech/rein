import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { findProjectRoot, readBlock } from './personas.js';
import { contextText, MAX_CONTEXT_FILE_BYTES } from './shared/context-digest.js';

/** Whose context a file is: the user's for every project, the user's for this one, or the repository's. */
export type ContextLayer = 'global' | 'project' | 'repo';

export interface ContextFile {
  path: string;
  layer: ContextLayer;
  lines: number;
  /** The file's text, trimmed: what the session gets. */
  text: string;
}

export interface LoadedContext {
  /** In reading order. */
  files: ContextFile[];
  /** Files that exist but were left out, and why. */
  warnings: string[];
}

/** A session whose context is longer gets a warning; nothing is cut (ADR 0003, section 5). */
export const MAX_CONTEXT_LINES = 80;

/** `root` with links resolved, as project keys and records have it. */
export function realRoot(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return resolve(root); // A folder that is gone has no links left to follow.
  }
}

/** Variables that point git at a repository other than the one of the folder it runs in. */
export const GIT_REPOSITORY_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR'];

/** A line of `git <args>` run in `cwd`, or '' when it fails (no git, or not in a repository). */
export function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  for (const name of GIT_REPOSITORY_ENV) delete env[name];
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

/**
 * The folder whose `.rein/context` a session in `cwd` reads: the current checkout, so a worktree
 * gets its own branch's files; outside git, `findProjectRoot`.
 */
export function checkoutRoot(cwd: string): string {
  return git(cwd, 'rev-parse', '--show-toplevel') || findProjectRoot(cwd);
}

/**
 * The root of the git repository `cwd` is in: its main worktree's, so every worktree of a repository
 * has the same one. `undefined` outside git.
 */
export function repositoryRoot(cwd: string): string | undefined {
  const out = git(cwd, 'rev-parse', '--git-common-dir');
  if (!out) return undefined;
  const common = resolve(realRoot(cwd), out);
  if (basename(common) === '.git') return dirname(common);
  // A submodule's git dir records its main worktree, relative to itself.
  const worktree = git(cwd, 'config', '--file', join(common, 'config'), 'core.worktree');
  if (worktree) return resolve(common, worktree);
  // A bare repository has no main worktree, so it stands for itself.
  if (git(cwd, 'config', '--get', 'core.bare') === 'true') return common;
  // With --separate-git-dir git records the main worktree nowhere: each checkout has its own key.
  return git(cwd, 'rev-parse', '--show-toplevel') || undefined;
}

/**
 * The folder that identifies the project of a session in `cwd`, for `projectKey` (ADR 0003,
 * section 2). In git it is the main worktree's root, so every worktree of a repository shares one
 * key; outside git, `findProjectRoot`.
 */
export function contextRoot(cwd: string): string {
  return repositoryRoot(cwd) ?? findProjectRoot(cwd);
}

/**
 * The `.rein/` folder a session in `cwd` reads the repository's shared files from (context, personas,
 * saved teams): its own checkout's, else, in a linked worktree that lacks it (git ignores `.rein/`, so
 * a worktree does not get it), the main checkout's (ADR 0007, section 4).
 */
export function projectReinDir(cwd: string): string {
  const root = findProjectRoot(cwd);
  const own = join(root, '.rein');
  // A linked worktree or a submodule has `.git` as a file; any other checkout is its own main one.
  if (existsSync(own) || !statSync(join(root, '.git'), { throwIfNoEntry: false })?.isFile()) return own;
  return join(repositoryRoot(root) ?? root, '.rein');
}

/** The name in a project's key and record: its folder's, or, for a bare repository in a dot folder (`shop/.bare`), the one above. */
export function projectName(root: string): string {
  const path = realRoot(root);
  const hidden = basename(path).startsWith('.') && git(path, 'rev-parse', '--is-bare-repository') === 'true';
  return basename(hidden ? dirname(path) : path);
}

/**
 * The folder name of a project's private context: `<name>-<8 hex of sha256 of the real path>`, e.g.
 * `shop-3fa9c1e2`. The format must not change: it is how users' files are found. A later `attempt`
 * gives another key of the same format, for a folder whose own is taken (see `lookupProject`).
 */
export function projectKey(root: string, attempt = 1): string {
  const path = realRoot(root);
  const seed = attempt === 1 ? path : `${path}\0${attempt}`;
  return `${projectName(path)}-${createHash('sha256').update(seed).digest('hex').slice(0, 8)}`;
}

/** rein's folder in the user's configuration. */
export function reinConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config'), 'rein');
}

/** Where each layer's files are, from general to specific: the order they are read in. The repository's are `checkout`'s, or the main checkout's when `checkout` has no `.rein/`. */
export function contextDirs(checkout: string, key: string, env: NodeJS.ProcessEnv = process.env): [ContextLayer, string][] {
  const config = reinConfigDir(env);
  return [
    ['global', join(config, 'context')],
    ['project', join(config, 'projects', key, 'context')],
    ['repo', join(projectReinDir(checkout), 'context')],
  ];
}

/**
 * A context file's text, trimmed; undefined when there is none. Throws for one that is there but
 * cannot be used.
 */
export function readContextFile(path: string): string | undefined {
  try {
    const stat = statSync(path);
    // A link to a device would never end.
    if (!stat.isFile()) throw new Error('not a file');
    // Most likely a log pasted by mistake.
    if (stat.size > MAX_CONTEXT_FILE_BYTES) throw new Error('over 64 KB');
    const content = readFileSync(path, 'utf8');
    const text = contextText(content);
    // Claude would not start with one. A UTF-16 file has them.
    if (text === undefined && content.includes('\0')) throw new Error('has a NUL byte');
    return text;
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw err;
  }
}

export function lineCount(text: string): number {
  return text.split('\n').length;
}

export function linesLabel(lines: number): string {
  return `${lines} line${lines === 1 ? '' : 's'}`;
}

/** Where a session of `persona` can take context from, in reading order, whether the files are there or not. */
export function contextPaths(checkout: string, key: string, persona: string, env: NodeJS.ProcessEnv = process.env): [ContextLayer, string][] {
  return contextDirs(checkout, key, env).flatMap(([layer, dir]) =>
    [...new Set(['all', persona])].map((name): [ContextLayer, string] => [layer, join(dir, `${name}.md`)]),
  );
}

/**
 * A session's project context (ADR 0003, section 1), from general to specific: the user's for every
 * project, the user's for this one (`key`), then the repository's under `checkout`; in each, `all.md`
 * and then `<persona>.md`. Missing and empty files are skipped.
 */
export function loadContext(checkout: string, key: string, persona: string, env: NodeJS.ProcessEnv = process.env): LoadedContext {
  const files: ContextFile[] = [];
  const warnings: string[] = [];
  for (const [layer, path] of contextPaths(checkout, key, persona, env)) {
    try {
      const text = readContextFile(path);
      if (text !== undefined) files.push({ path, layer, lines: lineCount(text), text });
    } catch (err) {
      warnings.push(`skipping context file ${path}: ${(err as Error).message}`);
    }
  }
  return { files, warnings };
}

/** `path` with the user's home written as `~`. */
function tildePath(path: string, env: NodeJS.ProcessEnv): string {
  const home = env.HOME || homedir();
  return path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path;
}

/**
 * What a session's system prompt gets from `files`: a header in `lang` that names them, so the model
 * can cite them, then their texts. '' without files.
 */
export function contextBlock(files: ContextFile[], lang: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!files.length) return '';
  const sources = files.map((file) => tildePath(file.path, env)).join(', ');
  const header = readBlock('project-context', lang).replace('{{FILES}}', () => sources);
  return [header, ...files.map((file) => file.text)].join('\n\n');
}
