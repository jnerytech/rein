import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { RepoFileTexts } from './menu-texts.js';
import { tildePath } from './file-place.js';
import { safeRead } from './fs-util.js';
import { git, home, projectReinDir, realRoot, reinConfigDir } from './locations.js';
import { readBlock } from './blocks.js';
import { DEFAULT_LANG } from './options.js';
import { configPathProblem, reinPathProblem, describeProblem, type FileProblem } from './rein-path.js';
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

/** The problem of a context file that `readContextFile` refuses; `problem` is what a caller words in the user's language. */
export class ContextFileError extends Error {
  readonly problem: FileProblem;

  constructor(problem: FileProblem) {
    super(describeProblem(problem));
    this.problem = problem;
  }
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

/** A persona file of a layer: `<layer's root>/personas/<lang>/<name>.md`. */
export interface PersonaFile {
  layer: ContextLayer;
  lang: string;
  name: string;
  path: string;
}

/** The text of the persona file at `path`; undefined for what is none, a context file included, or what rein reads through no link. */
export function readPersonaText(path: string): string | undefined {
  const folder = dirname(path);
  const root = dirname(dirname(folder));
  const parts = [basename(dirname(folder)), basename(folder), basename(path)];
  try {
    if (basename(root) === '.rein' ? reinPathProblem(dirname(root), ...parts) : configPathProblem(root, ...parts)) return undefined;
  } catch {
    return undefined;
  }
  const found = safeRead(path, MAX_CONTEXT_FILE_BYTES);
  return 'text' in found && hasHeader(found.text) ? found.text : undefined;
}

/**
 * The files that can be personas in the project's own layers, the repository's and the user's for this project, in every
 * language: by name alone, so `readPersonaText` says which are. A built-in's name is never one (ADR 0017).
 */
export function projectPersonaFiles(checkout: string, key: string, env: NodeJS.ProcessEnv = process.env): PersonaFile[] {
  const builtins = complementNames();
  const list = (dir: string): string[] => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  };
  return contextDirs(checkout, key, env)
    .filter(([layer]) => layer !== 'global')
    .flatMap(([layer, dir]) =>
      list(dirname(dir))
        .filter((lang) => /^[a-z]{2}(-[A-Z]{2})?$/.test(lang))
        .flatMap((lang) =>
          list(join(dirname(dir), lang)).flatMap((file) => {
            const name = /^([a-z0-9-]+)\.md$/.exec(file)?.[1];
            return name === undefined || name === 'all' || builtins.has(name) ? [] : [{ layer, lang, name, path: join(dirname(dir), lang, file) }];
          }),
        ),
    );
}

export function lineCount(text: string): number {
  return text.split('\n').length;
}

export function linesLabel(lines: number): string {
  return `${lines} line${lines === 1 ? '' : 's'}`;
}

/**
 * Where a session of `persona` can take context from, in reading order, whether the files are there or not. Only a built-in
 * persona has a complement: the file of a persona of the user's own is the persona (ADR 0017). With `globals`, only those
 * of the user's for every project that it names (ADR 0036, section 3).
 */
export function contextPaths(checkout: string, key: string, persona: string, env: NodeJS.ProcessEnv = process.env, globals?: ReadonlySet<string>): [ContextLayer, string][] {
  const names = complementNames().has(persona) ? ['all', persona] : ['all'];
  const files = names.map((name) => `${name}.md`);
  return contextDirs(checkout, key, env).flatMap(([layer, dir]) =>
    files.filter((file) => layer !== 'global' || !globals || globals.has(file)).map((file): [ContextLayer, string] => [layer, join(dir, file)]));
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
  globals?: ReadonlySet<string>,
): LoadedContext {
  const files: ContextFile[] = [];
  const warnings: string[] = [];
  for (const [layer, path] of contextPaths(checkout, key, persona, env, globals)) {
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

/**
 * What a session's system prompt gets from `files`: a header, in English (ADR 0016), that names them, so the
 * model can cite them, then their texts. '' without files.
 */
export function contextBlock(files: ContextFile[]): string {
  if (!files.length) return '';
  const sources = files.map((file) => tildePath(file.path, home())).join(', ');
  const header = readBlock('project-context', DEFAULT_LANG).replace('{{FILES}}', () => sources);
  return [header, ...files.map((file) => file.text)].join('\n\n');
}
