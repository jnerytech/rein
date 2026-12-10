import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // mods/ holds Claude Code mods; their tests run under `claude plugin test`, not vitest.
    exclude: [...configDefaults.exclude, 'mods/**'],
  },
});
