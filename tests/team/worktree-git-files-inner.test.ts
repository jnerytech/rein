import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMANDS, fixture, innerFilter, innerMonitor, quietConsole, tried } from '../fakes/git-files.js';

// ADR 0005, section 9.5: rein runs git in a member's worktree only when it is the one rein made, with
// the commands that git's settings can name switched off, and it does not look into a repository inside it.

quietConsole();

describe('a repository inside a worktree', () => {
  for (const [which, change] of [['case 1', innerMonitor], ['case 2', innerFilter]] as const) {
    it.each(COMMANDS)(`is not looked into, ${which}: %s keeps the worktree`, (_name, run) => {
      const f = fixture();
      change(f);
      tried(() => run(f));
      expect(existsSync(f.marker)).toBe(false);
    });
  }
});
