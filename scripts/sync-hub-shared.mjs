#!/usr/bin/env node
// Copies src/shared/*.ts into the rein hub plugin (mods/rein-hub/shared/), which Claude Code loads
// from its own folder only (ADR 0001), and deletes copies whose source is gone. The copies are not in git:
// `npm test`, `npm run build` and `npm pack` write them first.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HEADER = '// Generated from src/shared by npm run sync:hub. Do not edit.\n';

const root = fileURLToPath(new URL('..', import.meta.url));
export const SOURCE = join(root, 'src', 'shared');
export const TARGET = join(root, 'mods', 'rein-hub', 'shared');

const isModule = (name) => name.endsWith('.ts');

export function syncHubShared(source = SOURCE, target = TARGET) {
  mkdirSync(target, { recursive: true });
  const sources = readdirSync(source).filter(isModule);
  const changed = [];
  for (const name of sources) {
    const text = HEADER + readFileSync(join(source, name), 'utf8');
    let current;
    try {
      current = readFileSync(join(target, name), 'utf8');
    } catch {
      current = undefined;
    }
    if (current === text) continue;
    writeFileSync(join(target, name), text);
    changed.push(name);
  }
  for (const name of readdirSync(target).filter(isModule)) {
    if (sources.includes(name)) continue;
    rmSync(join(target, name));
    changed.push(`${name} (removed)`);
  }
  return changed;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const changed = syncHubShared();
  if (changed.length) console.log(`sync:hub: ${changed.join(', ')}`);
}
