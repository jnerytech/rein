import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { copyNewFile } from '../fs-util.js';
import { runGit, type GitResult } from '../locations.js';

/**
 * A git worktree per team member (ADR 0005, section 4 and step 2): create it, say what is in it, reset
 * it after its branch is merged, remove it. rein never loses work here: `reset` and `remove` act only
 * on a worktree that `state` found merged and clean, and every git command that moves files or a
 * branch fails instead of overwriting. `discard` is the one exception, and only the lead's `--discard`
 * reaches it. The sweep (`sweep.ts`) and the team commands call this module.
 */

/** Runs `git <args>` in `cwd`, with `input` on its standard input. Tests run real git in temporary repositories. */
export type Git = (cwd: string, args: readonly string[], input?: string) => GitResult;

/** The real git. Its messages are in English, since `remove` reads one. */
export function realGit(env: NodeJS.ProcessEnv = process.env): Git {
  const gitEnv: NodeJS.ProcessEnv = { ...env, LC_ALL: 'C' };
  return (cwd, args, input) => runGit(cwd, args, { env: gitEnv, input });
}

/** One member's worktree. */
export interface WorktreeSpec {
  /** The main worktree's root: where git commands that do not belong to the worktree run. */
  repo: string;
  /** The worktree's folder. */
  path: string;
  /** The member's branch, `rein/<run>/<member>`. */
  branch: string;
  /** The branch the member's work is integrated into. */
  base: string;
}

/** The trimmed output of a git command that succeeded, else undefined. */
function read(git: Git, cwd: string, ...args: string[]): string | undefined {
  const { ok, out } = git(cwd, args);
  return ok ? out.trim() : undefined;
}

/** The full name of the branch `base` (a tag of the same name does not stand for it). */
function baseRef(base: string): string {
  return base.startsWith('refs/') ? base : `refs/heads/${base}`;
}

/** `git worktree list --porcelain`, each path as this system writes it: git writes `/` on Windows too. */
function worktreeList(git: Git, repo: string): string {
  const listed = git(repo, ['worktree', 'list', '--porcelain']).out;
  return listed.replace(/^worktree (.+)$/gm, (_, path: string) => `worktree ${resolve(path)}`);
}

/**
 * Drops one worktree from git's list, with its folder: unlocks it and removes it with `--force`. Only
 * this entry goes, also when its folder is gone; `git worktree prune` would drop every entry whose
 * folder is missing, the user's own too (ADR 0005, S4).
 */
function dropWorktree(git: Git, repo: string, path: string): GitResult {
  git(repo, ['worktree', 'unlock', path]); // Fails when it is not locked, which is fine.
  return git(repo, ['worktree', 'remove', '--force', path]);
}

/** The tip of a branch that is not a member's and has `tip` in its history, when the base is gone. */
function standIn(git: Git, repo: string, tip: string): string | undefined {
  const heads = git(repo, ['for-each-ref', '--contains', tip, '--format=%(refname)', 'refs/heads/']);
  const others = heads.out.split('\n').filter((ref) => ref && !ref.startsWith('refs/heads/rein/'));
  // The branch the user has checked out is the likeliest new base (master renamed to main); else the first one by name.
  const current = git(repo, ['symbolic-ref', '--quiet', 'HEAD']).out.trim();
  const name = others.includes(current) ? current : others[0];
  return name ? read(git, repo, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`) : undefined;
}

/**
 * The submodules of a worktree that have commits no remote has: `worktree remove --force` deletes the
 * submodule's git directory with the worktree, so those commits would be lost (ADR 0005, S3).
 * A submodule that was never initialised holds nothing of the member's.
 */
function submoduleWork(git: Git, path: string): string[] {
  const listed = git(path, ['submodule', 'status', '--recursive']);
  const work: string[] = [];
  for (const line of listed.out.split('\n')) {
    const found = /^[ +U]\S+ (.+?)(?: \(.*\))?$/.exec(line);
    if (!found) continue;
    const count = git(join(path, found[1]!), ['rev-list', '--count', 'HEAD', '--branches', '--tags', '--not', '--remotes']);
    if (!count.ok || Number(count.out.trim()) > 0) work.push(found[1]!);
  }
  return work;
}

/** The ignored files and folders of a worktree that its own checkout did not copy: git does not keep them, and a removal deletes them (N1). */
function ignoredNames(git: Git, repo: string, path: string): string[] {
  // `-z`: the names are compared with those of `ls-files -z`, as they are on disk.
  const status = git(path, ['status', '--porcelain', '-z', '--ignored=traditional']);
  const copied = includedFiles(git, repo);
  return status.out
    .split('\0')
    .filter((line) => line.startsWith('!! '))
    .map((line) => line.slice(3))
    .filter((name) => !copied.some((file) => file === name || (name.endsWith('/') && file.startsWith(name))));
}

/** What each git said about `merge-tree`: the version does not change while a command runs, so it is asked once per git. */
const mergeTreeSupport = new WeakMap<Git, boolean>();

/** Whether this git has `merge-tree --write-tree`, which needs 2.38. */
function hasMergeTree(git: Git, repo: string): boolean {
  const known = mergeTreeSupport.get(git);
  if (known !== undefined) return known;
  const match = /(\d+)\.(\d+)/.exec(read(git, repo, '--version') ?? '');
  if (!match) return false; // Not cached: git may answer next time.
  const [major, minor] = [Number(match[1]), Number(match[2])];
  const has = major > 2 || (major === 2 && minor >= 38);
  mergeTreeSupport.set(git, has);
  return has;
}

/** Files that `.worktreeinclude` lists and that are ignored by git: the ones that are copied (Claude Code's convention). */
function includedFiles(git: Git, repo: string): string[] {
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
function copyIncluded(repo: string, path: string, files: string[]): string[] {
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

/**
 * Creates the worktree on a new branch off `base`, locks it, and copies the ignored files that the
 * project's `.worktreeinclude` lists. Throws when git refuses, for instance because the branch or the
 * folder exists, and when `options.cwd` is not a folder of `repo` that `base` has (an untracked or
 * ignored one is not in a worktree). When a step fails (git, the lock, the copy of an ignored file)
 * the worktree and the branch this call made are removed again. With `existingBranch` the worktree is
 * on the member's branch as it is, and the branch stays.
 */
export function create(git: Git, spec: WorktreeSpec, options: CreateOptions): Created {
  const { repo, path, branch, base } = spec;
  const sub = relative(repo, options.cwd ?? repo);
  if (sub.startsWith('..') || isAbsolute(sub)) throw new Error(`${options.cwd} is not inside ${repo}`);
  if (sub && read(git, repo, 'rev-parse', '--verify', '--quiet', `${baseRef(base)}:${sub.split(sep).join('/')}`) === undefined) {
    throw new Error(`${sub} is not in ${base}; commit it or run the team from the root of ${repo}`);
  }
  const branchExisted = read(git, repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) !== undefined;
  const registered = (): boolean => worktreeList(git, repo).split('\n').includes(`worktree ${path}`);
  const wasRegistered = registered();
  const added = git(repo, options.existingBranch ? ['worktree', 'add', path, branch] : ['worktree', 'add', '-b', branch, path, baseRef(base)]);
  // What this call made goes when it fails: nobody has work in a worktree or on a branch that is new, and
  // a member name with leftovers stays taken. A worktree that was there before is not ours to remove.
  const undo = (): void => {
    if (!wasRegistered && registered()) dropWorktree(git, repo, path);
    if (!branchExisted) git(repo, ['branch', '-D', branch]);
  };
  if (!added.ok) {
    // A hook that fails (post-checkout) makes git report a failure after it made the worktree; git may also have made the branch before it found the folder taken.
    undo();
    throw new Error(`git worktree add ${path}: ${added.err}`);
  }
  try {
    const locked = git(repo, ['worktree', 'lock', '--reason', options.lockReason, path]);
    if (!locked.ok) throw new Error(`git worktree lock ${path}: ${locked.err}`);
    const files = includedFiles(git, repo);
    const copied = options.skipIgnored ? [] : copyIncluded(repo, path, files);
    return { cwd: join(path, sub), copied, skipped: options.skipIgnored ? files : [] };
  } catch (err) {
    undo();
    throw err;
  }
}

/**
 * What a worktree holds, by the first that applies:
 * - `changes`: uncommitted work (tracked or untracked files, submodules too);
 * - `elsewhere`: `HEAD` is not on the branch (a tester checked out a commit), so the files are not its tip's;
 * - `commits`: the branch adds content to the base;
 * - `merged`: the branch adds nothing, and the worktree is clean. It is safe to reset or remove.
 */
export type WorktreeKind = 'merged' | 'commits' | 'changes' | 'elsewhere';

export interface WorktreeState {
  kind: WorktreeKind;
  /** The branch's tip when it was checked: `T` in ADR 0005. */
  tip: string;
  /** The base's tip when it was checked. `reset` moves the branch to it. */
  base: string;
  /** Whether `tip` is an ancestor of `base`; else, for `merged`, the branch was squashed or rebased in. */
  ancestor: boolean;
  /** Commits of the branch that are not in the base, even when their content is (squash, rebase). */
  ahead: number;
  /** `git status --porcelain` lines: what is uncommitted. */
  changes: string[];
  /** The folder is gone (deleted by hand): there is nothing uncommitted to see. */
  folderMissing: boolean;
}

/**
 * Reads the worktree and says what it holds. It only reads, so it can run while the member works.
 *
 * The branch's content is in the base when its tip `T` is an ancestor of the base, or when merging `T`
 * into the base gives the base's own tree (`merge-tree --write-tree`, git 2.38 or later), which catches
 * squash and rebase merges. An older git sees ancestry only, so a squashed branch reads as `commits`.
 * Throws when the base or the branch does not exist.
 */
export function state(git: Git, spec: WorktreeSpec): WorktreeState {
  const { repo, path, branch, base } = spec;
  let baseTip = read(git, repo, 'rev-parse', '--verify', '--quiet', `${baseRef(base)}^{commit}`);
  const tip = read(git, repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`);
  if (!baseTip) {
    // The base was renamed or deleted (master to main): another branch of the user's that has the commits stands in for it.
    baseTip = tip ? standIn(git, repo, tip) : undefined;
    if (!baseTip) throw new Error(`the base branch ${base} does not exist (renamed or deleted?), and no other branch of yours has the commits of ${branch}`);
  }
  if (!tip) throw new Error(`the branch ${branch} does not exist`);

  const folderMissing = !existsSync(path);
  let changes: string[] = [];
  if (!folderMissing) {
    // `--untracked-files=normal` is explicit, so a user's `status.showUntrackedFiles=no` cannot hide a file.
    const status = git(path, ['status', '--porcelain', '--ignore-submodules=none', '--untracked-files=normal']);
    changes = status.ok ? status.out.split('\n').filter(Boolean) : [`git status failed: ${status.err}`];
  }
  const onBranch = folderMissing || read(git, path, 'symbolic-ref', '--quiet', 'HEAD') === `refs/heads/${branch}`;

  const ancestor = git(repo, ['merge-base', '--is-ancestor', tip, baseTip]).ok;
  let merged = ancestor;
  if (!merged && hasMergeTree(git, repo)) {
    // A conflict (exit 1) or any other failure means it adds content: not merged.
    const mergedTree = read(git, repo, 'merge-tree', '--write-tree', baseTip, tip)?.split('\n')[0];
    merged = mergedTree !== undefined && mergedTree === read(git, repo, 'rev-parse', `${baseTip}^{tree}`);
  }
  const ahead = Number(read(git, repo, 'rev-list', '--count', `${baseTip}..${tip}`) ?? 0);

  const kind: WorktreeKind = changes.length ? 'changes' : !onBranch ? 'elsewhere' : !merged ? 'commits' : 'merged';
  return { kind, tip, base: baseTip, ancestor, ahead, changes, folderMissing };
}

export type ResetResult = { ok: true } | { ok: false; reason: string };

/**
 * Moves the branch to the base, and the worktree's files with it, after `state` found the worktree
 * `merged` (`checked`). Each way moves the branch only while it is still at the checked tip `T`, so a
 * commit made after the check survives (ADR 0005, B1, N1). Never `switch -C` or `reset --hard`.
 *
 * - `T` is an ancestor of the base: `merge --ff-only`, which a new commit makes fail.
 * - Squash or rebase: the files first, with `HEAD` still at `T` (`read-tree -m -u T <base>`, which
 *   refuses to overwrite a local change); then the branch, by a compare-and-swap (`update-ref` with
 *   `T` as the old value). When the swap fails because a commit landed in between, the files go to
 *   that commit's (`read-tree -m -u <base> HEAD`).
 *
 * A failure leaves the work as it is, and `reason` says why.
 */
export function reset(git: Git, spec: WorktreeSpec, checked: WorktreeState): ResetResult {
  const { path, branch } = spec;
  if (checked.kind !== 'merged') return { ok: false, reason: `the worktree is not merged and clean (${checked.kind})` };
  const ref = `refs/heads/${branch}`;
  if (checked.ancestor) {
    const merge = git(path, ['merge', '--ff-only', checked.base]);
    if (!merge.ok) return { ok: false, reason: `git merge --ff-only ${checked.base}: ${merge.err}` };
  } else {
    const files = git(path, ['read-tree', '-m', '-u', checked.tip, checked.base]);
    if (!files.ok) return { ok: false, reason: `git read-tree ${checked.tip} ${checked.base}: ${files.err}` };
    const swap = git(path, ['update-ref', ref, checked.base, checked.tip]);
    if (!swap.ok) {
      const back = git(path, ['read-tree', '-m', '-u', checked.base, 'HEAD']);
      const restored = back.ok ? '' : `; and its files could not be put back (${back.err})`;
      return { ok: false, reason: `the branch moved during the reset: git update-ref: ${swap.err}${restored}` };
    }
  }
  // A member that switched to another commit in between leaves its branch where it was.
  if (read(git, path, 'rev-parse', '--verify', '--quiet', ref) !== checked.base) {
    return { ok: false, reason: `the branch ${branch} is not at ${checked.base} after the reset` };
  }
  return { ok: true };
}

/** A folder as it is compared: by where it really is, as far as it exists. */
export function realFolder(path: string): string {
  if (existsSync(path)) return realpathSync.native(path);
  return dirname(path) === path ? resolve(path) : join(realFolder(dirname(path)), basename(path));
}

/** A worktree as git lists it: its folder (see `realFolder`), the full name of its branch and why it is locked. */
export interface ListedWorktree {
  path: string;
  branch?: string;
  lock?: string;
}

/** The worktrees git lists for `repo`; undefined when git does not answer. */
export function listedWorktrees(git: Git, repo: string): ListedWorktree[] | undefined {
  const list = git(repo, ['worktree', 'list', '--porcelain']);
  if (!list.ok) return undefined;
  return list.out
    .split(/\r?\n\r?\n/)
    .filter((block) => block.startsWith('worktree '))
    .map((block) => {
      const lines = block.split(/\r?\n/);
      const value = (key: string) => lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1).trim();
      return { path: realFolder(value('worktree')!), branch: value('branch'), lock: value('locked') };
    });
}

/** Why the worktree at `path` (see `realFolder`) is locked, read from git's own files: git before 2.31 does not list it. */
export function lockOnDisk(git: Git, repo: string, path: string): string | undefined {
  const common = read(git, repo, 'rev-parse', '--git-common-dir');
  if (common === undefined) return undefined;
  const entries = resolve(repo, common, 'worktrees');
  const text = (file: string): string | undefined => {
    try {
      return readFileSync(file, 'utf8').trim();
    } catch {
      return undefined;
    }
  };
  for (const name of existsSync(entries) ? readdirSync(entries) : []) {
    // `gitdir` names the worktree's `.git` file.
    const gitdir = text(join(entries, name, 'gitdir'));
    if (gitdir !== undefined && realFolder(dirname(resolve(entries, name, gitdir))) === path) return text(join(entries, name, 'locked'));
  }
  return undefined;
}

/** Whether git lists a worktree at `path`; undefined when git does not answer. */
export function isListed(git: Git, repo: string, path: string): boolean | undefined {
  const listed = listedWorktrees(git, repo);
  if (!listed) return undefined;
  const wanted = realFolder(path);
  return listed.some((worktree) => worktree.path === wanted);
}

/**
 * Whether git says it has neither the worktree at `path` nor its branch, so nothing of it is left to lose.
 * A git that does not answer says nothing.
 */
export function isForgotten(git: Git, { repo, path, branch }: WorktreeSpec): boolean {
  return isListed(git, repo, path) === false && !git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).ok;
}

/** Why git has the worktree locked, when it does and says so. */
function lockReason(git: Git, repo: string, path: string): string | undefined {
  const blocks = worktreeList(git, repo).split('\n\n');
  const lines = blocks.find((block) => block.split('\n')[0] === `worktree ${path}`)?.split('\n') ?? [];
  return lines.find((line) => line.startsWith('locked '))?.slice('locked '.length);
}

export type RemoveResult =
  /**
   * Gone. `warning` says what is left: the worktree is removed, but its branch is not. `kept` is set
   * when a commit landed on the branch after the check: the branch stays at `kept`, with that commit.
   */
  | { removed: true; warning?: string; kept?: string }
  /** Kept, because it holds work (`state.kind` is not `merged`). */
  | { removed: false; state: WorktreeState }
  /** Kept, because git failed. */
  | { removed: false; error: string };

/**
 * Removes the worktree and its branch, only when `state` finds it merged and clean right now, since a
 * new commit or file must stop it. Unlocks first. `worktree remove` runs without `--force`; git refuses
 * a worktree with submodules that way, and only then is `--force` used, because the clean check just
 * passed (submodules included, ADR 0005, S4). A folder deleted by hand is dropped from git's list.
 * The branch goes with it, deleted only while it is still at the checked tip (`update-ref -d` with the
 * old value; `branch -D` would also delete a squashed branch, but not safely), so a commit made after the
 * check stays on its branch.
 */
export function remove(git: Git, spec: WorktreeSpec): RemoveResult {
  const { repo, path, branch } = spec;
  // Locked again with its reason when git refuses to remove it.
  const reason = lockReason(git, repo, path);
  const relock = () => void git(repo, ['worktree', 'lock', ...(reason ? ['--reason', reason] : []), path]);
  if (read(git, repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`) === undefined) {
    // No branch: only a folder deleted by hand has nothing left to keep.
    if (existsSync(path)) return { removed: false, error: `the branch ${branch} does not exist` };
    dropWorktree(git, repo, path); // Only this entry: the user's own worktrees with a missing folder stay in git's list.
    return { removed: true };
  }
  const found = state(git, spec);
  if (found.kind !== 'merged') return { removed: false, state: found };

  const ignored = found.folderMissing ? [] : ignoredNames(git, repo, path);
  git(repo, ['worktree', 'unlock', path]); // Fails when it is not locked, which is fine.
  if (found.folderMissing) {
    git(repo, ['worktree', 'remove', '--force', path]); // As above: this entry only.
  } else {
    let removed = git(repo, ['worktree', 'remove', path]);
    if (!removed.ok && /submodule/i.test(removed.err)) {
      // The submodule's git directory goes with the worktree: commits only it has would be lost.
      const unpushed = submoduleWork(git, path);
      if (unpushed.length) {
        relock();
        return { removed: false, error: `its submodule ${unpushed.join(', ')} has commits that no remote has; push them, or discard the worktree` };
      }
      // `--force` ignores local changes, so look again right before it: nothing may have come since the check.
      const again = state(git, spec);
      if (again.kind !== 'merged' || again.tip !== found.tip) {
        relock();
        return { removed: false, state: again };
      }
      removed = git(repo, ['worktree', 'remove', '--force', path]);
    }
    if (!removed.ok) {
      relock();
      return { removed: false, error: `git worktree remove ${path}: ${removed.err}` };
    }
  }
  const ref = `refs/heads/${branch}`;
  const lost = ignored.length ? `its ignored files went with it (git does not keep them): ${ignored.slice(0, 5).join(', ')}${ignored.length > 5 ? `, and ${ignored.length - 5} more` : ''}` : undefined;
  const deleted = git(repo, ['update-ref', '-d', ref, found.tip]);
  if (deleted.ok) return { removed: true, ...(lost ? { warning: lost } : {}) };
  const now = read(git, repo, 'rev-parse', '--verify', '--quiet', ref);
  if (now !== undefined && now !== found.tip) return { removed: true, kept: now, ...(lost ? { warning: lost } : {}) };
  return { removed: true, warning: [`the worktree is removed, but git update-ref -d ${ref} failed: ${deleted.err}`, lost].filter(Boolean).join('; ') };
}

export type DiscardResult = { ok: true; warning?: string } | { ok: false; error: string };

/**
 * Removes the worktree and its branch whatever they hold: the lead's `--discard`, after the user agreed
 * (ADR 0005, section 4). Unlocks first and removes with `--force`, so uncommitted files and commits
 * that are not merged go too. A folder deleted by hand is dropped from git's list. When git refuses to
 * remove the folder the worktree is locked again and kept.
 */
export function discard(git: Git, spec: WorktreeSpec): DiscardResult {
  const { repo, path, branch } = spec;
  const reason = lockReason(git, repo, path);
  const removed = dropWorktree(git, repo, path);
  if (!removed.ok && existsSync(path)) {
    git(repo, ['worktree', 'lock', ...(reason ? ['--reason', reason] : []), path]);
    return { ok: false, error: `git worktree remove --force ${path}: ${removed.err}` };
  }
  if (read(git, repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) === undefined) return { ok: true };
  const deleted = git(repo, ['branch', '-D', branch]);
  return deleted.ok ? { ok: true } : { ok: true, warning: `the worktree is removed, but git branch -D ${branch} failed: ${deleted.err}` };
}
