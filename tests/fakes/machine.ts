/**
 * What the machine that runs the tests can do. A test that needs more is skipped there, and only there:
 * `it.skipIf(!FILE_LINKS)`. A link to a folder is made with the type 'junction', which Windows allows to
 * every user and the other systems ignore.
 */
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const WINDOWS = process.platform === 'win32';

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

/** Teams with members need tmux, which native Windows has not. */
export const TMUX = !WINDOWS;
