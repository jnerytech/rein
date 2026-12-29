/**
 * Keeps rein's plugin at the version of the package (ADR 0033): the version in `mods/rein`, which Claude Code updates a
 * plugin by, and the tag the marketplace installs from. `npm version` runs it. `pin` writes the commit of that tag beside
 * it, once the tag is there. `check <tag>` is what the release workflow asks before it publishes.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const PLUGIN = 'mods/rein/.claude-plugin/plugin.json';
const MARKET = '.claude-plugin/marketplace.json';
const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
const write = (file, value) => writeFileSync(join(root, file), `${JSON.stringify(value, null, 2)}\n`);
const fail = (why) => {
  console.error(`release-entry: ${why}`);
  process.exit(1);
};

const { version } = read('package.json');
const plugin = read(PLUGIN);
const market = read(MARKET);
const { source } = market.plugins[0];
const [word, tag] = process.argv.slice(2);

if (word === undefined) {
  plugin.version = version;
  source.ref = `v${version}`;
  // The commit of the release before: Claude Code takes the commit over the tag.
  delete source.sha;
  write(PLUGIN, plugin);
  write(MARKET, market);
} else if (word === 'pin') {
  if (source.ref !== `v${version}`) fail(`${MARKET} installs ${source.ref}, and the package is at ${version}`);
  source.sha = execFileSync('git', ['-C', root, 'rev-parse', '--verify', `refs/tags/${source.ref}^{commit}`], { encoding: 'utf8' }).trim();
  write(MARKET, market);
} else if (word === 'check') {
  const wrong = [
    `v${version}` !== tag && `package.json is at ${version}`,
    plugin.version !== version && `${PLUGIN} is at ${plugin.version}`,
    source.ref !== tag && `${MARKET} installs ${source.ref}`,
    source.sha !== undefined && `${MARKET} names a commit, which would be installed in place of the tag`,
  ].filter(Boolean);
  if (wrong.length) fail(`not ready for ${tag}: ${wrong.join('; ')}`);
} else {
  fail('usage: release-entry.mjs [pin | check <tag>]');
}
