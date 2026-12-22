import { chmodSync, existsSync, linkSync, writeFileSync } from 'node:fs';
import { inject } from 'vitest';
import { WINDOWS } from './machine.js';

/**
 * A program at `path` that a test can start, such as a fake `claude`: `script` is Node source, with a
 * shebang line for the systems that read one. Returns what to start: `path`, and on Windows `<path>.exe`,
 * which runs it (see ../global-setup.ts) and is the only full path rein starts there.
 */
export function fakeProgram(path: string, script: string): string {
  writeFileSync(path, script);
  chmodSync(path, 0o755);
  if (!WINDOWS) return path;
  if (!existsSync(`${path}.exe`)) linkSync(inject('fakeExe'), `${path}.exe`);
  return `${path}.exe`;
}
