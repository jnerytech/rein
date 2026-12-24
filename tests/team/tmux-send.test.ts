import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeHost } from '../fakes/fake-host.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS, TMUX } from '../fakes/machine.js';

// Pass-through spies on the process calls, so a test can see (or replace) what tmux gets.
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, execFileSync: vi.fn(actual.execFileSync), spawnSync: vi.fn(actual.spawnSync) };
});

const { execFileSync, spawnSync } = await import('node:child_process');
const { TmuxHost } = await import('../../src/team/tmux-host.js');
const { hasTmux } = await import('../../src/team/tmux.js');
const { editorModeIsVim, inputBoxEmpty, sendKeysArgs, sendText } = await import('../../src/team/tmux-send.js');

// ADR 0013, decision 6: waking an idle member by typing a fixed text, after the checks of the host.

const exec = vi.mocked(execFileSync);
const RULE = '─'.repeat(100);
const box = (typed = '') => ['▎ https://code.claude.com/docs/en/permission-modes', '', RULE, `❯ ${typed}`, RULE, '  ⏵⏵ auto mode on (shift+tab to cycle)'].join('\n');
const TEXT = 'The quota window was reset. If you wrote a checkpoint, read it. Then continue.';

describe('the empty input box', () => {
  it('is the prompt line with nothing after it, between two rules', () => {
    expect(inputBoxEmpty(box())).toBe(true);
    expect(inputBoxEmpty(box().replace(' ', ' '))).toBe(true);
  });

  // What Claude Code 2.1.358 draws for a session opened with `--name`, as every member is: the name is on the upper rule.
  const named = (typed = '') => ['✻ Brewed for 0s · done 7:12 AM', `${'─'.repeat(55)} rein-test-developer-01 ─`, `❯ ${typed}`, '─'.repeat(80), '  ⏵⏵ auto mode on (shift+tab to cycle)'].join('\n');

  it('is read when the upper rule carries the name of the session', () => {
    expect(inputBoxEmpty(named())).toBe(true);
    expect(inputBoxEmpty(named().replace(`${'─'.repeat(55)} rein-test`, '── a name of two words, rein-test'))).toBe(true);
    expect(inputBoxEmpty(named('half a thought'))).toBe(false);
    expect(inputBoxEmpty(named('Press up to edit queued messages'))).toBe(false);
    // The rule of a long draft scrolled out of sight.
    expect(inputBoxEmpty(named().replace(/^─+ rein/m, '─── ↑ 31 more ───────── rein'))).toBe(false);
  });

  it('is not there with a draft, a second line, a dialog, no rules or a vim mode line', () => {
    expect(inputBoxEmpty(named().replace(/^─+ rein.*$/m, 'a line of text ──'))).toBe(false);
    expect(inputBoxEmpty(named().replace(/^─+ rein.*$/m, '──── not closed'))).toBe(false);
    expect(inputBoxEmpty(box('half a thought'))).toBe(false);
    expect(inputBoxEmpty(box(' '.repeat(3) + 'x'))).toBe(false);
    expect(inputBoxEmpty(['', RULE, '❯ first', '  second', RULE].join('\n'))).toBe(false);
    expect(inputBoxEmpty(['Do you want to proceed?', '❯ 1. Yes', '  2. No'].join('\n'))).toBe(false);
    expect(inputBoxEmpty(['Do you want to proceed?', RULE, '❯ 1. Yes', RULE].join('\n'))).toBe(false);
    expect(inputBoxEmpty(box().replace('  ⏵⏵ auto', '  -- INSERT -- ⏵⏵ auto'))).toBe(false);
    expect(inputBoxEmpty(`${box()}\n  -- NORMAL --`)).toBe(false);
    expect(inputBoxEmpty('')).toBe(false);
    expect(inputBoxEmpty(['❯ ', RULE].join('\n'))).toBe(false);
  });
});

describe('the editor mode', () => {
  const folder = (settings?: string) => {
    const dir = tmpDir('rein-editor-');
    if (settings !== undefined) writeFileSync(join(dir, 'settings.json'), settings);
    return { CLAUDE_CONFIG_DIR: dir };
  };

  it('is not vim when the settings are missing, or say normal or nothing', () => {
    expect(editorModeIsVim(undefined, folder())).toBe(false);
    expect(editorModeIsVim(undefined, folder('{"editorMode":"normal"}'))).toBe(false);
    expect(editorModeIsVim(undefined, folder('{"model":"opus"}'))).toBe(false);
  });

  it.skipIf(!FILE_LINKS)('follows a settings link, and reads editorMode of the global .claude.json too', () => {
    const linked = folder();
    const target = join(tmpDir('rein-editor-t-'), 'real.json');
    writeFileSync(target, '{"editorMode":"vim"}');
    symlinkSync(target, join(linked.CLAUDE_CONFIG_DIR, 'settings.json'));
    expect(editorModeIsVim(undefined, linked)).toBe(true);
    const global = folder('{}');
    writeFileSync(join(global.CLAUDE_CONFIG_DIR, '.claude.json'), '{"editorMode":"vim","history":"' + 'x'.repeat(400_000) + '"}');
    expect(editorModeIsVim(undefined, global)).toBe(true);
    writeFileSync(join(global.CLAUDE_CONFIG_DIR, '.claude.json'), '{"editorMode":"normal"}');
    expect(editorModeIsVim(undefined, global)).toBe(false);
  });

  it('is vim, or not known, for vim, another value, a text that is not JSON, a link or a folder', () => {
    expect(editorModeIsVim(undefined, folder('{"editorMode":"vim"}'))).toBe(true);
    expect(editorModeIsVim(undefined, folder('{"editorMode":"emacs"}'))).toBe(true);
    expect(editorModeIsVim(undefined, folder('not json'))).toBe(true);
    expect(editorModeIsVim(undefined, folder('[]'))).toBe(true);
    const asFolder = folder();
    mkdirSync(join(asFolder.CLAUDE_CONFIG_DIR, 'settings.json'));
    expect(editorModeIsVim(undefined, asFolder)).toBe(true);
  });

  // The folder is one a tmux pane reports, and teams with members are not supported on native Windows.
  it.skipIf(!TMUX)("reads the project's settings too, and a project path that is not absolute is ignored", () => {
    const env = folder('{}');
    const project = tmpDir('rein-project-');
    mkdirSync(join(project, '.claude'));
    writeFileSync(join(project, '.claude', 'settings.local.json'), '{"editorMode":"vim"}');
    expect(editorModeIsVim(project, env)).toBe(true);
    expect(editorModeIsVim('relative/dir', env)).toBe(false);
  });
});

describe('the tmux call', () => {
  afterEach(() => exec.mockReset());

  it('types the text and Enter in one call, to the exact session, after `--`', () => {
    expect(sendKeysArgs('rein-x', '-n hello')).toEqual(['send-keys', '-t', '=rein-x:', '-l', '--', '-n hello', ';', 'send-keys', '-t', '=rein-x:', 'Enter']);
  });

  it('escapes a semicolon at the end of the text, so tmux does not read it as the end of a command', () => {
    expect(sendKeysArgs('rein-x', 'a;')[5]).toBe('a\\;');
    expect(sendKeysArgs('rein-x', 'a\\;')[5]).toBe('a\\\\;');
    expect(sendKeysArgs('rein-x', 'a; b')[5]).toBe('a; b');
  });

  const screen = (text: string, dead = '0', path = tmpdir()) =>
    exec.mockImplementation(((_file: string, args: string[]) => {
      if (args[0] === 'display-message') return `${dead}\t${path}\n`;
      if (args[0] === 'capture-pane') return text;
      return '';
    }) as never);
  const sends = () => exec.mock.calls.filter(([, args]) => (args as string[])[0] === 'send-keys');

  it('sends once when the box is empty and the editor mode is not vim', () => {
    screen(box());
    expect(sendText('rein-x', TEXT, folder())).toBe('sent');
    expect(sends()).toHaveLength(1);
  });

  it.each([
    ['a draft is on the screen', box('draft'), '0', 'draft'],
    ['a dialog is on the screen', 'Do you want to proceed?\n❯ 1. Yes', '0', 'draft'],
    ['the screen is not Claude Code', 'bash-5.2$ ', '0', 'screen'],
    ['the pane is dead', box(), '1', 'dead'],
  ])('sends nothing when %s', (_name, text, dead, reason) => {
    screen(text, dead);
    expect(sendText('rein-x', TEXT, folder())).toBe(reason);
    expect(sends()).toHaveLength(0);
  });

  it('sends nothing when the editor mode is vim, and looks at the screen only after the mode', () => {
    screen(box());
    expect(sendText('rein-x', TEXT, folder('{"editorMode":"vim"}'))).toBe('editor-mode');
    expect(exec.mock.calls.some(([, args]) => (args as string[])[0] === 'capture-pane')).toBe(false);
    expect(sends()).toHaveLength(0);
  });

  it('sends nothing for a text that is empty, long or has a control character, and when tmux fails', () => {
    screen(box());
    for (const bad of ['', 'x'.repeat(301), 'a\nb', 'a\u001b[31m', 'a\u0085b']) expect(sendText('rein-x', bad, folder())).toBe('text');
    exec.mockImplementation(() => {
      throw new Error('no server');
    });
    expect(sendText('rein-x', TEXT, folder())).toBe('failed');
    expect(sends()).toHaveLength(0);
  });

  it('TmuxHost.send says sent only when the text was sent, and else why not', () => {
    screen(box());
    process.env.CLAUDE_CONFIG_DIR = folder().CLAUDE_CONFIG_DIR;
    try {
      expect(new TmuxHost().send('rein-x', TEXT)).toBe('sent');
      screen(box('draft'));
      expect(new TmuxHost().send('rein-x', TEXT)).toBe('draft');
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });

  function folder(settings?: string) {
    const dir = tmpDir('rein-editor-');
    if (settings !== undefined) writeFileSync(join(dir, 'settings.json'), settings);
    return { CLAUDE_CONFIG_DIR: dir } as NodeJS.ProcessEnv;
  }
});

describe('FakeHost.send', () => {
  it('records the calls, and refuses a session that is not running or is set to refuse', () => {
    const host = new FakeHost();
    host.start('a', { cwd: '/x', argv: ['c'], env: {} });
    expect(host.send('a', 'hi')).toBe('sent');
    host.refuseSend.set('a', 'draft');
    expect(host.send('a', 'hi')).toBe('draft');
    expect(host.send('missing', 'hi')).toBe('dead');
    expect(host.sent.map((s) => s.sent)).toEqual([true, false, false]);
  });
});

/**
 * With a real tmux on a socket of its own: a program that draws a Claude-like box (its prompt line is
 * what `inputBoxEmpty` reads) and logs every line it receives.
 */
const REAL = TMUX && hasTmux();
describe.skipIf(!REAL)('typing into a real tmux session', () => {
  const dir = tmpDir('rein-send-');
  const log = join(dir, 'typed.log');
  const program = join(dir, 'box.sh');
  const config = join(dir, 'config');
  mkdirSync(config);
  const sockets = join(dir, 'tmux');
  mkdirSync(sockets);
  const saved = { ...process.env };
  const id = `rein-send-${process.pid}`;
  const wait = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const logged = (): string => {
    wait(400);
    try {
      return readFileSync(log, 'utf8');
    } catch {
      return '';
    }
  };

  function start(drawn: string) {
    rmSync(log, { force: true });
    // The program shows `drawn` and then appends each line typed to the log.
    writeFileSync(join(dir, 'screen.txt'), `${drawn}\n`);
    writeFileSync(program, `#!/bin/sh\ncat ${JSON.stringify(join(dir, 'screen.txt'))}\nwhile IFS= read -r line; do printf '%s\\n' "$line" >> ${JSON.stringify(log)}; done\n`, { mode: 0o755 });
    process.env.TMUX_TMPDIR = sockets;
    process.env.CLAUDE_CONFIG_DIR = config;
    delete process.env.TMUX;
    expect(new TmuxHost().start(id, { cwd: dir, argv: [program], env: {} })).toBe('started');
    wait(600);
  }

  afterEach(() => {
    new TmuxHost().stop(id);
    // By its own socket directory: never the server the tests run in.
    spawnSync('tmux', ['-S', join(sockets, `tmux-${process.getuid!()}`, 'default'), 'kill-server'], { stdio: 'ignore' });
    process.env = { ...saved };
  });

  it('types the text once, with Enter, into an empty box', () => {
    start(`${RULE}\n❯ \n${RULE}`);
    expect(new TmuxHost().send(id, TEXT)).toBe('sent');
    expect(logged()).toBe(`${TEXT}\n`);
  });

  it('types nothing when a draft is on the screen', () => {
    start(`${RULE}\n❯ a draft\n${RULE}`);
    expect(new TmuxHost().send(id, TEXT)).toBe('draft');
    expect(logged()).toBe('');
  });

  it('types a text with a semicolon at the end, a leading dash, a hash and quotes as they are', () => {
    start(`${RULE}\n❯ \n${RULE}`);
    const texts = ['-x -- done;', 'a #(touch /tmp/never) #{pane_id} "q" \'s\' $HOME;', ';', 'a\\;'];
    for (const text of texts) {
      expect(sendText(id, text, process.env)).toBe('sent');
    }
    expect(logged()).toBe(`${texts.join('\n')}\n`);
  });
});
