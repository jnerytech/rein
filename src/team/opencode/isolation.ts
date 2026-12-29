/**
 * What an opencode member sees (ADR 0021, section 5, items 6 and 7): the list that is mounted into an empty root, whether
 * this system can make that view at all, and what only a person may decide: the folders added for a project, and working
 * with less protection where the view cannot be had. `jail.ts` builds the view.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RefusedError } from '../../errors.js';
import { insideSession } from '../../connection.js';
import { plain, writeJsonAtomic } from '../../fs-util.js';
import { home, reinConfigDir, reinStateDir } from '../../locations.js';
import { MENU_TEXTS } from '../../menu-texts.js';
import type { Ask } from '../../project-connection.js';
import { refused } from '../../say.js';
import { onWindowsDrive } from './binary.js';
import { projectStateDir } from './consent.js';
import { FREEZE, UNSHARE, type JailCheck, type JailEntry, type JailPlan } from './jail.js';
import { PERL, socketFilter } from './seccomp.js';
import { textsFor } from './texts.js';

/** The system's own folders, shown read-only when they are there. A link among them is made again. */
const SYSTEM = ['/usr', '/etc', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/nix'];

/** Where logins are kept, from the home folder: no folder that holds one, or is inside one, is ever shown. */
const LOGINS = [
  '.ssh',
  '.gnupg',
  '.netrc',
  '.git-credentials',
  '.npmrc',
  '.yarnrc.yml',
  '.pypirc',
  '.cargo/credentials',
  '.cargo/credentials.toml',
  '.gem/credentials',
  '.m2/settings.xml',
  '.gradle/gradle.properties',
  '.terraform.d/credentials.tfrc.json',
  '.config/gh',
  '.config/git/credentials',
  '.config/gcloud',
  '.config/opencode',
  '.local/share/opencode',
  '.local/share/keyrings',
  '.password-store',
  '.aws',
  '.azure',
  '.docker',
  '.kube',
  '.claude',
  '.claude.json',
];

/** Whether `path` is `folder` or inside it. */
export const within = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);

const real = (path: string): string | undefined => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};

/** The user's home folder, with links resolved. */
const userHome = (seen: NodeJS.ProcessEnv): string => {
  const at = seen.HOME || home();
  return real(at) ?? at;
};

/**
 * What showing `folder` would give away: the home folder, a place where a login is kept, or rein's own state and settings.
 * Undefined when it gives away none of them.
 */
export function givesAway(folder: string, seen: NodeJS.ProcessEnv): string | undefined {
  const user = userHome(seen);
  if (within(user, folder)) return user;
  // npm's settings beside an installation of Node, which can hold the login it publishes with.
  const npm = join(folder, 'etc', 'npmrc');
  if (existsSync(npm)) return npm;
  for (const kept of [...LOGINS.map((path) => join(user, path)), reinStateDir(seen), reinConfigDir(seen)]) {
    const at = real(kept);
    if (at !== undefined && within(at, folder)) return kept;
    if (within(folder, at ?? kept)) return kept;
  }
  return undefined;
}

const holds = (folder: string, project: string | undefined): boolean => project !== undefined && within(project, folder);

/** A path of the system the view shows, at its own path unless `dst` says another. */
export interface Shown {
  path: string;
  write?: boolean;
  dst?: string;
}

export interface ViewOptions {
  /** The environment of the member, from the guards. */
  env: NodeJS.ProcessEnv;
  /** rein's own environment. */
  seen: NodeJS.ProcessEnv;
  /** An empty folder of rein's that the root is made on. */
  root: string;
  /** rein's folder that is `$HOME` inside. */
  keptHome: string;
  /** A file of rein's in the home folder that is not listed: seeing it means the home is not hidden. */
  marker: string;
  /** What is shown besides the system and the tools: the project, the run, opencode's own folders. */
  shown: readonly Shown[];
  /** Links of the system made again, at `at`, where nothing is shown there. */
  links?: readonly { at: string; target: string }[];
  /** Program files that are run: opencode, node. */
  programs: readonly string[];
  /** The folders the user added for the project. */
  added: readonly string[];
  /** The project's folder, with links resolved: no folder of the `PATH` or added one that holds it is shown. */
  project?: string;
  /** Files of rein's copied to where the member looks for them, in place of the user's, which are not there. */
  copies?: readonly { src: string; dst: string }[];
  /** The text of `/proc/mounts`, which says which folders are Windows'. */
  mounts?: string;
}

export interface View {
  plan: JailPlan;
  /** The environment of what runs in it. */
  env: NodeJS.ProcessEnv;
}

/**
 * The folders of the `PATH` and of the programs that are not the system's, each with the packages its `lib/node_modules`
 * holds (npm's layout: what `bin` links to). A folder that would give something away is left out.
 */
function tools(options: ViewOptions, isShown: (path: string) => boolean): { folders: string[]; path: string } {
  const folders = new Set<string>();
  const show = (path: string): void => {
    // A repository is no folder of tools: its `.git`, the project's above all, would come with it.
    if (isShown(path) || holds(path, options.project) || existsSync(join(path, '.git'))) return;
    if (givesAway(path, options.seen) === undefined && !onWindowsDrive(path, options.mounts ?? '')) folders.add(path);
  };
  const path: string[] = [];
  const listed = (options.env.PATH ?? '').split(delimiter).filter((dir) => dir.startsWith('/'));
  for (const dir of [...listed, ...options.programs.map(dirname)]) {
    const at = real(dir);
    if (at === undefined || !statSync(at).isDirectory()) continue;
    // A link to a folder is not there inside: the PATH names what it leads to.
    if (listed.includes(dir)) path.push(SYSTEM.some((system) => within(dir, system)) ? dir : at);
    show(at);
    const packages = join(dirname(at), 'lib', 'node_modules');
    if (basename(at) === 'bin' && real(packages) === packages) show(packages);
  }
  for (const program of options.programs) {
    const at = real(program);
    if (at !== undefined && !isShown(at) && ![...folders].some((folder) => within(at, folder))) folders.add(at);
  }
  return { folders: [...folders], path: [...new Set(path)].join(delimiter) };
}

/** Where in the view an entry is. */
function placeOf(entry: JailEntry): string {
  switch (entry.kind) {
    case 'ro':
    case 'rw':
      return entry.dst ?? entry.src;
    case 'dev':
      return entry.src;
    default:
      return entry.dst;
  }
}

/** Where Node finds the package `name` from the folder `from`: the path it is found at, and the folder that is. */
function installed(from: string, name: string): { at: string; target: string } | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const at = join(dir, 'node_modules', name);
    const target = real(at);
    if (target !== undefined) return { at, target };
    if (dir === dirname(dir)) return undefined;
  }
}

/**
 * What a member runs rein with: its own files, and the packages it needs, found from each as Node finds them, so that
 * no other package of a `node_modules` they share is shown. Where a package manager links to them, so do `links`.
 */
export function reinFiles(root = fileURLToPath(new URL('../../../', import.meta.url))): { folders: string[]; links: { at: string; target: string }[] } {
  const found = new Set<string>();
  const links = new Map<string, string>();
  const needed = (from: string): void => {
    const { dependencies = {} } = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    for (const name of Object.keys(dependencies)) {
      const place = installed(from, name);
      if (!place) continue;
      const { at, target } = place;
      if (target !== at) links.set(at, target);
      if (!found.has(target)) {
        found.add(target);
        needed(target);
      }
    }
  };
  const home = real(root) ?? root;
  needed(home);
  const own = ['dist', 'package.json', 'personas', 'blocks', 'guides', 'templates'].flatMap((name) => real(join(home, name)) ?? []);
  return { folders: [...own, ...found], links: [...links].map(([at, target]) => ({ at, target })) };
}

/** The system's own folders, read only, with an empty temporary folder, devices and processes of the view's own. */
function systemEntries(): JailEntry[] {
  const entries: JailEntry[] = [];
  for (const path of SYSTEM) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) entries.push({ kind: 'link', dst: path, target: readlinkSync(path) });
    else if (stat?.isDirectory()) entries.push({ kind: 'ro', src: path });
  }
  for (const dst of ['/tmp', '/var/tmp', '/run']) entries.push({ kind: 'tmp', dst });
  entries.push({ kind: 'tmp', dst: '/dev', mode: '755' });
  for (const name of ['null', 'zero', 'full', 'random', 'urandom', 'tty']) entries.push({ kind: 'dev', src: `/dev/${name}` });
  entries.push({ kind: 'pts', dst: '/dev/pts' }, { kind: 'tmp', dst: '/dev/shm' }, { kind: 'proc', dst: '/proc' });
  for (const [name, to] of [['ptmx', 'pts/ptmx'], ['fd', '/proc/self/fd'], ['stdin', '/proc/self/fd/0'], ['stdout', '/proc/self/fd/1'], ['stderr', '/proc/self/fd/2']] as const) {
    entries.push({ kind: 'link', dst: `/dev/${name}`, target: to });
  }
  return entries;
}

/** The list of what the member sees, how it starts, and what it checks before it does. */
export function memberView(options: ViewOptions): View {
  const user = userHome(options.seen);
  const entries = systemEntries();
  // In WSL it leads into /mnt, which is not there.
  const resolv = real('/etc/resolv.conf');
  if (resolv !== undefined && !within(resolv, '/etc') && !within(resolv, '/usr')) entries.push({ kind: 'copy', src: resolv, dst: resolv });

  for (const { src, dst } of options.copies ?? []) entries.push({ kind: 'copy', src, dst });

  const added = options.added.filter((folder) => real(folder) === folder && !holds(folder, options.project) && givesAway(folder, options.seen) === undefined);
  const listed: Shown[] = [{ path: options.keptHome, write: true }, ...options.shown, ...added.map((path) => ({ path }))];
  const isShown = (path: string): boolean => SYSTEM.some((system) => within(path, system)) || listed.some((one) => within(path, one.dst ?? one.path));
  const found = tools(options, isShown);
  listed.push(...found.folders.map((path) => ({ path })));
  const depth = (one: Shown): number => (one.dst ?? one.path).split('/').length;
  for (const one of [...listed].sort((a, b) => depth(a) - depth(b))) entries.push({ kind: one.write ? 'rw' : 'ro', src: one.path, ...(one.dst === undefined ? {} : { dst: one.dst }) });
  for (const { at, target } of options.links ?? []) if (!isShown(at)) entries.push({ kind: 'link', dst: at, target });

  // What tools look for under `$HOME` leads to where it keeps its real path.
  const homeward = [reinStateDir(options.seen), ...added, ...found.folders].filter((path) => path !== user && within(path, user));
  const links = [...new Set(homeward)]
    .filter((path, _, all) => !all.some((other) => other !== path && within(path, other)))
    .map((path) => ({ at: join(options.keptHome, relative(user, path)), under: options.keptHome, target: path }));
  // Where the user keeps rein's state elsewhere, it is looked for under `$HOME` all the same.
  const state = reinStateDir(options.seen);
  if (!within(state, user)) links.push({ at: join(options.keptHome, '.local', 'state', 'rein'), under: options.keptHome, target: state });

  const top = [...new Set(entries.map((entry) => placeOf(entry).split('/')[1]!))];
  const checks: JailCheck[] = [
    { kind: 'absent', path: options.marker },
    ...LOGINS.map((path) => ({ kind: 'absent' as const, path: join(user, path) })),
    { kind: 'only', path: '/', names: top },
    { kind: 'only', path: '/dev/pts', names: ['ptmx'] },
    { kind: 'frozen', path: '/' },
    ...entries.flatMap((entry) => (entry.kind === 'ro' ? [{ kind: 'frozen' as const, path: placeOf(entry) }] : [])),
  ];

  const env: NodeJS.ProcessEnv = { ...options.env, HOME: options.keptHome, PATH: found.path };
  // Other tools write where these point: inside they are under `$HOME`. The temporary folder is its own.
  for (const name of ['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'TMPDIR', 'TMP', 'TEMP']) delete env[name];
  return { plan: { root: options.root, entries, links, checks }, env };
}

/** Why this system leaves nothing to isolate with, so the member is less protected than the design says. */
export type Reason = 'platform' | 'unshare' | 'namespaces' | 'network' | 'sockets' | 'timeout';

export const canIsolate = (reasons: readonly Reason[]): boolean => reasons.length === 0;

export interface IsolationPorts {
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  /** Tries to make a view; the text of what went wrong, or undefined when it works. */
  trial?: () => { missing: boolean; said: string } | undefined;
}

const NOT_READ_ONLY = 'can be written';
const NO_NETWORK = 'no network of its own';
const NO_FILTER = 'no filter of sockets';
const NO_ANSWER = 'the trial did not end';
const TRIAL_MS = 15_000;

/** Tries what the isolation is made of, with the programs of `path`. Undefined when all of it works. */
export function tryNamespaces(path = '/usr/sbin:/usr/bin:/sbin:/bin', limit = TRIAL_MS): { missing: boolean; said: string } | undefined {
  const filter = socketFilter();
  if (!filter) return { missing: false, said: `rein-trial: ${NO_FILTER}` };
  const dir = mkdtempSync(join(tmpdir(), 'rein-trial-'));
  try {
    const script = [
      String.raw`fail() { printf 'rein-trial: %s\n' "$1" >&2; exit 1; }`,
      FREEZE,
      'mount -n -t tmpfs none "$1" && mkdir "$1/under" && mount -n -t tmpfs none "$1/under" || exit 1',
      'freeze "$1"',
      // What a mount says it did is tried, not believed.
      `if ( : > "$1/under/file" ) 2>/dev/null; then fail 'a folder ${NOT_READ_ONLY}'; fi`,
      `ip link set lo up || fail '${NO_NETWORK}'`,
      'mount -n -t proc proc "$1" && /usr/bin/unshare --user --map-user="$2" --map-group="$3" true || exit 1',
    ].join('\n');
    const args = ['--user', '--map-root-user', '--mount', '--pid', '--ipc', '--net', '--fork', '--kill-child', '--', ...filter, '/bin/sh', '-c', script, 'rein-trial', dir, String(process.getuid!()), String(process.getgid!())];
    // `unshare --fork` ignores SIGTERM while it waits. Killed, `--kill-child` ends all that runs inside.
    const done = spawnSync(UNSHARE, args, { encoding: 'utf8', timeout: limit, killSignal: 'SIGKILL', env: { PATH: path, LC_ALL: 'C' } });
    if (done.status === 0) return undefined;
    const { code } = (done.error ?? {}) as NodeJS.ErrnoException;
    if (code === 'ETIMEDOUT') return { missing: false, said: `rein-trial: ${NO_ANSWER}` };
    return { missing: code === 'ENOENT', said: (done.stderr ?? '').trim() };
  } finally {
    rmdirSync(dir);
  }
}

/** What a trial that failed says is missing. */
function missed({ missing, said }: { missing: boolean; said: string }): Reason {
  if (said.includes(NO_ANSWER)) return 'timeout';
  if (said.includes(NO_NETWORK)) return 'network';
  // Of `perl` itself too, which is what installs it.
  if (said.includes(NO_FILTER) || said.includes(PERL)) return 'sockets';
  return missing || said.includes(NOT_READ_ONLY) || /unrecognized option|invalid option/.test(said) ? 'unshare' : 'namespaces';
}

/** Why a member is less protected on this system, as it is now; empty where the view can be had whole. */
export function isolationReasons(ports: IsolationPorts = {}): Reason[] {
  if ((ports.platform ?? process.platform) !== 'linux') return ['platform'];
  if (!socketFilter(ports.arch)) return ['sockets'];
  const failed = (ports.trial ?? tryNamespaces)();
  return failed ? [missed(failed)] : [];
}

/** What a person decided for a project. Kept beside the consent, which the view does not show. */
interface Decided {
  version: 1;
  folders: string[];
  /** The reasons the person accepted to work with. */
  accepted: Reason[];
}

const decidedPath = (cwd: string, env: NodeJS.ProcessEnv): string => join(projectStateDir(cwd, env), 'isolation.json');

/** A file that is missing or not rein's decides nothing. */
function read(cwd: string, env: NodeJS.ProcessEnv): Decided {
  let data: Partial<Decided> | null = null;
  try {
    data = JSON.parse(readFileSync(decidedPath(cwd, env), 'utf8')) as Partial<Decided>;
  } catch {
    // Nothing was decided yet.
  }
  const of = data?.version === 1 ? data : undefined;
  const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one) => typeof one === 'string') : []);
  return { version: 1, folders: texts(of?.folders), accepted: texts(of?.accepted) as Reason[] };
}

function write(cwd: string, env: NodeJS.ProcessEnv, decided: Decided): void {
  mkdirSync(projectStateDir(cwd, env), { recursive: true, mode: 0o700 });
  writeJsonAtomic(decidedPath(cwd, env), decided);
}

export const addedFolders = (cwd: string, env: NodeJS.ProcessEnv): string[] => read(cwd, env).folders;

/** Shows a folder of the user's to this project's members, read-only. */
export function addFolder(cwd: string, folder: string, env: NodeJS.ProcessEnv, terminal: boolean, lang?: string, mounts = ''): void {
  const t = textsFor(lang);
  if (!terminal || insideSession(env)) throw new RefusedError(t.folderNeedsTerminal);
  const at = real(folder);
  if (at === undefined || !statSync(at).isDirectory()) throw new RefusedError(t.folderMissing(plain(folder)));
  const project = real(cwd);
  const given = holds(at, project) ? project : givesAway(at, env);
  if (given !== undefined) throw new RefusedError(t.folderGivesAway(plain(at), plain(given)));
  if (onWindowsDrive(at, mounts || (existsSync('/proc/mounts') ? readFileSync('/proc/mounts', 'utf8') : ''))) throw new RefusedError(t.folderWindows(plain(at)));
  const decided = read(cwd, env);
  write(cwd, env, { ...decided, folders: [...new Set([...decided.folders, at])] });
}

export interface UnisolatedQuestion {
  cwd: string;
  env: NodeJS.ProcessEnv;
  lang?: string;
  /** Asks a yes or no question; undefined without a terminal. */
  ask?: Ask;
  /** What the person runs to be asked, for a refusal. */
  command: string;
}

/** Whether a person accepted to work with every one of these reasons. */
export function isAcceptedWith(cwd: string, reasons: readonly Reason[], env: NodeJS.ProcessEnv): boolean {
  const { accepted } = read(cwd, env);
  return reasons.every((one) => accepted.includes(one));
}

/**
 * What stops a start whose trial ran out of time, with `command` to start again where the caller knows it. Such a trial
 * says nothing lasting of the system, so nothing is asked or kept, and the next start tries again.
 */
export function unfinished(reasons: readonly Reason[], lang: string | undefined, command?: string): string | undefined {
  if (!reasons.includes('timeout')) return undefined;
  const t = textsFor(lang);
  return t.unfinished(t.reason.timeout, command);
}

/** Asks, once for a project, to work with less protection. Throws unless every reason is accepted afterwards. */
export function acceptUnisolated({ cwd, env, lang, ask, command }: UnisolatedQuestion, reasons: readonly Reason[] = isolationReasons()): void {
  const late = unfinished(reasons, lang, command);
  if (late) throw refused(() => late);
  if (isAcceptedWith(cwd, reasons, env)) return;
  const t = textsFor(lang);
  const why = reasons.map((one) => t.reason[one]).join('; ');
  if (!ask || insideSession(env)) throw new RefusedError(t.unisolatedNeedsTerminal(why, command));
  const words = MENU_TEXTS[lang === 'pt-BR' ? 'pt-BR' : 'en'].connection;
  if (!ask(t.unisolated(why), words.answerHint, words.yesAnswers)) throw new RefusedError(t.unisolatedDeclined);
  write(cwd, env, { ...read(cwd, env), accepted: [...reasons] });
}

/** Writes the file whose sight means the home is not hidden. */
export function writeMarker(path: string): void {
  writeFileSync(path, '', { mode: 0o600 });
}
