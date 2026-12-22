/**
 * Which `claude` rein starts on native Windows. npm installs `claude.cmd`, which only a shell runs, and rein starts
 * no shell: it looks the program up itself, in the folders `PATH` names in full, and starts its `.exe`. The `.cmd` is
 * never read; the program it stands for has one place. Elsewhere the name is left to the system.
 */
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { win32 } from 'node:path';
import { LocalizedError } from './args.js';
import { textsFor, type MenuTexts } from './menu-texts.js';

/** What the search asks of the disk. */
export interface ProgramFiles {
  isFile(path: string): boolean;
  /** The first two bytes of the file, as text; empty when it cannot be read. */
  start(path: string): string;
}

const disk: ProgramFiles = {
  isFile: (path) => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  },
  start: (path) => {
    try {
      const fd = openSync(path, 'r');
      try {
        const head = Buffer.alloc(2);
        readSync(fd, head, 0, 2, 0);
        return head.toString('latin1');
      } finally {
        closeSync(fd);
      }
    } catch {
      return '';
    }
  },
};

/** Where npm puts the program that its `claude.cmd` starts, from the folder of the `.cmd`. */
const NPM_PROGRAM = ['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'];

/** `C:\…` or `\\server\share…`: a path that means the same from any folder. */
export const isFull = (path: string): boolean => /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/]+[^\\/])/.test(path);

type Found = { path: string } | { problem: LocalizedError };

export const shown = (text: string): string => text.replace(/\p{Cc}/gu, (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`);

function problem(say: (texts: MenuTexts) => string): Found {
  return { problem: new LocalizedError(say(textsFor('en')), say) };
}

/** The folders of `PATH` that are full paths, in order. The variable's name has any letters, and Node takes the first in sorted order. */
export function pathFolders(env: NodeJS.ProcessEnv, full: (path: string) => boolean = isFull): string[] {
  const name = Object.keys(env)
    .filter((key) => key.toUpperCase() === 'PATH')
    .sort()[0];
  const entries = (name === undefined ? '' : (env[name] ?? '')).match(/(?:"[^"]*"|[^;"])+/g) ?? [];
  return entries.map((entry) => entry.replace(/"/g, '')).filter(full);
}

/** The program the npm launcher `cmd` stands for. */
function behind(cmd: string, files: ProgramFiles): Found {
  const program = win32.join(win32.dirname(cmd), ...NPM_PROGRAM);
  if (!files.isFile(program)) return problem((t) => t.claudeBin.noProgram(shown(cmd)));
  // Until its install script has run, the file npm puts there is a note and not a program.
  if (files.start(program) !== 'MZ') return problem((t) => t.claudeBin.unfinished(shown(program)));
  return { path: program };
}

/** The `claude` of `env` on Windows: what `REIN_CLAUDE_BIN` names, else the first `claude` in `PATH`. */
export function findClaude(env: NodeJS.ProcessEnv, files: ProgramFiles = disk): Found {
  const asked = env.REIN_CLAUDE_BIN || 'claude';
  const extension = win32.extname(asked).toLowerCase();
  const unusable = (): Found => problem((t) => t.claudeBin.unusable(shown(asked)));
  if (/[\\/]|^[A-Za-z]:/.test(asked)) {
    if (!isFull(asked)) return unusable();
    if (extension === '.exe') return { path: asked };
    return extension === '.cmd' ? behind(asked, files) : unusable();
  }
  if (['.bat', '.ps1', '.com'].includes(extension)) return unusable();
  const named = extension === '.exe' || extension === '.cmd' ? asked.slice(0, -extension.length) : asked;
  for (const folder of pathFolders(env)) {
    const exe = win32.join(folder, `${named}.exe`);
    if (extension !== '.cmd' && files.isFile(exe)) return { path: exe };
    const cmd = win32.join(folder, `${named}.cmd`);
    // A later folder is not looked at: this is the claude the person installed first, and running another would hide that.
    if (extension !== '.exe' && files.isFile(cmd)) return behind(cmd, files);
  }
  return problem((t) => t.claudeBin.notFound(shown(asked)));
}

const answers = new Map<string, Found>();

/** `findClaude` on the disk, once per process for each name and `PATH`. */
function findOnce(env: NodeJS.ProcessEnv): Found {
  const key = JSON.stringify([env.REIN_CLAUDE_BIN, pathFolders(env)]);
  let found = answers.get(key);
  if (!found) answers.set(key, (found = findClaude(env)));
  return found;
}

/** The `claude` of this run: `REIN_CLAUDE_BIN`, else `claude`; on native Windows, the program that name stands for, when there is one. */
export function claudeBin(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const asked = env.REIN_CLAUDE_BIN || 'claude';
  if (platform !== 'win32') return asked;
  const found = findOnce(env);
  return 'path' in found ? found.path : asked;
}

/**
 * What to start for `bin`. On Windows only a full path to an `.exe` is started as it is: a bare name is never handed to
 * the system, which would search folders that rein does not. Throws why there is none.
 */
export function claudeProgram(bin: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32' || (isFull(bin) && win32.extname(bin).toLowerCase() === '.exe')) return bin;
  const found = findOnce({ ...env, REIN_CLAUDE_BIN: bin });
  if ('problem' in found) throw found.problem;
  return found.path;
}
