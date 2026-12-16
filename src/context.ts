import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import type { RepoFileTexts } from './menu-texts.js';
import { git, home, projectReinDir, realRoot, reinConfigDir } from './locations.js';
import { readBlock } from './blocks.js';
import { DEFAULT_LANG } from './options.js';
import { complementNames, hasHeader } from './personas.js';
import { contextText, MAX_CONTEXT_FILE_BYTES } from './shared/context-digest.js';

/** Whose context a file is: the user's for every project, the user's for this one, or the repository's. */
export type ContextLayer = 'global' | 'project' | 'repo';

export interface ContextFile {
  path: string;
  layer: ContextLayer;
  lines: number;
  /** The file's text, trimmed: what the session gets. */
  text: string;
}

export interface LoadedContext {
  /** In reading order. */
  files: ContextFile[];
  /** Files that exist but were left out, and why. */
  warnings: string[];
}

/** A session whose context is longer gets a warning; nothing is cut (ADR 0003, section 5). */
export const MAX_CONTEXT_LINES = 80;

/** Why a file in the repository's `.rein/` is not used, for the user to read. */
export interface FileProblem {
  reason: 'link' | 'leaves' | 'not-file' | 'too-big' | 'nul';
  /** The file, or, for a link, the link that is in the way. */
  path: string;
  /** Where a path that `leaves` the project ends up. */
  real?: string;
}

/** The problem of a context file that `readContextFile` refuses; `problem` is what a caller words in the user's language. */
export class ContextFileError extends Error {
  constructor(readonly problem: FileProblem) {
    super(describeProblem(problem));
  }
}

/** `problem` in English, or in the language of `texts`. */
export function describeProblem(problem: FileProblem, texts?: RepoFileTexts): string {
  const { reason, path, real = '' } = problem;
  if (texts) return { link: texts.link(path), leaves: texts.leaves(path, real), 'not-file': texts.notFile, 'too-big': texts.tooBig, nul: texts.nul }[reason];
  return {
    link: `${path} is a symbolic link, and rein does not read files through one`,
    leaves: `${path} leads outside the repository (to ${real}), and rein does not read there`,
    'not-file': 'not a file',
    'too-big': 'over 64 KB',
    nul: 'has a NUL byte',
  }[reason];
}

/**
 * What stops rein from using the file or folder that `parts` name below `<root>/.rein`: a symbolic
 * link on the way (git commits links, so a repository could point them anywhere) or a real path
 * outside `root` (ADR 0007, section 4). Undefined when there is none, or when the path does not
 * exist yet: nothing below it can exist either.
 */
export function reinPathProblem(root: string, ...parts: string[]): FileProblem | undefined {
  const top = realRoot(root);
  let path = root;
  for (const part of ['.rein', ...parts]) {
    path = join(path, part);
    let link: boolean;
    try {
      link = lstatSync(path).isSymbolicLink();
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
      throw err;
    }
    if (link) return { reason: 'link', path };
    const real = realpathSync(path);
    if (real !== top && !real.startsWith(`${top}${sep}`)) return { reason: 'leaves', path, real };
  }
  return undefined;
}

/** `reinPathProblem` for a file in a layer's folder, `<root>/.rein/<kind>`, whose `root` is the layer's own. */
export function layerPathProblem(layerDir: string, ...parts: string[]): FileProblem | undefined {
  return reinPathProblem(dirname(dirname(layerDir)), basename(layerDir), ...parts);
}

/**
 * Why rein does not read the file `parts` name in the repository's layer folder `layerDir`
 * (`<root>/.rein/<kind>`): a link on its path, or anything but a regular file. What is not there is fine.
 */
export function repoFileProblem(layerDir: string, ...parts: string[]): FileProblem | undefined {
  const path = join(layerDir, ...parts);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  return layerPathProblem(layerDir, ...parts) ?? (stat.isFile() ? undefined : { reason: 'not-file', path });
}

/**
 * The path segments of the folder that holds the context files, below the root of a layer (`~/.config/rein`, a
 * project's private folder, `.rein`): the complement of a persona is a file of its personas folder (ADR 0017).
 * The one place that says where they are.
 */
export const CONTEXT_SEGMENTS: readonly string[] = ['personas', 'en'];

/** The folder of the context files of the layer whose root is `root`. */
export function contextFolder(root: string): string {
  return join(root, ...CONTEXT_SEGMENTS);
}

/** The root of the layer a context file is in (`~/.config/rein`, a project's private folder, `.rein`); undefined for a path not in a context folder. */
export function contextBase(path: string): string | undefined {
  let base = dirname(path);
  for (const segment of [...CONTEXT_SEGMENTS].reverse()) {
    if (basename(base) !== segment) return undefined;
    base = dirname(base);
  }
  return base;
}

/**
 * Why rein does not read what `parts` name below `base`, a layer's root of the user's (`~/.config/rein` or a project's
 * private folder): a symbolic link on the way, whoever made it, since any session of the user can write there. What is
 * not there is fine, and a link above `base` is the user's own choice (a dotfiles manager).
 */
export function configPathProblem(base: string, ...parts: string[]): FileProblem | undefined {
  let path = base;
  for (const part of parts) {
    path = join(path, part);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (stat.isSymbolicLink()) return { reason: 'link', path };
  }
  return undefined;
}

/** The name in a project's key and record: its folder's, or, for a bare repository in a dot folder (`shop/.bare`), the one above. */
export function projectName(root: string): string {
  const path = realRoot(root);
  const hidden = basename(path).startsWith('.') && git(path, 'rev-parse', '--is-bare-repository') === 'true';
  return basename(hidden ? dirname(path) : path);
}

/**
 * The folder name of a project's private context: `<name>-<8 hex of sha256 of the real path>`, e.g.
 * `shop-3fa9c1e2`. The format must not change: it is how users' files are found. A later `attempt`
 * gives another key of the same format, for a folder whose own is taken (see `lookupProject`).
 */
export function projectKey(root: string, attempt = 1): string {
  const path = realRoot(root);
  const seed = attempt === 1 ? path : `${path}\0${attempt}`;
  return `${projectName(path)}-${createHash('sha256').update(seed).digest('hex').slice(0, 8)}`;
}

/** Where each layer's files are, from general to specific: the order they are read in. The repository's are `checkout`'s, or the main checkout's when `checkout` has no `.rein/`. */
export function contextDirs(checkout: string, key: string, env: NodeJS.ProcessEnv = process.env): [ContextLayer, string][] {
  const config = reinConfigDir(env);
  return [
    ['global', contextFolder(config)],
    ['project', contextFolder(join(config, 'projects', key))],
    ['repo', contextFolder(projectReinDir(checkout))],
  ];
}

/**
 * A context file's text, trimmed; undefined when there is none. Throws for one that is there but
 * cannot be used.
 */
export function readContextFile(path: string): string | undefined {
  try {
    // The repository chose these files, and git commits links; any session of the user can write the user's: none is read through a link.
    const base = contextBase(path);
    if (base !== undefined) {
      const problem = basename(base) === '.rein' ? reinPathProblem(dirname(base), ...CONTEXT_SEGMENTS, basename(path)) : configPathProblem(base, ...CONTEXT_SEGMENTS, basename(path));
      if (problem) throw new ContextFileError(problem);
    }
    const stat = statSync(path);
    // A link to a device would never end.
    if (!stat.isFile()) throw new ContextFileError({ reason: 'not-file', path });
    // Most likely a log pasted by mistake.
    if (stat.size > MAX_CONTEXT_FILE_BYTES) throw new ContextFileError({ reason: 'too-big', path });
    const content = readFileSync(path, 'utf8');
    // A header makes it the shape of a persona: the persona loader refuses it ("not loading it"), and it is not read as plain text either.
    if (hasHeader(content)) return undefined;
    const text = contextText(content);
    // Claude would not start with one. A UTF-16 file has them.
    if (text === undefined && content.includes('\0')) throw new ContextFileError({ reason: 'nul', path });
    return text;
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw err;
  }
}

export function lineCount(text: string): number {
  return text.split('\n').length;
}

export function linesLabel(lines: number): string {
  return `${lines} line${lines === 1 ? '' : 's'}`;
}

/**
 * Where a session of `persona` can take context from, in reading order, whether the files are there or not. Only a built-in
 * persona has a complement: the file of a persona of the user's own is the persona (ADR 0017).
 */
export function contextPaths(checkout: string, key: string, persona: string, env: NodeJS.ProcessEnv = process.env): [ContextLayer, string][] {
  const names = complementNames().has(persona) ? ['all', persona] : ['all'];
  return contextDirs(checkout, key, env).flatMap(([layer, dir]) => names.map((name): [ContextLayer, string] => [layer, join(dir, `${name}.md`)]));
}

/**
 * A session's project context (ADR 0003, section 1), from general to specific: the user's for every
 * project, the user's for this one (`key`), then the repository's under `checkout`; in each, `all.md`
 * and then `<persona>.md`. Missing and empty files are skipped, and so are those that cannot be
 * used, with a warning in the language of `texts` (English without).
 */
export function loadContext(
  checkout: string,
  key: string,
  persona: string,
  env: NodeJS.ProcessEnv = process.env,
  texts?: RepoFileTexts,
): LoadedContext {
  const files: ContextFile[] = [];
  const warnings: string[] = [];
  for (const [layer, path] of contextPaths(checkout, key, persona, env)) {
    try {
      const text = readContextFile(path);
      if (text !== undefined) files.push({ path, layer, lines: lineCount(text), text });
    } catch (err) {
      const why = err instanceof ContextFileError ? describeProblem(err.problem, texts) : (err as Error).message;
      warnings.push(texts ? texts.skipping(path, why) : `skipping context file ${path}: ${why}`);
    }
  }
  return { files, warnings };
}

/** `path` with the user's home written as `~`. */
function tildePath(path: string): string {
  const dir = home();
  return path.startsWith(`${dir}${sep}`) ? `~${path.slice(dir.length)}` : path;
}

/**
 * What a session's system prompt gets from `files`: a header, in English (ADR 0016), that names them, so the
 * model can cite them, then their texts. '' without files.
 */
export function contextBlock(files: ContextFile[]): string {
  if (!files.length) return '';
  const sources = files.map((file) => tildePath(file.path)).join(', ');
  const header = readBlock('project-context', DEFAULT_LANG).replace('{{FILES}}', () => sources);
  return [header, ...files.map((file) => file.text)].join('\n\n');
}
