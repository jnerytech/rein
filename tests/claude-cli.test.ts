import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/args.js';
import { claudeSignedIn, claudeVersion, claudeSupports, withPromptRefresh } from '../src/claude-cli.js';
import { buildClaudeArgs } from '../src/command.js';
import type { LaunchOptions } from '../src/options.js';
import { tmpDir } from './fakes/tmp.js';
import { fakeProgram } from './fakes/program.js';

/** A fake `claude` whose `--help` prints `help`, counting its runs in `<dir>/runs`. */
function fakeClaude(help: string): { bin: string; runs: () => number } {
  const dir = tmpDir('rein-cli-');
  const bin = join(dir, 'claude');
  fakeProgram(bin, `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(join(dir, 'runs'))}, 'x\\n');\nconsole.log(${JSON.stringify(help)});\n`);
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

describe('withPromptRefresh (a resumed solo session)', () => {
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

  const argv = (bin: string, ...given: string[]) => {
    const parsed = parseArgs(given, new Set(['developer']), {});
    if (parsed.action !== 'launch') throw new Error(parsed.action);
    return buildClaudeArgs(withPromptRefresh(parsed.options, bin), parsed.options.persona ? 'PROMPT' : undefined, undefined, {});
  };

  it.each([['--continue'], ['-c'], ['--resume'], ['--resume', 'abc'], ['--resume=abc'], ['-r', 'abc'], ['--from-pr', '7']])(
    'rein --developer %s %s asks for this launch\'s prompt, once',
    (...flags) => {
      const args = argv(current, '--developer', ...flags);
      expect(args.filter((a) => a === '--system-prompt-snapshot')).toHaveLength(1);
      expect(args[args.indexOf('--system-prompt-snapshot') + 1]).toBe('off');
      // The forwarded flags stay together, after rein's.
      expect(args.slice(args.indexOf('--system-prompt-snapshot') + 2)).toEqual(expect.arrayContaining(flags));
      expect(argv(older, '--developer', ...flags)).not.toContain('--system-prompt-snapshot');
    },
  );

  it('also for the menu\'s "continue" and "resume" choices', () => {
    for (const session of ['continue', 'resume'] as const) {
      const options = withPromptRefresh({ ...solo, session, resumeId: undefined }, current);
      expect(buildClaudeArgs(options, 'PROMPT', undefined, {})).toContain('--system-prompt-snapshot');
    }
  });

  it('leaves alone a new session, one without a persona, text after --, and the user\'s own choice', () => {
    expect(argv(current, '--developer')).not.toContain('--system-prompt-snapshot');
    expect(argv(current, '--continue')).not.toContain('--system-prompt-snapshot');
    expect(argv(current, '--developer', '--', '--continue')).not.toContain('--system-prompt-snapshot');
    expect(argv(current, '--developer', '-c', '--system-prompt-snapshot', 'on').filter((a) => a === '--system-prompt-snapshot')).toHaveLength(1);
  });
});

describe('claudeSignedIn', () => {
  /** A fake `claude` whose `auth status` prints `out` and exits with `code`. */
  function authClaude(out: string, code = 0): string {
    const bin = join(tmpDir('rein-auth-'), 'claude');
    return fakeProgram(bin, `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(out)});\nprocess.exitCode = ${code};\n`);
  }
  const dir = tmpDir('rein-auth-dir-');

  it('is true for a claude.ai sign-in and false for another method or none', () => {
    expect(claudeSignedIn(authClaude('{"loggedIn":true,"authMethod":"claude.ai"}'), dir, {})).toBe(true);
    expect(claudeSignedIn(authClaude('{"loggedIn":true,"authMethod":"api_key"}'), dir, {})).toBe(false);
    expect(claudeSignedIn(authClaude('{"loggedIn":false}', 1), dir, {})).toBe(false);
  });

  it('is undefined when claude did not run or did not answer, which says nothing about the sign-in', () => {
    expect(claudeSignedIn(join(dir, 'no-such-claude'), dir, {})).toBeUndefined();
    expect(claudeSignedIn(authClaude('', 1), dir, {})).toBeUndefined();
    expect(claudeSignedIn(authClaude('not json'), dir, {})).toBeUndefined();
  });
});

describe('claudeVersion', () => {
  it('reads the version claude prints, and is undefined when it does not run or prints none', () => {
    const fake = (text: string, code = 0) => {
      const dir = tmpDir('rein-claude-version-');
      const bin = join(dir, 'claude');
      return fakeProgram(bin, `#!${process.execPath}\nconsole.log(${JSON.stringify(text)});\nprocess.exitCode = ${code};\n`);
    };
    expect(claudeVersion(fake('2.1.349 (Claude Code)'))).toBe('2.1.349');
    expect(claudeVersion(fake('no version here'))).toBeUndefined();
    expect(claudeVersion(fake('2.1.349', 1))).toBeUndefined();
    expect(claudeVersion('/nonexistent/claude-bin')).toBeUndefined();
  });
});
