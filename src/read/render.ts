/**
 * The Markdown of `rein read` as the page's HTML (ADR 0031, section 3). `marked` only reads the Markdown: every element
 * here is written by rein, from the list the ADR gives, and every text of a document goes through `escapeHtml`, so
 * nothing of a document is taken as HTML. It opens no file.
 */
import { basename, dirname, resolve } from 'node:path';
import { textsFor } from '../menu-texts.js';
import { codeBlockHtml } from './code-block.js';
import type { Source } from './collect.js';
import { escapeHtml } from './html.js';
import { Lexer, type Token, type Tokens } from './marked.js';
import type { ReadDocument, ReadLang } from './page.js';
import { textLang } from './text-lang.js';

/** The character references read as their character; any other name stays as written, which hides nothing. */
const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–',
  larr: '←', rarr: '→', uarr: '↑', darr: '↓', times: '×', middot: '·', bull: '•', deg: '°', le: '≤', ge: '≥', ne: '≠',
};

function decoded(text: string): string {
  return text.replaceAll(/&(?:#(\d{1,7})|#[Xx]([\dA-Fa-f]{1,6})|([A-Za-z]{2,8}));/g, (written, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return Object.hasOwn(NAMED, name) ? NAMED[name]! : written;
    const code = decimal === undefined ? Number.parseInt(hex!, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : written;
  });
}

/** What a document's rendering knows. */
interface Page {
  lang: ReadLang;
  id: string;
  /** The folder of the document, for its relative links. */
  folder: string;
  /** The `id` of each document by its file. */
  ids: ReadonlyMap<string, string>;
  headings: number;
}

const children = (token: Token): Token[] => ('tokens' in token ? (token.tokens ?? []) : []);

/** What a voice or a list shows of inline tokens: their words, with no mark-up. */
function plain(tokens: readonly Token[]): string {
  return tokens
    .map((token) => {
      if (token.type === 'br') return ' ';
      if (token.type === 'checkbox') return '';
      if (token.type === 'codespan' || token.type === 'escape') return (token as Tokens.Codespan).text;
      const inner = children(token);
      return inner.length ? plain(inner) : decoded((token as Tokens.Text).text ?? '');
    })
    .join('');
}

/** The address as a web page may follow it: `http:` or `https:` alone. */
function web(href: string): string | undefined {
  try {
    const url = new URL(href);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** The document of the page a relative address leads to. */
function pageLink(href: string, page: Page): string | undefined {
  if (/^(?:[A-Za-z][\w+.-]*:|#|\/\/)/.test(href)) return undefined;
  try {
    const path = decodeURIComponent(href.split(/[#?]/)[0]!);
    return path ? page.ids.get(resolve(page.folder, path)) : undefined;
  } catch {
    return undefined; // `%` that is no escape.
  }
}

/** Whether a link's text already says where it leads, so the address is not said again. */
function saysAddress(label: string, url: string): boolean {
  const bare = url.replace(/\/$/, '');
  return label === url || label === bare || (label.startsWith('www.') && `http://${label}` === bare);
}

/** The title of a link or an image, which a page would only show under the pointer: said in words instead. */
const titled = (title: string | null | undefined): string => (title ? ` "${escapeHtml(decoded(title))}"` : '');

function link(token: Tokens.Link, page: Page): string {
  // An address written bare is read as written: marked resolves no character reference in it.
  const href = token.autolink ? token.href : decoded(token.href);
  const label = token.autolink ? escapeHtml(token.text) : inline(token.tokens, page);
  const url = web(href);
  if (url !== undefined) {
    const said = saysAddress(token.autolink ? token.text : plain(token.tokens), url);
    const address = said ? '' : ` (${escapeHtml(url)})`;
    return `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${label}</a>${address}${titled(token.title)}`;
  }
  const id = pageLink(href, page);
  return (id === undefined ? label : `<a href="#${id}">${label}</a>`) + titled(token.title);
}

function inlineToken(token: Token, page: Page): string {
  switch (token.type) {
    case 'text':
      return children(token).length ? inline(children(token), page) : escapeHtml(decoded((token as Tokens.Text).text));
    case 'escape':
      return escapeHtml((token as Tokens.Escape).text);
    case 'codespan':
      return `<code>${escapeHtml((token as Tokens.Codespan).text, { code: true })}</code>`;
    case 'strong':
    case 'em':
    case 'del':
      return `<${token.type}>${inline(children(token), page)}</${token.type}>`;
    case 'br':
      return '<br>';
    case 'checkbox':
      return `<input type="checkbox" disabled${(token as Tokens.Checkbox).checked ? ' checked' : ''}> `;
    case 'link':
      return link(token as Tokens.Link, page);
    case 'image': {
      // No image is loaded: what it shows in words, and where it is.
      const { href, text, title } = token as Tokens.Image;
      return `${escapeHtml(decoded(text))} (${escapeHtml(decoded(href))})${titled(title)}`;
    }
    default:
      // HTML, and anything else, as it is written.
      return escapeHtml(token.raw);
  }
}

function inline(tokens: readonly Token[], page: Page): string {
  return tokens.map((token) => inlineToken(token, page)).join('');
}

/** `lang="…"` for a part in the other language than its document. */
function otherLang(markdown: string, page: Page): string {
  const lang = textLang(markdown);
  return lang && lang !== page.lang ? ` lang="${lang}"` : '';
}

function table({ header, rows }: Tokens.Table, page: Page): string {
  const cell = (of: Tokens.TableCell, tag: 'th' | 'td') => `<${tag}>${inline(of.tokens, page)}</${tag}>`;
  const row = (cells: Tokens.TableCell[], tag: 'th' | 'td') => `<tr>${cells.map((of) => cell(of, tag)).join('')}</tr>`;
  return `<table><thead>${row(header, 'th')}</thead><tbody>${rows.map((cells) => row(cells, 'td')).join('')}</tbody></table>\n`;
}

function list({ ordered, start, items }: Tokens.List, page: Page): string {
  const tag = ordered ? 'ol' : 'ul';
  const from = ordered && typeof start === 'number' && start !== 1 ? ` start="${start}"` : '';
  const rows = items.map((item) => `<li${otherLang(item.text, page)}>${blocks(item.tokens, page)}</li>\n`).join('');
  return `<${tag}${from}>\n${rows}</${tag}>\n`;
}

/** A code block, and above it what its opening line says past the language, which the block's name leaves out. */
function code({ text, lang }: Tokens.Code, page: Page): string {
  const info = lang?.trim() ?? '';
  const more = info.length > 30 || /[\s{,]/.test(info) ? `<p><code>${escapeHtml(info, { code: true })}</code></p>\n` : '';
  return more + codeBlockHtml(text, lang, page.lang);
}

function block(token: Token, page: Page): string {
  switch (token.type) {
    case 'space':
      return '';
    case 'heading': {
      const { depth, tokens } = token as Tokens.Heading;
      // Made from the document's, never from the words: a heading takes the name of nothing on the page.
      return `<h${depth} id="${page.id}-h${++page.headings}">${inline(tokens, page)}</h${depth}>\n`;
    }
    case 'paragraph':
      return `<p${otherLang((token as Tokens.Paragraph).text, page)}>${inline(children(token), page)}</p>\n`;
    case 'blockquote':
      return `<blockquote>\n${blocks(children(token), page)}</blockquote>\n`;
    case 'list':
      return list(token as Tokens.List, page);
    case 'table':
      return table(token as Tokens.Table, page);
    case 'code':
      return code(token as Tokens.Code, page);
    case 'hr':
      return '<hr>\n';
    case 'html':
    case 'def':
      // What a page would hide, a link's definition among it, is shown as it is written: a model reads it too.
      return `<p>${escapeHtml(token.raw.trimEnd()).replaceAll('\n', '<br>')}</p>\n`;
    default:
      return inlineToken(token, page);
  }
}

function blocks(tokens: readonly Token[], page: Page): string {
  return tokens.map((token) => block(token, page)).join('');
}

/** The frontmatter rein and ADRs open with: keys and values between two lines of `---`. */
const FRONTMATTER = /^---\n(?=[A-Za-z_][\w-]*:)([\s\S]*?)\n---[ \t]*(?:\n|$)/;
/** A line that opens a hundred lists or quotes, one in another: no document does, and the reader takes long over a large one. */
const TOO_DEEP = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])[ \t])){100}/m;

function rendered(source: Source, id: string, ids: ReadonlyMap<string, string>, lang: ReadLang): ReadDocument {
  const text = source.text.replaceAll('\r\n', '\n');
  const [opening = '', frontmatter] = FRONTMATTER.exec(text) ?? [];
  const markdown = text.slice(opening.length);
  const page: Page = { lang: textLang(markdown) ?? lang, id, folder: dirname(source.file), ids, headings: 0 };
  const document = { id, group: source.group, path: source.path, lang: page.lang };
  const name = basename(source.file);
  // What the reader cannot take, such as very deep nesting, is shown as it is written.
  const asWritten = (): ReadDocument => ({ ...document, title: name, html: `<p>${escapeHtml(textsFor(lang).read.asWritten)}</p>\n<pre>${escapeHtml(source.text, { code: true })}</pre>\n` });
  if (TOO_DEEP.test(markdown)) return asWritten();
  try {
    const tokens: Token[] = Lexer.lex(markdown, { gfm: true });
    const heading = tokens.find((token) => token.type === 'heading');
    const said = heading ? plain(children(heading)).trim() : '';
    // Shown as code: it is data about the document, and a voice says only that it is there.
    const about = frontmatter === undefined ? '' : codeBlockHtml(frontmatter, 'yaml', page.lang);
    return { ...document, title: said === '' ? name : said, html: about + blocks(tokens, page) };
  } catch {
    return asWritten();
  }
}

/** The documents of the page, in the order of `sources`; `lang` is the page's. */
export function renderDocuments(sources: readonly Source[], lang: ReadLang): ReadDocument[] {
  const ids = new Map(sources.map((source, at) => [source.file, `d${at + 1}`]));
  return sources.map((source) => rendered(source, ids.get(source.file)!, ids, lang));
}
