/**
 * Where a path is: whether it is in a folder, and the short form with `~`, written here once. And what stands in for the
 * Unix file modes on native Windows, where Node makes them up (ADR 0018, section 3): the mode checks are left out, and
 * what counts is whether a file is in the user's home folder.
 */
import { lstatSync, realpathSync } from 'node:fs';
import { userInfo } from 'node:os';
import nodePath from 'node:path';

/** Whether the mode of a file says who can read or write it. `src/hooks/env-key.ts` repeats this. */
export function checksModes(platform: NodeJS.Platform = process.platform): boolean {
  return platform !== 'win32';
}

/**
 * Whether `path` is `dir` or under it. Capitals, and `\` or `/`, do not tell two paths apart on Windows. A full path and
 * a relative one are not compared: the relative one would be read against the folder of the process. No link is resolved
 * and `..` is read as text, so a guard passes resolved paths, or ones written without it.
 * `paths` is `path.win32` or `path.posix` in the tests.
 */
export function isUnder(dir: string, path: string, paths: typeof nodePath = nodePath): boolean {
  if (paths.isAbsolute(dir) !== paths.isAbsolute(path)) return false;
  const rel = paths.relative(dir, path);
  // Another drive has no relative path: `relative` gives an absolute one.
  return rel !== '..' && !rel.startsWith(`..${paths.sep}`) && !paths.isAbsolute(rel);
}

/** `isUnder`, the folder itself left out. */
export function isBelow(dir: string, path: string, paths: typeof nodePath = nodePath): boolean {
  return isUnder(dir, path, paths) && paths.relative(dir, path) !== '';
}

/** `path` with the home folder written `~`, when it is that folder or in it; else as it is. A home at the root of the disk shortens nothing. */
export function tildePath(path: string, home: string, paths: typeof nodePath = nodePath): string {
  if (home === paths.sep || !isUnder(home, path, paths)) return path;
  const rest = paths.relative(home, path);
  return rest ? `~${paths.sep}${rest}` : '~';
}

function isThere(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

/** Whether `file` (when it is not there yet, its nearest folder that is) is in the user's home folder, links resolved. What cannot be resolved is outside. */
export function insideHome(file: string, home?: string): boolean {
  try {
    let at = nodePath.resolve(file);
    while (!isThere(at) && nodePath.dirname(at) !== at) at = nodePath.dirname(at);
    return isUnder(realpathSync.native(home ?? userInfo().homedir), realpathSync.native(at));
  } catch {
    return false;
  }
}

/** A file whose protection rein cannot tell: on native Windows, one outside the user's home folder. */
export function unprotectedPlace(file: string): boolean {
  return !checksModes() && !insideHome(file);
}

/** `folder` and each one above it, the nearest first. */
export function upFrom(folder: string): string[] {
  const above = nodePath.dirname(folder);
  return above === folder ? [folder] : [folder, ...upFrom(above)];
}
