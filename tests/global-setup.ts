/**
 * Windows starts only .exe files, and the tests' fake `claude` is a Node script. Built here once for the
 * run: a copy of node.exe (a single executable application) that runs the script lying next to it, so
 * `<folder>/claude.exe` runs `<folder>/claude`. fakes/program.ts links it there. Nothing on other systems.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  interface ProvidedContext {
    fakeExe: string;
  }
}

const LAUNCHER = `process.argv[1] = process.execPath.replace(/\\.exe$/i, '');
require('node:module').runMain();
`;

export default function setup(project: TestProject): (() => void) | undefined {
  if (process.platform !== 'win32') return undefined;
  const dir = mkdtempSync(join(tmpdir(), 'rein-fake-exe-'));
  writeFileSync(join(dir, 'launcher.js'), LAUNCHER);
  writeFileSync(join(dir, 'sea.json'), JSON.stringify({ main: 'launcher.js', output: 'fake.exe', disableExperimentalSEAWarning: true }));
  execFileSync(process.execPath, ['--build-sea', 'sea.json'], { cwd: dir, stdio: 'pipe' });
  project.provide('fakeExe', join(dir, 'fake.exe'));
  return () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
