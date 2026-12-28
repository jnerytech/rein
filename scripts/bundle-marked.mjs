// Bundles marked into dist/read/marked.js, over what tsc wrote there, with its licence beside it (ADR 0031).
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Writes into the `dist` folder `out`: the build's own when run as a command; a test builds into one of its own. */
export async function bundleMarked(out) {
  await build({
    absWorkingDir: root,
    entryPoints: ['src/read/marked.ts'],
    outfile: join(out, 'read', 'marked.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node26',
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
  });
  const folder = join(root, 'node_modules', 'marked');
  const { name, version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  writeFileSync(join(out, 'read', 'marked-license.txt'), `${name} ${version} (${license})\n\n${readFileSync(join(folder, 'LICENSE'), 'utf8').trim()}\n`);
}

// Not a comparison with argv: through a linked folder it would miss, and the package would ship without the bundle.
if (import.meta.main) await bundleMarked(join(root, 'dist'));
