import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinGuideDir, builtinPersonaDir, guidePath, loadPersonas, parsePersonaFile, renderPersona } from '../src/personas.js';

// ADR 0004, section 4: backend, frontend and refactorer merged into the developer, and sdd into the pm.
// This keeps the valuable part of each from being lost in a later edit.
const LANGS = ['en'];
const read = (lang: string, name: string) => readFileSync(join(builtinPersonaDir(), lang, `${name}.md`), 'utf8');
const section = (text: string, heading: string) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  expect(start, heading).toBeGreaterThan(-1);
  const end = text.indexOf('\n## ', start + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

const DEVELOPER_MODES: Record<string, { heading: Record<string, string>; points: string[] }> = {
  backend: {
    heading: { en: 'When the change is server-side' },
    points: ['RFC 9110', 'RFC 9457', 'OWASP API Security Top 10', 'idempot', 'N+1', 'backoff', 'jitter', 'timeout'],
  },
  frontend: {
    heading: { en: 'When the change is UI' },
    points: ['design tokens', 'WCAG 2.2 AA', 'ARIA', 'Testing Library', 'Core Web Vitals', 'LCP, INP, CLS'],
  },
  refactorer: {
    heading: { en: 'When the task is a refactor' },
    points: ['Feathers', 'Fowler', 'Mikado', 'strangler fig', '`/simplify`', 'pre-simplify.patch'],
  },
};
const MODE_WORDS: Record<string, Record<string, RegExp[]>> = {
  backend: { en: [/expand and contract/] },
  frontend: { en: [/every state/i] },
  refactorer: {
    en: [/Behaviour is fixed/, /characterization tests/],
  },
};

describe('the developer carries the merged personas', () => {
  for (const lang of LANGS) {
    for (const [from, { heading, points }] of Object.entries(DEVELOPER_MODES)) {
      it(`${lang}: ${from} lives on in "${heading[lang]}"`, () => {
        const text = section(read(lang, 'developer'), heading[lang]!);
        for (const point of points) expect(text, point).toContain(point);
        for (const words of MODE_WORDS[from]![lang]!) expect(text).toMatch(words);
        // Mode sections stay short (ADR 0004): 5 to 8 bullets.
        const bullets = text.split('\n').filter((l) => l.startsWith('- ')).length;
        expect(bullets).toBeGreaterThanOrEqual(5);
        expect(bullets).toBeLessThanOrEqual(8);
      });
    }
  }
});

describe('the pm carries the spec writer', () => {
  const heading: Record<string, string> = { en: 'Spec mode (EARS)' };
  const points: Record<string, RegExp[]> = {
    en: [/What, never how/, /One responsibility per spec/, /Backend and frontend apart/, /frontend in words/, /EARS/, /whole board/],
  };
  for (const lang of LANGS) {
    it(`${lang}: the spec mode points at the guide`, () => {
      const text = section(read(lang, 'pm'), heading[lang]!);
      for (const point of points[lang]!) expect(text).toMatch(point);
      expect(text).toContain('{{EARS_GUIDE}}');
    });

    it(`${lang}: the guide holds the patterns, the layout and both templates`, () => {
      const guide = readFileSync(join(builtinGuideDir(), lang, 'ears-specs.md'), 'utf8');
      for (const point of ['`<system>`', 'specs/<NNN>-', '# BE-<NN>', '# FE-<NN>', 'WCAG 2.2 AA']) {
        expect(guide, point).toContain(point);
      }
      expect(guide).toMatch(/If `<unwanted condition>`, then/);
    });

    it(`${lang}: the rendered pm names the guide`, () => {
      const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
      const rendered = renderPersona(parsePersonaFile(read(lang, 'pm')).body, { userDir: '/u', projectDir: '/p', catalog, lang });
      const path = guidePath('ears-specs');
      expect(path).toContain(join('guides', lang, 'ears-specs.md'));
      expect(existsSync(path)).toBe(true);
      expect(rendered).toContain(path);
    });
  }
});

describe('guides', () => {
  it('are English only (ADR 0016)', () => {
    expect(guidePath('ears-specs')).toBe(join(builtinGuideDir(), 'en', 'ears-specs.md'));
    expect(readdirSync(builtinGuideDir())).toEqual(['en']);
  });

  it('ship in the npm package', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { files: string[] };
    expect(pkg.files).toContain('guides');
  });
});
