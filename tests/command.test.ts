import { describe, expect, it } from 'vitest';
import {
  autocompactWindow,
  buildClaudeArgs as build,
  DEFAULT_AUTOCOMPACT,
  formatCommand,
  remoteControlEnabled,
  shouldNameSession,
} from '../src/command.js';
import type { LaunchOptions } from '../src/options.js';

/** Builds without rein's defaults (auto-compact, Remote Control), so each test checks only what it is about. */
const NO_DEFAULTS = { REIN_AUTOCOMPACT: 'off', REIN_REMOTE_CONTROL: 'off' };
const NO_REMOTE = { REIN_REMOTE_CONTROL: 'off' };
const NO_AUTOCOMPACT = { REIN_AUTOCOMPACT: 'off' };
function buildClaudeArgs(options: LaunchOptions, prompt?: string, name?: string): string[] {
  return build(options, prompt, name, NO_DEFAULTS);
}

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

  it('lets a forwarded permission flag decide alone', () => {
    for (const passthrough of [['--permission-mode', 'plan'], ['--permission-mode=acceptEdits'], ['--dangerously-skip-permissions']]) {
      for (const permission of ['yolo', 'plan', 'default'] as const) {
        expect(buildClaudeArgs(opts({ permission, passthrough }))).toEqual(passthrough);
      }
    }
    // Only before `--`: after it the flag belongs to the prompt, and rein's own mode stays.
    expect(buildClaudeArgs(opts({ passthrough: ['--', '--permission-mode', 'plan'] }))).toEqual([
      '--dangerously-skip-permissions',
      '--',
      '--permission-mode',
      'plan',
    ]);
  });

  it('adds the menu choices', () => {
    const args = buildClaudeArgs(opts({ model: 'opus', effort: 'high', session: 'continue', name: 'mine' }));
    expect(args).toEqual(['--dangerously-skip-permissions', '--model', 'opus', '--effort', 'high', '--continue', '--name', 'mine']);
    expect(buildClaudeArgs(opts({ session: 'resume', permission: 'default' }))).toEqual(['--resume']);
    expect(buildClaudeArgs(opts({ session: 'resume', resumeId: 'abc', permission: 'default' }))).toEqual(['--resume', 'abc']);
    // refreshPrompt asks for this launch's system prompt instead of the recorded one; only on a resume.
    expect(buildClaudeArgs(opts({ session: 'resume', resumeId: 'abc', permission: 'default', refreshPrompt: true }))).toEqual([
      '--resume',
      'abc',
      '--system-prompt-snapshot',
      'off',
    ]);
    expect(buildClaudeArgs(opts({ session: 'new', permission: 'default', refreshPrompt: true }))).not.toContain('--system-prompt-snapshot');
    // A forwarded one wins: never twice.
    const forwarded = buildClaudeArgs(opts({ session: 'resume', resumeId: 'abc', permission: 'default', refreshPrompt: true, passthrough: ['--system-prompt-snapshot=on'] }));
    expect(forwarded.filter((a) => a.startsWith('--system-prompt-snapshot'))).toEqual(['--system-prompt-snapshot=on']);
  });

  it('prefers a user-given name over the derived one', () => {
    expect(buildClaudeArgs(opts({ name: 'mine' }), undefined, 'derived')).toEqual([
      '--dangerously-skip-permissions',
      '--name',
      'mine',
    ]);
  });
});

describe('auto-compact window', () => {
  it('sets 256K for every session by default', () => {
    expect(DEFAULT_AUTOCOMPACT).toBe('256000');
    expect(build(opts({ model: 'opus' }), undefined, undefined, NO_REMOTE)).toEqual([
      '--dangerously-skip-permissions',
      '--model',
      'opus',
      '--autocompact',
      '256000',
    ]);
  });

  it('takes REIN_AUTOCOMPACT, or leaves the window to claude when it is off', () => {
    expect(autocompactWindow({ REIN_AUTOCOMPACT: '500k' })).toBe('500k');
    expect(autocompactWindow({ REIN_AUTOCOMPACT: 'auto' })).toBe('auto');
    expect(autocompactWindow({ REIN_AUTOCOMPACT: ' ' })).toBe('256000');
    for (const off of ['off', 'OFF', 'none', '0', 'false']) expect(autocompactWindow({ REIN_AUTOCOMPACT: off })).toBeUndefined();
    expect(build(opts({ permission: 'default' }), undefined, undefined, { ...NO_DEFAULTS })).toEqual([]);
  });

  it('lets a forwarded --autocompact win', () => {
    for (const passthrough of [['--autocompact', '1M'], ['--autocompact=1M']]) {
      expect(build(opts({ permission: 'default', passthrough }), undefined, undefined, NO_REMOTE)).toEqual(passthrough);
    }
    expect(build(opts({ permission: 'default', passthrough: ['--', '--autocompact'] }), undefined, undefined, NO_REMOTE)).toEqual([
      '--autocompact',
      '256000',
      '--',
      '--autocompact',
    ]);
  });
});

describe('Remote Control', () => {
  it('starts every session with Remote Control, before the first flag', () => {
    expect(build(opts({ persona: 'architect' }), 'PROMPT', 'app-architect-01', {})).toEqual([
      '--remote-control',
      '--dangerously-skip-permissions',
      '--append-system-prompt',
      'PROMPT',
      '--autocompact',
      '256000',
      '--name',
      'app-architect-01',
    ]);
  });

  it('never takes a prompt as its optional session name', () => {
    const env = NO_AUTOCOMPACT;
    expect(build(opts({ permission: 'default', passthrough: ['fix it'] }), undefined, undefined, env)).toEqual([
      'fix it',
      '--remote-control',
    ]);
    expect(build(opts({ permission: 'default', passthrough: ['fix it', '--model', 'opus'] }), undefined, undefined, env)).toEqual([
      'fix it',
      '--remote-control',
      '--model',
      'opus',
    ]);
    expect(build(opts({ permission: 'default', passthrough: ['--', '-x'] }), undefined, undefined, env)).toEqual([
      '--remote-control',
      '--',
      '-x',
    ]);
  });

  it('is left out in print mode, when already asked for, or when turned off', () => {
    for (const passthrough of [['-p', 'hi'], ['--print'], ['--remote-control'], ['--rc', 'mine'], ['--remote-control=mine']]) {
      expect(build(opts({ permission: 'default', passthrough }), undefined, undefined, NO_AUTOCOMPACT)).toEqual(passthrough);
    }
    expect(remoteControlEnabled({})).toBe(true);
    for (const off of ['off', 'OFF', 'none', '0', 'false']) expect(remoteControlEnabled({ REIN_REMOTE_CONTROL: off })).toBe(false);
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
