/**
 * May rein read or write this path? A link a repository or a session put on the way is refused, and so is a real path
 * outside the folder it belongs to (ADR 0007, section 4; ADR 0017). `context.ts`, `storage.ts`, the personas and the
 * templates ask here.
 */
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isUnder } from './file-place.js';
import { realRoot } from './locations.js';
import type { RepoFileTexts } from './menu-texts.js';

/** Why a file in the repository's `.rein/` is not used, for the user to read. */
export interface FileProblem {
  reason: 'link' | 'leaves' | 'not-file' | 'too-big' | 'nul';
  /** The file, or, for a link, the link that is in the way. */
  path: string;
  /** Where a path that `leaves` the project ends up. */
  real?: string;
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
    if (!isUnder(top, real)) return { reason: 'leaves', path, real };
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
