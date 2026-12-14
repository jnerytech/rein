import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script, without types.
import { HEADER, SOURCE, syncHubShared } from '../scripts/sync-hub-shared.mjs';
import { tmpDir } from './fakes/tmp.js';

const isModule = (name: string): boolean => name.endsWith('.ts');
const sources = (): string[] => readdirSync(SOURCE as string).filter(isModule).sort();

/** Every module a file names: `from '…'`, side-effect `import '…'`, `import(…)` and `require(…)`. */
function specifiers(text: string): string[] {
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /^\s*import\s+['"]([^'"]+)['"]/gm,
    /\bimport\(\s*['"]([^'"]+)['"]/g,
    /\brequire\(\s*['"]([^'"]+)['"]/g,
  ];
  return patterns.flatMap((p) => [...text.matchAll(p)].map((m) => m[1]!));
}

// src/shared is copied into the rein hub plugin, which loads only files inside its own folder and has
// no Node (ADR 0001). The copies are not in git: `npm test`, `npm run build` and `npm pack` write them.
describe('src/shared and its copy in the rein hub', () => {
  it('has the shared modules', () => {
    expect(sources()).toEqual(expect.arrayContaining(['claude-paths.ts', 'member-state.ts', 'run-record.ts', 'session-record.ts']));
  });

  it('copies each module under a generated header, drops a copy without a source, and has nothing to do twice', () => {
    const source = tmpDir('rein-shared-');
    const target = join(tmpDir('rein-hub-shared-'), 'shared');
    writeFileSync(join(source, 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(source, 'b.ts'), 'export const b = 1;\n');
    expect(syncHubShared(source, target)).toEqual(['a.ts', 'b.ts']);
    expect(readFileSync(join(target, 'a.ts'), 'utf8')).toBe(`${HEADER as string}export const a = 1;\n`);
    expect(syncHubShared(source, target)).toEqual([]);
    writeFileSync(join(target, 'a.ts'), 'edited by hand\n');
    writeFileSync(join(target, 'gone.ts'), 'export const gone = 1;\n');
    rmSync(join(source, 'b.ts'));
    expect(syncHubShared(source, target).sort()).toEqual(['a.ts', 'b.ts (removed)', 'gone.ts (removed)']);
    expect(readdirSync(target)).toEqual(['a.ts']);
    expect(readFileSync(join(target, 'a.ts'), 'utf8')).toBe(`${HEADER as string}export const a = 1;\n`);
  });

  it.each(sources())('%s imports only its siblings, as ./name.js', (file) => {
    const text = readFileSync(join(SOURCE as string, file), 'utf8');
    expect(specifiers(text).filter((spec) => !/^\.\/[\w.-]+\.js$/.test(spec))).toEqual([]);
    expect(text).not.toMatch(/\brequire\(|\bimport\(\s*[^'"\s]/);
  });

  it('recognizes every kind of import', () => {
    const text = `import { a } from 'node:fs';\nimport './side.js';\nexport { b } from "../x.js";\nconst c = await import('./c.js');\nrequire('d');\n`;
    expect(specifiers(text).sort()).toEqual(['../x.js', './c.js', './side.js', 'd', 'node:fs']);
  });
});
