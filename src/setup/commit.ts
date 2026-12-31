/**
 * The commit a person may choose with their yes to a setup (ADR 0033, section 9): the files the screen named, by name,
 * as an ordinary commit of theirs, with their hooks and their signature. Nothing else that is staged goes with it, and
 * nothing is pushed.
 */
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { safeRead } from '../fs-util.js';
import { secretLine, secretValues } from '../git-sight.js';
import { checkoutRoot, gitCommand, runGit } from '../locations.js';
import { readSecrets } from '../secret-entries.js';
import { inWorkTree } from '../storage.js';

export const COMMIT_MESSAGE = 'Set up rein for this project';

/** How long git has, and then how long it has to leave once asked: asked, it takes its lock with it. */
export const COMMIT_LIMITS = { limitMs: 2 * 60_000, graceMs: 10_000 };

/** The longest file rein checks before it lets git have it. */
const MAX_CHECKED_BYTES = 4 * 1024 * 1024;

/** Why rein offers no commit. */
export type NoCommit = 'worktree' | 'detached' | 'busy' | 'identity' | 'env' | 'changes';

/** `files`: what the commit would take. `out`: named files with content of the person's that no screen showed. */
export type CommitPlan = { branch: string; files: string[]; out: string[] } | { why: NoCommit };

/** Why a named file did not go in after all. */
export type LeftOut = 'secret' | 'link' | 'text' | 'ignored';

export type Committed = { out: { path: string; why: LeftOut }[] } & (
  | { kind: 'done'; branch: string; hash: string; count: number; added: string[] }
  | { kind: 'nothing' }
  /** `why`: git's words, or a reason there was no commit to try. `lock`: a lock of this commit that is still there. */
  | { kind: 'failed'; why: string | { no: NoCommit }; lock?: string; isSlow?: true }
);

interface Place {
  cwd: string;
  env: NodeJS.ProcessEnv;
}

const BUSY = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'];

const out = (root: string, env: NodeJS.ProcessEnv, ...args: string[]): string | undefined => {
  const run = runGit(root, args, { env });
  return run.ok ? run.out.replace(/\n$/, '') : undefined;
};

const gitDir = (root: string, env: NodeJS.ProcessEnv): string => resolve(root, out(root, env, 'rev-parse', '--git-dir') ?? '.git');

/** The branch a commit would go on, or why there is none. */
function branchOf({ cwd, env }: Place): { branch: string } | { why: NoCommit } {
  const root = checkoutRoot(cwd);
  const dir = gitDir(root, env);
  // In a worktree the project's files are in the main checkout and the rest is here.
  if (dir !== resolve(root, out(root, env, 'rev-parse', '--git-common-dir') ?? '.git')) return { why: 'worktree' };
  const branch = out(root, env, 'symbolic-ref', '--quiet', '--short', 'HEAD');
  if (branch === undefined) return { why: 'detached' };
  if (BUSY.some((name) => existsSync(join(dir, name)))) return { why: 'busy' };
  if (['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].some((name) => out(root, env, 'var', name) === undefined)) return { why: 'identity' };
  if (readSecrets(cwd).unread.length) return { why: 'env' };
  return { branch };
}

/** Which of `paths` git says something of: its two letters for each. */
function statusOf(root: string, env: NodeJS.ProcessEnv, paths: readonly string[], untracked: 'all' | 'no'): Map<string, string> {
  const listed = out(root, env, '--literal-pathspecs', 'status', '--porcelain', '-z', '--no-renames', `--untracked-files=${untracked}`, '--', ...paths.map((path) => relative(root, path))) ?? '';
  return new Map(listed.split('\0').filter(Boolean).map((entry) => [resolve(root, entry.slice(3)), entry.slice(0, 2)]));
}

/**
 * What a commit of `paths`, the files the screen names, would be; undefined where there is nothing to say of one.
 * `theirs`: files of the person's that git does not have and that rein only adds to.
 */
export function commitPlan(place: Place, paths: readonly string[], theirs: readonly string[] = []): CommitPlan | undefined {
  if (!paths.length || !inWorkTree(place.cwd)) return undefined;
  const on = branchOf(place);
  if ('why' in on) return on;
  // Read before anything is written: what changed in a file git has is not on this screen.
  const changed = statusOf(checkoutRoot(place.cwd), place.env, paths, 'no');
  const stays = (path: string): boolean => changed.has(path) || theirs.includes(path);
  const files = paths.filter((path) => !stays(path));
  return files.length ? { branch: on.branch, files, out: paths.filter(stays) } : { why: 'changes' };
}

/** Why `path`, which is there, is not for git to take, looked at right before it would. */
function unfit(path: string, values: readonly string[]): LeftOut | undefined {
  const stat = lstatSync(path);
  if (!stat.isFile()) return 'link';
  const read = safeRead(path, MAX_CHECKED_BYTES);
  if (!('text' in read) || read.text.includes('\0') || read.text.includes('\uFFFD')) return 'text';
  return secretLine(read.text, values) === undefined ? undefined : 'secret';
}

/** Runs git, and asks it to end when its time is over (SIGTERM, so that it removes its lock) before killing it. */
function slowGit(root: string, env: NodeJS.ProcessEnv, args: readonly string[], limitMs: number, graceMs: number): Promise<{ ok: boolean; said: string; isSlow: boolean }> {
  // Their hook may look for something on a server.
  const command = gitCommand(root, args, { env, fetch: true });
  if (!command) return Promise.resolve({ ok: false, said: 'git was not found', isSlow: false });
  return new Promise((done) => {
    const child = spawn(command.program, command.args, { env: command.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let said = '';
    let isSlow = false;
    let kill: NodeJS.Timeout | undefined;
    const keep = (chunk: Buffer): void => {
      said = (said + chunk.toString('utf8')).slice(-4000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const end = setTimeout(() => {
      isSlow = true;
      child.kill('SIGTERM');
      kill = setTimeout(() => child.kill('SIGKILL'), graceMs);
    }, Math.max(1, limitMs));
    let drain: NodeJS.Timeout | undefined;
    const finish = (code: number | null): void => {
      clearTimeout(end);
      clearTimeout(kill);
      clearTimeout(drain);
      // A hook's own child may hold the pipes for as long as it lives.
      child.stdout.destroy();
      child.stderr.destroy();
      done({ ok: code === 0, said: said.trim(), isSlow });
    };
    child.once('error', (err) => {
      keep(Buffer.from(err.message));
      finish(null);
    });
    child.once('exit', (code) => {
      drain = setTimeout(() => finish(code), 200);
    });
    child.once('close', finish);
  });
}

/** The locks a commit takes, among those in the git folder. */
const locks = (dir: string): string[] => readdirSync(dir).filter((name) => name === 'index.lock' || (name.startsWith('next-index-') && name.endsWith('.lock')));

/**
 * Commits `files`, less what may no longer go in. What rein added is taken out of the index again when git does not
 * make the commit. The files stay as written either way.
 */
export async function commitFiles(place: Place, { files }: { files: readonly string[] }, { limitMs, graceMs } = COMMIT_LIMITS): Promise<Committed> {
  const { cwd, env } = place;
  const root = checkoutRoot(cwd);
  const left: Committed['out'] = [];
  const on = branchOf(place);
  if ('why' in on) return { kind: 'failed', why: { no: on.why }, out: left };
  const values = secretValues(cwd, env);
  // A file a "no" left where it was is not there: nothing to say of it.
  const there = files.filter((path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined);
  const fit = there.filter((path) => {
    const why = unfit(path, values);
    if (why) left.push({ path, why });
    return !why;
  });
  const changed = fit.length ? statusOf(root, env, fit, 'all') : new Map<string, string>();
  const names = (runGit(root, ['check-ignore', '-z', '--stdin'], { env, input: fit.map((path) => relative(root, path)).join('\0') }).out ?? '').split('\0').filter(Boolean);
  const ignored = new Set(names.map((name) => resolve(root, name)));
  left.push(...fit.filter((path) => ignored.has(path)).map((path) => ({ path, why: 'ignored' as const })));
  const taken = fit.filter((path) => changed.has(path) && !ignored.has(path));
  if (!taken.length) return { kind: 'nothing', out: left };

  const pathspecs = taken.map((path) => relative(root, path));
  const dir = gitDir(root, env);
  const before = new Set(locks(dir));
  const head = (): string | undefined => out(root, env, 'rev-parse', '--quiet', '--verify', 'HEAD');
  const was = head();
  const until = Date.now() + limitMs;
  const slow = (...args: string[]): ReturnType<typeof slowGit> => slowGit(root, env, ['--literal-pathspecs', ...args], until - Date.now(), graceMs);
  const added = await slow('add', '--', ...pathspecs);
  const ran = added.ok ? await slow('commit', '--only', '--quiet', '-m', COMMIT_MESSAGE, '--', ...pathspecs) : added;
  const now = head();
  if (now !== undefined && now !== was) {
    const went = (out(root, env, 'diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '-z', 'HEAD') ?? '').split('\0').filter(Boolean);
    const asked = new Set(taken);
    return { kind: 'done', branch: on.branch, hash: now.slice(0, 7), count: went.length, added: went.map((name) => resolve(root, name)).filter((path) => !asked.has(path)), out: left };
  }
  const lock = locks(dir).find((name) => !before.has(name));
  // With no commit yet there is nothing to reset to.
  runGit(root, ['--literal-pathspecs', ...(was === undefined ? ['rm', '--cached', '--quiet', '--ignore-unmatch'] : ['reset', '--quiet']), '--', ...pathspecs], { env });
  return { kind: 'failed', why: ran.said, ...(lock ? { lock: join(dir, lock) } : {}), ...(ran.isSlow ? { isSlow: true as const } : {}), out: left };
}
