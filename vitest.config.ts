import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

// A GitHub runner on Windows names its temporary folder in the short form (`RUNNER~1`), which git writes in full.
const temp = realpathSync.native(tmpdir());
if (process.platform === 'win32') process.env.TEMP = process.env.TMP = temp;

// No test reads or writes the developer's own ~/.config/rein.
const home = mkdtempSync(join(temp, 'rein-tests-home-'));
process.on('exit', () => {
  try {
    // Windows refuses to remove what a process that is just ending still holds: tried again for a moment.
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // A temporary folder left behind does not fail a suite that passed.
  }
});

export default defineConfig({
  test: {
    // mods/ holds Claude Code mods; their tests run under `claude plugin test`, not vitest. .rein/ holds the worktrees
    // of a team, copies of these tests among them.
    exclude: [...configDefaults.exclude, 'mods/**', '.rein/**'],
    // Windows takes the user's folder from USERPROFILE, the other systems from HOME.
    env: { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config') },
    globalSetup: ['./tests/global-setup.ts'],
    // Tests that run git take under a second here and 7 to 8 s on a slow CI runner: the limit is for a hung test, not a slow runner.
    // Starting a process takes several times longer on Windows.
    testTimeout: process.platform === 'win32' ? 90_000 : 30_000,
    hookTimeout: process.platform === 'win32' ? 90_000 : 30_000,
    // The terminal's account, network and rein variables never reach a test.
    setupFiles: ['./tests/setup-env.ts'],
    // `npm run test:coverage` only; SonarCloud reads coverage/lcov.info. src/ files no test imports count too.
    coverage: { include: ['src/**/*.ts'], reporter: ['text-summary', 'lcov'] },
  },
});
