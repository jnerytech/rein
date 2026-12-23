// Bundles the MCP SDK into dist/mcp/sdk.js, over what tsc wrote there, with the licences of what went in beside it (ADR 0020).
import { build } from 'esbuild';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** By code, not by locale: the licence file comes out the same on every machine. */
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Writes into the `dist` folder `out`: the build's own when run as a command; a test builds into one of its own. */
export async function bundleSdk(out) {
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ['src/mcp/sdk.ts'],
    outfile: join(out, 'mcp', 'sdk.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node26',
    minify: true,
    legalComments: 'none',
    metafile: true,
    logLevel: 'warning',
  });

  /** The folders of the packages that have code in the bundle, and the names of the packages copied inside their files. */
  const packages = new Set();
  const vendored = new Set();
  for (const [input, { bytesInOutput }] of Object.entries(Object.values(metafile.outputs)[0].inputs)) {
    const found = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
    if (!found || bytesInOutput === 0) continue;
    packages.add(found[1]);
    // The SDK ships its own copies of some libraries, each under a comment that names where it came from.
    for (const [, name] of readFileSync(join(root, input), 'utf8').matchAll(/^\/\/#region \S*node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/\s]+)\//gm)) vendored.add(name);
  }

  const licences = [...packages].sort(byCode).map((folder) => {
    const { name, version, license } = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8'));
    const file = readdirSync(join(root, folder)).find((one) => /^licen[cs]e(\.|$)/i.test(one));
    if (!file) throw new Error(`${name} has code in the bundle and no licence file`);
    return `${name} ${version} (${license})\n\n${readFileSync(join(root, folder, file), 'utf8').trim()}\n`;
  });
  // A copy carries no licence of its own, so rein keeps their texts: a new one stops the build until its text is added.
  for (const name of [...vendored].sort(byCode)) {
    const file = join(root, 'scripts', 'vendored-licenses', `${name.replace('/', '__')}.txt`);
    if (!existsSync(file)) throw new Error(`the bundle has a copy of ${name}: add its licence as ${file}`);
    licences.push(`${name} (copied inside the MCP SDK)\n\n${readFileSync(file, 'utf8').trim()}\n`);
  }
  writeFileSync(join(out, 'mcp', 'sdk-licenses.txt'), licences.join(`\n${'-'.repeat(80)}\n\n`));
}

// Not a comparison with argv: through a linked folder it would miss, and the package would ship without the bundle.
if (import.meta.main) await bundleSdk(join(root, 'dist'));
