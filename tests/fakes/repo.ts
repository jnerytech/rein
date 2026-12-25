import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { realGit } from '../../src/team/worktree.js';
import { tmpDir } from './tmp.js';

/** Writes `text` in `path`, made with the folders above it. */
export function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** The global configuration of the real git that tests run: a submodule may be a local path. A file, not `GIT_CONFIG_COUNT`: a test that passes its own configuration in that variable keeps this one. */
const globalConfig = join(tmpDir('rein-gitconfig-'), 'config');
write(globalConfig, '[protocol "file"]\n\tallow = always\n');

/** The environment of the real git that tests run: no user configuration reaches it, and a submodule may be a local path. */
export const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: globalConfig,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'rein',
  GIT_AUTHOR_EMAIL: 'rein@example.com',
  GIT_COMMITTER_NAME: 'rein',
  GIT_COMMITTER_EMAIL: 'rein@example.com',
};

/** The real git, as `GIT_ENV` has it. */
export const git = realGit(GIT_ENV);

/** `git worktree list --porcelain`, each path as this system writes it: git writes `/` on Windows too. */
export function worktrees(repo: string): string {
  return sh(repo, 'worktree', 'list', '--porcelain').replace(/^worktree (.+)$/gm, (_, path: string) => `worktree ${resolve(path)}`);
}

/** The arguments of a git command without the `-c name=value` pairs that come before it. */
export function command(args: readonly string[]): readonly string[] {
  let at = 0;
  while (args[at] === '-c') at += 2;
  return args.slice(at);
}

/** `git <args>` in `cwd`, its output trimmed; a failure fails the test. */
export function sh(cwd: string, ...args: string[]): string {
  // A test's setup clones and adds submodules from folders: it may fetch.
  const result = git(cwd, args, undefined, { fetch: true });
  if (!result.ok) throw new Error(`git ${args.join(' ')} in ${cwd}: ${result.err}`);
  return result.out.trim();
}

/** Gives `HEAD`'s commit a signature, which `git log` hands to `gpg.program` where the repository says to show it. */
export function signHead(dir: string): void {
  const signed = sh(dir, 'cat-file', 'commit', 'HEAD').replace('\n\n', '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\n');
  const commit = execFileSync('git', ['-C', dir, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: `${signed}\n`, encoding: 'utf8' }).trim();
  sh(dir, 'update-ref', 'HEAD', commit);
}

/**
 * Makes `dir` a partial clone by its own config, as a folder that arrives with its `.git` may: what is missing would
 * be fetched through `program`, which it names.
 */
export function partialBy(dir: string, program: string): void {
  for (const [key, value] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.promisor', 'true'], ['remote.origin.url', 'ssh://host.invalid/shop.git'], ['core.sshCommand', program]] as const) {
    sh(dir, 'config', key, value);
  }
}

/** Takes the object `name` out of the repository `dir`, where it is a loose one. */
export function loseObject(dir: string, name: string): void {
  const hash = sh(dir, 'rev-parse', name);
  rmSync(join(dir, '.git', 'objects', hash.slice(0, 2), hash.slice(2)), { force: true });
}

