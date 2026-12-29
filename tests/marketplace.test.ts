/** The marketplace of rein's plugin and the script a release keeps it with (ADR 0033). */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const root = resolve(import.meta.dirname, '..');
const PLUGIN = 'mods/rein/.claude-plugin/plugin.json';
const MARKET = '.claude-plugin/marketplace.json';
const read = (folder: string, file: string) => JSON.parse(readFileSync(join(folder, file), 'utf8'));
const entry = (folder: string) => read(folder, MARKET).plugins[0];
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

describe('the marketplace', () => {
  it('installs the plugin from the tag of this version', () => {
    const { version } = read(root, 'package.json');
    expect(read(root, MARKET)).toMatchObject({ name: 'jnerytech', plugins: [{ name: 'rein' }] });
    const { sha, ...source } = entry(root).source;
    expect(source).toEqual({ source: 'git-subdir', url: 'https://github.com/jnerytech/rein.git', path: 'mods/rein', ref: `v${version}` });
    // A commit wins over the tag: where one is named it is the tag's. A shallow clone has no tag to ask.
    if (sha !== undefined) {
      const tagged = spawnSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `refs/tags/v${version}^{commit}`], { encoding: 'utf8' });
      expect(sha).toMatch(/^[0-9a-f]{40}$/);
      if (tagged.status === 0) expect(sha).toBe(tagged.stdout.trim());
    }
  });

  // `npm version` commits only what it wrote and what its `version` script staged.
  it('is in the commit and the tag that npm version makes', () => {
    const repo = tmpDir('rein-market-');
    for (const file of ['package.json', PLUGIN, MARKET, 'scripts/release-entry.mjs']) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      cpSync(join(root, file), join(repo, file));
    }
    sh(repo, 'init', '--quiet');
    sh(repo, 'config', 'user.name', 'rein');
    sh(repo, 'config', 'user.email', 'rein@example.invalid');
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '--quiet', '-m', 'before');
    // No message: on Windows a shell runs npm, and would part one at its space.
    execFileSync(npm, ['version', '9.0.0'], { cwd: repo, stdio: 'pipe', shell: process.platform === 'win32' });
    expect(sh(repo, 'status', '--porcelain')).toBe('');
    expect(sh(repo, 'show', '--name-only', '--format=', 'v9.0.0^{commit}').split('\n').sort()).toEqual([MARKET, PLUGIN, 'package.json'].sort());
  }, 60_000);

  it('follows a new version, takes the commit of its tag, and is checked before a release', () => {
    const repo = tmpDir('rein-market-');
    for (const file of ['package.json', PLUGIN, MARKET, 'scripts/release-entry.mjs']) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      cpSync(join(root, file), join(repo, file));
    }
    const script = (...args: string[]) => spawnSync(process.execPath, [join(repo, 'scripts', 'release-entry.mjs'), ...args], { encoding: 'utf8' });
    const release = (version: string): void => {
      writeFileSync(join(repo, 'package.json'), JSON.stringify({ ...read(repo, 'package.json'), version }));
      expect(script().status).toBe(0);
    };
    sh(repo, 'init', '--quiet');

    release('9.0.0');
    expect([read(repo, PLUGIN).version, entry(repo).source.ref, entry(repo).source.sha]).toEqual(['9.0.0', 'v9.0.0', undefined]);
    expect(script('check', 'v9.0.0').status).toBe(0);
    expect(script('check', 'v9.0.1').status).toBe(1);
    // No commit given, as when the tag is not there yet and git prints none.
    expect(script('pin', '').status).toBe(1);
    expect(script('pin', 'v9.0.0').status).toBe(1);
    expect(entry(repo).source.sha).toBeUndefined();

    sh(repo, 'add', '-A');
    sh(repo, 'commit', '--quiet', '-m', 'release');
    sh(repo, 'tag', '-a', 'v9.0.0', '-m', 'v9.0.0');
    const commit = execFileSync('git', ['-C', repo, 'rev-parse', '--verify', 'refs/tags/v9.0.0^{commit}'], { encoding: 'utf8' }).trim();
    expect(script('pin', commit).status).toBe(0);
    expect(entry(repo).source.sha).toBe(commit);
    // Pinned after the tag, never in the commit that is tagged.
    expect(script('check', 'v9.0.0').status).toBe(1);

    release('9.1.0');
    expect(entry(repo).source).toMatchObject({ ref: 'v9.1.0' });
    expect(entry(repo).source).not.toHaveProperty('sha');
  });
});
