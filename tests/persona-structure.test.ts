import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir } from '../src/personas.js';

// Built-in personas follow docs/persona-methodology.md; this keeps them from drifting.
const HEADINGS: Record<string, string[]> = {
  en: ['## Focus', '## Principles', '## How you work', '## Done means', '## Report'],
  'pt-BR': ['## Foco', '## Princípios', '## Como você trabalha', '## Pronto significa', '## Relatório'],
};
const AUTONOMY: Record<string, string> = { en: '## Autonomy and safety', 'pt-BR': '## Autonomia e segurança' };
// The persona creator does not act on the user's code, so it has no autonomy section.
const NO_AUTONOMY = new Set(['persona-creator']);

const dir = builtinPersonaDir();
const files = Object.keys(HEADINGS).flatMap((lang) =>
  readdirSync(join(dir, lang))
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ lang, name: f.slice(0, -3), text: readFileSync(join(dir, lang, f), 'utf8') })),
);

describe('built-in personas', () => {
  it('exist in both languages', () => {
    const names = (lang: string) => files.filter((f) => f.lang === lang).map((f) => f.name).sort();
    expect(names('pt-BR')).toEqual(names('en'));
  });

  for (const { lang, name, text } of files) {
    describe(`${lang}/${name}`, () => {
      it('has a short description and the method sections', () => {
        const description = /^---\ndescription: (.+)\n---/.exec(text)?.[1];
        expect(description).toBeDefined();
        expect(description!.length).toBeLessThanOrEqual(120);
        expect(description).toMatch(/^[^-]+ - /);
        for (const heading of HEADINGS[lang]!) expect(text).toContain(`\n${heading}\n`);
        if (!NO_AUTONOMY.has(name)) expect(text).toContain(`\n${AUTONOMY[lang]}\n`);
      });

      it('stays within the length budget', () => {
        // Placeholders and fenced examples (the persona creator's file template) are not instructions.
        const prose = text.replace(/```[\s\S]*?```/g, '').replace(/\{\{[A-Z_]+\}\}/g, '');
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
