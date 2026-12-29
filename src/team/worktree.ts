import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isUnder } from '../file-place.js';
import { SWITCHED_OFF, type Git } from '../git-port.js';
import { type GitResult, onDiskName } from '../locations.js';
import { copyIncluded, includedFiles, type Created, type CreateOptions, type Held, type OwnFolder, type ResetResult } from '../member-folder.js';

/**
 * A git worktree per team member (ADR 0005, section 4 and step 2): create it, say what is in it, reset
 * it after its branch is merged, remove it. rein never loses work here: `reset` and `remove` act only
 * on a worktree that `state` found merged and clean, and every git command that moves files or a
 * branch fails instead of overwriting. `discard` is the one exception, and only the lead's `--discard`
 * reaches it. The sweep (`sweep.ts`) and the team commands call this module.
 *
 * Git in a member's worktree runs through `inWorktree` alone: only in the worktree rein made (ADR 0005,
 * section 9.5).
 */

export { copyIncluded, includedFiles } from '../member-folder.js';
export type { Created, CreateOptions, Held, OwnFolder, ResetResult } from '../member-folder.js';

/**
 * Asked by name for the calls that make or move a member's worktree, and need what a partial clone may not have yet
 * (`runGit`). They run where the user started or resumed a team.
 */
const MAY_FETCH = { fetch: true } as const;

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
  /** The folder is not a git worktree of the project but has a repository of its own: what is asked of it goes here. */
  own?: OwnFolder;
}

/** The trimmed output of a git command that succeeded, else undefined. */
function read(git: Git, cwd: string, ...args: string[]): string | undefined {
  const { ok, out } = git(cwd, args);
  return ok ? out.trim() : undefined;
}

/** The keys a worktree's own settings file may always have: the ones `git sparse-checkout` writes there. */
const SPARSE_KEYS = new Set(['core.sparsecheckout', 'core.sparsecheckoutcone', 'index.sparse']);

/** The text of one of git's pointer files without its line ends; undefined when it is not a small plain file. */
function pointer(file: string): string | undefined {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size >= 1 << 16) return undefined;
  const text = readFileSync(file, 'utf8');
  // As git does: every line end at the end goes, and nothing else.
  let end = text.length;
  while (text[end - 1] === '\n' || text[end - 1] === '\r') end--;
  return text.slice(0, end);
}

/** Where `name`, written in a file of `folder`, leads on the disk, as git resolves it (not by `path.resolve`, which works on the text). */
const leadsTo = (folder: string, name: string): string => realpathSync.native(isAbsolute(name) ? name : `${folder}/${name}`);

/**
 * git's folder for the worktree at `path`, inside `repo`; undefined unless the two name each other as
 * `git worktree add` wrote them. It reads files, and asks git only in `repo`.
 */
function adminFolder(git: Git, repo: string, path: string): string | undefined {
  try {
    const dotGit = join(path, '.git');
    const named = pointer(dotGit);
    if (!named?.startsWith('gitdir: ')) return undefined;
    const admin = leadsTo(path, named.slice('gitdir: '.length));
    const common = read(git, repo, 'rev-parse', '--git-common-dir');
    if (common === undefined || dirname(admin) !== leadsTo(repo, `${common}/worktrees`)) return undefined;
    const back = pointer(join(admin, 'gitdir'));
    if (back === undefined || pointer(join(admin, 'commondir')) !== '../..') return undefined;
    return leadsTo(admin, back) === realpathSync.native(dotGit) ? admin : undefined;
  } catch {
    return undefined; // Missing, or not to be read: rein cannot tell that it is the one it made.
  }
}

/**
 * The values of each key of one of git's settings files, as `repo`'s git reads it, without its includes.
 * Undefined when git cannot read it, a file that is not there included.
 */
function settings(git: Git, repo: string, file: string): Map<string, string[]> | undefined {
  const listed = git(repo, ['config', '--file', file, '--no-includes', '-z', '--list']);
  if (!listed.ok) return undefined;
  const found = new Map<string, string[]>();
  for (const item of listed.out.split('\0').filter(Boolean)) {
    // The key, then a line end and the value; a key written without `=` has neither.
    const end = item.indexOf('\n');
    const [key, value] = end < 0 ? [item, ''] : [item.slice(0, end), item.slice(end)];
    found.set(key, [...(found.get(key) ?? []), value]);
  }
  return found;
}

/**
 * Whether a worktree's settings may have `key` with `values` because the user's checkout has the same
 * (`own`): git copies the checkout's settings into each new worktree.
 */
function copiedFromCheckout(key: string, values: string[], own: Map<string, string[]> | undefined): boolean {
  if (key === 'core.worktree') return false; // git does not copy it.
  // git reads a relative include from the folder of the file that names it: not the checkout's file there.
  if (/^include(if\..*)?\.path$/s.test(key) && !values.every((value) => isAbsolute(value.slice(1)) || value.startsWith('\n~/'))) return false;
  return JSON.stringify(own?.get(key)) === JSON.stringify(values);
}

/**
 * Why rein runs no git in a member's worktree: `files`, its git files are not as rein made them; `settings`,
 * its own settings file (`file`) has keys (`keys`) that are neither a sparse checkout's nor the user's checkout's.
 */
export type GitRefusal = { kind: 'files' } | { kind: 'settings'; file: string; keys: string[] };

/** Why git must not run in the worktree at `path` of `repo`, or undefined when it may. */
export function gitRefusal(git: Git, { repo, path }: Pick<WorktreeSpec, 'repo' | 'path'>): GitRefusal | undefined {
  const admin = adminFolder(git, repo, path);
  if (admin === undefined) return { kind: 'files' };
  // git reads this one too, when the repository has `extensions.worktreeConfig` on.
  const file = join(admin, 'config.worktree');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile()) return { kind: 'files' };
  const there = settings(git, repo, file);
  if (!there) return { kind: 'files' };
  const others = [...there].filter(([key]) => !SPARSE_KEYS.has(key));
  if (!others.length) return undefined;
  // The checkout's file as it is now, where `git worktree add` run in `repo` copies it from.
  const source = read(git, repo, 'rev-parse', '--git-path', 'config.worktree');
  const own = source === undefined ? undefined : settings(git, repo, source);
  const keys = others.filter(([key, values]) => !copiedFromCheckout(key, values, own)).map(([key]) => key);
  return keys.length ? { kind: 'settings', file, keys } : undefined;
}

/**
 * `git <args>` in a member's worktree, only when `gitRefusal` allows it, with `SWITCHED_OFF`. Every git rein
 * runs there goes through this. When it is refused, nothing runs and `status` is null.
 */
export function inWorktree(git: Git, spec: Pick<WorktreeSpec, 'repo' | 'path'>, args: readonly string[], input?: string, options?: { fetch?: boolean }): GitResult {
  if (gitRefusal(git, spec)) return { ok: false, status: null, out: '', err: `${spec.path} is not the worktree rein made, so git was not run in it` };
  return git(spec.path, [...SWITCHED_OFF, ...args], input, options);
}

/** The full name of the branch `base` (a tag of the same name does not stand for it). */
function baseRef(base: string): string {
  return base.startsWith('refs/') ? base : `refs/heads/${base}`;
}

/** `git worktree list --porcelain`, each path as this system writes it: git writes `/` on Windows too. */
function worktreeList(git: Git, repo: string): string {
  const listed = git(repo, ['worktree', 'list', '--porcelain']).out;
  return listed.replaceAll(/^worktree (.+)$/gm, (_, path: string) => `worktree ${resolve(path)}`);
}

/**
 * Drops one worktree from git's list, with its folder: unlocks it and removes it with `--force`. Only
 * this entry goes, also when its folder is gone; `git worktree prune` would drop every entry whose
 * folder is missing, the user's own too (ADR 0005, S4).
 */
function dropWorktree(git: Git, repo: string, path: string): GitResult {
  git(repo, ['worktree', 'unlock', path]); // Fails when it is not locked, which is fine.
  return git(repo, [...SWITCHED_OFF, 'worktree', 'remove', '--force', path]);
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
 * The submodules checked out in the worktree, as its index records them. git keeps their files and commits
 * apart and rein runs no git in them, so one counts as work. Undefined when git cannot list them.
 */
function checkedOutSubmodules(git: Git, spec: WorktreeSpec): string[] | undefined {
  const listed = inWorktree(git, spec, ['ls-files', '-z', '--stage']);
  if (!listed.ok) return undefined;
  const names = listed.out.split('\0').filter((line) => line.startsWith('160000 ')).map((line) => line.slice(line.indexOf('\t') + 1));
  return [...new Set(names)].filter((name) => existsSync(join(spec.path, name, '.git')));
}

/** Whether both are plain files with the same bytes. */
function sameFile(one: string, other: string): boolean {
  try {
    const [a, b] = [lstatSync(one), lstatSync(other)];
    return a.isFile() && b.isFile() && a.size === b.size && readFileSync(one).equals(readFileSync(other));
  } catch {
    return false; // One is gone, or cannot be read: nothing shows that they are the same.
  }
}

/** Whether a removal loses nothing at `name`: all that git ignores there is what was copied from the checkout, unchanged since. */
function onlyCopies(git: Git, spec: WorktreeSpec, copied: ReadonlySet<string>, name: string): boolean {
  const unchanged = (file: string): boolean => copied.has(file) && sameFile(join(spec.path, file), join(spec.repo, file));
  if (!name.endsWith('/')) return unchanged(name);
  // A folder that had nothing copied into it is not listed file by file: node_modules has thousands.
  if (![...copied].some((file) => file.startsWith(name))) return false;
  const inside = inWorktree(git, spec, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', `:(literal)${name}`]);
  return inside.ok && inside.out.split('\0').filter(Boolean).every(unchanged);
}

/** The ignored files and folders of a worktree that hold more than its own checkout copied: git does not keep them, and a removal deletes them (N1). */
function ignoredNames(git: Git, spec: WorktreeSpec): string[] {
  // `-z`: the names are compared with those of `ls-files -z`, as they are on disk.
  const status = inWorktree(git, spec, ['status', '--porcelain', '-z', '--ignored=traditional', '--ignore-submodules=dirty']);
  const copied = new Set(includedFiles(git, spec.repo));
  return status.out
    .split('\0')
    .filter((line) => line.startsWith('!! '))
    .map((line) => line.slice(3))
    .filter((name) => !onlyCopies(git, spec, copied, name));
}

/** What each git said about `merge-tree`: the version does not change while a command runs, so it is asked once per git. */
const mergeTreeSupport = new WeakMap<Git, boolean>();

/** Whether this git has `merge-tree --write-tree`, which needs 2.38. */
function hasMergeTree(git: Git, repo: string): boolean {
  const known = mergeTreeSupport.get(git);
  if (known !== undefined) return known;
  const match = /(?<!\d)(\d+)\.(\d+)/.exec(read(git, repo, '--version') ?? '');
  if (!match) return false; // Not cached: git may answer next time.
  const [major, minor] = [Number(match[1]), Number(match[2])];
  const has = major > 2 || (major === 2 && minor >= 38);
  mergeTreeSupport.set(git, has);
  return has;
}

/**
 * `-c` arguments that replace every merge driver the repository's configuration names with a plain text merge, so the
 * `merge-tree` of `state()` runs no program the repository chose: a member, or anyone who can write `.git/config`, could
 * put a command in `merge.<name>.driver` (named by a file's `.gitattributes`, or by `merge.default`) that `merge-tree`
 * would otherwise run on the host. `git merge-file` is git's own built-in three-way merge, so a branch whose content is
 * already in the base still comes out as the base's tree and reads as merged (a plain `false` would strand such a branch
 * as `commits` for ever); a file git cannot merge that way makes it fail, which reads as not merged, the safe side.
 *
 * `undefined` means do not run `merge-tree` at all: a driver name holds `=`, which `-c` cannot express, or the names
 * could not be read (any exit but 0 and 1). The branch is then read as not merged, so its worktree is kept, never reset
 * over. Read only when `state()` reaches `merge-tree`, so `team status` pays one more git only for a branch with work.
 */
function mergeDriverGuards(git: Git, repo: string): string[] | undefined {
  const listed = git(repo, ['config', '-z', '--name-only', '--get-regexp', String.raw`^merge\.`]);
  // Exit 1 is "no merge.* key"; any other failure means the configuration could not be read: do not run merge-tree.
  if (!listed.ok) return listed.status === 1 ? [] : undefined;
  const names = new Set(
    listed.out.split('\0').flatMap((key) => {
      const match = /^merge\.(.*)\.driver$/s.exec(key);
      return match ? [match[1]!] : [];
    }),
  );
  // A name with `=` cannot be written as `-c merge.<name>.driver=…`: refuse rather than leave its driver live.
  if ([...names].some((name) => name.includes('='))) return undefined;
  return [...names].flatMap((name) => ['-c', `merge.${name}.driver=git merge-file -q %A %O %B`]);
}

/**
 * Whether merging `tip` into `baseTip` gives the base's own tree (a squash or rebase caught by `merge-tree`), with every
 * merge driver the repository names replaced by a plain text merge (`mergeDriverGuards`). A conflict is `false`.
 * `undefined` when git could not say: a driver rein cannot neutralise, configuration it cannot read, or a merge that
 * fails otherwise. A branch then reads as not merged, the safe side.
 */
function mergedByTree(git: Git, repo: string, baseTip: string, tip: string): boolean | undefined {
  const guards = mergeDriverGuards(git, repo);
  if (!guards) return undefined;
  const merged = git(repo, [...guards, 'merge-tree', '--write-tree', baseTip, tip]);
  // Status 1 is a conflict: the content is not in the base.
  if (!merged.ok) return merged.status === 1 ? false : undefined;
  const tree = read(git, repo, 'rev-parse', `${baseTip}^{tree}`);
  return tree === undefined ? undefined : merged.out.trim().split('\n')[0] === tree;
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
  // In the disk's capitals: git reads a path in a branch with its capitals, whatever the folder was typed with.
  const [top, at] = [onDiskName(repo), onDiskName(options.cwd ?? repo)];
  if (!isUnder(top, at)) throw new Error(`${options.cwd} is not inside ${repo}`);
  const sub = relative(top, at);
  // A clone without the base's folders gets them here, as `worktree add` below would.
  if (sub && !git(repo, ['rev-parse', '--verify', '--quiet', `${baseRef(base)}:${sub.split(sep).join('/')}`], undefined, MAY_FETCH).ok) {
    throw new Error(`${sub} is not in ${base}; commit it or run the team from the root of ${repo}`);
  }
  const branchExisted = read(git, repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) !== undefined;
  const registered = (): boolean => worktreeList(git, repo).split('\n').includes(`worktree ${path}`);
  const wasRegistered = registered();
  // The user's hooks are left on here: this is their repository making a folder of its own.
  const added = git(repo, options.existingBranch ? ['worktree', 'add', path, branch] : ['worktree', 'add', '-b', branch, path, baseRef(base)], undefined, MAY_FETCH);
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
 * - `changes`: uncommitted work (tracked or untracked files), or a submodule that is checked out;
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
  /** The branch adds content to the base, whatever the folder holds beside it. */
  adds: boolean;
  /** The folder is on the member's branch, or is gone. When not, its commit is asked about too (`commitPlace`). */
  onBranch: boolean;
  /** `git status --porcelain` lines: what is uncommitted. */
  changes: string[];
  /** The submodules that are checked out. rein does not look into them, so the worktree is kept. */
  submodules: string[];
  /** The folder is gone (deleted by hand): there is nothing uncommitted to see. */
  folderMissing: boolean;
  /** See `Held`. */
  other?: string[];
  ignored?: string[];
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
  const { changes, submodules, onBranch, other, ignored } = spec.own ? spec.own.holds(git) : worktreeHolds(git, spec, folderMissing);

  const ancestor = git(repo, ['merge-base', '--is-ancestor', tip, baseTip]).ok;
  // A squash or rebase has content in the base without ancestry: merge-tree catches it, with merge drivers neutralised.
  const merged = ancestor || (hasMergeTree(git, repo) && mergedByTree(git, repo, baseTip, tip) === true);
  const ahead = Number(read(git, repo, 'rev-list', '--count', `${baseTip}..${tip}`) ?? 0);

  let kind: WorktreeKind = merged ? 'merged' : 'commits';
  if (!onBranch) kind = 'elsewhere';
  if (changes.length || submodules.length || other?.length) kind = 'changes';
  return { kind, tip, base: baseTip, ancestor, ahead, adds: !merged, onBranch, changes, submodules, folderMissing, ...(other?.length ? { other } : {}), ...(ignored?.length ? { ignored } : {}) };
}

/** Where the commit of a folder that is not on its member's branch is; `unknown` when git could not say. */
export type CommitPlace = { at: 'base' } | { at: 'branch' | 'tag'; name: string } | { at: 'none' } | { at: 'unknown' };

/**
 * Where `commit` is, asked of the project's repository: in the base, by ancestry or by its content as for a branch
 * (`state`), else on the first branch or tag that has it (a local branch, then a remote one, then a tag). A git command
 * that fails answers `unknown`, never one of the others.
 */
export function commitPlace(git: Git, repo: string, commit: string, baseTip: string): CommitPlace {
  const under = git(repo, ['merge-base', '--is-ancestor', commit, baseTip]);
  if (under.ok) return { at: 'base' };
  if (under.status !== 1) return { at: 'unknown' };
  const squashed = hasMergeTree(git, repo) ? mergedByTree(git, repo, baseTip, commit) : false;
  if (squashed !== false) return { at: squashed ? 'base' : 'unknown' };
  // Sorted by name: `refs/heads` comes before `refs/remotes`, and both before `refs/tags`.
  const refs = git(repo, ['for-each-ref', `--contains=${commit}`, '--format=%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags']);
  if (!refs.ok) return { at: 'unknown' };
  const ref = refs.out.split('\n').find((line) => line && !/^refs\/remotes\/.*\/HEAD$/.test(line));
  if (!ref) return { at: 'none' };
  const name = ref.replace(/^refs\/(heads|remotes|tags)\//, '');
  return { at: ref.startsWith('refs/tags/') ? 'tag' : 'branch', name };
}

/** What a git worktree holds; nothing when its folder is gone. */
function worktreeHolds(git: Git, spec: WorktreeSpec, folderMissing: boolean): Held {
  const { branch } = spec;
  let changes: string[] = [];
  let submodules: string[] = [];
  if (!folderMissing) {
    // `--untracked-files=normal` is explicit, so a user's `status.showUntrackedFiles=no` cannot hide a file.
    // `--ignore-submodules=dirty` still shows one that is on another commit, without going into it.
    const status = inWorktree(git, spec, ['status', '--porcelain', '--ignore-submodules=dirty', '--untracked-files=normal']);
    changes = status.ok ? status.out.split('\n').filter(Boolean) : [`git status failed: ${status.err}`];
    const found = status.ok ? checkedOutSubmodules(git, spec) : [];
    if (found) submodules = found;
    else changes.push('git ls-files failed');
  }
  const head = folderMissing ? undefined : inWorktree(git, spec, ['symbolic-ref', '--quiet', 'HEAD']);
  const onBranch = !head || (head.ok && head.out.trim() === `refs/heads/${branch}`);
  return { changes, submodules, onBranch };
}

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
  const { branch } = spec;
  if (checked.kind !== 'merged') return { ok: false, reason: `the worktree is not merged and clean (${checked.kind})` };
  if (spec.own) return spec.own.reset(git, checked.tip, checked.base);
  const ref = `refs/heads/${branch}`;
  if (checked.ancestor) {
    const merge = inWorktree(git, spec, ['merge', '--ff-only', checked.base], undefined, MAY_FETCH);
    if (!merge.ok) return { ok: false, reason: `git merge --ff-only ${checked.base}: ${merge.err}` };
  } else {
    const files = inWorktree(git, spec, ['read-tree', '-m', '-u', checked.tip, checked.base], undefined, MAY_FETCH);
    if (!files.ok) return { ok: false, reason: `git read-tree ${checked.tip} ${checked.base}: ${files.err}` };
    const swap = inWorktree(git, spec, ['update-ref', ref, checked.base, checked.tip]);
    if (!swap.ok) {
      const back = inWorktree(git, spec, ['read-tree', '-m', '-u', checked.base, 'HEAD'], undefined, MAY_FETCH);
      const restored = back.ok ? '' : `; and its files could not be put back (${back.err})`;
      return { ok: false, reason: `the branch moved during the reset: git update-ref: ${swap.err}${restored}` };
    }
  }
  // A member that switched to another commit in between leaves its branch where it was.
  const at = inWorktree(git, spec, ['rev-parse', '--verify', '--quiet', ref]);
  if (!at.ok || at.out.trim() !== checked.base) {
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
export function isForgotten(git: Git, { repo, path, branch, own }: WorktreeSpec): boolean {
  const gone = own ? !own.exists() : isListed(git, repo, path) === false;
  return gone && !git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).ok;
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
  /** Kept, because git failed. `submodule`: git refused for a submodule, or for the git folder one left. */
  | { removed: false; error: string; submodule?: true };

/**
 * Removes the worktree and its branch, only when `state` finds it merged and clean right now, since a
 * new commit or file must stop it. Unlocks first. `worktree remove` runs without `--force`, so git also
 * refuses a worktree that has a submodule, or the git folder one left: the removal would delete the
 * commits in it (ADR 0005, S3). A folder deleted by hand is dropped from git's list.
 * The branch goes with it, deleted only while it is still at the checked tip (`update-ref -d` with the
 * old value; `branch -D` would also delete a squashed branch, but not safely), so a commit made after the
 * check stays on its branch.
 */
export function remove(git: Git, spec: WorktreeSpec): RemoveResult {
  const { repo, path, branch } = spec;
  if (spec.own) return removeOwn(git, spec, spec.own);
  // Locked again with its reason when git refuses to remove it.
  const reason = lockReason(git, repo, path);
  const relock = (): void => {
    git(repo, ['worktree', 'lock', ...(reason ? ['--reason', reason] : []), path]);
  };
  if (read(git, repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`) === undefined) {
    // No branch: only a folder deleted by hand has nothing left to keep.
    if (existsSync(path)) return { removed: false, error: `the branch ${branch} does not exist` };
    dropWorktree(git, repo, path); // Only this entry: the user's own worktrees with a missing folder stay in git's list.
    return { removed: true };
  }
  const found = state(git, spec);
  if (found.kind !== 'merged') return { removed: false, state: found };

  const ignored = found.folderMissing ? [] : ignoredNames(git, spec);
  git(repo, ['worktree', 'unlock', path]); // Fails when it is not locked, which is fine.
  if (found.folderMissing) {
    git(repo, ['worktree', 'remove', '--force', path]); // As above: this entry only.
  } else {
    const removed = git(repo, [...SWITCHED_OFF, 'worktree', 'remove', path]);
    if (!removed.ok) {
      relock();
      return /submodule/i.test(removed.err)
        ? { removed: false, error: 'it has a submodule, or the git folder one left behind, and commits in it would go with it', submodule: true }
        : { removed: false, error: `git worktree remove ${path}: ${removed.err}` };
    }
  }
  return deleteMerged(git, spec, found.tip, ignored);
}

function removeOwn(git: Git, spec: WorktreeSpec, own: OwnFolder): RemoveResult {
  if (read(git, spec.repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${spec.branch}^{commit}`) === undefined) {
    return own.exists() ? { removed: false, error: `the branch ${spec.branch} does not exist` } : { removed: true };
  }
  const found = state(git, spec);
  if (found.kind !== 'merged') return { removed: false, state: found };
  const why = own.delete();
  return why === undefined ? deleteMerged(git, spec, found.tip, found.ignored ?? []) : { removed: false, error: why };
}

/** The branch of a folder that was removed merged and clean at `tip`. */
function deleteMerged(git: Git, { repo, branch }: WorktreeSpec, tip: string, ignored: string[]): RemoveResult {
  const ref = `refs/heads/${branch}`;
  const more = ignored.length > 5 ? `, and ${ignored.length - 5} more` : '';
  const lost = ignored.length ? `its ignored files went with it (git does not keep them): ${ignored.slice(0, 5).join(', ')}${more}` : undefined;
  const deleted = git(repo, ['update-ref', '-d', ref, tip]);
  if (deleted.ok) return { removed: true, ...(lost ? { warning: lost } : {}) };
  const now = read(git, repo, 'rev-parse', '--verify', '--quiet', ref);
  if (now !== undefined && now !== tip) return { removed: true, kept: now, ...(lost ? { warning: lost } : {}) };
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
  if (spec.own) {
    const why = spec.own.delete();
    return why === undefined ? discardBranch(git, repo, branch) : { ok: false, error: why };
  }
  const reason = lockReason(git, repo, path);
  const removed = dropWorktree(git, repo, path);
  if (!removed.ok && existsSync(path)) {
    git(repo, ['worktree', 'lock', ...(reason ? ['--reason', reason] : []), path]);
    return { ok: false, error: `git worktree remove --force ${path}: ${removed.err}` };
  }
  return discardBranch(git, repo, branch);
}

function discardBranch(git: Git, repo: string, branch: string): DiscardResult {
  if (read(git, repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) === undefined) return { ok: true };
  const deleted = git(repo, ['branch', '-D', branch]);
  return deleted.ok ? { ok: true } : { ok: true, warning: `the worktree is removed, but git branch -D ${branch} failed: ${deleted.err}` };
}
