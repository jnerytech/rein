import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reviewSession, takeSnapshot } from '../src/context-review.js';
import { textsFor } from '../src/menu-texts.js';
import { lookupProject, projectKeyDir, storageState } from '../src/project.js';
import { setStorage } from '../src/project-storage.js';
import { contextTarget } from '../src/context-command.js';
import { specsIgnoreRule, trackedReinFiles, trackedSpecs } from '../src/storage.js';
import { realGit } from '../src/git-port.js';
import { create as createWorktree, remove as removeWorktree } from '../src/team/worktree.js';
import { GIT_ENV } from './fakes/repo.js';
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

describe('a file whose name git would quote', () => {
  it('is a tracked spec that rein project store leaves where the repository has it', () => {
    const { root, env } = repository();
    const spec = join(root, '.rein', 'specs', 'SP-01-autenticação.md');
    write(join(root, '.rein', 'specs', '.gitignore'), '*.tmp\n');
    write(spec, 'theirs\n');
    write(join(root, '.rein', 'personas', 'en', 'all.md'), 'All.\n');
    git(root, 'add', '.rein/specs');
    git(root, 'commit', '-qm', 'specs');
    expect(trackedSpecs(root)).toContain('.rein/specs/SP-01-autenticação.md');
    setStorage(root, 'external', { env, activeRuns: () => [] });
    expect(existsSync(spec)).toBe(true);
    expect(existsSync(join(projectKeyDir(lookupProject(root, env).key, env), 'specs', 'SP-01-autenticação.md'))).toBe(false);
  });

  it('is a tracked file of .rein/ under its own name', () => {
    const { root } = repository();
    write(join(root, '.rein', 'adr', '0001-decisão.md'), 'x\n');
    git(root, 'add', '.rein');
    expect(trackedReinFiles(root)).toEqual(['.rein/adr/0001-decisão.md']);
  });

  it('is not listed by the review as something else when it is one of the reviewed files', async () => {
    const { root, env } = repository();
    const target = contextTarget(root, 'developer', 'repo', env);
    mkdirSync(dirname(target.path), { recursive: true });
    // A file already there, so that git lists the new one by itself and not the folder.
    write(join(dirname(target.path), 'all.md'), 'All.\n');
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'context');
    const snapshot = takeSnapshot(root, [target], env);
    write(join(dirname(target.path), 'revisão.md'), 'new\n');
    write(join(root, 'ação.sh'), 'echo\n');
    const said: string[] = [];
    await reviewSession(snapshot, { interactive: true, out: (line) => said.push(line), confirm: async () => true }, textsFor('en').contextReview);
    expect(said.filter((line) => line.startsWith('  ??'))).toEqual(['  ?? ação.sh']);
  });

  it('is an ignored file that .worktreeinclude copied into a worktree, which keeps nothing of the member\'s', () => {
    const { base, root } = repository();
    write(join(root, '.gitignore'), '*.env\n');
    write(join(root, '.worktreeinclude'), '*.env\n');
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'init');
    git(root, 'branch', '-M', 'main');
    write(join(root, 'produção.env'), 'X=1\n');
    const spec = { repo: root, path: join(base, 'worktrees', 'dev'), branch: 'rein/run/dev', base: 'main' };
    const real = realGit(GIT_ENV);
    expect(createWorktree(real, spec, { lockReason: 'rein team run' }).copied).toEqual(['produção.env']);
    expect(removeWorktree(real, spec)).toEqual({ removed: true });
  });
});
