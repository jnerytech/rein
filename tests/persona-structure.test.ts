import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isEffort } from '../src/options.js';
import { builtinBlockDir, builtinPersonaDir, loadPersonas, parsePersonaFile, readBlock, renderPersona } from '../src/personas.js';

// Built-in personas follow docs/persona-methodology.md; this keeps them from drifting.
const HEADINGS: Record<string, string[]> = {
  en: ['## Focus', '## Principles', '## How you work', '## Done means', '## Report'],
  'pt-BR': ['## Foco', '## Princípios', '## Como você trabalha', '## Pronto significa', '## Relatório'],
};
const AUTONOMY: Record<string, string> = { en: '## Autonomy and safety', 'pt-BR': '## Autonomia e segurança' };
// The persona creator does not act on the user's code, so it has no autonomy section.
const NO_AUTONOMY = new Set(['persona-creator']);
// Model and effort each built-in runs with by default: judgment-heavy roles on opus, builders on sonnet.
const TUNING = { opus: { model: 'opus', effort: 'medium' }, sonnet: { model: 'sonnet', effort: 'high' } };
const BUILTIN_TUNING: Record<string, { model: string; effort: string }> = {
  lead: TUNING.opus,
  architect: TUNING.opus,
  security: TUNING.opus,
  reviewer: TUNING.opus,
  debugger: TUNING.opus,
  pm: TUNING.opus,
  researcher: TUNING.opus,
  'persona-creator': TUNING.opus,
  developer: TUNING.sonnet,
  tester: TUNING.sonnet,
  devops: TUNING.sonnet,
  'tech-writer': TUNING.sonnet,
};

const dir = builtinPersonaDir();
const files = Object.keys(HEADINGS).flatMap((lang) =>
  readdirSync(join(dir, lang))
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ lang, name: f.slice(0, -3), text: readFileSync(join(dir, lang, f), 'utf8') })),
);

// Shared blocks a persona pulls in with a placeholder, e.g. `{{CLAUDE_CODE}}` → blocks/<lang>/claude-code.md.
const BLOCKS: Record<string, string> = { '{{CLAUDE_CODE}}': 'claude-code' };

describe('shared blocks', () => {
  for (const [placeholder, block] of Object.entries(BLOCKS)) {
    for (const lang of Object.keys(HEADINGS)) {
      it(`${placeholder} has text in ${lang}`, () => {
        const text = readFileSync(join(builtinBlockDir(), lang, `${block}.md`), 'utf8');
        expect(text.trim().length).toBeGreaterThan(100);
        // Plain markdown, inserted as is: no frontmatter, no placeholders.
        expect(text).not.toMatch(/^---/);
        expect(text).not.toMatch(/\{\{[A-Z_]+\}\}/);
      });
    }
  }

  it('leave no placeholder unfilled when a built-in is rendered, and put each block in', () => {
    const catalog = loadPersonas(dir, '/nonexistent');
    for (const { lang, name, text } of files) {
      const rendered = renderPersona(parsePersonaFile(text).body, {
        userDir: '/u',
        projectDir: '/p',
        catalog,
        team: 'T',
        manual: 'M',
        lang,
      });
      expect(rendered, `${lang}/${name}`).not.toMatch(/\{\{[A-Z_]+\}\}/);
      for (const [placeholder, block] of Object.entries(BLOCKS)) {
        if (text.includes(placeholder)) expect(rendered, `${lang}/${name}`).toContain(readBlock(block, lang));
      }
    }
  });
});

describe('built-in personas', () => {
  it('exist in both languages, under the same declared names', () => {
    const names = (lang: string) => files.filter((f) => f.lang === lang).map((f) => parsePersonaFile(f.text).name).sort();
    expect(names('pt-BR')).toEqual(names('en'));
    expect(names('en')).toEqual(Object.keys(BUILTIN_TUNING).sort());
  });

  for (const { lang, name, text } of files) {
    describe(`${lang}/${name}`, () => {
      it('has a short description and the method sections', () => {
        const description = /^---\nname: .+\ndescription: (.+)\nmodel: .+\neffort: .+\n---\n/.exec(text)?.[1];
        expect(description).toBeDefined();
        expect(description!.length).toBeLessThanOrEqual(120);
        expect(description).toMatch(/^[^-]+ - /);
        for (const heading of HEADINGS[lang]!) expect(text).toContain(`\n${heading}\n`);
        if (!NO_AUTONOMY.has(name)) expect(text).toContain(`\n${AUTONOMY[lang]}\n`);
      });

      it('declares its file name as `name:`', () => {
        expect(parsePersonaFile(text).name).toBe(name);
      });

      it('declares its default model and effort, the same in every language', () => {
        const { model, effort, invalid } = parsePersonaFile(text);
        expect(invalid).toEqual([]);
        expect(isEffort(effort ?? '')).toBe(true);
        expect({ model, effort }).toEqual(BUILTIN_TUNING[name]);
      });

      it('stays within the length budget', () => {
        // Only the body is the prompt. Placeholders and fenced examples (the persona creator's file
        // template) are not instructions.
        const prose = parsePersonaFile(text).body.replace(/```[\s\S]*?```/g, '').replace(/\{\{[A-Z_]+\}\}/g, '');
        const words = prose.split(/\s+/).filter(Boolean).length;
        expect(words).toBeGreaterThanOrEqual(400);
        expect(words).toBeLessThanOrEqual(1000);
      });

      if (lang === 'pt-BR') {
        it('answers in Brazilian Portuguese', () => {
          expect(text).toMatch(/Responda sempre em português do Brasil[.,]/);
        });
      }
    });
  }
});
