/**
 * What the machine that runs the tests can do. A test that needs more is skipped there, and only there:
 * `it.skipIf(!FILE_LINKS)`. A link to a folder is made with the type 'junction', which Windows allows to
 * every user and the other systems ignore.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import { shWord } from '../../src/claude-settings.js';

export const WINDOWS = process.platform === 'win32';

/** For a test that starts hundreds of processes: Windows takes several times longer, more beside the other files. */
export const MANY_PROCESSES = { timeout: WINDOWS ? 300_000 : 30_000 };

/** The `sh` that rein's hook and workflow commands run in: on Windows, the one Git for Windows brings. */
export const SH: string = WINDOWS ? join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/sh.exe') : 'sh';

/** A hook's command as one line of shell words: on Windows rein names node and its arguments apart, with no shell. */
export const hookLine = (hook: { command: string; args?: string[] }): string => (hook.args ? [hook.command, ...hook.args].map(shWord).join(' ') : hook.command);

/** The home folder a test works in: `os.homedir()` reads HOME, and USERPROFILE on Windows. */
export function stubHome(dir: string): void {
  vi.stubEnv('HOME', dir);
  vi.stubEnv('USERPROFILE', dir);
}

/** Windows makes a symbolic link to a file only with Developer Mode on, or as administrator. */
export const FILE_LINKS: boolean = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'rein-links-'));
  try {
    symlinkSync(join(dir, 'target'), join(dir, 'link'), 'file');
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return false;
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

/** Windows has no permission bits: every file reports 0o666 or 0o444, and `chmod` sets only read-only. */
export const POSIX_MODES = !WINDOWS;

/** Windows has no named pipes in the file system (`mkfifo`). */
export const NAMED_PIPES = !WINDOWS;

/** Windows refuses a control character in a file name. */
export const CONTROL_CHARACTER_NAMES = !WINDOWS;

/** Windows refuses `*` and `?` in a file name. */
export const WILDCARD_NAMES = !WINDOWS;

/** Whether the disk takes `App` and `app` for one name, as macOS's and Windows' do. */
export const IGNORES_CAPITALS: boolean = (() => {
  const here = fileURLToPath(import.meta.url);
  return existsSync(join(dirname(here), basename(here).toUpperCase()));
})();

/** Linux and Windows answer at every address of 127.0.0.0/8; macOS only at 127.0.0.1. */
export const SECOND_LOOPBACK = process.platform !== 'darwin';

/** Teams with members need tmux, which native Windows has not. */
export const TMUX = !WINDOWS;
