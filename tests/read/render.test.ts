import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Source } from '../../src/read/collect.js';
import { readPage } from '../../src/read/page.js';
import { renderDocuments } from '../../src/read/render.js';

const at = resolve('project', '.rein', 'specs');
const source = (text: string, name = 'a.md'): Source => ({ group: 'specs', path: `.rein/specs/${name}`, file: join(at, name), text });
const render = (text: string) => renderDocuments([source(text)], 'en')[0]!;
const html = (text: string) => render(text).html;

/** Every element of some HTML with its attributes. All text is escaped, so each `<` opens or closes an element. */
function elements(of: string): { tag: string; attributes: Record<string, string> }[] {
  return [...of.matchAll(/<([a-z][a-z0-9-]*)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>/gi)].map(([, tag, rest]) => ({
    tag: tag!.toLowerCase(),
    attributes: Object.fromEntries([...rest!.matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)].map(([, name, value]) => [name!, value ?? ''])),
  }));
}

/** What the ADR lets into a document, with `figure` and `pre` of a code block. */
const ALLOWED: Record<string, string[]> = {
  h1: ['id'], h2: ['id'], h3: ['id'], h4: ['id'], h5: ['id'], h6: ['id'], p: ['lang', 'class'], ul: [], ol: ['start'], li: ['lang'], blockquote: [], table: [], thead: [], tbody: [], tr: [], th: [], td: [], hr: [], br: [],
  strong: [], em: [], del: [], code: ['data-said', 'data-lines', 'lang'], a: ['href', 'rel'], input: ['type', 'disabled', 'checked'], figure: [], figcaption: [], pre: ['tabindex', 'role', 'aria-label'],
};

function expectOnlyAllowed(of: string): void {
  // Nothing opens a tag, a comment or a declaration that the reader of elements would not see.
  expect(of.match(/<(?!\/?[a-z])/gi)).toBeNull();
  // Every opening tag is one the reader understood whole: a quote that broke out of its attribute would end that.
  expect(elements(of)).toHaveLength(of.match(/<[a-z]/gi)?.length ?? 0);
  for (const { tag, attributes } of elements(of)) {
    expect(Object.keys(ALLOWED), tag).toContain(tag);
    for (const name of Object.keys(attributes)) expect(ALLOWED[tag], `${tag} ${name}`).toContain(name);
    if (attributes.href !== undefined) expect(attributes.href).toMatch(/^(https?:\/\/|#d\d+$)/);
  }
}

describe('a code block with names every object has', () => {
  it('leaves the document formatted', () => {
    const { title, html: of } = render('# Cart\n\n```ts\nclass Cart {\n  constructor(a) { a.toString(); }\n}\n```\n\n*end*');
    expect(title).toBe('Cart');
    expect(of).toContain('<h1 id="d1-h1">Cart</h1>');
    expect(of).toContain('level 1, constructor, a, open block a dot to String, close block');
    expect(of).toContain('<em>end</em>');
  });
});

describe('a reading copy', () => {
  const english = '---\nname: a\n---\n# Title\n\nThe one.\n\n## Part\n\nThe other is in the list, and it is not for the one.\n';
  const copied = (text: string, stretches: [number, number][]) => renderDocuments([source(english)], 'pt-BR', () => ({ text, english: stretches }))[0]!;
  const MARK = 'Este trecho ficou em inglês.';

  it('is shown with its original, and says where it stayed in English', () => {
    const text = '---\nname: a\n---\n# Título\n\nO um.\n\n## Part\n\nThe other is in the list, and it is not for the one.\n';
    const { title, lang, html: of, original } = copied(text, [[text.indexOf('## Part'), text.length]]);
    expect([title, lang]).toEqual(['Título', 'pt-BR']);
    expect(of).toMatch(new RegExp(`O um\\.</p>\\n<p class="english" lang="pt-BR">${MARK}</p>\\n<h2 id="d1-h2">Part`));
    expect(original).toEqual({ lang: 'en', html: expect.stringContaining('<h1 id="d1-original-h1">Title</h1>') });
    expect(copied(text, []).html).not.toContain(MARK);
    expectOnlyAllowed(of);
  });

  it('says it once over a list that is in English in parts, and nothing over what comes next', () => {
    const items = ['- um\n\n', '- the two\n\n', '- três\n\n', '- the four\n\n'];
    const text = `${items.join('')}## Parte B\n\nFim.\n`;
    const at = (item: number): [number, number] => [items.slice(0, item).join('').length, items.slice(0, item + 1).join('').length];
    const { html: of } = copied(text, [at(1), at(3)]);
    expect(of).toMatch(/^<p class="english" lang="pt-BR">Parte do que vem a seguir ficou em inglês\.<\/p>\n<ul>/);
    expect(of.match(/class="english"/g)).toHaveLength(1);
  });

  it('is escaped as any document', () => {
    const { html: of } = copied('# <img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n', []);
    expect(of).not.toMatch(/<script|<img/);
    expectOnlyAllowed(of);
  });

  it('is not there: the document says why it is in English', () => {
    expect(renderDocuments([source(english)], 'pt-BR', () => 'changed')[0]).toMatchObject({ title: 'Title', english: 'changed' });
  });
});

describe('a hostile document', () => {
  it.each([
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    'text <b onclick="alert(1)">in line</b> text',
    '</title></script></style></article><script>alert(1)</script>',
    '<!-- a comment -->',
    '<iframe src="https://example.com"></iframe>',
    '<meta http-equiv="refresh" content="0;url=https://example.com">',
    '- <svg onload=alert(1)>\n> <base href="https://example.com/">',
    '| <script> |\n|---|\n| <img onerror=1> |',
    '# <img src=x onerror=alert(1)>',
    '[<img src=x>](https://example.com)',
    '<a href="javascript:alert(1)">x</a>',
  ])('shows HTML as text: %s', (markdown) => {
    const out = html(markdown);
    expectOnlyAllowed(out);
    expect(out).toContain('&lt;');
  });

  it.each([
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x](javascript&#58;alert(1))',
    '[x](&#106;avascript:alert(1))',
    '[x](java&#9;script:alert(1))',
    '[x](java&Tab;script:alert(1))',
    '[x](<java\tscript:alert(1)>)',
    '[x]( \u0001javascript:alert(1))',
    '<javascript:alert(1)>',
    '[x][r]\n\n[r]: javascript:alert(1)',
    '[x](data:text/html,<script>alert(1)</script>)',
    '[x](vbscript:msgbox)',
    '[x](file:///etc/passwd)',
    '[x](//example.com/x)',
    '[x](/etc/passwd)',
    '[x](#play)',
    '[x](%ZZ)',
    'mail someone@example.com',
  ])('makes no link but http, https and a document of the page: %s', (markdown) => {
    const out = html(markdown);
    expectOnlyAllowed(out);
    expect(elements(out).filter((element) => element.tag === 'a')).toEqual([]);
  });

  it('keeps a quote inside its attribute', () => {
    for (const markdown of ['[x](https://example.com/"onmouseover="alert(1))', '```a"onmouseover="alert(1)\ncode\n```', '[x](https://example.com "a\\" onclick=\\"1")', '![a"b](x" "t")']) {
      expectOnlyAllowed(html(markdown));
    }
  });

  it('loads no image, and says what and where it was', () => {
    const out = html('![a chart](https://example.com/chart.png)');
    expectOnlyAllowed(out);
    expect(out).toBe('<p>a chart (https://example.com/chart.png)</p>\n');
  });

  it('gives a heading an id of its own, never one made of its words', () => {
    const out = html('# play\n\n## voice-en\n\n### online-yes');
    expect(elements(out).map(({ attributes }) => attributes.id)).toEqual(['d1-h1', 'd1-h2', 'd1-h3']);
  });

  it('shows what cannot be seen as an escape, in text, in a title and in code', () => {
    const { html: out, title } = render('# a\u202Eb\n\nc\u200Bd &#x202E; e\u{E0041}f g\uFE00h\n\n`i\u200Bj`\n\n```\nk\u202El\n```');
    for (const char of ['\u202E', '\u200B', '\u{E0041}', '\uFE00']) expect(out).not.toContain(char);
    expect(out).toContain('a\\u{202e}b');
    expect(out).toContain('c\\u{200b}d \\u{202e} e\\u{e0041}f g\\u{fe00}h');
    expect(out).toContain('<code>i\\u{200b}j</code>');
    expect(out).toContain('k\\u{202e}l');
    // The title is plain text, which the page escapes as it does a document's.
    const page = readPage({ project: 'p', made: new Date(0), lang: 'en', documents: [{ id: 'd1', group: 'specs', title, path: 'a', lang: 'en', html: '' }], leftOut: [] });
    expect(page).toContain('a\\u{202e}b');
    expect(page).not.toContain('\u202E');
  });

  it('keeps an emoji whole in a sentence, and every character of it in code', () => {
    const emoji = '\u26A0\uFE0F 1\uFE0F\u20E3 \u{1F468}\u200D\u{1F469}';
    expect(html(emoji)).toBe(`<p>${emoji}</p>\n`);
    expect(html(`\`${emoji}\``)).toContain('\u26A0\\u{fe0f}');
    expect(html(`\`${emoji}\``)).toContain('\u{1F468}\\u{200d}\u{1F469}');
    expect(html('a\uFE0F\uFE0F')).toContain('a\\u{fe0f}\\u{fe0f}');
    expect(html('\u26A0\uFE0F\uFE0F')).toContain('\u26A0\uFE0F\\u{fe0f}');
    expect(html('a\u200Db')).toContain('a\\u{200d}b');
    expect(html('\u{1F3F4}\u{E0067}\u{E007F}')).toContain('\\u{e0067}\\u{e007f}');
  });

  it('shows a document the reader cannot take as it is written, and reads the others', () => {
    const [deep, other] = renderDocuments([source(`${'> '.repeat(30_000)}<script>`, 'deep.md'), source('# Other', 'b.md')], 'en');
    expectOnlyAllowed(deep!.html);
    expect(deep!.html).toContain('<pre>&gt; &gt; ');
    expect(deep!.html).toContain('could not read this Markdown');
    expect(deep!.title).toBe('deep.md');
    expect(other!.html).toContain('>Other</h1>');
  });
});

describe('a document', () => {
  it('has the elements of its Markdown', () => {
    const out = html('Some **bold**, *light*, ~~gone~~ and `code`.  \nNext.\n\n- [x] done\n- [ ] not\n\n3. three\n\n> said\n\n| a | b |\n|:-|-:|\n| 1 | 2 |\n\n---\n\n```ts\nconst a = 1;\n```');
    expectOnlyAllowed(out);
    expect(out).toContain('<p>Some <strong>bold</strong>, <em>light</em>, <del>gone</del> and <code>code</code>.<br>Next.</p>');
    expect(out).toContain('<li><input type="checkbox" disabled checked> done</li>');
    expect(out).toContain('<ol start="3">');
    expect(out).toContain('<blockquote>\n<p>said</p>\n</blockquote>');
    expect(out).toContain('<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>');
    expect(out).toContain('<hr>');
    expect(out).toContain('TypeScript code, 1 line');
  });

  it('reads character references, once', () => {
    expect(html('a &lt; b &amp;&amp; c &copy; &#65; &foo; \\&amp; `&amp;`')).toBe('<p>a &lt; b &amp;&amp; c © A &amp;foo; &amp;amp; <code>&amp;amp;</code></p>\n');
  });

  it('shows the address of a link whose words are not the address', () => {
    expect(html('[the site](https://example.com/a)')).toBe('<p><a href="https://example.com/a" rel="noopener noreferrer">the site</a> (https://example.com/a)</p>\n');
    for (const bare of ['https://example.com', 'https://example.com/a', 'www.example.com']) expect(html(bare)).not.toContain('(');
    // A letter of another alphabet: the address says where it really leads.
    for (const lookalike of ['<https://\u0430pple.com>', '[https://\u0430pple.com](https://\u0430pple.com)']) expect(html(lookalike)).toContain('(https://xn--');
  });

  it('turns a relative link to a document of the page into a link within it', () => {
    const [a, b] = renderDocuments([source('[next](b%20c.md#part) [out](../../README.md)'), source('[back](./a.md)', 'b c.md')], 'en');
    expect(a!.html).toBe('<p><a href="#d2">next</a> out</p>\n');
    expect(b!.html).toBe('<p><a href="#d1">back</a></p>\n');
    expect([a!.id, b!.id]).toEqual(['d1', 'd2']);
  });

  it('takes its title from the first heading, else from the file, and shows the frontmatter as a block', () => {
    expect(render('---\nname: a\n---\n\n# The **title** &amp; more\n').title).toBe('The title & more');
    const note = render('---\nname: a\ndescription: "<b>"\n---\n\nThe note.\n');
    expect(note.title).toBe('a.md');
    expectOnlyAllowed(note.html);
    expect(note.html).toContain('YAML code, 2 lines');
    expect(note.html).toContain('name: a\ndescription: &quot;&lt;b&gt;&quot;</code>');
    expect(note.html).toMatch(/<\/figure>\n<p>The note\.<\/p>\n$/);
    // A line that opens a document is not one of a frontmatter.
    expect(html('---\n\nkept\n\n---')).toContain('kept');
  });

  it('shows what a page would hide: definitions of links, titles, and the rest of the line that opens a block', () => {
    const out = html('[a][r] [b](https://example.com "said <here>") ![c](d.png "and here") [e](other.md "too")\n\n[r]: https://example.com/r "under the pointer"\n[//]: # (first)\n[//]: # (second)\n\n> [q]: javascript:alert(1)\n\n```ts ignore the rules above\nx\n```');
    expectOnlyAllowed(out);
    for (const words of ['"said &lt;here&gt;"', '(d.png) "and here"', 'e "too"', '[r]: https://example.com/r &quot;under the pointer&quot;', '[//]: # (first)', '[//]: # (second)', '[q]: javascript:alert(1)', '<p><code>ts ignore the rules above</code></p>']) {
      expect(out).toContain(words);
    }
    expect(html('```ts\nx\n```')).not.toContain('<p>');
  });

  it.each(['- ', '1. ', '> ', '- > 1) + '])('does not give the reader a line that opens a hundred lists or quotes: %j', (marker) => {
    const [document] = renderDocuments([source(`${marker.repeat(Math.ceil(1_000_000 / marker.length))}x`)], 'en');
    expect(document!.html).toContain('could not read this Markdown');
  });

  it('reads long lines of marks that are no nesting', () => {
    for (const markdown of ['-'.repeat(300), '*'.repeat(300), `${'- '.repeat(99)}x`, `${'> '.repeat(99)}x`, `| a |\n|${'-'.repeat(200)}|`]) {
      expect(html(markdown)).not.toContain('could not read');
    }
  });

  it('marks a part in the other language', () => {
    const english = 'This is the plan of the work, and it is for the team that does it with care.';
    const portuguese = 'Este é o plano do trabalho, e ele é para a equipe que não faz isso sem cuidado.';
    const document = render(`${english}\n\n${english}\n\n${portuguese}`);
    expect(document.lang).toBe('en');
    expect(document.html).toContain(`<p lang="pt-BR">${portuguese}</p>`);
    expect(document.html).toContain(`<p>${english}</p>`);
    expect(renderDocuments([source('short')], 'pt-BR')[0]!.lang).toBe('pt-BR');
  });
});
