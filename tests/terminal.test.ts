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
    expect(fitText('  Run rein project store --no-gitignore now', 36)).toEqual(['  Run rein project', '    store --no-gitignore now'])
  });

  it.each([60, 80, 100])('fits the help in %i columns, with each description in its own column', (width) => {
    const lines = fitText(HELP, width);
    expect(Math.max(...lines.map((l) => [...l].length))).toBeLessThanOrEqual(width);
    expect(lines).toContain('Usage:');
    expect(lines.filter((l) => l.startsWith('  rein context new [<all|persona>...]')).length).toBe(1);
  });

  it('wraps a two-column description in its own column', () => {
    expect(fitText('  --list             List available personas, with their model and effort', 50)).toEqual([
      '  --list             List available personas, with',
      '                     their model and effort',
    ]);
  });

});

describe('shortPath', () => {
  it('is relative inside the folder, ~ inside home, and whole elsewhere', () => {
    expect(shortPath('/w/p/.rein/context/x.md', '/w/p', '/home/u')).toBe('.rein/context/x.md');
    expect(shortPath('/home/u/.config/rein/x.md', '/w/p', '/home/u')).toBe('~/.config/rein/x.md');
    expect(shortPath('/etc/x', '/w/p', '/home/u')).toBe('/etc/x');
    expect(shortPath('/w/project/x', '/w/p', '/home/u')).toBe('/w/project/x');
    expect(shortPath('rel/x', '/w/p', '/home/u')).toBe('rel/x');
  });
  it('keeps the slash after ~, and never shortens by a home that is / or is not a folder above the path', () => {
    expect(shortPath('/home/me/.config/x', '/proj', '/home/me/')).toBe('~/.config/x');
    expect(shortPath('/home/me', '/proj', '/home/me/')).toBe('~');
    expect(shortPath('/etc/passwd', '/proj', '/')).toBe('/etc/passwd');
    expect(shortPath('/home/meow/x', '/proj', '/home/me')).toBe('/home/meow/x');
  });
});

describe('shownPath', () => {
  it('is the path as it is when the stream is not a terminal, and short when it is', () => {
    expect(shownPath('/w/p/.rein/x.md', '/w/p', stream(60, false))).toBe('/w/p/.rein/x.md');
    expect(shownPath('/w/p/.rein/x.md', '/w/p', stream(60))).toBe('.rein/x.md');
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
});
