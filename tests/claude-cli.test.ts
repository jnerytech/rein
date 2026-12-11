import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeSupports, withPromptRefresh } from '../src/claude-cli.js';
import type { LaunchOptions } from '../src/options.js';

/** A fake `claude` whose `--help` prints `help`, counting its runs in `<dir>/runs`. */
function fakeClaude(help: string): { bin: string; runs: () => number } {
  const dir = mkdtempSync(join(tmpdir(), 'rein-cli-'));
  const bin = join(dir, 'claude');
  writeFileSync(bin, `#!/bin/sh\necho x >> "${dir}/runs"\ncat <<'HELP'\n${help}\nHELP\n`);
  chmodSync(bin, 0o755);
  return { bin, runs: () => readFileSync(join(dir, 'runs'), 'utf8').split('\n').filter(Boolean).length };
}

describe('claudeSupports', () => {
  it('reads the flags of --help, once per binary', () => {
    const claude = fakeClaude('  --resume [id]   Resume\n  --system-prompt-snapshot <on|off>     Record the system prompt');
    expect(claudeSupports(claude.bin, '--system-prompt-snapshot')).toBe(true);
    expect(claudeSupports(claude.bin, '--resume')).toBe(true);
    expect(claudeSupports(claude.bin, '--system-prompt')).toBe(false);
    expect(claude.runs()).toBe(1);
  });

  it('an older claude lacks the flag; of one that cannot run nothing is known', () => {
    expect(claudeSupports(fakeClaude('  --resume [id]   Resume').bin, '--system-prompt-snapshot')).toBe(false);
    expect(claudeSupports('/nonexistent/claude', '--system-prompt-snapshot')).toBeUndefined();
  });
});

describe('withPromptRefresh (rein --last)', () => {
  const solo: LaunchOptions = { persona: 'developer', lang: 'en', permission: 'default', session: 'resume', resumeId: 'abc', passthrough: [] };
  const current = fakeClaude('  --system-prompt-snapshot <on|off>   Record').bin;
  const older = fakeClaude('  --resume [id]   Resume').bin;

  it('a resumed solo session renders its persona prompt anew when claude can', () => {
    expect(withPromptRefresh(solo, current).refreshPrompt).toBe(true);
  });

  it('goes on without it on an older or unrunnable claude, and leaves a new session alone', () => {
    expect(withPromptRefresh(solo, older).refreshPrompt).toBe(false);
    expect(withPromptRefresh(solo, '/nonexistent/claude').refreshPrompt).toBe(false);
    expect(withPromptRefresh({ ...solo, session: 'new', resumeId: undefined }, current).refreshPrompt).toBeUndefined();
  });
});
