import { stripVTControlCharacters } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { noticeText, type Notice } from '../../src/team/closing-notice.js';
import { realPorts } from '../../src/team/ports.js';

const RUN = 'web-store-plugin-rein-team-01';
const notice: Notice = {
  title: `Team ${RUN}`,
  line: '3 members are still running in the background.',
  commands: [
    ['Come back', `rein team resume ${RUN}`],
    ['See', `rein team status ${RUN}`],
    ['Stop', `rein team stop ${RUN}`],
  ],
};
const commands = notice.commands.map(([, command]) => command);

/** The lines a person reads: without the colour codes. */
const lines = (width: number | undefined, env: NodeJS.ProcessEnv = {}) => stripVTControlCharacters(noticeText(notice, width, env)).split('\n').slice(1);
// The frame is drawn with `+`, `-` and `|` in a terminal without Unicode (the old Windows console).
const hasFrame = (text: string[]) => text.some((line) => /^[╭╰│+|]/.test(line));

afterEach(() => vi.restoreAllMocks());

describe('the notice after the lead closes', () => {
  it('frames the lines in a wide terminal, each command whole on one line, in columns', () => {
    const text = lines(100);
    expect(text[0]).toMatch(new RegExp(`^[╭+][─-] Team ${RUN} [─-]*[╮+]$`));
    expect(text.at(-1)).toMatch(/^[╰+][─-]+[╯+]$/);
    expect(new Set(text.map((line) => [...line].length)).size).toBe(1);
    expect([...text[0]!].length).toBeLessThanOrEqual(100);
    const rows = commands.map((command) => text.find((line) => line.includes(command))!);
    expect(new Set(rows.map((row) => row.indexOf('rein team'))).size).toBe(1);
    expect(rows[0]).toMatch(/[│|] {2}Come back {2}rein team resume /);
  });

  it('colours the commands alone', () => {
    const text = noticeText(notice, 100, {});
    for (const command of commands) expect(text).toContain(`\u001b[36m${command}\u001b[39m`);
    expect(text.split('\u001b')).toHaveLength(1 + 2 * commands.length);
  });

  it.each([30, 50, 57])('goes without a frame in %i columns, and never cuts or wraps a command', (width) => {
    const text = lines(width);
    expect(hasFrame(text)).toBe(false);
    for (const command of commands) expect(text.filter((line) => line.endsWith(command))).toHaveLength(1);
    expect(text[0]).toBe(`rein: Team ${RUN}`);
    // The sentence is wrapped.
    for (const line of text.slice(1).filter((l) => !l.includes('rein team'))) expect([...line].length).toBeLessThanOrEqual(Math.max(width, 'background.'.length + 6));
  });

  it('puts a command that does not fit beside its label on the line under it', () => {
    const text = lines(60);
    expect(text).toContain('      Come back');
    expect(text).toContain(`        rein team resume ${RUN}`);
    // With less indent where the screen is narrower still.
    expect(lines(48)).toContain(`  rein team resume ${RUN}`);
    expect(Math.max(...text.map((line) => [...line].length))).toBeLessThanOrEqual(60);
  });

  it('frames from the first width that holds the longest line', () => {
    const longest = Math.max(...commands.map((command) => 'Come back  '.length + command.length));
    for (let width = longest; width < longest + 12; width++) {
      const text = lines(width);
      expect([width, commands.every((command) => text.some((line) => line.includes(command)))]).toEqual([width, true]);
      if (hasFrame(text)) expect(Math.max(...text.map((line) => [...line].length))).toBeLessThanOrEqual(width);
    }
    expect(hasFrame(lines(longest + 7))).toBe(true);
  });

  it.each([
    ['without a terminal', undefined, {}],
    ['with NO_COLOR', 100, { NO_COLOR: '1' }],
    ['with TERM=dumb', 100, { TERM: 'dumb' }],
  ] as const)('is plain text %s', (_what, width, env) => {
    const text = noticeText(notice, width, env);
    expect(text).not.toContain('\u001b');
    expect(text).toBe(
      [
        '',
        `rein: Team ${RUN}`,
        '      3 members are still running in the background.',
        `      Come back  rein team resume ${RUN}`,
        `      See        rein team status ${RUN}`,
        `      Stop       rein team stop ${RUN}`,
      ].join('\n'),
    );
  });

  it('goes to standard output as it is, not fitted to the terminal', () => {
    const written: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text) => void written.push(String(text)));
    const env = { NO_COLOR: '1' };
    realPorts(env).out.notice(notice);
    expect(written).toEqual([noticeText(notice, undefined, env)]);
  });
});
