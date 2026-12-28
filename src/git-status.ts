/**
 * `git status` in a folder rein does not trust, running no program the repository's configuration names (ADR 0015,
 * section 4): the guided sessions run it in whatever folder the user opened them in. git reads a file that looks
 * touched through the content filter `.gitattributes` gives it, so every filter the configuration names is emptied,
 * the user's own too: one of them, git-lfs, takes programs from the repository's configuration.
 */
import { type GitResult, runGit } from './locations.js';

/**
 * `env` with the content filters of `root` off, by `GIT_CONFIG_KEY_<n>` after the entries already there: a filter's
 * name may hold `=`, which `-c` cannot take. Undefined, with what git said, when the names could not be read.
 */
function filtersOff(root: string, env: NodeJS.ProcessEnv): { env: NodeJS.ProcessEnv } | { failed: GitResult } {
  // `GIT_CONFIG` is read by `git config` alone, in place of the files `status` reads.
  // Nor a lock on the index, to write there what it refreshed: another git of the user's may be at work.
  const out: NodeJS.ProcessEnv = { ...env, GIT_OPTIONAL_LOCKS: '0' };
  delete out.GIT_CONFIG;
  // Follows `include` and `includeIf` as `status` does. It exits with 1 when nothing matches.
  const listed = runGit(root, ['config', '-z', '--name-only', '--get-regexp', String.raw`^filter\.`], { env: out });
  if (!listed.ok && listed.status !== 1) return { failed: listed };
  // `filter.<name>.<key>`, and the name may hold dots.
  const from = 'filter.'.length;
  const names = new Set(listed.out.split('\0').flatMap((key) => (key.lastIndexOf('.') >= from ? [key.slice(from, key.lastIndexOf('.'))] : [])));
  let count = Number(out.GIT_CONFIG_COUNT) || 0;
  for (const name of names) {
    // An empty command is no filter, and a filter that is required must then not be.
    for (const [key, value] of [['clean', ''], ['process', ''], ['required', 'false']]) {
      out[`GIT_CONFIG_KEY_${count}`] = `filter.${name}.${key}`;
      out[`GIT_CONFIG_VALUE_${count}`] = value;
      count += 1;
    }
  }
  if (names.size) out.GIT_CONFIG_COUNT = String(count);
  return { env: out };
}

/**
 * `git status <args>` of `root`. A rename shows as a deletion and a new file: finding it reads file contents, which a
 * partial clone may not have, and `status` would fail. With a filter off, a file that only looks touched and is stored through one (git-lfs)
 * shows as changed. A change not committed inside a submodule is not listed: git would run the submodule's own filters
 * to find it.
 */
export function quietStatus(root: string, args: readonly string[]): GitResult {
  const quiet = filtersOff(root, process.env);
  if ('failed' in quiet) return quiet.failed;
  // No hook either: a `status` that wrote the index it refreshed would run `post-index-change`. Without
  // `core.quotePath`, git writes a letter beyond ASCII as `\303\247`, which is no file on disk and unreadable to the person.
  const options = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', 'status', '--ignore-submodules=dirty', '--no-renames'];
  return runGit(root, [...options, ...args], { env: quiet.env });
}
