import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { storageState } from '../src/project.js';
import { specsIgnoreRule } from '../src/storage.js';
import { tmpDir } from './fakes/tmp.js';

// git quotes and escapes a path with a backslash, a quote or a letter beyond ASCII (every Windows path, for its
// backslashes) unless it is asked for it raw. rein reads paths from git: they must be the ones on disk.

const write = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const git = (cwd: string, ...args: string[]): void => void execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'ignore' });

function repository() {
  const base = realpathSync(tmpDir('rein-quoted-'));
  const root = join(base, 'shop');
  mkdirSync(root);
  git(root, 'init', '-q');
  return { base, root, env: { XDG_CONFIG_HOME: join(base, 'config') } };
}

describe('the ignore rule rein names', () => {
  it('is in the global excludes file as it is, when git would quote its name', () => {
    const { base, root, env } = repository();
    const global = join(base, 'ignore-é');
    write(global, '.rein/\n');
    git(root, 'config', 'core.excludesFile', global);
    expect(storageState(root, env)).toMatchObject({ ignore: 'ignored', otherRule: `${global}:1`, otherLocal: true });
    expect(specsIgnoreRule(root)).toBe(`${global}:1`);
  });
});
