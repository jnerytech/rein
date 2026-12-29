/**
 * Whether a translated piece kept what a translation has no reason to change (ADR 0034, section 6): its shape, and, block by
 * block, code, addresses, numbers and the words that deny. Both texts are read with the reader of `rein read`, so what is
 * compared is what the person will see. It finds a broken text, not a wrong meaning.
 */
import { Lexer, type Token, type Tokens } from '../read/marked.js';
import { FRONTMATTER, TOO_DEEP } from '../read/markdown.js';
import { textLang } from '../read/text-lang.js';
import { copyHardChars } from '../text-lines.js';
import { MARKER } from './pieces.js';

/** What is wrong with a piece that came back. */
export type Fault = 'markers' | 'tag' | 'structure' | 'code' | 'addresses' | 'numbers' | 'negation' | 'unchanged' | 'length' | 'hidden';

/** A paragraph, a heading, the text of a list item, a cell, or a line of HTML. */
interface Block {
  raw: string;
  tokens: readonly Token[];
}

interface Read {
  /** What the text is made of, in order: its kinds of block, with levels, places in a list and columns. */
  shape: string[];
  blocks: Block[];
}

const inside = (token: Token): readonly Token[] => ('tokens' in token ? (token.tokens ?? []) : []);

const cellsOf = ({ header, rows }: Tokens.Table): Block[] => [header, ...rows].flat().map(({ text, tokens }) => ({ raw: text, tokens }));

/** Adds what `tokens` are to `read`; `depth` tells an item from one of a list inside it. */
function addTokens(tokens: readonly Token[], depth: number, read: Read): void {
  const add = (kind: string, block?: Block): void => {
    read.shape.push(`${depth} ${kind}`);
    if (block) read.blocks.push(block);
  };
  for (const token of tokens) {
    switch (token.type) {
      case 'space':
      case 'checkbox':
        break;
      case 'heading':
        add(`heading ${(token as Tokens.Heading).depth}`, { raw: token.raw, tokens: inside(token) });
        break;
      case 'blockquote':
        add('quote');
        addTokens(inside(token), depth + 1, read);
        break;
      case 'list': {
        const { ordered, start, items } = token as Tokens.List;
        add(ordered ? `list from ${start}` : 'list');
        for (const item of items) {
          add(item.task ? `item ${item.checked}` : 'item');
          addTokens(item.tokens, depth + 1, read);
        }
        break;
      }
      case 'table':
        add(`table ${(token as Tokens.Table).align.join()} ${(token as Tokens.Table).rows.length}`);
        read.blocks.push(...cellsOf(token as Tokens.Table));
        break;
      case 'text':
      case 'paragraph':
        // The same thing in a list with empty lines between its items and in one without.
        add('text', { raw: token.raw, tokens: inside(token) });
        break;
      default:
        // Code, a line across, HTML, the address of a link given apart.
        add(token.type, { raw: token.raw, tokens: [token] });
    }
  }
}

/** `text` as the reader takes it; undefined when it cannot. */
function readText(text: string): Read | undefined {
  if (TOO_DEEP.test(text)) return undefined;
  const read: Read = { shape: [], blocks: [] };
  try {
    addTokens(Lexer.lex(text, { gfm: true }), 0, read);
    return read;
  } catch {
    return undefined;
  }
}

/**
 * Whether a piece can be sent, its code blocks out: not when there is code left in it, such as a block in a quote or one
 * made with spaces, nor when the reader cannot take it. Such a piece stays as it is.
 */
export const canTranslate = (sent: string): boolean => readText(sent)?.shape.every((kind) => !kind.endsWith(' code')) ?? false;

/** Whether two lists have the same things, in any order: a sentence may put them in another one. */
function sameBag(one: readonly string[], other: readonly string[]): boolean {
  const [a, b] = [one, other].map((list) => [...list].sort((x, y) => (x < y ? -1 : Number(x > y))));
  return a!.length === b!.length && a!.every((item, at) => item === b![at]);
}

/** Every token of a block, those inside others too. */
const everyToken = (tokens: readonly Token[]): Token[] => tokens.flatMap((token) => [token, ...everyToken(inside(token))]);

/** Struck out, a sentence says that it does not hold. */
const struck = ({ tokens }: Block): number => everyToken(tokens).filter((token) => token.type === 'del').length;

const found = (pattern: RegExp, text: string): string[] => Array.from(text.matchAll(pattern), (match) => match[0]);

const codeOf = ({ tokens }: Block): string[] =>
  everyToken(tokens).flatMap((token) => {
    if (token.type === 'codespan') return [(token as Tokens.Codespan).text.replaceAll(/\s+/g, ' ')];
    // A tag is kept too, a placeholder such as `<folder>` among them.
    return token.type === 'html' ? found(/<[^<>!][^<>]*>/g, token.raw) : [];
  });

/** The words of `text`, without the signs that close a sentence. */
const wordsOf = (text: string): string[] => text.split(/[\s<>"'`()[\]|]+/).map((one) => one.replace(/(?<![.,;:!?])[.,;:!?]+$/, ''));

const ADDRESS = /^https?:\/\//i;
/** What looks like an address with no `https://`, in the words of a link. */
const SITE = /[\w-]\.[a-z]{2,}(?:\/|$)/i;
const isEmail = (one: string): boolean => one.includes('@') && one.lastIndexOf('.') > one.indexOf('@');
/** The name of an address given apart: `[words][name]`. */
const LABEL = /\]\[[^\]\n]*\]/g;

/** The addresses of a block, each link's with the address its words show, which is what the person believes they open. */
const addressesOf = ({ raw, tokens }: Block): string[] => [
  ...wordsOf(raw).filter((one) => ADDRESS.test(one) || isEmail(one)),
  ...found(LABEL, raw),
  ...everyToken(tokens).flatMap((token) => {
    if (token.type === 'link' || token.type === 'image') return [`${(token as Tokens.Link).href} as ${wordsOf((token as Tokens.Link).text).filter((one) => SITE.test(one)).join(' ')}`];
    return token.type === 'def' ? [(token as Tokens.Def).href] : [];
  }),
];

/** `1,470` and `12,000`: thousands in English, and 1.47 and 12 in Portuguese. */
const THOUSANDS = /^\d{1,3}(?:,\d{3})+$/;

const numbersOf = ({ raw }: Block): string[] => found(/\d+(?:[.,]\d+)*/g, raw.replaceAll(MARKER, ''));

/** The numbers of the source as they may come back: either separator will do, but not the one that changes the number. */
function sameNumbers(source: Block, back: Block): boolean {
  const said = numbersOf(source);
  const got = numbersOf(back);
  const thousands = new Set(said.filter((number) => THOUSANDS.test(number)));
  if (got.some((number) => thousands.has(number))) return false;
  const digits = new Set([...thousands].map((number) => number.replaceAll(',', '')));
  const plain = (number: string): string => {
    const bare = number.replaceAll(/[.,]/g, '');
    return digits.has(bare) ? bare : number.replaceAll(',', '.');
  };
  // In order: "5 tries, 30 seconds" would else pass as "30 tries, 5 seconds".
  return said.map(plain).join(' ') === got.map(plain).join(' ');
}

const word = (words: string): RegExp => new RegExp(String.raw`(?<![\p{L}\p{N}_-])(?:${words})(?![\p{L}\p{N}_-])`, 'iu');
const DENIES = word('not|never|no|without|cannot');
const CONTRACTED = /n['’]t(?!\p{L})/iu;
const DENIES_PT = word('não|nunca|nem|nenhum|nenhuma|nenhuns|nenhumas|nada|ninguém|sem|jamais|tampouco');

/** The words of a block, without its code and the addresses of its links. */
const proseOf = (tokens: readonly Token[]): string =>
  tokens
    .map((token) => {
      if (token.type === 'codespan' || token.type === 'def') return ' ';
      return inside(token).length > 0 ? proseOf(inside(token)) : token.raw;
    })
    .join('');

/** Words between double quotes are often a program's, and stay in English. */
function unquoted(text: string): string {
  const parts = text.replaceAll(/[“”]/g, '"').split('"');
  // What follows a last quote that nothing closes counts.
  return parts.filter((_part, at) => at % 2 === 0 || at === parts.length - 1).join(' ');
}

function lostDenial(source: Block, back: Block): boolean {
  const said = unquoted(proseOf(source.tokens));
  return (DENIES.test(said) || CONTRACTED.test(said)) && !DENIES_PT.test(proseOf(back.tokens));
}

const isUnchanged = (source: Block, back: Block): boolean => source.raw.trim() === back.raw.trim() && textLang(source.raw) === 'en';

const BY_BLOCK: [Fault, (source: Block, back: Block) => boolean][] = [
  ['structure', (source, back) => struck(source) !== struck(back)],
  ['code', (source, back) => !sameBag(codeOf(source), codeOf(back))],
  ['addresses', (source, back) => !sameBag(addressesOf(source), addressesOf(back))],
  ['numbers', (source, back) => !sameNumbers(source, back)],
  ['negation', lostDenial],
  ['unchanged', isUnchanged],
];

/** The lines with a marker: each has to be alone in its line, or the block would not go back. */
const markersOf = (text: string): string[] => text.split('\n').filter((line) => line.search(MARKER) >= 0).map((line) => line.trim());

/** A short text may grow more than its share. */
const SHORT = 300;
const MOST_ADDED = 120;

function isOddLength(sent: string, back: string): boolean {
  if (sent.length < SHORT) return back.length > sent.length + MOST_ADDED;
  return back.length < sent.length * 0.9 || back.length > sent.length * 1.4;
}

const hiddenIn = (text: string): string[] => text.split('\n').flatMap(copyHardChars);

/** Whether a piece of more than a few words came back as it went. */
const cameBack = (sent: string, back: string): boolean => sent.trim() === back.trim() && found(/\p{L}{2,}/gu, sent.replaceAll(/`[^`]*`/g, '').replaceAll(MARKER, '')).length > 3;

const sameShape = (one: Read, other: Read): boolean => one.shape.join('\n') === other.shape.join('\n') && one.blocks.length === other.blocks.length;

/**
 * What is wrong with `back`, the translation of `sent`, both without their code blocks and the empty lines around them.
 * `tags` are the random names the call used. An empty list is a good piece.
 */
export function faultsOf(sent: string, back: string, tags: readonly string[] = []): Fault[] {
  const source = readText(sent);
  const read = readText(back);
  const hidden = new Set(hiddenIn(sent));
  const faults: [Fault, boolean][] = [
    ['markers', markersOf(sent).join('\n') !== markersOf(back).join('\n')],
    ['tag', tags.some((tag) => back.includes(tag))],
    ['length', isOddLength(sent, back)],
    ['hidden', hiddenIn(back).some((char) => !hidden.has(char))],
    ['unchanged', cameBack(sent, back)],
  ];
  const whole = faults.filter(([, is]) => is).map(([fault]) => fault);
  if (!source || !read || !sameShape(source, read)) return ['structure', ...whole];
  const byBlock = BY_BLOCK.filter(([, is]) => source.blocks.some((block, at) => is(block, read.blocks[at]!))).map(([fault]) => fault);
  return [...new Set([...whole, ...byBlock])];
}

/** What a block of the whole document has to keep: its code, and where its links lead with the definitions of every piece. */
const keptOf = (block: Block): string[] => [...block.tokens.flatMap((token) => (token.type === 'code' ? [(token as Tokens.Code).text] : [])), ...addressesOf(block)];

/** Whether `copy` is the document `source` in another language: the same shape, the same code, the same links, as the page reads both. */
export function sameDocument(source: string, copy: string): boolean {
  if (source === copy) return true;
  const [one, other] = [source, copy].map((text) => readText(text.replace(FRONTMATTER, '')));
  if (!one || !other || !sameShape(one, other)) return false;
  return one.blocks.every((block, at) => sameBag(keptOf(block), keptOf(other.blocks[at]!)));
}
