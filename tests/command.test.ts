import { describe, expect, it } from 'vitest';
import {
  autocompactWindow,
  buildClaudeArgs as build,
  DEFAULT_AUTOCOMPACT,
  formatCommand,
  inFolder,
  remoteControlEnabled,
  shouldNameSession,
  terminalShell,
  withEnv,
} from '../src/command.js';
import type { LaunchOptions } from '../src/options.js';

/** Builds without rein's defaults (auto-compact, Remote Control), so each test checks only what it is about. */
const NO_DEFAULTS = { REIN_AUTOCOMPACT: 'off', REIN_REMOTE_CONTROL: 'off' };
const NO_REMOTE = { REIN_REMOTE_CONTROL: 'off' };
const NO_AUTOCOMPACT = { REIN_AUTOCOMPACT: 'off' };
function buildClaudeArgs(options: LaunchOptions, prompt?: string, name?: string): string[] {
  return build(options, prompt, name, NO_DEFAULTS);
}

/** What a session in `default` mode starts with: these tests use it as the mode that adds least. */
const SAID = ['--permission-mode', 'default'];

function opts(overrides: Partial<LaunchOptions> = {}): LaunchOptions {
  return { lang: 'en', permission: 'yolo', session: 'new', passthrough: [], ...overrides };
}

describe('buildClaudeArgs', () => {
  it('uses yolo, the persona prompt and the session name', () => {
    expect(buildClaudeArgs(opts({ persona: 'architect', passthrough: ['-x'] }), 'PROMPT', 'app-architect-01')).toEqual([
      '--dangerously-skip-permissions',
      '--append-system-prompt-file',
      'rein-prompt:PROMPT',
      '--name',
      'app-architect-01',
      '-x',
    ]);
  });

  it('maps permission modes', () => {
    // Every mode is said: with no flag claude would take the user's default mode, or its own, which may not ask.
    expect(buildClaudeArgs(opts({ permission: 'default' }))).toEqual(SAID);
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
    expect(buildClaudeArgs(opts({ session: 'resume', permission: 'default' }))).toEqual([...SAID, '--resume']);
    expect(buildClaudeArgs(opts({ session: 'resume', resumeId: 'abc', permission: 'default' }))).toEqual([...SAID, '--resume', 'abc']);
    // refreshPrompt asks for this launch's system prompt instead of the recorded one; only on a resume.
    expect(buildClaudeArgs(opts({ session: 'resume', resumeId: 'abc', permission: 'default', refreshPrompt: true }))).toEqual([
      ...SAID,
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
  it('sets 400K for every session by default', () => {
    expect(DEFAULT_AUTOCOMPACT).toBe('400000');
    expect(build(opts({ model: 'opus' }), undefined, undefined, NO_REMOTE)).toEqual([
      '--dangerously-skip-permissions',
      '--model',
      'opus',
      '--autocompact',
      '400000',
    ]);
  });

  it('takes REIN_AUTOCOMPACT, or leaves the window to claude when it is off', () => {
    expect(autocompactWindow({ REIN_AUTOCOMPACT: '500k' })).toBe('500k');
    expect(autocompactWindow({ REIN_AUTOCOMPACT: 'auto' })).toBe('auto');
    expect(autocompactWindow({ REIN_AUTOCOMPACT: ' ' })).toBe('400000');
    for (const off of ['off', 'OFF', 'none', '0', 'false']) expect(autocompactWindow({ REIN_AUTOCOMPACT: off })).toBeUndefined();
    expect(build(opts({ permission: 'default' }), undefined, undefined, { ...NO_DEFAULTS })).toEqual(SAID);
  });

  it('lets a forwarded --autocompact win', () => {
    for (const passthrough of [['--autocompact', '1M'], ['--autocompact=1M']]) {
      expect(build(opts({ permission: 'default', passthrough }), undefined, undefined, NO_REMOTE)).toEqual([...SAID, ...passthrough]);
    }
    expect(build(opts({ permission: 'default', passthrough: ['--', '--autocompact'] }), undefined, undefined, NO_REMOTE)).toEqual([
      ...SAID,
      '--autocompact',
      '400000',
      '--',
      '--autocompact',
    ]);
  });
});

describe('the system prompt', () => {
  const prompts = (passthrough: string[]) =>
    buildClaudeArgs(opts({ permission: 'default', passthrough }), 'PROMPT').filter((arg) => /^(--append-system-prompt|rein-prompt:|PROMPT)/.test(arg));

  it('gives way to a forwarded --append-system-prompt, which replaced it when both were inline', () => {
    expect(prompts(['--append-system-prompt', 'mine'])).toEqual(['--append-system-prompt']);
    expect(prompts(['--append-system-prompt=mine'])).toEqual(['--append-system-prompt=mine']);
  });

  it('stays inline with --bg and --tmux: claude hands the session over and exits, and rein would delete the file under it', () => {
    expect(prompts(['--bg', 'fix it'])).toEqual(['--append-system-prompt', 'PROMPT']);
    expect(prompts(['--background'])).toEqual(['--append-system-prompt', 'PROMPT']);
    expect(prompts(['--worktree', 'w', '--tmux'])).toEqual(['--append-system-prompt', 'PROMPT']);
    expect(prompts(['--worktree', 'w', '--tmux=classic'])).toEqual(['--append-system-prompt', 'PROMPT']);
    expect(prompts(['--', '--bg'])).toEqual(['--append-system-prompt-file', 'rein-prompt:PROMPT']);
  });

  it('stays inline beside a forwarded --append-system-prompt-file, so that claude reads both', () => {
    expect(prompts(['--append-system-prompt-file', 'mine.md'])).toEqual(['--append-system-prompt', 'PROMPT', '--append-system-prompt-file']);
    expect(prompts(['--', '--append-system-prompt-file'])).toEqual(['--append-system-prompt-file', 'rein-prompt:PROMPT', '--append-system-prompt-file']);
  });
});

describe('Remote Control', () => {
  it('starts every session with Remote Control, before the first flag', () => {
    expect(build(opts({ persona: 'architect' }), 'PROMPT', 'app-architect-01', {})).toEqual([
      '--remote-control',
      '--dangerously-skip-permissions',
      '--append-system-prompt-file',
      'rein-prompt:PROMPT',
      '--autocompact',
      '400000',
      '--name',
      'app-architect-01',
    ]);
  });

  it('never takes a prompt as its optional session name', () => {
    const env = NO_AUTOCOMPACT;
    // rein's own mode flag comes before a forwarded prompt, so Remote Control can lead.
    expect(build(opts({ permission: 'default', passthrough: ['fix it'] }), undefined, undefined, env)).toEqual([
      '--remote-control',
      ...SAID,
      'fix it',
    ]);
    // A forwarded permission flag leaves the prompt first.
    expect(build(opts({ passthrough: ['fix it', '--permission-mode', 'plan'] }), undefined, undefined, env)).toEqual([
      'fix it',
      '--remote-control',
      '--permission-mode',
      'plan',
    ]);
    expect(build(opts({ permission: 'default', passthrough: ['--', '-x'] }), undefined, undefined, env)).toEqual([
      '--remote-control',
      ...SAID,
      '--',
      '-x',
    ]);
  });

  it('is left out in print mode, when already asked for, or when turned off', () => {
    for (const passthrough of [['-p', 'hi'], ['--print'], ['--remote-control'], ['--rc', 'mine'], ['--remote-control=mine']]) {
      expect(build(opts({ permission: 'default', passthrough }), undefined, undefined, NO_AUTOCOMPACT)).toEqual([...SAID, ...passthrough]);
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
    // A forwarded prompt of the user's is theirs: the label names rein's text alone.
    expect(formatCommand('claude', args, 'architect persona')).toBe(`claude --append-system-prompt 'it'\\''s long' --name 'a b'`);
    const built = buildClaudeArgs(opts({ permission: 'default' }), "it's long", 'a b');
    expect(formatCommand('claude', built, 'architect persona')).toBe(`claude --permission-mode default --append-system-prompt-file <architect persona> --name 'a b'`);
    expect(formatCommand('claude', built)).toBe(`claude --permission-mode default --append-system-prompt-file <system prompt> --name 'a b'`);
  });
});

describe('printed commands in PowerShell', () => {
  const ps = (args: string[], bin = 'claude') => formatCommand(bin, args, undefined, undefined, 'powershell');
  const legacy = (line: string) => `& { $PSNativeCommandArgumentPassing = 'Legacy'; ${line} }`;

  it('is the shell of native Windows alone, not of Git Bash there', () => {
    expect(terminalShell({}, 'win32')).toBe('powershell');
    expect(terminalShell({ MSYSTEM: 'MINGW64' }, 'win32')).toBe('posix');
    expect(terminalShell({}, 'linux')).toBe('posix');
    expect(terminalShell({}, 'darwin')).toBe('posix');
  });

  it('leaves plain words bare and quotes the rest, doubling every kind of single quote', () => {
    expect(ps(['--model', 'sonnet', '-x', '200'])).toBe('claude --model sonnet -x 200');
    expect(ps(['a,b', '@x', '$HOME', '-a.b', '--', 'it\'s \u2019'])).toBe(`claude 'a,b' '@x' '$HOME' '-a.b' '--' 'it''s \u2019\u2019'`);
  });

  it('calls a quoted program with &', () => {
    expect(ps(['mcp'], 'C:\\Program Files\\claude.exe')).toBe(`& 'C:\\Program Files\\claude.exe' mcp`);
  });

  it('gives an argument its own quotes where PowerShell would change it', () => {
    expect(ps([''])).toBe(legacy(`claude '""'`));
    expect(ps(['say "a b"'])).toBe(legacy(`claude '"say ""a b"""'`));
    expect(ps(['C:\\a b\\'])).toBe(legacy(`claude '"C:\\a b\\\\"'`));
  });

  it('writes JSON with no backslash before a quote, meaning the same', () => {
    const json = JSON.stringify({ command: '"C:\\a b" x', dir: 'C:\\' });
    const line = ps(['--mcp-config', json]);
    const printed = /'"(.*)"'/.exec(line)![1]!.replaceAll('""', '"');
    expect(printed).not.toContain('\\"');
    expect(JSON.parse(printed)).toEqual(JSON.parse(json));
  });

  it('rewrites only JSON: a text of the user that looks like it stays as typed', () => {
    expect(ps(['-p', '{say \\"x\\"}'])).toBe(legacy(`claude -p '"{say \\\\""x\\\\""}"'`));
  });

  it('quotes a placeholder, which bare would stop PowerShell from reading the line', () => {
    const built = buildClaudeArgs(opts({ permission: 'default' }), 'PROMPT', 'a b');
    expect(formatCommand('claude', built, 'architect persona', undefined, 'powershell')).toBe(`claude --permission-mode default --append-system-prompt-file '<architect persona>' --name 'a b'`);
    expect(formatCommand('claude', ['--settings', '{}'], undefined, 'lead guard', 'powershell')).toBe(`claude --settings '<lead guard>'`);
  });

  it('sets variables for one command and runs it in a folder, in either shell', () => {
    expect(withEnv([], 'claude', 'powershell')).toBe('claude');
    expect(withEnv([['A', 'x y'], ['B', 'z']], 'claude', 'posix')).toBe(`A='x y' B=z claude`);
    expect(withEnv([['A', 'x y'], ['B', 'z']], 'claude', 'powershell')).toBe(`$reinWas0 = $env:A; $reinWas1 = $env:B; $env:A = 'x y'; $env:B = 'z'; try { claude } finally { $env:A = $reinWas0; $env:B = $reinWas1 }`);
    expect(inFolder('/a b', 'claude', 'posix')).toBe(`(cd '/a b' && claude)`);
    expect(inFolder('C:\\a b', 'claude', 'powershell')).toBe(`Push-Location -LiteralPath 'C:\\a b' -ErrorAction Stop; try { claude } finally { Pop-Location }`);
  });
});
