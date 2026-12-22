import { execFileSync, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tmpDir } from './fakes/tmp.js';

// A git hook and `git rebase -x` set GIT_DIR, which wins over the folder git runs in: a test run started there must not
// reach that repository (tests/setup-env.ts, and scripts/without-git-env.mjs for the hub's tests).

const root = resolve(import.meta.dirname, '..');
const chosen = execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
/** Every one of them set, to values git accepts and that lead to nothing. */
const hostile = (): NodeJS.ProcessEnv => {
  const nothing = join(tmpDir('rein-gitenv-'), 'none');
  return { ...process.env, ...Object.fromEntries(chosen.map((name) => [name, nothing])), GIT_CONFIG_COUNT: '0', GIT_CONFIG_PARAMETERS: "'core.bare=true'" };
};

describe('the variables that choose a repository', () => {
  it('are listed by git', () => expect(chosen).toEqual(expect.arrayContaining(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'])));

  it('are seen by no test', () => expect(chosen.filter((name) => name in process.env)).toEqual([]));

  it('are seen by no test of a run started with them set', () => {
    const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs');
    const run = spawnSync(process.execPath, [vitest, 'run', 'tests/git-env.test.ts', '-t', 'are seen by no test$'], { cwd: root, env: hostile(), encoding: 'utf8' });
    expect(run.stdout).toMatch(/1 passed/);
    expect(run.status).toBe(0);
  }, 60_000);

  it('do not reach a command of the npm scripts', () => {
    const print = `node -e "console.log(JSON.stringify(Object.keys(process.env)))"`;
    const run = spawnSync(process.execPath, [join(root, 'scripts', 'without-git-env.mjs'), print], { env: hostile(), encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect((JSON.parse(run.stdout) as string[]).filter((name) => chosen.includes(name))).toEqual([]);
  });
});
