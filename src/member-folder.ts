/**
 * What a member's folder is to the code that makes, reads and removes it: a git worktree of the project (ADR 0005), or a
 * folder with a repository of its own (ADR 0021).
 */
import { chmodSync, existsSync, lstatSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { copyNewFile } from './fs-util.js';
import type { Git } from './git-port.js';

/** What a folder and its repository hold. */
export interface Held {
  changes: string[];
  submodules: string[];
  onBranch: boolean;
  /** Work that is no changed file and that removing would lose, each said in words. */
  other?: string[];
  /** The ignored files that removing would take with it. */
  ignored?: string[];
}

/**
 * The folder of an isolated member (ADR 0021): a repository of its own, which shares nothing with the project's, so git
 * of the project is never run in it. The functions below ask this instead of git, and keep their rules: nothing that
 * holds work is removed or reset.
 */
export interface OwnFolder {
  /** Makes the folder and its repository, as `create` makes a worktree. */
  make(git: Git, options: CreateOptions): Created;
  /** Brings the member's commits into the project's branch; why not, when it did not. `closed`: no process of the member runs. */
  sync(git: Git, closed: boolean): string | undefined;
  holds(git: Git): Held;
  /** Moves the member's branch and its files from `tip` to `base`. */
  reset(git: Git, tip: string, base: string): ResetResult;
  /** Deletes the folder and the repository; why not, when it did not. */
  delete(): string | undefined;
  /** Whether the folder or the repository is still there. */
  exists(): boolean;
  /** Whether what is at the folder's place is what rein made there, or nothing. */
  isOurs(): boolean;
}

export interface CreateOptions {
  /** Why the worktree is locked (`git worktree list` shows it): `rein team <run>`. */
  lockReason: string;
  /** The folder the team runs in. A subfolder of `repo` gives the same subfolder of the worktree. Default: `repo`. */
  cwd?: string;
  /** Check out the branch, which exists, instead of making it off `base`: a member's worktree made again (ADR 0005, section 4). */
  existingBranch?: boolean;
  /** Leave the ignored files out: the worktree's folder cannot protect them (ADR 0005, section 9.6). */
  skipIgnored?: boolean;
}

export interface Created {
  /** Where the member's session runs: the worktree, or its subfolder that matches `options.cwd`. */
  cwd: string;
  /** The files copied from `.worktreeinclude`, relative to the repository. */
  copied: string[];
  /** The ones `skipIgnored` left out. */
  skipped: string[];
}

export type ResetResult = { ok: true } | { ok: false; reason: string };

/** Files that `.worktreeinclude` lists and that are ignored by git: the ones that are copied (Claude Code's convention). */
export function includedFiles(git: Git, repo: string): string[] {
  const file = join(repo, '.worktreeinclude');
  if (!existsSync(file)) return [];
  const listed = git(repo, ['ls-files', '-z', '--others', '--ignored', `--exclude-from=${file}`]);
  const candidates = listed.ok ? listed.out.split('\0').filter(Boolean) : [];
  if (!candidates.length) return [];
  // Only what git ignores: a file the project tracks, or has not decided about, is not copied.
  const ignored = git(repo, ['check-ignore', '-z', '--stdin'], candidates.join('\0') + '\0');
  return ignored.out.split('\0').filter(Boolean);
}

/** Copies `files` (relative to `repo`) into `path`, with their modes. Links and anything else that is not a file are left out. */
export function copyIncluded(repo: string, path: string, files: string[]): string[] {
  const copied: string[] = [];
  for (const file of files) {
    const from = join(repo, file);
    const to = join(path, file);
    const stat = lstatSync(from, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    mkdirSync(dirname(to), { recursive: true });
    copyNewFile(from, to);
    chmodSync(to, stat.mode & 0o7777);
    copied.push(file);
  }
  return copied;
}
