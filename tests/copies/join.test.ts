/** The copy of a whole document (ADR 0034, section 6): a piece that is good alone and breaks the document goes back to English. */
import { describe, expect, it } from 'vitest';
import { faultsOf } from '../../src/copies/check.js';
import { joinPieces } from '../../src/copies/join.js';
import type { Piece } from '../../src/copies/pieces.js';

const pieces = (...texts: string[]): Piece[] => texts.map((text) => ({ text, kept: false }));

describe('joinPieces', () => {
  it('joins the translations, and the source where there is none', () => {
    expect(joinPieces(pieces('# One\n\n', '## Two\n\nwords\n', '## Three\n'), ['# Um\n\n', undefined, '## Três\n'])).toEqual({ text: '# Um\n\n## Two\n\nwords\n## Três\n', translated: [true, false, true], english: [[6, 20]] });
  });

  // In each, the piece passes the checks of a piece.
  it.each<[string, string[], (string | undefined)[], boolean[]]>([
    [
      'a link that takes the address of another definition',
      ['# T\n\nInstall from [good] now.\n\n', '## B\n\n[good]: https://good.example\n[bad]: https://bad.example\n'],
      ['# T\n\nInstale de [bad] agora.\n\n', undefined],
      [false, false],
    ],
    ['a link that loses its definition', ['# T\n\nSee [guide].\n\n', '## B\n\n[guide]: https://a.example\n'], ['# T\n\nVeja [guia].\n\n', undefined], [false, false]],
    ['a definition with another name', ['# T\n\nSee [it][guide].\n\n', '## B\n\n[guide]: https://a.example\n'], ['# Tema\n\nVeja [isto][guide].\n\n', '## B\n\n[guia]: https://a.example\n'], [true, false]],
    ['a comment left open', ['# One\n\n<!-- a note -->\n\n', '## Two\n\nwords\n', '## Three\n'], ['# Um\n\n<!-- uma nota\n\n', '## Dois\n\npalavras\n', '## Três\n'], [false, true, true]],
    ['a piece out of its list', ['1. one\n\n', '   more of it\n\n2. two\n'], ['1. um\n\n', 'mais disso\n\n2. dois\n'], [true, false]],
    ['code out of its item', ['- run it\n\n  ```\n  a\n  ```\n', '\nend\n'], ['-   rode\n\n  ```\n  a\n  ```\n', '\nfim\n'], [false, true]],
  ])('puts back the piece with %s', (_what, sources, back, translated) => {
    // What is checked has a marker for the code; the model may put it further in, and the code goes back as it was.
    const sent = (text: string, spaces = ''): string => text.trim().replace(/```[^]*```/, `${spaces}[[code-00000000]]`);
    sources.forEach((source, at) => expect(faultsOf(sent(source), sent(back[at] ?? source, '  ')).filter((fault) => fault !== 'unchanged')).toEqual([]));
    expect(joinPieces(pieces(...sources), back).translated).toEqual(translated);
  });

  it('finds each of several that break it', () => {
    const sources = Array.from({ length: 9 }, (_one, at) => `## Part ${at}\n\nwords\n\n`);
    const back = sources.map((_one, at) => (at % 4 === 1 ? '<!-- aberto\n\n' : `## Parte ${at}\n\npalavras\n\n`));
    expect(joinPieces(pieces(...sources), back).translated).toEqual([true, false, true, true, true, false, true, true, true]);
  });
});
