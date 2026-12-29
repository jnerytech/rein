/** How a document is cut for its translation, and how its code goes out and back (ADR 0034, sections 4 and 6). */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bordersOf, MARKER, piecesOf, putCode, takeCode } from '../../src/copies/pieces.js';

const texts = (text: string): string[] => piecesOf(text).map((piece) => piece.text);
const long = (words: string): string => `${words} ${'word '.repeat(700)}\n`;

describe('piecesOf', () => {
  it('cuts at the headings of level 2, and leaves a short chapter whole', () => {
    expect(texts('# T\n\nintro\n\n## A\n\n### A1\n\na\n\n## B\nb')).toEqual(['# T\n\nintro\n\n', '## A\n\n### A1\n\na\n\n', '## B\nb']);
  });

  it('cuts a long chapter at level 3, and a long section at its empty lines', () => {
    const [one, two, three] = [long('one'), long('two'), long('three')];
    expect(texts(`## A\n${one}### A1\n${two}\n${three}`)).toEqual([`## A\n${one}`, `### A1\n${two}\n`, three]);
  });

  it('starts a piece inside a list only where nothing else is short enough', () => {
    const item = `- one\n\n  ${long('more')}\n`;
    expect(texts(`## A\n\n${item}${long('x')}\n${item}`)).toEqual(['## A\n\n', item, `${long('x')}\n`, item]);
    const [big] = [long('more').repeat(2)];
    expect(texts(`- one\n\n  ${big}\n  ${big}`)).toEqual(['- one\n\n', `  ${big}\n`, `  ${big}`]);
  });

  it('gives the first line its spaces back', () => {
    expect(bordersOf('\n   more\n   words\n\n')).toEqual({ head: '\n   ', body: 'more\n   words', tail: '\n\n' });
  });

  it('takes no line of a code block for a heading or an empty line', () => {
    const code = `\`\`\`\`md\n## not one\n\`\`\`\n\n### nor this\n${long('x')}\n${long('y')}\`\`\`\`\n`;
    expect(texts(`## A\n${code}## B\n`)).toEqual([`## A\n${code}`, '## B\n']);
    expect(texts('~~~\n## no\n```\n## no\n~~~\n## B')).toEqual(['~~~\n## no\n```\n## no\n~~~\n', '## B']);
    expect(texts('## A\n```\n## never closed\n')).toHaveLength(1);
    // Code inside a sentence opens nothing.
    expect(texts('```x``` is code\n## B')).toHaveLength(2);
  });

  it('keeps the frontmatter and what is only code out of the translation', () => {
    expect(piecesOf('---\nname: a\n---\n## A\nhi\n')).toEqual([{ text: '---\nname: a\n---\n', kept: true }, { text: '## A\nhi\n', kept: false }]);
    expect(piecesOf('\n```sh\nrun it\n```\n')).toEqual([{ text: '\n```sh\nrun it\n```\n', kept: true }]);
    expect(piecesOf('')).toEqual([]);
  });
});

describe("this project's own documents", () => {
  const root = join(import.meta.dirname, '../..');
  const files = ['docs/en', 'docs/adr', 'personas/en', 'blocks/en'].flatMap((folder) => readdirSync(join(root, folder)).filter((name) => name.endsWith('.md')).map((name) => join(root, folder, name)));

  it('are the same after they are cut and joined, their code out and back', () => {
    expect(files.length).toBeGreaterThan(50);
    for (const file of files) {
      const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
      const back = piecesOf(text).map((piece) => {
        const { text: sent, blocks } = takeCode(piece.text);
        const { head, body, tail } = bordersOf(sent);
        return putCode(head + body + tail, blocks);
      });
      expect(back.join(''), file).toBe(text);
    }
  });
});

describe('takeCode', () => {
  it('leaves a marker where each block was, as far in, and none of its text', () => {
    const { text, blocks } = takeCode('- run\n\n  ```sh\n  rm x\n  ```\n```\nb\n```\nend');
    expect(text.replaceAll(MARKER, 'M')).toBe('- run\n\n  M\nM\nend');
    expect([...blocks.values()]).toEqual(['  ```sh\n  rm x\n  ```', '```\nb\n```']);
  });

  it('gives other markers each time', () => {
    const marker = (): string => takeCode('```\na\n```').text;
    expect(marker()).not.toBe(marker());
  });

  it('puts a block back as it is, with what a replacement would read in it', () => {
    const piece = '```\n$& $1 $$\n```';
    const { text, blocks } = takeCode(piece);
    expect(putCode(text, blocks)).toBe(piece);
  });
});
