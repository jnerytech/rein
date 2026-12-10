import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script, without types.
import { HEADER, SOURCE, TARGET } from '../scripts/sync-hub-shared.mjs';

const isModule = (name: string): boolean => name.endsWith('.ts');
const sources = (): string[] => readdirSync(SOURCE as string).filter(isModule).sort();
const copies = (): string[] => readdirSync(TARGET as string).filter(isModule).sort();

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

/** What is wrong with the hub's copies of src/shared: stale, missing or orphan files. */
function syncProblems(sourceDir: string, targetDir: string): string[] {
  const problems: string[] = [];
  const names = readdirSync(sourceDir).filter(isModule);
  for (const name of names) {
    let copy: string;
    try {
      copy = readFileSync(join(targetDir, name), 'utf8');
    } catch {
      problems.push(`${name}: no copy`);
      continue;
    }
    if (!copy.startsWith(HEADER as string)) problems.push(`${name}: no generated header`);
    else if (copy.slice((HEADER as string).length) !== readFileSync(join(sourceDir, name), 'utf8')) problems.push(`${name}: differs from its source`);
  }
  for (const name of readdirSync(targetDir).filter(isModule)) if (!names.includes(name)) problems.push(`${name}: no source`);
  return problems;
}

// src/shared is copied into the rein hub plugin, which loads only files inside its own folder and has
// no Node (ADR 0001). Run `npm run sync:hub` (also part of `npm run build`) after changing it.
describe('src/shared and its copy in the rein hub', () => {
  it('has the shared modules', () => {
    expect(sources()).toEqual(expect.arrayContaining(['claude-paths.ts', 'member-state.ts', 'run-record.ts', 'session-record.ts']));
  });

  it('is in sync: every copy equals its source, and no copy is left without one', () => {
    expect(syncProblems(SOURCE as string, TARGET as string)).toEqual([]);
    expect(copies()).toEqual(sources());
  });

  it('catches a stale copy and an orphan copy', () => {
    const source = mkdtempSync(join(tmpdir(), 'rein-shared-'));
    const target = mkdtempSync(join(tmpdir(), 'rein-hub-shared-'));
    writeFileSync(join(source, 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(target, 'a.ts'), `${HEADER as string}export const a = 2;\n`);
    writeFileSync(join(target, 'gone.ts'), `${HEADER as string}export const gone = 1;\n`);
    expect(syncProblems(source, target)).toEqual(['a.ts: differs from its source', 'gone.ts: no source']);
    writeFileSync(join(target, 'a.ts'), 'export const a = 1;\n');
    expect(syncProblems(source, target)).toEqual(['a.ts: no generated header', 'gone.ts: no source']);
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
