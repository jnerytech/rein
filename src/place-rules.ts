/**
 * Which folders may hold a team's worktrees (ADR 0005, section 9.6), and what rein does to one: it is asked when the user
 * chooses a place and again before a worktree is made. None of it is for native Windows, where the place cannot be chosen.
 */
import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { basename, delimiter, dirname, join, posix, resolve, sep } from 'node:path';
import { isUnder } from './file-place.js';
import { plain } from './fs-util.js';
import { home, physical, realRoot, reinConfigDir, reinStateDir, sameFolder } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import { assertReinPath, keepsOut, PathRefusal, REIN_DIR } from './storage.js';
import type { Git } from './git-port.js';

/** What the rules ask of the machine; a test answers for another one. */
export interface Machine {
  /** The user's id and primary group; absent where there are none. */
  uid?: number;
  gid?: number;
  /** The mounted filesystems, as `/proc/mounts` lists them; empty where there is no such list. */
  mounts(): string;
  /** Whether `folder` is closed to everyone else after rein sets mode 700 on it. */
  keepsMode(folder: string): boolean;
}

export function machineOf(replaced: Partial<Machine> = {}): Machine {
  return {
    uid: process.getuid?.(),
    gid: process.getgid?.(),
    mounts: () => {
      try {
        return readFileSync('/proc/mounts', 'utf8');
      } catch {
        return '';
      }
    },
    keepsMode: (folder) => {
      try {
        chmodSync(folder, 0o700);
        return (statSync(folder).mode & 0o777) === 0o700;
      } catch {
        return false;
      }
    },
    ...replaced,
  };
}

/**
 * Whether `path` is on a Windows drive seen from WSL: known by its filesystem, since the user can mount one
 * anywhere. `/proc/mounts` writes a space in a mount point as `\040`; of two mounts at one point, the last is on top.
 */
export function isWindowsDrive(path: string, mounts: string): boolean {
  let at = '';
  let windows = false;
  for (const line of mounts.split('\n')) {
    const [, written, type, options = ''] = line.split(' ');
    if (!written || !type) continue;
    const mount = written.replaceAll(/\\([0-7]{3})/g, (_, octal: string) => String.fromCodePoint(Number.parseInt(octal, 8)));
    if (mount.length < at.length || !isUnder(mount, path, posix)) continue;
    at = mount;
    windows = type === 'drvfs' || (type === '9p' && /(^|,)aname=drvfs(;|,|$)/.test(options));
  }
  return windows;
}

/** What is at `path`, without following a link; nothing when there is nothing, or a file is in the way. */
function entry(path: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(path);
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw err;
  }
}

/** The nearest of `path` and the folders above it that exists. */
function existing(path: string): string {
  let at = path;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  return at;
}

/** What there is to say against a folder. */
export interface Judgement {
  /** Whoever else can write there, or is not the user, could swap a member's folder: refused for every run. */
  unsafe: string[];
  /** What else refuses a place: a run that was there before these rules is only warned. */
  unfit: string[];
  warnings: string[];
}

export interface PlaceQuestion {
  /** The run's folder of worktrees, with the links of its existing part resolved. */
  folder: string;
  /** The folders the members would work in. */
  cwds: readonly string[];
  /** The main checkout of the project, when there is one. */
  repo?: string;
  env: NodeJS.ProcessEnv;
  git: Git;
  /** The Claude Code folders in use, besides the user's own `~/.claude`. */
  claudeFolders: readonly (string | undefined)[];
  texts: MenuTexts['place'];
  machine: Machine;
}

/** The longest folder a member can work in: beyond it Claude Code shortens the name of the conversation folder. */
const MAX_CWD = 200;

/** A character that a permission rule would not match as written. A backslash is one only where it does not separate folders. */
// eslint-disable-next-line no-control-regex
const UNMATCHED = /[\u0000-\u001f\u007f-\u009f*?[\]{}()!]/;
const unmatched = (folder: string): boolean => UNMATCHED.test(folder) || (sep !== '\\' && folder.includes('\\'));

/** Why someone else can change `at`, which is there; undefined when nobody can. */
function changeableBy(at: string, stat: NonNullable<ReturnType<typeof entry>>, { uid, gid }: { uid: number; gid?: number }, texts: MenuTexts['place']): string | undefined {
  if (!stat.isDirectory()) return texts.notFolder(plain(at));
  const mode = Number(stat.mode);
  if (stat.uid !== uid && stat.uid !== 0) return texts.otherOwner(plain(at));
  // The user's private group (the primary one, with the user's number) is the user: a umask of 002 gives it to every folder.
  const privateGroup = !(mode & 0o002) && stat.gid === gid && gid === uid;
  return mode & 0o022 && !(mode & 0o1000) && !privateGroup ? texts.writable(plain(at)) : undefined;
}

/** The first part of `folder` that others can change, from the folder up to the root. */
function unsafePart({ folder, machine, texts }: PlaceQuestion, mounts: string): string | undefined {
  const { uid, gid } = machine;
  if (uid === undefined) return undefined;
  for (let at = existing(folder); ; at = dirname(at)) {
    const stat = entry(at);
    // A Windows drive keeps no modes and no owners to ask about.
    if (stat && !isWindowsDrive(at, mounts)) {
      const why = changeableBy(at, stat, { uid, gid }, texts);
      if (why) return why;
    }
    if (dirname(at) === at) return undefined;
  }
}

/** `.rein/worktrees` of `repo` is refused when rein cannot keep it out of git: a link in the way, or a `.gitignore` that lets files through. */
export function repoPlaceRefusal(repo: string, texts: MenuTexts['place']): string | undefined {
  try {
    assertReinPath(repo, 'worktrees', '.gitignore');
  } catch (err) {
    if (err instanceof PathRefusal) return err.message;
    throw err;
  }
  const folder = repoPlace(repo);
  return keepsOut(folder) ? undefined : texts.lettingIgnore(plain(join(folder, '.gitignore')));
}

/** The git directory shared by the checkout `at` is in and its linked worktrees; undefined outside git. */
function commonDir(git: Git, at: string): string | undefined {
  const found = git(at, ['rev-parse', '--git-common-dir']);
  return found.ok && found.out.trim() ? realRoot(resolve(at, found.out.trim())) : undefined;
}

/** A folder inside a repository is judged: rein's own place in this one is kept, any other is unfit. */
function judgeRepository({ folder, repo, git, texts }: PlaceQuestion, judged: Judgement): void {
  const at = existing(folder);
  const common = commonDir(git, at);
  if (common === undefined) return;
  const own = repo === undefined ? undefined : commonDir(git, repo);
  if (repo !== undefined && own !== undefined && sameFolder(common, own)) {
    // The one place in a repository rein accepts is its own, which git is told to leave out.
    if (!isUnder(repoPlace(physical(repo)), folder)) judged.unfit.push(texts.inRepository(plain(folder)));
    return;
  }
  const top = git(at, ['rev-parse', '--show-toplevel']);
  // A home folder kept in git already reaches every folder of the user.
  if (top.ok && sameFolder(top.out.trim(), home())) judged.warnings.push(texts.homeRepository(plain(folder)));
  else judged.unfit.push(texts.otherRepository(plain(folder), plain(top.ok ? top.out.trim() : common)));
}

/** A folder inside one that rein or Claude Code keeps is unfit. */
function judgeKeptFolders(question: PlaceQuestion, judged: Judgement): void {
  const { folder, env, texts } = question;
  // rein's own place in its state folder is the one exception.
  if (!isUnder(physical(join(reinStateDir(env), 'teams', 'worktrees')), folder)) {
    const kept = [reinConfigDir(env), reinStateDir(env), join(home(), '.claude'), env.CLAUDE_CONFIG_DIR, ...question.claudeFolders];
    const inside = kept.find((other) => other !== undefined && other !== '' && isUnder(physical(resolve(other)), folder));
    if (inside !== undefined) judged.unfit.push(texts.keptFolder(plain(folder), plain(inside)));
  }
}

export function judgePlace(question: PlaceQuestion): Judgement {
  const { folder, cwds, texts, machine } = question;
  const judged: Judgement = { unsafe: [], unfit: [], warnings: [] };
  const mounts = machine.mounts();
  const unsafe = unsafePart(question, mounts);
  if (unsafe) judged.unsafe.push(unsafe);
  if (unmatched(folder)) judged.unfit.push(texts.unmatched(plain(folder)));
  const long = cwds.find((cwd) => cwd.length > MAX_CWD);
  if (long !== undefined) judged.unfit.push(texts.tooLong(plain(long), MAX_CWD));
  // git reads GIT_CEILING_DIRECTORIES, which keeps a member's git below its run's folder, as a list (section 10).
  if (folder.includes(delimiter)) judged.unfit.push(texts.listed(plain(folder), delimiter));

  judgeRepository(question, judged);
  judgeKeptFolders(question, judged);
  if (isWindowsDrive(folder, mounts)) judged.warnings.push(texts.windowsDrive(plain(folder)));
  return judged;
}

/**
 * Makes every missing part of `folder` for the user alone, mode 700 whatever the umask. Returns the part that is
 * not the user's own plain folder, when one is in the way, and then makes nothing below it. A Windows drive
 * (`drive`) keeps no owners to ask about, and may refuse the mode.
 */
export function makeOwnFolder(folder: string, uid: number | undefined, drive = false): string | undefined {
  const missing: string[] = [];
  for (let at = folder; !entry(at) && dirname(at) !== at; at = dirname(at)) missing.unshift(at);
  for (const part of missing) {
    try {
      mkdirSync(part, { mode: 0o700 });
      chmodSync(part, 0o700);
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code !== 'EEXIST' && !(drive && code === 'EPERM' && entry(part))) throw err;
    }
  }
  const stat = lstatSync(folder);
  return stat.isDirectory() && (drive || uid === undefined || stat.uid === uid) ? undefined : folder;
}

/**
 * The folder part of a run id: the folder's name in lowercase letters, digits and single hyphens
 * (as member and team names), accents dropped, or 'root'. Run ids end up in tmux names, attach commands and prompts.
 */
export function runFolderName(cwd: string): string {
  const name = basename(cwd)
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036f]/g, '') // Accents dropped: "projeção" → "projecao".
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    // The line above left no two hyphens together.
    .replaceAll(/^-|-$/g, '');
  return name || 'root';
}

/** `.rein/worktrees` of `repo`, the place `repo` chooses. */
export const repoPlace = (repo: string): string => join(repo, REIN_DIR, 'worktrees');

/** Why rein cannot put worktrees in `folder`, or the mount point of its disk. */
export type Disk = { mount: string } | { unreadable: string } | { unwritable: true };

/**
 * The disk of `folder`: its mount point is the topmost folder on the same device as that folder, or as the nearest
 * one above it that exists, which rein has to be able to write to. `deviceOf` throws as `stat` does.
 */
export function diskOf(folder: string, deviceOf: (path: string) => number): Disk {
  const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException).code ?? (err as Error).message;
  let at = folder;
  try {
    const found = (path: string): number | undefined => {
      try {
        return deviceOf(path);
      } catch (err) {
        if (codeOf(err) === 'ENOENT') return undefined;
        throw err;
      }
    };
    let device = found(at);
    while (device === undefined && dirname(at) !== at) {
      at = dirname(at);
      device = found(at);
    }
    try {
      accessSync(at, constants.W_OK | constants.X_OK);
    } catch {
      return { unwritable: true };
    }
    while (dirname(at) !== at && found(dirname(at)) === device) at = dirname(at);
    return { mount: at };
  } catch (err) {
    return { unreadable: codeOf(err) };
  }
}

/** Whether a disk is mounted at `mount`: it is not on its parent's. A root has no parent, and is mounted when it can be looked at. */
export function isMounted(mount: string, deviceOf: (path: string) => number): boolean {
  try {
    const device = deviceOf(mount);
    const parent = dirname(mount);
    return parent === mount || deviceOf(parent) !== device;
  } catch {
    return false;
  }
}
