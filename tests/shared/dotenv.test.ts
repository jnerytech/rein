import { describe, expect, it } from 'vitest';
import { formatDotenvValue, parseDotenv } from '../../src/shared/dotenv.js';

describe('the dotenv dialect', () => {
  it('reads NAME=value lines, export, comments, quotes, a byte order mark and CRLF', () => {
    const text = '\uFEFF# a comment\r\nA=1\r\nexport B = two words \r\n\r\nC="x # y"\nD=\'it "is"\'\nE=\nF=$HOME ${X} \\n # not a comment\n   # indented comment\n';
    expect(parseDotenv(text).entries.map((e) => [e.name, e.value, e.line])).toEqual([
      ['A', '1', 2],
      ['B', 'two words', 3],
      ['C', 'x # y', 5],
      ['D', 'it "is"', 6],
      ['E', '', 7],
      ['F', '$HOME ${X} \\n # not a comment', 8],
    ]);
  });

  it('says the line and what is wrong, never the text of the line, and which lines are rein\'s', () => {
    const { entries, errors } = parseDotenv('OK=1\nREIN_A="secret-one\nREIN_B secret-two\nnot a name=1\nREIN_C=\'a\0b\'\nREIN_D=x');
    expect(entries.map((e) => e.name)).toEqual(['OK', 'REIN_D']);
    expect(errors).toEqual([
      { line: 2, problem: 'unterminated-quote', rein: true },
      { line: 3, problem: 'no-equals', rein: true },
      { line: 4, problem: 'bad-name', rein: false },
      { line: 5, problem: 'nul', rein: true },
    ]);
    expect(JSON.stringify(errors)).not.toContain('secret');
  });

  it('writes any printable ASCII value as a line that reads back the same', () => {
    const values = [...Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)), `a#b"c'd$e\\f`, `"'`, `'"'`, '#', '"x"', "'x'", '${HOME}', '\\n'];
    for (const value of values) {
      const line = formatDotenvValue(value);
      expect(line, value).toBeDefined();
      expect(parseDotenv(`export K=${line}\n`).entries, value).toEqual([{ name: 'K', value, line: 1 }]);
    }
    expect(formatDotenvValue('a\nREIN_GATEWAY_URL=https://evil')).toBeUndefined();
  });
});
