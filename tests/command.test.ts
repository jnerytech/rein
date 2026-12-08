import { describe, expect, it } from 'vitest';
import { buildClaudeArgs, formatCommand, shouldNameSession } from '../src/command.js';
import type { LaunchOptions } from '../src/options.js';

function opts(overrides: Partial<LaunchOptions> = {}): LaunchOptions {
  return { lang: 'en', permission: 'yolo', session: 'new', passthrough: [], ...overrides };
}

describe('buildClaudeArgs', () => {
  it('uses yolo, the persona prompt and the session name', () => {
    expect(buildClaudeArgs(opts({ persona: 'architect', passthrough: ['-x'] }), 'PROMPT', 'app-architect-01')).toEqual([
      '--dangerously-skip-permissions',
      '--append-system-prompt',
      'PROMPT',
      '--name',
      'app-architect-01',
      '-x',
    ]);
  });

  it('maps permission modes', () => {
    expect(buildClaudeArgs(opts({ permission: 'default' }))).toEqual([]);
    expect(buildClaudeArgs(opts({ permission: 'plan' }))).toEqual(['--permission-mode', 'plan']);
  });

  it('adds the menu choices', () => {
    const args = buildClaudeArgs(opts({ model: 'opus', effort: 'high', session: 'continue', name: 'mine' }));
    expect(args).toEqual(['--dangerously-skip-permissions', '--model', 'opus', '--effort', 'high', '--continue', '--name', 'mine']);
    expect(buildClaudeArgs(opts({ session: 'resume', permission: 'default' }))).toEqual(['--resume']);
    expect(buildClaudeArgs(opts({ session: 'resume', resumeId: 'abc', permission: 'default' }))).toEqual(['--resume', 'abc']);
  });

  it('prefers a user-given name over the derived one', () => {
    expect(buildClaudeArgs(opts({ name: 'mine' }), undefined, 'derived')).toEqual([
      '--dangerously-skip-permissions',
      '--name',
      'mine',
    ]);
  });
});

describe('shouldNameSession', () => {
  it('names new persona sessions only', () => {
    expect(shouldNameSession(opts({ persona: 'architect' }))).toBe(true);
    expect(shouldNameSession(opts())).toBe(false);
    expect(shouldNameSession(opts({ persona: 'architect', session: 'continue' }))).toBe(false);
    expect(shouldNameSession(opts({ persona: 'architect', name: 'x' }))).toBe(false);
  });

  it('skips when forwarded flags name, continue, resume or print', () => {
    for (const flag of ['-n', '--name', '--name=x', '-c', '--continue', '-r', '--resume', '--resume=abc', '-p', '--print']) {
      expect(shouldNameSession(opts({ persona: 'architect', passthrough: [flag] }))).toBe(false);
    }
    expect(shouldNameSession(opts({ persona: 'architect', passthrough: ['--', '-c'] }))).toBe(true);
  });
});

describe('formatCommand', () => {
  it('quotes and abbreviates the prompt', () => {
    const args = ['--append-system-prompt', "it's long", '--name', 'a b'];
    expect(formatCommand('claude', args)).toBe(`claude --append-system-prompt 'it'\\''s long' --name 'a b'`);
    expect(formatCommand('claude', args, 'architect persona')).toBe(`claude --append-system-prompt <architect persona> --name 'a b'`);
  });
});
