import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The README and the documents under docs/en and docs/pt-BR are twins. This keeps them from drifting:
// the same files, the same shape, and links that go somewhere.
// The Portuguese README is docs/pt-BR/README.md, not README.pt-BR.md at the root: npm shows the first
// README* of the package, so a second one in the root could replace the English one on the npm page.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LANGS = ['en', 'pt-BR'] as const;
type Lang = (typeof LANGS)[number];
const READMES: Record<Lang, string> = { en: 'README.md', 'pt-BR': 'docs/pt-BR/README.md' };
// The list of sections at the top of a long document, and its title in each language.
const TOC_TITLES: Record<Lang, string> = { en: '**On this page**', 'pt-BR': '**Nesta página**' };
// The README is what the npm page shows: one or two screens, then the index.
const README_MAX_LINES = 150;

const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const listDocs = (lang: Lang): string[] =>
  readdirSync(join(root, 'docs', lang)).filter((f) => f.endsWith('.md')).sort();
// The documents after the README, which docs/pt-BR holds beside them.
const docNames = (lang: Lang): string[] => listDocs(lang).filter((f) => f !== 'README.md');
/** Where a page of `lang` links to a document: the README sits in the root, the Portuguese one beside them. */
const docLink = (lang: Lang, name: string): string => (lang === 'en' ? `docs/en/${name}` : name);

/** The text without its fenced code blocks, which hold commands and sample output, not prose. */
function prose(text: string): string {
  let fenced = false;
  return text
    .split('\n')
    .filter((line) => {
      if (/^\s*```/.test(line)) {
        fenced = !fenced;
        return false;
      }
      return !fenced;
    })
    .join('\n');
}

const HUB_LINE = /^.* (│ \/hub|· rein team attach \S+)$/;

/**
 * The fenced code blocks, in order. Commands and sample output stay in English, so the two
 * languages must match. Comments after `#` in a shell block are prose and may be translated,
 * and a persona-file example in a markdown block has one translated sentence. A line of the hub is in the
 * language of its page, as on the screen: only that it is there is compared.
 */
function codeBlocks(text: string): string[] {
  const blocks: string[] = [];
  let current: string[] | undefined;
  for (const line of text.split('\n')) {
    if (!/^\s*```/.test(line)) {
      current?.push(line);
    } else if (current === undefined) {
      current = [line.trim()];
    } else {
      const [fence = '', ...body] = current;
      if (fence === '```markdown') blocks.push(fence);
      else blocks.push([fence, ...body.map((l) => (fence === '```sh' ? l.replace(/\s+#\s.*$/, '') : l.replace(HUB_LINE, '<a line of the hub>')))].join('\n'));
      current = undefined;
    }
  }
  return blocks;
}

function headings(text: string): { level: number; title: string }[] {
  return [...prose(text).matchAll(/^(#{1,6}) +(.+?) *$/gm)].map((m) => ({ level: m[1]!.length, title: m[2]! }));
}

/** GitHub's anchor for a heading: lower case, no punctuation, spaces as hyphens. */
function slug(title: string): string {
  return title
    .replace(/[`*]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

function anchors(text: string): Set<string> {
  const seen = new Map<string, number>();
  const found = new Set<string>();
  for (const { title } of headings(text)) {
    const base = slug(title);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    found.add(n === 0 ? base : `${base}-${n}`);
  }
  return found;
}

/** Relative links of the prose, as written: `docs/en/usage.md#cost-tiers`. */
function relativeLinks(text: string): string[] {
  const noCode = prose(text).replace(/`[^`\n]*`/g, '');
  return [...noCode.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!).filter((url) => !/^[a-z][a-z0-9+.-]*:/i.test(url));
}

const pages: { lang: Lang; path: string }[] = [
  ...LANGS.flatMap((lang) => [
    { lang, path: READMES[lang] },
    ...docNames(lang).map((name) => ({ lang, path: `docs/${lang}/${name}` })),
  ]),
  // Links into the usage document from the persona method, which exists only in English.
  { lang: 'en' as Lang, path: 'docs/persona-methodology.md' },
];

describe('docs in two languages', () => {
  it('has the same documents in every language', () => {
    expect(listDocs('en')).not.toContain('README.md');
    expect(listDocs('pt-BR')).toEqual(['README.md', ...docNames('en')].sort());
  });

  it('keeps one README in the package root', () => {
    expect(readdirSync(root).filter((f) => /^readme/i.test(f))).toEqual(['README.md']);
  });

  for (const name of docNames('en')) {
    describe(`docs/${name}`, () => {
      const [en, pt] = LANGS.map((lang) => read(`docs/${lang}/${name}`)) as [string, string];

      it('has the same sequence of heading levels', () => {
        expect(headings(pt).map((h) => h.level)).toEqual(headings(en).map((h) => h.level));
      });

      it('has the same code blocks and the same number of links', () => {
        expect(codeBlocks(pt)).toEqual(codeBlocks(en));
        expect(relativeLinks(pt)).toHaveLength(relativeLinks(en).length);
      });

      it('links to its twin and back to its README', () => {
        expect(relativeLinks(en)).toContain(`../pt-BR/${name}`);
        expect(relativeLinks(en)).toContain('../../README.md');
        expect(relativeLinks(pt)).toContain(`../en/${name}`);
        expect(relativeLinks(pt)).toContain('README.md');
      });
    });
  }

  it('has the same sequence of heading levels in the READMEs', () => {
    expect(headings(read(READMES['pt-BR'])).map((h) => h.level)).toEqual(
      headings(read(READMES.en)).map((h) => h.level),
    );
  });

  it('links the two READMEs to each other', () => {
    expect(relativeLinks(read(READMES.en))).toContain(READMES['pt-BR']);
    expect(relativeLinks(read(READMES['pt-BR']))).toContain('../../README.md');
  });

  for (const lang of LANGS) {
    it(`keeps ${READMES[lang]} to ${README_MAX_LINES} lines`, () => {
      expect(read(READMES[lang]).split('\n').length).toBeLessThanOrEqual(README_MAX_LINES);
    });

    it(`links every ${lang} document from ${READMES[lang]}`, () => {
      const links = relativeLinks(read(READMES[lang])).map((url) => url.split('#')[0]);
      for (const name of docNames(lang)) expect(links).toContain(docLink(lang, name));
    });
  }

  for (const { lang, path } of pages) {
    describe(path, () => {
      const text = read(path);

      it('links to files and sections that exist', () => {
        const broken: string[] = [];
        for (const url of relativeLinks(text)) {
          const [file = '', anchor] = url.split('#');
          const target = file === '' ? join(root, path) : resolve(root, dirname(path), file);
          if (!existsSync(target)) {
            broken.push(`${url}: no such file`);
          } else if (anchor !== undefined && target.endsWith('.md') && !anchors(readFileSync(target, 'utf8')).has(anchor)) {
            broken.push(`${url}: no such section`);
          }
        }
        expect(broken).toEqual([]);
      });

      it.skipIf(!text.includes(TOC_TITLES[lang]))('lists its sections at the top, when it has a list', () => {
        const list = text.split(`${TOC_TITLES[lang]}\n`)[1]!.trimStart().split('\n\n')[0]!;
        const listed = [...list.matchAll(/^- \[.*?\]\(#(.+?)\)$/gm)].map((m) => m[1]);
        const sections = headings(text)
          .filter((h) => h.level === 2)
          .map((h) => slug(h.title));
        expect(listed).toEqual(sections);
      });
    });
  }

  // npm shows the README without the repository around it, so its images are linked by full address.
  it('names images that exist in the README that npm shows', () => {
    // The badges at the top are other sites' pictures.
    const images = [...read(READMES.en).matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1]!).filter((url) => url.includes('docs/images/'));
    const hosted = 'https://raw.githubusercontent.com/jnerytech/rein/main/';
    expect(images.length).toBeGreaterThan(0);
    expect(images.filter((url) => !url.startsWith(hosted) || !existsSync(join(root, url.slice(hosted.length))))).toEqual([]);
  });

  it('gives the same documents a list of sections in every language', () => {
    for (const name of docNames('en')) {
      const [en, pt] = LANGS.map((lang) => read(`docs/${lang}/${name}`)) as [string, string];
      expect([name, pt.includes(TOC_TITLES['pt-BR'])]).toEqual([name, en.includes(TOC_TITLES.en)]);
    }
  });

});
