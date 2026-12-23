import { mkdirSync, writeFileSync } from 'node:fs';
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
  const result = git(cwd, args);
  if (!result.ok) throw new Error(`git ${args.join(' ')} in ${cwd}: ${result.err}`);
  return result.out.trim();
}
