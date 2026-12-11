import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { realGit } from '../../src/team/worktree.js';

/** Writes `text` in `path`, made with the folders above it. */
export function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** The environment of the real git that tests run: no user configuration reaches it, and a submodule may be a local path. */
export const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'rein',
  GIT_AUTHOR_EMAIL: 'rein@example.com',
  GIT_COMMITTER_NAME: 'rein',
  GIT_COMMITTER_EMAIL: 'rein@example.com',
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'protocol.file.allow',
  GIT_CONFIG_VALUE_0: 'always',
};

/** The real git, as `GIT_ENV` has it. */
export const git = realGit(GIT_ENV);

/** `git <args>` in `cwd`, its output trimmed; a failure fails the test. */
export function sh(cwd: string, ...args: string[]): string {
  const result = git(cwd, args);
  if (!result.ok) throw new Error(`git ${args.join(' ')} in ${cwd}: ${result.err}`);
  return result.out.trim();
}
