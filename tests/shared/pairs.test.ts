import { describe, expect, it } from 'vitest';
import { pairs } from '../../src/shared/pairs.js';

describe('a list of name=value', () => {
  it('is split at commas and at the spaces before a name, a value staying with its name', () => {
    expect(pairs('5h=80,7d=60')).toEqual(['5h=80', '7d=60']);
    expect(pairs(' 5h=80 7d=60 ')).toEqual(['5h=80', '7d=60']);
    expect(pairs('5h= 80, 7d=60')).toEqual(['5h= 80', '7d=60']);
    expect(pairs('80 90')).toEqual(['80 90']);
    expect(pairs('warn = 50,stop =90')).toEqual(['warn = 50', 'stop =90']);
    // What is missing stays to be refused.
    expect(pairs('5h=80,,')).toEqual(['5h=80', '', '']);
  });

  it('reads a long run of blanks at once', () => {
    const started = Date.now();
    expect(pairs(`a=1${' '.repeat(200_000)}b=2`)).toEqual(['a=1', 'b=2']);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
