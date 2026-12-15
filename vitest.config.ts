import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

// No test reads or writes the developer's own ~/.config/rein.
const home = mkdtempSync(join(tmpdir(), 'rein-tests-home-'));
process.on('exit', () => rmSync(home, { recursive: true, force: true }));

export default defineConfig({
  test: {
    // mods/ holds Claude Code mods; their tests run under `claude plugin test`, not vitest.
    exclude: [...configDefaults.exclude, 'mods/**'],
    env: { HOME: home, XDG_CONFIG_HOME: join(home, '.config') },
    // The terminal's account, network and rein variables never reach a test.
    setupFiles: ['./tests/setup-env.ts'],
    // `npm run test:coverage` only; SonarCloud reads coverage/lcov.info. src/ files no test imports count too.
    coverage: { include: ['src/**/*.ts'], reporter: ['text-summary', 'lcov'] },
  },
});
