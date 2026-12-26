import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, onTestFinished } from 'vitest';

/** What `tmpDir` made outside a test (a `beforeAll`, or the top of the file): removed once the file's tests are done. */
const perFile: string[] = [];

function remove(dir: string): void {
  // Windows refuses to remove what a process that is just ending still holds: tried again for a few seconds.
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

afterAll(() => {
  for (const dir of perFile.splice(0)) remove(dir);
});

/**
 * A new temporary folder that is removed when the test that asked for it ends, whether it passed or
 * failed; one asked for outside a test is removed after the last test of the file. `prefix` names it
 * (`rein-<what>-`), so a leftover can be told from where it came. Its path has no link in it: macOS's temporary folder is
 * behind one, and git and rein give the real path. A test about links makes its own.
 */
export function tmpDir(prefix = 'rein-test-'): string {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), prefix));
  try {
    onTestFinished(() => remove(dir));
  } catch {
    perFile.push(dir);
  }
  return dir;
}
