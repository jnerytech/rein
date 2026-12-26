/**
 * Which `claude` rein starts. A plain name is looked up in the folders `PATH` names in full, never in a relative entry
 * (program-path.ts). On native Windows npm installs `claude.cmd`, which only a shell runs, and rein starts no shell: it
 * starts the `.exe`. The `.cmd` is never read; the program it stands for has one place.
 */
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { win32 } from 'node:path';
import { LocalizedError } from './errors.js';
import { textsFor, type MenuTexts } from './menu-texts.js';
import { isFull, pathFolders, programPath } from './program-path.js';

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

type Found = { path: string } | { problem: LocalizedError };

export const shown = (text: string): string => text.replaceAll(/\p{Cc}/gu, (char) => String.raw`\x${char.codePointAt(0)!.toString(16).padStart(2, '0')}`);

function problem(say: (texts: MenuTexts) => string): Found {
  return { problem: new LocalizedError(say(textsFor('en')), say) };
}

/** The program the npm launcher `cmd` stands for. */
function behind(cmd: string, files: ProgramFiles): Found {
  const program = win32.join(win32.dirname(cmd), ...NPM_PROGRAM);
  if (!files.isFile(program)) return problem((t) => t.claudeBin.noProgram(shown(cmd)));
  // Until its install script has run, the file npm puts there is a note and not a program.
  if (files.start(program) !== 'MZ') return problem((t) => t.claudeBin.unfinished(shown(program)));
  return { path: program };
}

/** What `REIN_CLAUDE_BIN` names with a folder: taken only as a full path of a program or of npm's `.cmd`. */
function atPath(asked: string, files: ProgramFiles): Found | undefined {
  if (!isFull(asked)) return undefined;
  const extension = win32.extname(asked).toLowerCase();
  if (extension === '.exe') return { path: asked };
  return extension === '.cmd' ? behind(asked, files) : undefined;
}

/** The `claude` of `env` on Windows: what `REIN_CLAUDE_BIN` names, else the first `claude` in `PATH`. */
export function findClaude(env: NodeJS.ProcessEnv, files: ProgramFiles = disk): Found {
  const asked = env.REIN_CLAUDE_BIN || 'claude';
  const extension = win32.extname(asked).toLowerCase();
  const unusable = (): Found => problem((t) => t.claudeBin.unusable(shown(asked)));
  if (/[\\/]|^[A-Za-z]:/.test(asked)) return atPath(asked, files) ?? unusable();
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
  if (!found) {
    found = findClaude(env);
    answers.set(key, found);
  }
  return found;
}

/** The `claude` of `env` on Linux and macOS: what `REIN_CLAUDE_BIN` names with a folder, else the first of that name in `PATH`. */
function findUnix(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Found {
  const asked = env.REIN_CLAUDE_BIN || 'claude';
  if (asked.includes('/')) return { path: asked };
  const path = programPath(asked, env, platform);
  return path === undefined ? problem((t) => t.claudeBin.notFound(shown(asked))) : { path };
}

/** The `claude` of this run: the program that `REIN_CLAUDE_BIN`, or `claude`, stands for, else that name. */
export function claudeBin(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const asked = env.REIN_CLAUDE_BIN || 'claude';
  const found = platform === 'win32' ? findOnce(env) : findUnix(env, platform);
  return 'path' in found ? found.path : asked;
}

/**
 * What to start for `bin`. A bare name is never handed to the system, which would search folders that rein does not; on
 * Windows only a full path to an `.exe` is started as it is. Throws why there is none.
 */
export function claudeProgram(bin: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32' && isFull(bin) && win32.extname(bin).toLowerCase() === '.exe') return bin;
  const asked = { ...env, REIN_CLAUDE_BIN: bin };
  const found = platform === 'win32' ? findOnce(asked) : findUnix(asked, platform);
  if ('problem' in found) throw found.problem;
  return found.path;
}

/** Stops when there is no `claude` to start, saying how to install it: asked before a command makes anything. */
export function requireClaude(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): void {
  const asked = env.REIN_CLAUDE_BIN || 'claude';
  const program = claudeProgram(asked, env, platform);
  if (existsSync(program)) return;
  throw new LocalizedError(textsFor('en').claudeBin.notFound(shown(asked)), (t) => t.claudeBin.notFound(shown(asked)));
}
