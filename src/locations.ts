/**
 * Where things live: rein's folders in the user's configuration and state, the project root of a
 * folder, and the one way rein asks git about a repository (ADR 0003, notes of 2026-12-11).
 * `XDG_CONFIG_HOME` and `XDG_STATE_HOME` win when they hold a full path (`xdgFolder`); otherwise the folders sit under
 * `home()`.
 * Every other module builds its own paths from these roots.
 */
import { spawnSync } from 'node:child_process';
import { ended, timeLeft } from './deadline.js';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, posix, resolve, win32 } from 'node:path';
import { isFull, programPath } from './program-path.js';
import { xdgFolder } from './shared/xdg-folder.js';

/**
 * The platform this process really runs on, read from `node:path` (its `delimiter` is `;` only on Windows) rather than
 * `process.platform`: a test may fake the latter, but `node:path` and `spawnSync` still split and resolve PATH by the
 * real OS, so `pathNamedInFull` must agree with them.
 */
const OS_PLATFORM: NodeJS.Platform = delimiter === ';' ? 'win32' : 'linux';

/** The user's home folder. */
export function home(): string {
  return homedir();
}

const folderOf = (env: NodeJS.ProcessEnv, name: string): string | undefined => xdgFolder(env[name], OS_PLATFORM === 'win32');

/** The variables of rein's folders that are set and do not count, for the one warning a command gives. */
export const ignoredFolderVariables = (env: NodeJS.ProcessEnv = process.env): string[] =>
  ['XDG_CONFIG_HOME', 'XDG_STATE_HOME'].filter((name) => env[name] && !folderOf(env, name));

/** rein's folder in the user's configuration. */
export function reinConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(folderOf(env, 'XDG_CONFIG_HOME') ?? join(home(), '.config'), 'rein');
}

/**
 * True inside an agent's session, where nothing that only a person may do is done: Claude Code's `Bash` tool and what a
 * hook runs have `CLAUDECODE`, and a team's session has the run's id and, on another program, the member's name.
 */
export function insideSession(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.CLAUDECODE || env.REIN_TEAM_MEMBER || env.REIN_TEAM_RUN);
}

/** rein's folder in the user's state: `teams/` below it holds the team runs (`stateDir` in `team/registry.ts`). */
export function reinStateDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(folderOf(env, 'XDG_STATE_HOME') ?? join(home(), '.local', 'state'), 'rein');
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

/**
 * What the environment of a member with a worktree has (ADR 0005, section 10): git looks for a repository no higher than
 * the run's folder, the one the worktree is in. A worktree that lost its `.git` file then gives "not a git repository",
 * not the checkout around it.
 */
export function gitCeiling(worktree: { root: string } | undefined, env: NodeJS.ProcessEnv): Record<string, string> {
  if (!worktree) return {};
  // Before the user's own value: an empty entry there changes how git reads the entries after it.
  return { GIT_CEILING_DIRECTORIES: [dirname(worktree.root), env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter) };
}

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
 * The config that stops git running a program a repository names, prepended to every call: the open repository is
 * untrusted (a team member's worktree, or a folder the user chose), and rein never wants its file-system monitor to run,
 * nor to step into a submodule on its own, nor to hand a signature to the `gpg.program` it names, in `git log` or a merge. It leaves `core.hooksPath` alone: `git worktree add` keeps the user's
 * post-checkout hook (ADR 0005), and where rein reads a member's own content it turns hooks off itself (`SWITCHED_OFF`
 * in `team/worktree.ts` and `team/copy.ts`). It does not touch content filters (`filter.*`), which git-lfs and the user's
 * own filters need: switching one off would make a filtered file (git-crypt and the like) be read or written wrong, and only
 * someone who can already run commands as the user can put such a filter in the configuration. Merge drivers are a different
 * case: `state()`'s `merge-tree` neutralises them (`mergeDriverGuards`), since it runs on a read-only question. The last
 * `-c` wins, so a caller that already passes these (ADR 0021/0023) is unchanged.
 */
export const GIT_NO_PROGRAMS = ['-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', '-c', 'log.showSignature=false', '-c', 'merge.verifySignatures=false'] as const;

/**
 * What keeps git from fetching anything by itself: in a partial clone it would fetch a missing object from the remote,
 * through the `core.sshCommand` or the helper that the repository's config names. The second one also stops a git that
 * does not know the first.
 */
export const GIT_NO_FETCH = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' } as const;

/**
 * `path`, a `PATH` list, with only the folders named in full kept, in order: an empty entry and a relative one such as
 * `.` are dropped, so a program git runs for a repository (a content filter, a diff or merge driver) named by a bare
 * word resolves to an installation (git-lfs and the like), never to the folder git works in. On Windows a folder is
 * read as `pathFolders` reads it — quotes may wrap one that holds `;` — and such a folder is kept quoted. git itself is
 * still found: on Windows its folder is a full path and stays, elsewhere `programPath` resolves it to a full path.
 */
export function pathNamedInFull(path: string, platform: NodeJS.Platform = OS_PLATFORM): string {
  if (platform === 'win32') {
    const entries = path.match(/(?:"[^"]*"|[^;"])+/g) ?? [];
    return entries
      .map((entry) => entry.replaceAll('"', ''))
      .filter(isFull)
      .map((entry) => (entry.includes(';') ? `"${entry}"` : entry))
      .join(';');
  }
  return path
    .split(':')
    .filter((entry) => entry !== '' && posix.isAbsolute(entry))
    .join(':');
}

/**
 * Runs `git -C <cwd> <args>` with `input` on its standard input (and, with `timeout`, killed after that many milliseconds), in `env` less `GIT_REPOSITORY_ENV`:
 * git works on the repository of `cwd`, whatever rein inherited. It runs no file-system monitor and does not step into a submodule on its own (`GIT_NO_PROGRAMS`), and no program named by a bare
 * word comes from the folder it works in (`pathNamedInFull`). `index` is the index file it works on in place of the repository's.
 *
 * It fetches nothing (`GIT_NO_FETCH`), so in a partial clone a question about what is not there fails. `fetch` is for a
 * call that writes files and needs their content, made only where the user chose to start something.
 */
export function runGit(cwd: string, args: readonly string[], opts: { env?: NodeJS.ProcessEnv; input?: string; timeout?: number; index?: string; fetch?: boolean } = {}): GitResult {
  const command = gitCommand(cwd, args, opts);
  if (command === undefined) return { ok: false, status: null, out: '', err: 'git was not found in a folder that PATH names in full' };
  const run = spawnSync(command.program, command.args, { encoding: 'utf8', env: command.env, input: opts.input, maxBuffer: 1 << 26, timeout: opts.timeout ?? timeLeft(), killSignal: 'SIGKILL' });
  ended(run.error);
  return { ok: run.status === 0, status: run.status, out: run.stdout ?? '', err: (run.stderr || run.error?.message || '').trim() };
}

/** What `runGit` runs for `git -C <cwd> <args>`, for a caller that has to end it another way; undefined when git is not found. */
export function gitCommand(cwd: string, args: readonly string[], opts: { env?: NodeJS.ProcessEnv; index?: string; fetch?: boolean } = {}): { program: string; args: string[]; env: NodeJS.ProcessEnv } | undefined {
  const env: NodeJS.ProcessEnv = { ...(opts.env ?? process.env), ...(opts.fetch ? {} : GIT_NO_FETCH) };
  dropGitRepositoryEnv(env);
  // Windows spells it `Path`, so the name is matched however it is written (as `pathFolders` does).
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH' && env[key] !== undefined) env[key] = pathNamedInFull(env[key]);
  if (opts.index !== undefined) env.GIT_INDEX_FILE = opts.index;
  const program = programPath('git', env);
  return program === undefined ? undefined : { program, args: [...GIT_NO_PROGRAMS, '-C', cwd, ...args], env };
}

/** `line` without the spaces at its end. A loop: a pattern for this takes quadratic time on a long run of spaces. */
function withoutEndSpaces(line: string): string {
  let end = line.length;
  while (line[end - 1] === ' ') end--;
  return line.slice(0, end);
}

/**
 * Whether the text of a `.gitignore` leaves out all of its folder: a line `*`, and none that takes a file back. Lines are
 * read as git reads them: one carriage return at the end and the spaces before it are dropped and nothing else is, so a
 * space or a tab anywhere else is part of the pattern.
 */
export function ignoresAll(text: string): boolean {
  const rules = text.replace(/^\uFEFF/, '').split('\n').map((line) => withoutEndSpaces(line.replace(/\r$/, '')));
  return rules.includes('*') && !rules.some((rule) => rule.startsWith('!'));
}

/** The output of `git <args>` run in `cwd`, trimmed, or '' when it fails (no git, or not in a repository). */
export function git(cwd: string, ...args: string[]): string {
  const run = runGit(cwd, args);
  return run.ok ? run.out.trim() : '';
}

/**
 * What git said, in this command, of which repository a folder is in, by folder and question; undefined while nothing is
 * kept. Only these questions, which no command of rein changes the answer of: what git ignores or tracks guards what rein
 * writes, and is asked each time.
 */
let places: Map<string, string> | undefined;

/**
 * From here to `forgetGitPlaces`, git is asked once for each folder where its repository is: for a command that soon
 * ends or hands over, such as `rein note` and the start of a session. git is slow to start on Windows.
 */
export function keepGitPlaces(): void {
  places ??= new Map();
}

/** What a long-lived process calls before it goes on: a repository changes meanwhile. */
export function forgetGitPlaces(): void {
  places = undefined;
}

/** Runs `what` with git's places kept, and no longer: for a reading that writes nothing and waits for nothing. */
export function withGitPlaces<T>(what: () => T): T {
  const before = places;
  keepGitPlaces();
  try {
    return what();
  } finally {
    places = before;
  }
}

/** `git`, for a question about which repository `cwd` is in (`keepGitPlaces`). */
export function gitPlace(cwd: string, ...args: string[]): string {
  const question = [cwd, ...args].join('\0');
  let answer = places?.get(question);
  if (answer === undefined) {
    answer = git(cwd, ...args);
    places?.set(question, answer);
  }
  return answer;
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
  return process.platform === 'win32' ? path.replaceAll(win32.sep, '/').toLowerCase() : path;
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
  const top = gitPlace(cwd, 'rev-parse', '--show-toplevel');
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
  const out = gitPlace(cwd, 'rev-parse', '--git-common-dir');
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
