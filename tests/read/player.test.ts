import { describe, expect, it } from 'vitest';

type Span = { start: number; end: number };
interface Player {
  sentences(text: string, lang: string): Span[];
  parts(text: string, max: number): Span[];
  spoken(text: string, lang: string): { text: string; at(index: number): number };
}
// Plain JavaScript for a browser: with no document it starts nothing. The name in a variable keeps TypeScript from asking for its types.
const file = '../../player/player.js';
const { sentences, parts, spoken } = (await import(file)) as Player;
const cut = (text: string, spans: Span[]) => spans.map(({ start, end }) => text.slice(start, end));

describe('the player of rein read', () => {
  it('splits a text into sentences, across a line end and without the space around them', () => {
    const text = ' O pão sai às 6.5\nhoras. Quem chega cedo leva!  ';
    expect(cut(text, sentences(text, 'pt-BR'))).toEqual(['O pão sai às 6.5\nhoras.', 'Quem chega cedo leva!']);
    expect(sentences(' ... ', 'en')).toEqual([]);
  });

  it('cuts a long sentence at a comma, else at a space, and loses nothing', () => {
    expect(cut('one two, three four five', parts('one two, three four five', 12))).toEqual(['one two,', ' three four', ' five'].map((part) => expect.stringContaining(part.trim())));
    const long = `${'word '.repeat(60)}${'x'.repeat(90)}`;
    const spans = parts(long, 40);
    expect(cut(long, spans).join('')).toBe(long);
    expect(Math.max(...spans.map(({ start, end }) => end - start))).toBeLessThanOrEqual(40);
  });

  it('names an address, cuts a hash and says "&", and still finds each word where it was', () => {
    const text = 'See https://example.com/a?b=1 & commit 0123456789abcdef0123 now';
    const said = spoken(text, 'en');
    expect(said.text).toBe('See link and commit 0123456 now');
    for (const word of ['See', 'commit', 'now']) expect(said.at(said.text.indexOf(word))).toBe(text.indexOf(word));
    expect(said.at(said.text.indexOf('link'))).toBe(text.indexOf('https'));
    expect(spoken('a & b', 'pt-BR').text).toBe('a e b');
  });
});
