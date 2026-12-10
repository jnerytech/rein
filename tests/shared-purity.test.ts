import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SHARED = new URL('../src/shared/', import.meta.url);
const FILES = readdirSync(SHARED).filter((f) => f.endsWith('.ts'));

/** Every module a file names: `from '…'`, side-effect `import '…'`, `import(…)` and `require(…)`. */
function specifiers(text: string): string[] {
  const patterns = [/\bfrom\s+['"]([^'"]+)['"]/g, /^\s*import\s+['"]([^'"]+)['"]/gm, /\bimport\(\s*['"]([^'"]+)['"]/g, /\brequire\(\s*['"]([^'"]+)['"]/g];
  return patterns.flatMap((p) => [...text.matchAll(p)].map((m) => m[1]!));
}

// src/shared is copied into the rein hub plugin, which loads only files inside its own folder and has no Node.
describe('src/shared', () => {
  it('has files to check', () => {
    expect(FILES).toContain('run-record.ts');
  });

  it.each(FILES)('%s imports only its siblings', (file) => {
    const text = readFileSync(new URL(file, SHARED), 'utf8');
    expect(specifiers(text).filter((spec) => !spec.startsWith('./'))).toEqual([]);
    expect(text).not.toMatch(/\brequire\(|\bimport\(\s*[^'"\s]/);
  });
});
