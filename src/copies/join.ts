/**
 * The copy of a whole document, from its pieces and their translations (ADR 0034, section 6). A piece that is right alone can
 * break the document: a comment it leaves open takes the pieces after it, and a link may have its address in another one. So
 * the whole is read as the page reads it, and what breaks it goes back to English. It reads and writes no file.
 */
import { sameDocument } from './check.js';
import type { Piece } from './pieces.js';

export interface Joined {
  text: string;
  /** For each piece, whether it is in the person's language. */
  translated: boolean[];
  /** The stretches of `text` that should be in the person's language and stayed in English; one for pieces side by side. */
  english: [from: number, to: number][];
}

/** Joins `pieces`, each with its translation where `translations` has one. */
export function joinPieces(pieces: readonly Piece[], translations: readonly (string | undefined)[]): Joined {
  const taken = [...translations];
  const source = pieces.map((piece) => piece.text).join('');
  /** The document with the translations of its first `count` pieces. */
  const upTo = (count: number): string => pieces.map((piece, at) => (at < count ? (taken[at] ?? piece.text) : piece.text)).join('');
  while (!sameDocument(source, upTo(pieces.length))) {
    // With none it is the source, with all it is broken: between the two there is a piece that breaks it.
    let good = 0;
    let broken = pieces.length;
    while (broken - good > 1) {
      const middle = Math.floor((good + broken) / 2);
      if (sameDocument(source, upTo(middle))) good = middle;
      else broken = middle;
    }
    taken[good] = undefined;
  }
  return { text: upTo(pieces.length), translated: pieces.map((_piece, at) => taken[at] !== undefined), english: englishIn(pieces, taken) };
}

function englishIn(pieces: readonly Piece[], taken: readonly (string | undefined)[]): Joined['english'] {
  const found: Joined['english'] = [];
  let from = 0;
  for (const [at, piece] of pieces.entries()) {
    const to = from + (taken[at] ?? piece.text).length;
    const last = found.at(-1);
    if (taken[at] === undefined && !piece.kept) {
      if (last?.[1] === from) last[1] = to;
      else found.push([from, to]);
    }
    from = to;
  }
  return found;
}
