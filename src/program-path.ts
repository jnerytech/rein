/**
 * The file rein starts for a program it names itself (`tmux`, `git`, `claude`, `sh`, `stty`). A relative or empty entry of
 * `PATH` stands for a folder of whatever project rein or a session works in, so a plain name could start a file of that
 * project: such an entry is never looked at. Imports only `node:`. `src/hooks/env-key.ts` runs alone and repeats
 * `programPath`, and a test keeps them equal.
 */
import { accessSync, constants, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';

/** `C:\…` or `\\server\share…`: a path that means the same from any folder. */
export const isFull = (path: string): boolean => /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/]+[^\\/])/.test(path);

/** The folders of `PATH` on Windows that are full paths, in order. The variable's name has any letters, and Node takes the first in sorted order. */
export function pathFolders(env: NodeJS.ProcessEnv, full: (path: string) => boolean = isFull): string[] {
  const name = Object.keys(env)
    .filter((key) => key.toUpperCase() === 'PATH')
    // By code unit, as Node orders them: the order must not follow the machine's language.
    .sort((a, b) => (a < b ? -1 : 1))[0];
  const entries = (name === undefined ? '' : (env[name] ?? '')).match(/(?:"[^"]*"|[^;"])+/g) ?? [];
  return entries.map((entry) => entry.replaceAll('"', '')).filter(full);
}

/** Whether `file` is there and can be started. */
export const runs = (file: string): boolean => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * What to start for the program `name` with the `PATH` of `env`: on Linux and macOS the full path of the first one in a
 * folder `PATH` names in full. On Windows the name itself while no entry is relative (program-lookup.ts keeps the
 * current folder out), else a full path. Undefined when there is none.
 */
export function programPath(name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  if (platform === 'win32') {
    const entries = pathFolders(env, () => true);
    if (entries.every((entry) => win32.isAbsolute(entry))) return name;
    // Node starts a `.com` or an `.exe` without a shell, in that order.
    return entries.filter(isFull).flatMap((folder) => [win32.join(folder, `${name}.com`), win32.join(folder, `${name}.exe`)]).find(runs);
  }
  // Without `PATH`, the system looks in these two.
  const folders = (env.PATH ?? '/usr/bin:/bin').split(':').filter((entry) => posix.isAbsolute(entry));
  return folders.map((folder) => posix.join(folder, name)).find(runs);
}
