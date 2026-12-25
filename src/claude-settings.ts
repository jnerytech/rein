/**
 * The parts of Claude Code's settings that sessions of any kind take: how a permission rule writes a path, and the deny
 * rules that keep a session's file tools off the persona and context files (ADR 0017). No team in here.
 */
import { join } from 'node:path';
import { contextRoot, reinConfigDir, repositoryRoot, worktreeTop } from './locations.js';
import { lookupProject } from './project.js';

/** `path` as a permission rule writes an absolute one: `//` first, no trailing slash; a Windows path as Claude Code matches it. */
export function absoluteRulePath(path: string): string {
  return `//${forwardSlashed(path).replace(/^\/+/, '').replace(/\/+$/, '')}`;
}

/**
 * A drive or network path of Windows as Claude Code matches it in a rule (`c/Users/…`, `//server/share/…`), the long
 * forms (`\\?\…`) included. Any other path as it is: on Linux a backslash is part of a name.
 */
function forwardSlashed(path: string): string {
  const short = path.replace(/^\\\\\?\\(UNC\\)?/i, (_, unc: string | undefined) => (unc ? '\\\\' : ''));
  if (!/^([A-Za-z]:[\\/]|\\\\)/.test(short)) return short;
  return short.replace(/\\/g, '/').replace(/^([A-Za-z]):\//, (_, drive: string) => `${drive.toLowerCase()}/`);
}

/**
 * The checkout `cwd` is in and the repository's main checkout, so a session started in `repo/pkg`, or in a linked worktree,
 * guards the persona files of both;
 * `cwd` itself outside git. Git runs as it does for the rest of rein, in `cwd` and not where `GIT_DIR`
 * would point it.
 */
export function projectRoots(cwd: string): string[] {
  const roots = [worktreeTop(cwd), repositoryRoot(cwd) ?? ''].filter(Boolean);
  return roots.length ? [...new Set(roots)] : [cwd];
}

/**
 * The user's persona folders and the old `context/` ones under rein's config folder `dir`: the user's own, every
 * project's (`*`, which Claude Code may not match in the middle of a path) and this project's by its key.
 */
export function configDenies(dir: string, key?: string): string[] {
  const folders = ['personas', 'context'];
  return folders.flatMap((folder) => [`${dir}/${folder}`, `${dir}/projects/*/${folder}`, ...(key ? [`${dir}/projects/${key}/${folder}`] : [])]);
}

/** The persona whose sessions write the persona and context files. */
const CREATOR = 'persona-creator';

/**
 * What keeps the file tools of the session of `persona`, started in `cwd`, off the persona and context files: they enter
 * the prompt of every later session (ADR 0017). The project's `.rein/personas` (in the checkout `cwd` is in, the main one
 * and the context root) and the user's folders under rein's config folder, the old `context/` ones too. Nothing for the
 * persona creator, whose guided sessions have a guard of their own (ADR 0015); a `personas/` folder of the project's own
 * is not one of these.
 */
export function personaSettings(persona: string | undefined, cwd: string, env: NodeJS.ProcessEnv = process.env): { permissions: { deny: string[] } } | undefined {
  if (persona === CREATOR) return undefined;
  const roots = [...new Set([...projectRoots(cwd), contextRoot(cwd)])];
  const folders = [...roots.map((root) => join(root, '.rein', 'personas')), ...configDenies(reinConfigDir(env), lookupProject(cwd, env).key)];
  // One Edit rule covers every file-editing tool; Claude Code warns about Write(path) and NotebookEdit(path) rules.
  return { permissions: { deny: folders.map((folder) => `Edit(${absoluteRulePath(folder)}/**)`) } };
}
