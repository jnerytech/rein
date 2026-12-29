import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { codeBlockHtml, linesInWords } from '../../src/read/code-block.js';
import { escapeHtml, visible } from '../../src/read/html.js';
import { readPage, type ReadInput } from '../../src/read/page.js';
import { textLang } from '../../src/read/text-lang.js';

const input = (more: Partial<ReadInput> = {}): ReadInput => ({
  project: 'shop',
  made: new Date('2026-12-28T12:00:00Z'),
  lang: 'en',
  documents: [{ id: 'd1', group: 'specs', title: 'Orders', path: '.rein/specs/orders.md', lang: 'en', html: '<h1>Orders</h1><p>One. Two.</p>' }],
  leftOut: [],
  ...more,
});

describe('the page of rein read', () => {
  it('lets nothing out and runs only its own script and style', () => {
    const page = readPage(input());
    const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(page)![1]!;
    const digest = (tag: string) => `'sha256-${createHash('sha256').update(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(page)![1]!).digest('base64')}'`;
    expect(policy).toBe(`default-src 'none'; script-src ${digest('script')}; style-src ${digest('style')}; base-uri 'none'; form-action 'none'`);
    // Before anything of the project's.
    expect(page.indexOf('Content-Security-Policy')).toBeLessThan(page.indexOf('<title>'));
    expect(page.match(/<script|<style/g)).toHaveLength(2);
    expect(page).not.toMatch(/ style=| on\w+="| src=/);
  });

  it('writes the names of the project as text', () => {
    const bad = `"></title><script>alert(1)</script>'`;
    const page = readPage(input({ project: bad, documents: [{ ...input().documents[0]!, title: bad, path: bad }], leftOut: [{ path: bad, why: 'key' }] }));
    expect(page).not.toContain('<script>alert');
    expect(page.match(/<\/title>/g)).toHaveLength(1);
    expect(page.split(escapeHtml(bad))).toHaveLength(5);
  });

  it('says that a copy is one, with its original a link away, and why a document is in English', () => {
    const [doc] = input().documents;
    const page = readPage(input({
      lang: 'pt-BR',
      documents: [{ ...doc!, lang: 'pt-BR', html: '<p>Um.</p>', original: { lang: 'en', html: '<p>One.</p>' } }, { ...doc!, id: 'd2', english: 'new' }, { ...doc!, id: 'd3', english: 'changed' }],
    }));
    const article = (id: string) => new RegExp(`<article id="${id}"[^]*?</article>`).exec(page)![0];
    expect(article('d1')).toMatch(/data-of="d1" lang="pt-BR">[^]*Traduzido por um modelo[^]*<a href="#d1-original">Ver o original<\/a>[^]*<p>Um\.<\/p>/);
    expect(article('d1-original')).toMatch(/data-of="d1" lang="en">[^]*<a href="#d1">Ver a tradução<\/a>[^]*<p>One\.<\/p>/);
    expect(article('d2')).toContain('Em inglês: ainda não traduzido.');
    expect(article('d3')).toContain('Em inglês: mudou depois da tradução.');
    // The list has the document once.
    expect(page.match(/<li><a href="#d1/g)).toHaveLength(1);
  });

  it.each(['en', 'pt-BR'] as const)('lists the documents by kind and names what was left out, in %s', (lang) => {
    const page = readPage(input({ lang, leftOut: [{ path: 'notes/a.md', why: 'key' }] }));
    expect(page).toContain(`<html lang="${lang}">`);
    expect(page).toContain(`<h2>${lang === 'en' ? 'Specs' : 'Especificações'}</h2><ul><li><a href="#d1" lang="en">Orders</a>`);
    expect(page).toContain(`notes/a.md: ${lang === 'en' ? 'has what looks like a key' : 'tem algo que parece uma chave'}`);
  });
});

describe('text on the page', () => {
  it('shows what would not be seen, and keeps an emoji whole outside code', () => {
    expect(visible('a\u202Eb\u200Bc\u0007\td\r\n')).toBe('a\\u{202e}b\\u{200b}c\\u{7}\td\n');
    expect(visible('✔\uFE0F 👩\u200D💻')).toBe('✔\uFE0F 👩\u200D💻');
    expect(visible('✔\uFE0F', { code: true })).toBe('✔\\u{fe0f}');
    expect(visible('a\uFE0F ✔\uFE0F\uFE0F a\u200Db')).toBe('a\\u{fe0f} ✔\uFE0F\\u{fe0f} a\\u{200d}b');
  });
});

describe('the language of a text', () => {
  it('is told by common words, not by code, and left open when there is too little', () => {
    expect(textLang('The order is sent when the payment is done, and it is not sent before that.')).toBe('en');
    expect(textLang('O pedido é enviado quando o pagamento termina, e não é enviado antes de uma confirmação.')).toBe('pt-BR');
    expect(textLang('O pedido vai para a fila e não volta. `the of and to is in that it for on with`')).toBeUndefined();
    expect(textLang('npm run build')).toBeUndefined();
  });
});

describe('a code block', () => {
  const code = `export function orderTotal(items: CartItem[]) {
  let total = 0;

  if (coupon === 'BREAD10' && total >= 50) total *= 0.9; // half
  return total;
}`;

  it('is said line by line, with names in words and the depth when it changes', () => {
    expect(linesInWords(code, 'en')).toEqual([
      'export function order Total, items colon Cart Item list, open block',
      'level 1, let total gets 0',
      '',
      'if, coupon equals string BREAD 10 and total greater than or equal to 50, total times equals 0.9, comment: half',
      'return total',
      'level 0, close block',
    ]);
    expect(linesInWords('  x += 0.5;', 'pt-BR')).toEqual(['nível 1, x soma 0,5']);
  });

  it.each([['constructor', 'constructor'], ['toString', 'to String'], ['valueOf', 'value Of'], ['hasOwnProperty', 'has Own Property'], ['__proto__', 'proto']])('says %s as a name like any other', (name, said) => {
    expect(linesInWords(`${name}\n${name}(a)`, 'en')).toEqual([said, `${said}, a`]);
  });

  it('keeps the code as written, announced, and in words only where there are rules', () => {
    const html = codeBlockHtml('if (a < b) {}\n', 'ts title="x"', 'pt-BR');
    expect(html).toContain('<figcaption>Código TypeScript, 1 linha</figcaption>');
    expect(html).toContain('>if (a &lt; b) {}</code>');
    expect(html).toContain('data-lines="[&quot;if, a menor que b, abre bloco fecha bloco&quot;]"');
    expect(codeBlockHtml('a: 1\nb: 2', 'yaml', 'en')).toContain('<pre tabindex="0" role="group" aria-label="YAML code, 2 lines"><code data-said="YAML code, 2 lines.">');
    expect(codeBlockHtml('x', undefined, 'en')).toContain('aria-label="Code, 1 line"');
    expect(codeBlockHtml('x', '"><img src=x onerror=y>', 'en')).not.toContain('<img');
    expect(codeBlockHtml('</code></pre><script>', 'js', 'en')).not.toContain('<script>');
  });

  it.each([`/*x${' '.repeat(40_000)}y`, `'a${' '.repeat(40_000)}b'`, `'${String.raw`\'`.repeat(40_000)}`])('is only announced when a line is too long to listen to, and takes no time (%#)', (line) => {
    const from = performance.now();
    expect(codeBlockHtml(line, 'ts', 'en')).not.toContain('data-lines');
    expect(performance.now() - from).toBeLessThan(1000);
  });
});
