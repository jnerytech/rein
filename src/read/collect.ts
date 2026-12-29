/**
 * What `rein read` puts in its page (ADR 0031, section 2): an allow list of folders, as `projectPaths` gives them, and in
 * them only regular `.md` files with no link in any part of the path below the project's root or its private folder.
 * Nothing else is opened. It writes nothing.
 */
import { lstatSync, readdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { byCode } from '../by-code.js';
import type { CopyGroup } from '../copies/store.js';
import { readPlain } from '../fs-util.js';
import { checkoutRoot } from '../locations.js';
import { FACTS } from '../memory/facts.js';
import { keyLine, NOTE_NAME } from '../notes.js';
import { ALL_COMPLEMENT, builtinPersonaNames, PERSONA_NAME, privatePersonaDir, projectPersonaDir } from '../personas.js';
import { projectKeyDir, projectPaths } from '../project.js';
import { stateDir } from '../run-paths.js';
import { REIN_DIR } from '../storage.js';
import type { LeftOut, ReadGroup, ReadLang } from './page.js';

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_FILES = 500;
export const MAX_TOTAL_BYTES = 10 * 1024 * 1024;

/** A file that goes into the page, as it is on the disk. */
export interface Source {
  group: ReadGroup;
  /** From the project's root, or from the private folder, with `/`. */
  path: string;
  /** Where it is, for the links of one document to another. */
  file: string;
  text: string;
  /** Where its reading copy is kept (ADR 0034); a document of a group with no copies has none. */
  copies?: CopyGroup;
}

export interface Collected {
  /** The name of the project's folder. */
  project: string;
  sources: Source[];
  leftOut: LeftOut[];
}

/** A folder rein may read: its `parts` below `base`, each looked at for a link, and how its files are shown. */
interface Folder {
  base: string;
  parts: string[];
  shownAs: string[];
}

/** One group's files in one folder: the one file `only` names, or every `.md` there that `takes` lets through. */
interface Place extends Folder {
  group: ReadGroup;
  only?: string;
  takes?: (name: string) => boolean;
  copies?: CopyGroup;
}

/** A path as the parts below `base`; undefined when it is not below it. */
function partsBelow(base: string, path: string): string[] | undefined {
  const from = relative(base, path);
  return from === '' || from.startsWith('..') || isAbsolute(from) ? undefined : from.split(sep);
}

/** The folder of `path` under the first of `bases` it is in; one that is in none is not read. */
function folderIn(path: string, bases: readonly string[]): Folder | undefined {
  for (const base of bases) {
    const parts = partsBelow(base, path);
    if (parts) return { base, parts, shownAs: parts };
  }
  return undefined;
}

/** Whether `folder` is there to read: `refused` when it is, or goes through, a link or something that is no folder. */
function folderState({ base, parts }: Folder): 'folder' | 'none' | 'refused' {
  let at = base;
  for (const part of parts) {
    at = join(at, part);
    try {
      const stat = lstatSync(at, { throwIfNoEntry: false });
      if (!stat) return 'none';
      if (!stat.isDirectory()) return 'refused';
    } catch {
      return 'refused';
    }
  }
  return 'folder';
}

/** The names of the files of a place, sorted; a link and a folder named `.md` too, which are refused when they are opened. */
function namesIn(place: Place, folder: string): string[] {
  if (place.only !== undefined) return lstatSync(join(folder, place.only), { throwIfNoEntry: false }) ? [place.only] : [];
  return readdirSync(folder)
    .filter((name) => name.endsWith('.md') && (place.takes?.(name) ?? true))
    .sort(byCode);
}

/** A name that looks like a key is not repeated: rein says where the file is, not what it is called. */
const nameable = (path: string[]): string => path.map((part) => (keyLine(part) === undefined ? part : '…')).join('/');

/** A regular file of at most `MAX_FILE_BYTES`, read without following a link; else why it stays out. */
function contents(file: string): { bytes: Buffer } | { why: 'size' | 'unreadable' } {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile()) return { why: 'unreadable' };
    return stat.size > MAX_FILE_BYTES ? { why: 'size' } : { bytes: readPlain(file, MAX_FILE_BYTES) };
  } catch {
    return { why: 'unreadable' };
  }
}

/**
 * Every place rein reads, in the order of the page. `runs` are the ids of the project's recorded runs: only the two places
 * rein gives a run's board are looked at, so no path a record holds is followed.
 */
function places(cwd: string, env: NodeJS.ProcessEnv, runs: readonly string[], lang: ReadLang): { root: string; all: Place[] } {
  const paths = projectPaths(cwd, env, () => {});
  const { root } = paths;
  const checkout = checkoutRoot(cwd);
  // The narrowest first: a worktree of the project can be below its root.
  const bases = [projectKeyDir(paths.key, env), root, checkout].sort((a, b) => b.length - a.length);
  const folder = (group: ReadGroup, path: string, more: Pick<Place, 'only' | 'takes' | 'copies'> = {}): Place[] => {
    const at = folderIn(path, bases);
    return at ? [{ ...at, ...more, group }] : [];
  };
  const builtins = new Set([ALL_COMPLEMENT, ...builtinPersonaNames()]);
  /** The files of a personas folder: what adds to rein's personas, read from English alone, and the project's own personas. */
  const instructions = (personas: string, layer: 'private' | 'repo'): Place[] => {
    const other = lang === 'en' ? 'pt-BR' : 'en';
    const named = (name: string): boolean => PERSONA_NAME.test(name.slice(0, -3));
    const persona = (name: string): boolean => named(name) && !builtins.has(name.slice(0, -3));
    const from = (tag: ReadLang, takes: (name: string) => boolean): Place[] =>
      folder('instructions', join(personas, tag), { takes, ...(tag === 'en' ? { copies: `persona-${layer}` } : {}) });
    // One that a person wrote in the language of the page is shown in place of the other, when it can be.
    const shown = (name: string): boolean => {
      const [at] = folder('instructions', join(personas, lang));
      if (!at || folderState(at) !== 'folder') return false;
      const found = contents(join(personas, lang, name));
      return 'bytes' in found && keyLine(found.bytes.toString('utf8')) === undefined;
    };
    return [
      ...folder('instructions', join(personas, 'en'), { takes: (name) => named(name) && !persona(name), copies: `context-${layer}` }),
      ...from(lang, persona),
      ...from(other, (name) => persona(name) && !shown(name)),
    ];
  };
  const teams = stateDir(env);
  const runBoards = runs
    .filter((run) => /^[\w-][\w.-]*$/.test(run))
    .sort(byCode)
    .flatMap((run): Place[] => [
      ...folder('boards', join(root, REIN_DIR, 'runs', run), { only: 'board.md' }),
      { base: teams, parts: [run], shownAs: ['teams', run], group: 'boards', only: 'board.md' },
    ]);
  return {
    root,
    all: [
      ...folder('specs', paths.specs, { copies: 'specs' }),
      ...folder('research', paths.research, { copies: 'research' }),
      // A session's note is `<run>_<member>`: an index has another name, and a subject at the top awaits its review.
      ...folder('notes', paths.memory, { takes: (name) => name.includes('_') && NOTE_NAME.test(name.slice(0, -3)), copies: 'notes' }),
      ...folder('facts', join(paths.memory, FACTS), { copies: 'facts' }),
      ...instructions(privatePersonaDir(paths.key, env), 'private'),
      ...instructions(projectPersonaDir(checkout), 'repo'),
      ...runBoards,
      ...folder('boards', dirname(paths.projectBoard), { only: basename(paths.projectBoard) }),
      ...folder('boards', paths.boards),
      // The repository's own ADR folder is in the checkout this was run from.
      ...folder('adrs', resolve(checkout, paths.adr)),
    ],
  };
}

/** Gathers the project of `cwd` for a page in `lang`; `runs` as `places` takes them. */
export function collect(cwd: string, env: NodeJS.ProcessEnv, runs: readonly string[] = [], lang: ReadLang = 'en'): Collected {
  const { root, all } = places(cwd, env, runs, lang);
  const sources: Source[] = [];
  const leftOut = new Map<string, LeftOut['why']>();
  const seen = new Set<string>();
  let total = 0;

  const take = ({ group, copies }: Place, file: string, shownAs: string[]) => {
    if (seen.has(file)) return;
    seen.add(file);
    const path = nameable(shownAs);
    const out = (why: LeftOut['why']): void => {
      leftOut.set(path, why);
    };
    if (shownAs.some((part) => keyLine(part) !== undefined)) return out('key');
    if (sources.length >= MAX_FILES) return out('count');
    const found = contents(file);
    if ('why' in found) return out(found.why);
    const { bytes } = found;
    const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
    if (keyLine(text) !== undefined) return out('key');
    if (total + bytes.length > MAX_TOTAL_BYTES) return out('size');
    total += bytes.length;
    sources.push({ group, path, file, text, ...(copies ? { copies } : {}) });
  };

  for (const place of all) {
    const state = folderState(place);
    if (state === 'none') continue;
    const folder = join(place.base, ...place.parts);
    let names: string[] | undefined;
    try {
      names = state === 'folder' ? namesIn(place, folder) : undefined;
    } catch {
      names = undefined;
    }
    if (!names) leftOut.set(nameable(place.shownAs), 'unreadable');
    else for (const name of names) take(place, join(folder, name), [...place.shownAs, name]);
  }
  return { project: basename(root), sources, leftOut: [...leftOut].map(([path, why]) => ({ path, why })) };
}
