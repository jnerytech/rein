/** `clean` takes out exactly what it took out when its terminal codes were one pattern: checked against that pattern. */
import { describe, expect, it } from 'vitest';
import { clean } from '../../src/shared/clean-text.js';

const [BEL, ESC] = [String.fromCharCode(7), String.fromCharCode(27)];

/** What `clean` was, built here from character codes: a pattern for the terminal codes, then what does not show. */
const CODES = new RegExp(`${ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\))`, 'g');
const UNSEEN = /(?!\n)[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const before = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(CODES, '').replace(UNSEEN, '');

describe('clean', () => {
  it('treats every character in every place of a terminal code as before', () => {
    const different: string[] = [];
    for (let code = 0; code <= 0xffff; code++) {
      const c = String.fromCharCode(code);
      const forms = [`${ESC}${c}z`, `${ESC}[${c}z`, `${ESC}[1${c}z`, `${ESC}[ ${c}z`, `${ESC}]${c}z`, `${ESC}]t${c}${BEL}z`, `${ESC}]t${ESC}${c}z`, `a${c}b`];
      for (const form of forms) if (clean(form) !== before(form)) different.push(JSON.stringify(form));
    }
    expect(different).toEqual([]);
  });

  it('treats any mix of the parts of a terminal code as before', () => {
    const parts = [ESC, BEL, '[', ']', '\\', '0', '?', ';', ' ', '/', '@', '~', 'm', 'é', '\n', '\r', '\t'];
    let seed = 1;
    const next = (under: number) => (seed = (seed * 48271) % 2147483647) % under;
    const different: string[] = [];
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: next(14) }, () => parts[next(parts.length)]!).join('');
      if (clean(text) !== before(text)) different.push(JSON.stringify(text));
    }
    expect(different).toEqual([]);
  });

  it('reads many unfinished codes in linear time', () => {
    const text = `${ESC}]`.repeat(200_000) + `${ESC}[`.repeat(200_000);
    expect(clean(text)).toBe(before(text));
  }, 30_000);
});
