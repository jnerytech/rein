/**
 * Where things live: rein's folders in the user's configuration and state, the project root of a
 * folder, and the one way rein asks git about a repository (ADR 0003, notes of 2026-12-11).
 * `XDG_CONFIG_HOME` and `XDG_STATE_HOME` win when set; otherwise the folders sit under `home()`.
 * Every other module builds its own paths from these roots.
 */
import { spawnSync } from 'node:child_process';
import { ended, timeLeft } from './deadline.js';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { programPath } from './program-path.js';

/** The user's home folder. */
export function home(): string {
  return homedir();
}

/** rein's folder in the user's configuration. */
export function reinConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_CONFIG_HOME || join(home(), '.config'), 'rein');
}

/** rein's folder in the user's state: `teams/` below it holds the team runs (`stateDir` in `team/registry.ts`). */
export function reinStateDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_STATE_HOME || join(home(), '.local', 'state'), 'rein');
}

/**
 * Variables that point git at a repository, an index or an object store other than the ones of the
 * folder it runs in (what `git rev-parse --local-env-vars` lists, less the configuration ones: those
 * are the user's choices, not a place: `GIT_CONFIG`, `GIT_CONFIG_PARAMETERS` and `GIT_CONFIG_COUNT` stay,
 * so leave them out of this list). A git hook sets some of them for the commands it runs.
 */
export const GIT_REPOSITORY_ENV = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_DIR',
  'GIT_GRAFT_FILE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_OBJECT_DIRECTORY',
  'GIT_PREFIX',
  'GIT_REPLACE_REF_BASE',
  'GIT_SHALLOW_FILE',
  'GIT_WORK_TREE',
];

/** Removes `GIT_REPOSITORY_ENV` from `env`: what runs with it works on the repository of the folder it is in. */
export function dropGitRepositoryEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const name of GIT_REPOSITORY_ENV) delete env[name];
}

export interface GitResult {
  ok: boolean;
  /** The exit status; `null` when git did not run to its end (not installed, killed, or past `timeout`). */
  status?: number | null;
  /** Standard output, as is. */
  out: string;
  /** Standard error, trimmed, for a message. */
  err: string;
}

/**
 * Runs `git -C <cwd> <args>` with `input` on its standard input (and, with `timeout`, killed after that many milliseconds), in `env` less `GIT_REPOSITORY_ENV`:
 * git works on the repository of `cwd`, whatever rein inherited. `index` is the index file it works on in place of the
 * repository's.
 */
export function runGit(cwd: string, args: readonly string[], opts: { env?: NodeJS.ProcessEnv; input?: string; timeout?: number; index?: string } = {}): GitResult {
  const env = { ...(opts.env ?? process.env) };
  dropGitRepositoryEnv(env);
  if (opts.index !== undefined) env.GIT_INDEX_FILE = opts.index;
  const program = programPath('git', env);
  if (program === undefined) return { ok: false, status: null, out: '', err: 'git was not found in a folder that PATH names in full' };
  const run = spawnSync(program, ['-C', cwd, ...args], { encoding: 'utf8', env, input: opts.input, maxBuffer: 1 << 26, timeout: opts.timeout ?? timeLeft(), killSignal: 'SIGKILL' });
  ended(run.error);
  return { ok: run.status === 0, status: run.status, out: run.stdout ?? '', err: (run.stderr || run.error?.message || '').trim() };
}

/** The output of `git <args>` run in `cwd`, trimmed, or '' when it fails (no git, or not in a repository). */
export function git(cwd: string, ...args: string[]): string {
  const run = runGit(cwd, args);
  return run.ok ? run.out.trim() : '';
}

/**
 * `path` as the disk names it on Windows, where one folder is written many ways: the drive letter and the capitals as
 * typed, a short name (`LONGNA~1`). Links resolved, as `realRoot` does, which is what it is elsewhere.
 */
export function onDiskName(path: string): string {
  if (process.platform !== 'win32') return realRoot(path);
  try {
    return realpathSync.native(path);
  } catch {
    return realRoot(path);
  }
}

/** Whether two paths name one folder: git, for one, answers in its own spelling of the folder it was asked from. */
export function sameFolder(a: string, b: string): boolean {
  return comparable(onDiskName(a)) === comparable(onDiskName(b));
}

/**
 * `path` in the one form two folders are compared in. Windows does not tell capitals apart, the drive letter's
 * included (a terminal opens `c:\…` or `C:\…`), nor `\` from `/`; elsewhere the path is as it is.
 */
export function comparable(path: string): string {
  return process.platform === 'win32' ? path.replaceAll('\\', '/').toLowerCase() : path;
}

/** `root` with links resolved, as project keys and records have it. */
export function realRoot(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return resolve(root); // A folder that is gone has no links left to follow.
  }
}

/**
 * `path` with the links of its existing part resolved: Claude Code keeps a session under the real
 * path of its folder, so a worktree recorded through a link would hide its conversation (resume, the hub).
 */
export function physical(path: string): string {
  const parent = dirname(path);
  return existsSync(path) || parent === path ? realRoot(path) : join(physical(parent), basename(path));
}

/**
 * The project a folder belongs to: the nearest ancestor (or the folder itself) holding `.rein/`,
 * else the nearest one holding `.git`, else the folder itself.
 */
export function findProjectRoot(cwd: string): string {
  let gitRoot: string | undefined;
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.rein'))) return dir;
    if (!gitRoot && existsSync(join(dir, '.git'))) gitRoot = dir;
    if (gitRoot || dirname(dir) === dir) break;
  }
  return gitRoot ?? cwd;
}

/**
 * The top folder of the checkout `cwd` is in, or '' outside git. Git writes it with `/` on Windows too;
 * this is the system's form, so it compares with the paths rein builds.
 */
export function worktreeTop(cwd: string): string {
  const top = git(cwd, 'rev-parse', '--show-toplevel');
  return top && resolve(top);
}

/**
 * The folder whose `.rein/personas/en` a session in `cwd` reads: the current checkout, so a worktree
 * gets its own branch's files; outside git, `findProjectRoot`.
 */
export function checkoutRoot(cwd: string): string {
  return worktreeTop(cwd) || findProjectRoot(cwd);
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
  return worktreeTop(cwd) || undefined;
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
