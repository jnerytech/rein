/**
 * The `apiKeyHelper` rein passes in `--settings` for a user whose own `settings.json` has one (ADR 0012,
 * section 10): it reads the helper from that file and runs it, so the helper's text, which may hold the
 * key, is never copied into an argument. Prints what the helper prints; exits with its code.
 * A session's address is fixed when it starts, and the helper is read again at each call, so the script
 * gives no key when the file now has another address than the one it was started with.
 * Runs standalone from `dist/hooks/api-key.js`, so it imports only node.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The helper and the address of the settings file `file`, read once. The helper is undefined when there is none. */
export function settingsOf(file: string): { helper?: string; address: string } {
  const data = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')) as { apiKeyHelper?: unknown; env?: { ANTHROPIC_BASE_URL?: unknown } } | null;
  const helper = data?.apiKeyHelper;
  const address = data?.env?.ANTHROPIC_BASE_URL;
  return { helper: typeof helper === 'string' && helper !== '' ? helper : undefined, address: typeof address === 'string' ? address : '' };
}

/** The helper in the settings file `file`; undefined when there is none. */
export function helperOf(file: string): string | undefined {
  return settingsOf(file).helper;
}

function main(): void {
  // Runs alone, so it says it itself (src/program-lookup.ts): on Windows, a program's name is looked up in PATH only.
  if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath ??= '1';
  let found: { helper?: string; address: string };
  try {
    found = settingsOf(process.argv[2] ?? '');
  } catch {
    process.stderr.write('rein: the apiKeyHelper could not be read from your settings.json. Open the session again.\n');
    process.exit(1);
  }
  if (found.address !== (process.argv[3] ?? '')) {
    process.stderr.write('rein: the address in your settings.json changed since this session started, so no key is given. Open the session again.\n');
    process.exit(1);
  }
  if (!found.helper) {
    process.stderr.write('rein: your settings.json has no apiKeyHelper\n');
    process.exit(1);
  }
  const result = spawnSync(found.helper, { shell: true, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  process.stdout.write(result.stdout ?? '');
  process.exit(result.status ?? 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
