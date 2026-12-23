/**
 * The isolation of one opencode member, or of the login, ready to run things in (ADR 0021, section 5, item 6): what
 * `isolation.ts` shows of the system, plus the member's folder, the run as far as the member needs it, opencode's own
 * folders, and copies of the user's and the system's settings without logins.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { RefusedError } from '../../args.js';
import { plain, writeFileAtomic } from '../../fs-util.js';
import { home, reinStateDir, runGit } from '../../locations.js';
import { boardPath, runDir, specsPath, stateDir, type RunMember, type TeamRun } from '../registry.js';
import { addedFolders, givesAway, memberView, reinFiles, within, writeMarker, type Shown } from './isolation.js';
import { jailCommand } from './jail.js';
import { removeProjectLogins, withoutLogins } from './project-logins.js';
import { textsFor } from './texts.js';

/** How a command is run in the view: from `cwd`, with no terminal when `detached`. */
export type Wrap = (bin: string, args: readonly string[], options: { cwd: string; detached: boolean }) => { file: string; args: string[] };

export interface Isolation {
  /** The environment of everything that runs in the view. */
  env: NodeJS.ProcessEnv;
  wrap: Wrap;
  /** Keeps the view's copy of the run record current, until the function it returns is called. */
  keep(): () => void;
}

export interface IsolationRequest {
  /** The environment of the member, from the guards. */
  env: NodeJS.ProcessEnv;
  /** rein's own environment. */
  seen: NodeJS.ProcessEnv;
  /** The private folder of the project's opencode members (`projectStateDir`). */
  state: string;
  /** opencode's settings folder. */
  settings: string;
  /** The folder the screen and the login start in. */
  screen: string;
  /** The opencode that runs. */
  bin: string;
  /** The member the view is for; none for the login, which sees no project. */
  member?: { run: TeamRun; member: RunMember };
  /** The text of `/proc/mounts`. */
  mounts?: string;
  /** The system's settings files that can hold a login. */
  system?: SystemSettings;
  lang?: string;
}

export interface SystemSettings {
  npmrc: readonly string[];
  git: readonly string[];
}

const SYSTEM_SETTINGS: SystemSettings = {
  npmrc: ['/etc/npmrc', '/usr/etc/npmrc', '/usr/local/etc/npmrc'],
  git: ['/etc/gitconfig', '/usr/etc/gitconfig', '/usr/local/etc/gitconfig'],
};

/**
 * The sections of git's settings that say how git works. Others, of git or of other programs, hold passwords and tokens
 * (`credential`, `sendemail`, `github`), and `include` is followed instead of copied.
 */
const SECTIONS = new Set(
  'add advice alias am apply blame branch checkout clean color column commit core diff difftool feature fetch filter format gc grep help http i18n index init interactive log merge mergetool notes pack pager protocol pull push rebase rerere safe sequence stash status submodule switch tag trailer transfer url user versionsort'.split(' '),
);
/** A setting, by its own name, that holds a secret in one of those sections. */
const SECRET_NAME = /pass|token|secret|cookie|extraheader/i;
/** A value or a name that carries one: in an address, or in a command an alias runs. */
const SECRET_TEXT = /:\/\/[^/\s]*:[^/\s]*@|https?:\/\/[^/\s]+@|authorization:|\bbearer\s|(token|password|secret)=/i;

/** The settings of git that are no login, of what `git config` lists for `source`. */
function gitSettings(source: string[], seen: NodeJS.ProcessEnv, cwd: string): [string, string][] {
  const listed = runGit(cwd, ['config', ...source, '--includes', '--list', '-z'], { env: seen });
  return listed.out.split('\0').flatMap((entry): [string, string][] => {
    const at = entry.indexOf('\n');
    if (at < 0) return [];
    const [key, value] = [entry.slice(0, at), entry.slice(at + 1)];
    const section = key.slice(0, key.indexOf('.')).toLowerCase();
    const name = key.slice(key.lastIndexOf('.') + 1);
    return !SECTIONS.has(section) || SECRET_NAME.test(name) || SECRET_TEXT.test(key) || SECRET_TEXT.test(value) ? [] : [[key, value]];
  });
}

function writeGitSettings(file: string, settings: readonly [string, string][]): void {
  rmSync(file, { force: true });
  writeFileSync(file, '', { mode: 0o600 });
  for (const [key, value] of settings) runGit(dirname(file), ['config', '--file', file, '--add', key, value]);
}

/** Writes a copy of the user's git settings without logins, and says where each file it stands for is seen. */
function gitCopies(seen: NodeJS.ProcessEnv, folder: string): { src: string; dst: string }[] {
  const user = seen.HOME || home();
  const config = join(folder, 'user-gitconfig');
  const settings = gitSettings(['--global'], seen, folder);
  writeGitSettings(config, settings);
  // The file rein's own git settings include: the last of the user's that would be read.
  const copies = [{ src: config, dst: seen.GIT_CONFIG_GLOBAL || join(user, '.gitconfig') }];
  const named = settings.find(([key]) => key === 'core.excludesfile')?.[1].replace(/^~(?=\/)/, user);
  for (const file of [named, join(seen.XDG_CONFIG_HOME || join(user, '.config'), 'git', 'ignore')]) {
    if (file?.startsWith('/') && existsSync(file) && statSync(file).isFile() && givesAway(file, seen) === undefined) copies.push({ src: realpathSync(file), dst: file });
  }
  return copies;
}

/** Copies without logins of the system's settings, each seen in the place of the file it stands for. */
function systemCopies(files: SystemSettings, seen: NodeJS.ProcessEnv, folder: string): Shown[] {
  const present = (paths: readonly string[]): string[] => [...new Set(paths.filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile()).map((path) => realpathSync(path)))];
  const npmrc = present(files.npmrc).map((dst, i) => {
    const path = join(folder, `system-npmrc-${i}`);
    writeFileSync(path, withoutLogins(readFileSync(dst, 'utf8')), { mode: 0o600 });
    return { path, dst };
  });
  const git = present(files.git).map((dst, i) => {
    const path = join(folder, `system-gitconfig-${i}`);
    writeGitSettings(path, gitSettings(['--file', dst], seen, folder));
    return { path, dst };
  });
  return [...npmrc, ...git];
}

/**
 * The folders of rein may be reached through links, as dotfiles make them, and no source of a mount may be one. What is
 * under `folder` is shown from where it really is, under both names. Only for a folder above which no member writes: a
 * link below it still refuses the start.
 */
function reached(shown: readonly Shown[], folder: string): Shown[] {
  const real = realpathSync(folder);
  if (real === folder) return [...shown];
  return shown.flatMap((one) => {
    if (!within(one.path, folder)) return [one];
    const path = join(real, relative(folder, one.path));
    return one.dst === undefined ? [{ ...one, path }, { ...one, path, dst: one.path }] : [{ ...one, path }];
  });
}

/** No key to sign with is inside: a member's commits and tags are not signed, whatever a repository says. */
function unsigned(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const count = Number(env.GIT_CONFIG_COUNT ?? 0);
  const result: NodeJS.ProcessEnv = { ...env, GIT_CONFIG_COUNT: String(count + 2) };
  ['commit.gpgsign', 'tag.gpgsign'].forEach((key, i) => {
    result[`GIT_CONFIG_KEY_${count + i}`] = key;
    result[`GIT_CONFIG_VALUE_${count + i}`] = 'false';
  });
  return result;
}

/** The certificates the environment names, where the system's folders do not hold them. */
function certificates(env: NodeJS.ProcessEnv, seen: NodeJS.ProcessEnv): Shown[] {
  return ['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE', 'GIT_SSL_CAINFO'].flatMap((name) => {
    const path = env[name];
    if (!path?.startsWith('/') || !existsSync(path) || within(path, '/etc') || within(path, '/usr') || givesAway(path, seen) !== undefined) return [];
    return [{ path: realpathSync(path), dst: path }];
  });
}

/** The folder of the member, which has to be a worktree of its own. */
function memberFolder(run: TeamRun, member: RunMember, seen: NodeJS.ProcessEnv, lang: string | undefined): { root: string; branch: string } {
  const t = textsFor(lang);
  const worktree = member.worktree;
  const root = worktree && existsSync(worktree.root) ? realpathSync(worktree.root) : undefined;
  if (!worktree || root === undefined || !lstatSync(join(root, '.git'), { throwIfNoEntry: false })?.isFile()) {
    throw new RefusedError(t.needsWorktree(plain(member.name)));
  }
  const user = seen.HOME || home();
  // The record names it, and a member of the run can write the record.
  if (within(realpathSync(user), root) || within(realpathSync(run.cwd), root)) throw new RefusedError(t.needsWorktree(plain(member.name)));
  return { root, branch: worktree.branch };
}

/** What the member sees of the run: the record, as a copy in a `teams` folder of its own, and the folders of the run. */
function runView(run: TeamRun, member: string, request: IsolationRequest, own: string): { shown: Shown[]; keep: () => () => void } {
  const { seen } = request;
  const teams = stateDir(seen);
  const folder = runDir(run.run, seen);
  const mirror = join(own, 'teams');
  rmSync(mirror, { recursive: true, force: true });
  mkdirSync(join(mirror, run.run), { recursive: true, mode: 0o700 });
  const record = join(teams, `${run.run}.json`);
  let last = '';
  const copy = (): void => {
    try {
      const stat = statSync(record);
      const now = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
      if (now === last) return;
      writeFileAtomic(join(mirror, `${run.run}.json`), readFileSync(record, 'utf8'), 0o600);
      last = now;
    } catch {
      // Being replaced, or gone with the run: the copy stays as it is until the next look.
    }
  };
  copy();

  const mail = join(folder, 'mail');
  const board = boardPath(run, seen);
  const specs = specsPath(run, board);
  for (const path of [mail, specs]) mkdirSync(path, { recursive: true, mode: 0o700 });
  // The board's folder is shown to be written only when it is a folder for the board: never one that holds more than that.
  const around = dirname(board);
  const forTheBoard = around !== folder && !existsSync(join(around, '.git')) && !within(run.cwd, around) && givesAway(around, seen) === undefined;
  const written = [mail, specs, ...(forTheBoard ? [around] : existsSync(board) ? [board] : [])];
  return {
    shown: [{ path: mirror, dst: teams }, { path: folder }, ...written.map((path) => ({ path, write: true }))],
    keep: () => {
      const timer = setInterval(copy, 1_000);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}

/** The mount points that the copy of `teams` has to hold, since inside it cannot be written. */
function mountPoints(shown: readonly Shown[], teams: string, mirror: string, own: string): void {
  for (const one of shown) {
    const at = one.dst ?? one.path;
    if (at === teams || !within(at, teams) || within(at, own)) continue;
    const point = join(mirror, relative(teams, at));
    if (statSync(one.path).isDirectory()) mkdirSync(point, { recursive: true, mode: 0o700 });
    else {
      mkdirSync(dirname(point), { recursive: true, mode: 0o700 });
      writeFileSync(point, '', { flag: 'a', mode: 0o600 });
    }
  }
}

export function isolate(request: IsolationRequest): Isolation {
  const { env, seen, state, member, lang } = request;
  const own = join(state, 'isolation', ...(member ? [member.run.run, member.member.name] : ['login']));
  const at = (...parts: string[]): string => join(state, ...parts);
  for (const folder of [join(own, 'root'), at('home')]) mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeMarker(at('marker'));

  const shown: Shown[] = [
    { path: at('bin') },
    { path: at('tools') },
    { path: at('data'), write: true },
    { path: at('db'), write: true },
    { path: request.screen },
    { path: request.settings },
    ...reinFiles().map((path) => ({ path })),
    ...certificates(env, seen),
    ...systemCopies(request.system ?? SYSTEM_SETTINGS, seen, realpathSync(own)),
  ];
  // Of Node's own folder, the programs and their libraries: not the rest of what an installation holds.
  const prefix = dirname(dirname(process.execPath));
  const library = join(prefix, 'lib');
  if (basename(dirname(process.execPath)) === 'bin' && existsSync(library) && !within(library, '/usr') && givesAway(library, seen) === undefined) shown.push({ path: realpathSync(library) });

  let keep = (): (() => void) => () => {};
  if (member) {
    const { run } = member;
    const folder = memberFolder(run, member.member, seen, lang);
    removeProjectLogins({ folder: folder.root, repository: run.cwd, branch: folder.branch, lang });
    const view = runView(run, member.member.name, request, own);
    keep = view.keep;
    shown.push({ path: folder.root, write: true }, { path: join(folder.root, '.git') }, ...view.shown);
  }
  const named = reached(reached(shown, reinStateDir(seen)), request.settings);
  if (member) mountPoints(named, stateDir(seen), join(own, 'teams'), runDir(member.run.run, seen));

  const view = memberView({
    env,
    seen,
    root: join(own, 'root'),
    keptHome: realpathSync(at('home')),
    marker: at('marker'),
    shown: named,
    copies: gitCopies(seen, own),
    programs: [request.bin, process.execPath],
    added: addedFolders(member?.run.cwd ?? request.screen, seen),
    project: member && realpathSync(member.run.cwd),
    mounts: request.mounts,
  });
  const ids = { uid: process.getuid!(), gid: process.getgid!() };
  const inside = unsigned(view.env);
  return {
    env: inside,
    keep,
    wrap: (bin, args, { cwd, detached }) =>
      // A link to a folder is not there inside: the program is named by where its folder really is.
      jailCommand(view.plan, { cwd: realpathSync(cwd), bin: join(realpathSync(dirname(bin)), basename(bin)), args, path: view.env.PATH!, detached, ids }),
  };
}
