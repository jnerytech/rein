import { describe, expect, it } from 'vitest';
import { messageLines, type Message, type View } from '../src/message.js';
import { drawsUnicode } from '../src/terminal.js';

const terminal = (width: number, more: Partial<View> = {}): View => ({ width, colour: false, unicode: true, ...more });
const PIPE: View = { width: undefined, colour: true, unicode: true };

const STOPPED: Message = {
  mark: 'attention',
  title: '2 members have work that may not be in main. Nothing of it was deleted.',
  rows: [
    { cells: ['developer-01', '3 commits not in main'], piped: ['/home/ana/shop/.rein/worktrees/shop-review-01/developer-01'] },
    { cells: ['reviewer-01', 'not on its own branch (at 1a2b3c4), so rein does not know if the work is in main'] },
  ],
  text: ['The folders are in ~/shop/.rein/worktrees/shop-review-01'],
  next: [{ say: 'To bring the commits into main (changed files stay in their folder):', commands: ['git merge rein/shop-review-01/developer-01'] }],
};

describe('a message in a terminal', () => {
  it('puts the result first, then the rows in columns, what it means and the commands, an empty line between parts', () => {
    expect(messageLines(STOPPED, terminal(80))).toEqual([
      '! 2 members have work that may not be in main. Nothing of it was deleted.',
      '',
      '    developer-01  3 commits not in main',
      '    reviewer-01   not on its own branch (at 1a2b3c4), so rein does not know if',
      '                  the work is in main',
      '',
      '  The folders are in ~/shop/.rein/worktrees/shop-review-01',
      '',
      '  To bring the commits into main (changed files stay in their folder):',
      '    git merge rein/shop-review-01/developer-01',
    ]);
  });

  it('wraps at the width of the terminal, the title under its first word', () => {
    expect(messageLines(STOPPED, terminal(60))).toEqual([
      '! 2 members have work that may not be in main. Nothing of it',
      '  was deleted.',
      '',
      '    developer-01  3 commits not in main',
      '    reviewer-01   not on its own branch (at 1a2b3c4), so',
      '                  rein does not know if the work is in main',
      '',
      '  The folders are in ~/shop/.rein/worktrees/shop-review-01',
      '',
      '  To bring the commits into main (changed files stay in',
      '  their folder):',
      '    git merge rein/shop-review-01/developer-01',
    ]);
  });

  it('puts the cells of a row under its name below 60 columns, and keeps a command wider than the terminal whole', () => {
    expect(messageLines(STOPPED, terminal(40))).toEqual([
      '! 2 members have work that may not be in',
      '  main. Nothing of it was deleted.',
      '',
      '    developer-01',
      '      3 commits not in main',
      '    reviewer-01',
      '      not on its own branch (at',
      '      1a2b3c4), so rein does not know if',
      '      the work is in main',
      '',
      '  The folders are in',
      '  ~/shop/.rein/worktrees/shop-review-01',
      '',
      '  To bring the commits into main',
      '  (changed files stay in their folder):',
      'git merge rein/shop-review-01/developer-01',
    ]);
  });

  it('is at most 80 columns in a wider terminal', () => {
    expect(messageLines(STOPPED, terminal(200))).toEqual(messageLines(STOPPED, terminal(80)));
  });

  it('keeps a command of a sentence together and in the sentence, with its punctuation', () => {
    const said: Message = { title: 'Close any tmux session it left (tmux ls), then delete its record.' };
    expect(messageLines(said, terminal(36))).toEqual(['Close any tmux session it left', '(tmux ls), then delete its record.']);
  });

  it.each([
    ['done', '✓', '+'],
    ['attention', '!', '!'],
    ['failed', '✗', 'x'],
  ] as const)('marks what is %s with %s, and with %s without Unicode', (mark, unicode, ascii) => {
    expect(messageLines({ mark, title: 'Done.' }, terminal(80))).toEqual([`${unicode} Done.`]);
    expect(messageLines({ mark, title: 'Done.' }, terminal(80, { unicode: false }))).toEqual([`${ascii} Done.`]);
  });

  it('colours the mark and the commands and sets the title in bold, only with colour', () => {
    const said: Message = { mark: 'done', title: 'Stopped.', next: [{ say: 'To come back:', commands: ['rein team resume a-01'] }] };
    expect(messageLines(said, terminal(80, { colour: true }))).toEqual(['\u001b[32m✓\u001b[39m \u001b[1mStopped.\u001b[22m', '', '  To come back:', '    \u001b[36mrein team resume a-01\u001b[39m']);
    expect(messageLines(said, terminal(80)).join('')).not.toContain('\u001b');
  });
});

describe('a message for what is not a terminal', () => {
  it('has no marks, colour or wrapping, and the rows have their piped cells', () => {
    expect(messageLines(STOPPED, PIPE)).toEqual([
      'rein: 2 members have work that may not be in main. Nothing of it was deleted.',
      '',
      '    developer-01  3 commits not in main  /home/ana/shop/.rein/worktrees/shop-review-01/developer-01',
      '    reviewer-01   not on its own branch (at 1a2b3c4), so rein does not know if the work is in main',
      '',
      '  The folders are in ~/shop/.rein/worktrees/shop-review-01',
      '',
      '  To bring the commits into main (changed files stay in their folder):',
      '    git merge rein/shop-review-01/developer-01',
    ]);
  });

  it('names rein only before what goes to stderr, and only once', () => {
    expect(messageLines({ mark: 'done', title: 'Stopped.' }, PIPE)).toEqual(['Stopped.']);
    expect(messageLines({ title: 'Team a-01' }, PIPE)).toEqual(['Team a-01']);
    expect(messageLines({ mark: 'failed', title: 'No.' }, PIPE)).toEqual(['rein: No.']);
    expect(messageLines({ mark: 'attention', title: 'rein could not.' }, PIPE)).toEqual(['rein could not.']);
  });
});

it('says in a pipe what a part has for it, and leaves out a sentence that is empty there', () => {
  const said: Message = {
    title: { shown: 'Team a-01 in ~/shop', piped: 'Team a-01 in /home/ana/shop' },
    rows: [{ cells: ['lead', { shown: 'ociosa', piped: 'idle' }] }],
    text: [{ shown: '', piped: 'worktrees folder: /srv/a-01' }, { shown: '3 members.', piped: '3/8 active members' }],
  };
  expect(messageLines(said, terminal(80))).toEqual(['Team a-01 in ~/shop', '', '    lead  ociosa', '', '  3 members.']);
  expect(messageLines(said, PIPE)).toEqual(['Team a-01 in /home/ana/shop', '', '    lead  idle', '', '  worktrees folder: /srv/a-01', '  3/8 active members']);
});

it('shows a control character of a name as ?, in every part, and keeps its own colours', () => {
  const bad = 'a\u001b[2J\r\u202eb';
  const said: Message = { mark: 'failed', title: bad, rows: [{ cells: [bad, bad], piped: [bad] }], text: [bad], next: [{ say: bad, commands: [bad] }] };
  for (const view of [terminal(80), terminal(30), PIPE]) {
    const text = messageLines(said, view).join('\n');
    expect(text).not.toMatch(/[\u001b\r\u202e]/);
    expect(text).toContain('a?[2J??b');
  }
  expect(messageLines(said, terminal(80, { colour: true })).join('\n')).toContain('\u001b[31m✗');
});

it.each([
  ['linux', { TERM: 'xterm' }, true],
  ['linux', { TERM: 'linux' }, false],
  ['darwin', {}, true],
  ['win32', {}, false],
  ['win32', { WT_SESSION: '1' }, true],
  ['win32', { TERM_PROGRAM: 'vscode' }, true],
  ['win32', { TERM: 'xterm-256color' }, true],
] as const)('draws the marks as letters where the terminal has no Unicode: %s %o', (platform, env, draws) => {
  expect(drawsUnicode(env, platform)).toBe(draws);
});
