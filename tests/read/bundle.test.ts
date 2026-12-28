import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
// @ts-expect-error A build script has no types.
import { bundleMarked } from '../../scripts/bundle-marked.mjs';
import { tmpDir } from '../fakes/tmp.js';

it('bundles the reader of Markdown into the build, with its licence', async () => {
  const out = tmpDir('rein-marked-');
  await bundleMarked(out);
  const built = readFileSync(join(out, 'read', 'marked.js'), 'utf8');
  // Nothing of it is asked of node_modules at run time: the package installs none of it.
  expect(built).not.toMatch(/from\s*["']marked["']/);
  const { Lexer } = await import(pathToFileURL(join(out, 'read', 'marked.js')).href);
  expect(Lexer.lex('# a')[0]).toMatchObject({ type: 'heading', depth: 1 });
  expect(readFileSync(join(out, 'read', 'marked-license.txt'), 'utf8')).toMatch(/^marked \d+\.\d+\.\d+ \(MIT\)[\s\S]*Copyright/);
});
