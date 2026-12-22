import { describe, expect, it } from 'vitest';
import { clean, INVALID_NAME, projectName, shownName } from '../../src/mcp/text.js';
import { MEMBER_NAME } from '../../src/shared/hub-status.js';

// ADR 0020, section 8: text that crosses to another program holds nothing a person would not see.

describe('clean', () => {
  it.each([
    ['tag characters, which spell a hidden order', 'ok\u{e0001}\u{e0069}\u{e0067}\u{e007f}'],
    ['variation selectors', 'o\ufe0f\u{e0100}k'],
    ['direction marks', '\u202eo\u200fk\u2066'],
    ['zero width characters and a soft hyphen', 'o\u200b\u200d\u00adk\ufeff'],
    ['controls', 'o\u0000\u0007\u007f\u009bk'],
    ['colour and title codes', '\u001b[31;1mo\u001b[0mk\u001b]0;title\u0007'],
    ['private and unassigned characters', 'o\ue000\u{10ffff}\u0378k'],
    ['line and paragraph separators', 'o\u2028\u2029k'],
    ['a lone surrogate', 'o\ud800k'],
  ])('takes out %s', (_what, text) => {
    expect(clean(text)).toBe('ok');
  });

  it('keeps accents, other scripts, emoji and line breaks, and makes a tab a space', () => {
    expect(clean('ação e\u0301 日本 🚀\r\nfim\tda\rlinha\n')).toBe('ação e\u0301 日本 🚀\nfim da\nlinha\n');
  });
});

describe('a name that is shown', () => {
  it('is itself when it fits its pattern, else it says it does not', () => {
    expect(shownName('developer-01', MEMBER_NAME)).toBe('developer-01');
    for (const value of ['', 'A B', '../x', 'x\u200by', 7, undefined, null, {}]) expect(shownName(value, MEMBER_NAME)).toBe(INVALID_NAME);
  });

  it("of a project is its folder's name alone, cleaned, on one line and short", () => {
    expect(projectName('/home/me/work/loja-ção')).toBe('loja-ção');
    expect(projectName('/x/a\u202eb\nc')).toBe('ab c');
    expect(projectName(`/x/${'n'.repeat(500)}`)).toHaveLength(100);
    expect(projectName(42)).toBe('');
  });
});
