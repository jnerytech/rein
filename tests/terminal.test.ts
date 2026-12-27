import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fitText, printErr, printOut, shortPath, shownPath, terminalWidth, truncate, wrapWords } from '../src/terminal.js';

const stream = (columns?: number, isTTY = true) => ({ isTTY, columns, write: () => true });

describe('terminalWidth', () => {
  it('is the terminal columns, then COLUMNS, then 80', () => {
    expect(terminalWidth(stream(60), {})).toBe(60);
    expect(terminalWidth(stream(undefined), { COLUMNS: '70' })).toBe(70);
    expect(terminalWidth(stream(undefined), {})).toBe(80);
    expect(terminalWidth(stream(undefined), { COLUMNS: 'wide' })).toBe(80);
  });
  it('is undefined for a pipe or a file, whatever COLUMNS says', () => {
    expect(terminalWidth(stream(60, false), { COLUMNS: '40' })).toBeUndefined();
  });
});

describe('truncate', () => {
  it('cuts with an ellipsis and keeps what fits', () => {
    expect(truncate('abcdef', 6)).toBe('abcdef');
    expect(truncate('abcdefg', 6)).toBe('abcde…');
    expect(truncate('abc', 1)).toBe('a');
    expect(truncate('abc', 0)).toBe('');
  });
});

describe('wrapWords', () => {
  it('breaks at spaces and never inside a word', () => {
    expect(wrapWords('one two three four', 9)).toEqual(['one two', 'three', 'four']);
    expect(wrapWords('a verylongwordhere b', 6)).toEqual(['a', 'verylongwordhere', 'b']);
  });
  it('starts the lines after the first with the indent', () => {
    expect(wrapWords('one two three', 9, '  ', '- ')).toEqual(['- one two', '  three']);
  });
});

describe('fitText', () => {
  const HELP = [
    'Usage:',
    '  rein                        Interactive menu: one persona session, project instructions, a new persona or a team',
    '  rein context new [<all|persona>...] [--repo|--project|--global] [--mode <mode>|--safe]',
    '                              Have Claude write this project\'s instructions for a persona: it reads',
    '                              the project and asks.',
    '',
    'Options:',
    '  --list             List available personas, with their model and effort in each team cost tier',
    '                     and where a team member with it works',
  ].join('\n');

  it('leaves the text as it is outside a terminal, and every entry that fits inside one', () => {
    expect(fitText(HELP, undefined)).toEqual(HELP.split('\n'));
    expect(fitText(HELP, 200)).toEqual(HELP.split('\n'));
  });

  it('keeps a rein: line hanging under its text', () => {
    expect(fitText('rein: git ignores .rein/, so only this machine has the file', 40)).toEqual([
      'rein: git ignores .rein/, so only this',
      '      machine has the file',
    ]);
  });

  it('breaks a text at spaces, and never between a command and its flag', () => {
    expect(fitText('  Open a session with rein --3d-artist now', 34)).toEqual(['  Open a session with', '    rein --3d-artist now']);
    expect(fitText('  Run rein project store --no-gitignore now', 36)).toEqual(['  Run', '   rein project store --no-gitignore', '    now'])
  });

  it.each([60, 80, 100])('fits the help in %i columns, with each description in its own column', (width) => {
    const lines = fitText(HELP, width);
    expect(Math.max(...lines.map((l) => [...l].length))).toBeLessThanOrEqual(width);
    expect(lines).toContain('Usage:');
    expect(lines.filter((l) => l.startsWith('  rein context new [<all|persona>...]'))).toHaveLength(1);
  });

  it('puts a description under its command where two columns do not fit', () => {
    expect(fitText('  rein team                   Start a team, or bring one back that was stopped before', 60)).toEqual([
      '  rein team',
      '      Start a team, or bring one back that was stopped',
      '      before',
    ]);
  });

  it('wraps a two-column description in its own column', () => {
    expect(fitText('  --list             List available personas, with their model and effort', 50)).toEqual([
      '  --list             List available personas, with',
      '                     their model and effort',
    ]);
  });

});

describe('a command in a text', () => {
  it('goes on a line of its own when it does not fit beside the text, without the period of the sentence', () => {
    expect(fitText('rein: Team x is stopped: bring it back with rein team resume shop-rapid-newt-01. rein team list shows the others.', 70)).toEqual([
      'rein: Team x is stopped: bring it back with',
      '      rein team resume shop-rapid-newt-01',
      '      rein team list shows the others.',
    ]);
  });

  it('stays beside the text when it fits there', () => {
    expect(fitText('rein: bring it back with rein team resume x. Nothing else changed here, not a file.', 60)).toEqual([
      'rein: bring it back with rein team resume x. Nothing else',
      '      changed here, not a file.',
    ]);
  });

  it.each([
    ['with its flags and their values', 'rein team attach developer-01 --run shop-team-01'],
    ['with a placeholder', 'rein team resume <run>'],
    ['with a setting', 'rein team quota --limit usd=20 --continue'],
    ['with a name that ends the sentence', 'rein profile use work.'],
    ['of rein with a flag alone', 'rein --developer --last'],
    ['of git', 'git merge rein/shop-team-01/developer-01'],
    ['of git with a folder', 'git worktree list'],
    ['of npm', 'npm install -g @jnerytech/rein@latest'],
    ['of another program, installed by sudo', 'sudo apt install tmux'],
    ['of claude', 'claude auth status'],
    ['of git with a dot file', 'git rm -r --cached .rein'],
    ['of git listing refs', 'git for-each-ref refs/rein/paused/shop-team-01'],
    ['of kill', 'kill -CONT 1234'],
  ])('is never broken: %s', (_, command) => {
    // In a sentence that leaves it no room on the first line.
    const lines = fitText(`To go on with what was left, the next thing for you to run is ${command} and no other`, 60);
    expect(lines.join('\n')).toContain(command.replace(/\.$/, ''));
  });

  it.each([
    ['rein: rein project store repo moves them into .rein/.', 'rein project store repo'],
    ['rein: rein project store external reads them there.', 'rein project store external'],
    ['rein: o rein project store repo os move para .rein/.', 'rein project store repo'],
  ])('takes the word that says which way, in the middle of a sentence: %s', (text, command) => {
    expect(fitText(`With what is kept today, ${text}`, 45).map((line) => line.trim())).toContain(command);
  });

  it('takes no word that only ends the sentence for a name', () => {
    expect(fitText('not tried: developer-01 (fix tmux and run rein team refresh again)', 40)).toEqual(['not tried: developer-01 (fix tmux and', '  run rein team refresh again)']);
  });

  it('drops the quotes around it once it has the line to itself', () => {
    expect(fitText('If it is not yours, close it with "tmux kill-session -t =rein-shop-team-01-developer-01".', 60)).toEqual([
      'If it is not yours, close it with',
      '  tmux kill-session -t =rein-shop-team-01-developer-01',
    ]);
  });

  it('stays whole on one line when it is wider than the terminal, under less indent first', () => {
    const command = 'rein team attach developer-01 --run shop-team-01';
    expect(fitText(`      open it: ${command}`, 50)).toEqual(['      open it:', `  ${command}`]);
    expect(fitText(`      open it: ${command}`, 30)).toEqual(['      open it:', command]);
  });

  it('is not taken from prose that names rein or git', () => {
    expect(wrapWords('rein does not know what git cannot read', 12)).toEqual(['rein does', 'not know', 'what git', 'cannot read']);
    // A mention of two words stays together, and takes no line of its own.
    expect(wrapWords('every rein team command there', 16)).toEqual(['every rein team', 'command there']);
  });
});

/** The paths are the system's own, which is what rein gives these functions: `join` writes them. */
describe('shortPath', () => {
  it('is relative inside the folder, ~ inside home, and whole elsewhere', () => {
    expect(shortPath(join('/w/p/.rein/context/x.md'), join('/w/p'), join('/home/u'))).toBe(join('.rein/context/x.md'));
    expect(shortPath(join('/home/u/.config/rein/x.md'), join('/w/p'), join('/home/u'))).toBe(join('~/.config/rein/x.md'));
    expect(shortPath(join('/etc/x'), join('/w/p'), join('/home/u'))).toBe(join('/etc/x'));
    expect(shortPath(join('/w/project/x'), join('/w/p'), join('/home/u'))).toBe(join('/w/project/x'));
    expect(shortPath('rel/x', join('/w/p'), join('/home/u'))).toBe('rel/x');
  });
  it('keeps the slash after ~, and never shortens by a home that is / or is not a folder above the path', () => {
    expect(shortPath(join('/home/me/.config/x'), join('/proj'), join('/home/me/'))).toBe(join('~/.config/x'));
    expect(shortPath(join('/home/me'), join('/proj'), join('/home/me/'))).toBe('~');
    expect(shortPath(join('/etc/passwd'), join('/proj'), join('/'))).toBe(join('/etc/passwd'));
    expect(shortPath(join('/home/meow/x'), join('/proj'), join('/home/me'))).toBe(join('/home/meow/x'));
  });
});

describe('shownPath', () => {
  it('is the path as it is when the stream is not a terminal, and short when it is', () => {
    expect(shownPath(join('/w/p/.rein/x.md'), join('/w/p'), stream(60, false))).toBe(join('/w/p/.rein/x.md'));
    expect(shownPath(join('/w/p/.rein/x.md'), join('/w/p'), stream(60))).toBe(join('.rein/x.md'));
  });
});

describe('printOut and printErr', () => {
  const LONG = `rein: ${'word '.repeat(30)}end`;
  const setTty = (stream: NodeJS.WriteStream, isTTY: boolean, columns?: number) => {
    Object.defineProperty(stream, 'isTTY', { value: isTTY, configurable: true });
    Object.defineProperty(stream, 'columns', { value: columns, configurable: true });
  };
  afterEach(() => {
    vi.restoreAllMocks();
    setTty(process.stdout, false);
    setTty(process.stderr, false);
  });

  it('prints the text whole, in one call, when it is not a terminal (a pipe, a test)', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    setTty(process.stdout, false);
    setTty(process.stderr, false);
    printOut(LONG);
    printErr(LONG);
    expect(out.mock.calls).toEqual([[LONG]]);
    expect(err.mock.calls).toEqual([[LONG]]);
  });

  it('prints a terminal one line at a time, none wider than the terminal', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    setTty(process.stdout, true, 40);
    setTty(process.stderr, true, 40);
    printOut(LONG);
    printErr(LONG);
    for (const spy of [out, err]) {
      expect(spy.mock.calls.length).toBeGreaterThan(1);
      for (const [line] of spy.mock.calls) expect([...String(line)].length).toBeLessThanOrEqual(40);
    }
  });

  it.each([
    ['rein: rein cannot tell whether it was accepted.', 'rein cannot tell whether it was accepted.'],
    ['rein: O rein não consegue dizer se foi aceito.', 'O rein não consegue dizer se foi aceito.'],
    ['rein: o rein não abre conexão.', 'o rein não abre conexão.'],
    ['rein: developer-01: rein cannot look at it', 'rein: developer-01: rein cannot look at it'],
    ['rein: reinstall it', 'rein: reinstall it'],
  ])('says its own name once: %s', (text, said) => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    setTty(process.stderr, false);
    printErr(text);
    expect(err.mock.calls).toEqual([[said]]);
  });
});
