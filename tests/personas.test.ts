import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas, parsePersonaFile, resolveVariant } from '../src/personas.js';

function write(root: string, lang: string, name: string, text: string): void {
  mkdirSync(join(root, lang), { recursive: true });
  writeFileSync(join(root, lang, `${name}.md`), text);
}

describe('parsePersonaFile', () => {
  it('reads the description and body', () => {
    expect(parsePersonaFile('---\ndescription: "Hi there"\n---\n\nBody text\n')).toEqual({
      description: 'Hi there',
      body: 'Body text',
    });
  });

  it('treats a file without frontmatter as all body', () => {
    expect(parsePersonaFile('Just a prompt')).toEqual({ description: '', body: 'Just a prompt' });
  });
});

describe('loadPersonas', () => {
  it('ships the four built-in personas in en and pt-BR', () => {
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    expect([...catalog.keys()]).toEqual(['architect', 'debugger', 'pm', 'reviewer']);
    for (const persona of catalog.values()) {
      expect([...persona.variants.keys()].sort()).toEqual(['en', 'pt-BR']);
      for (const variant of persona.variants.values()) {
        expect(variant.description).not.toBe('');
        expect(variant.body.length).toBeGreaterThan(100);
      }
    }
  });

  it('lets user files override and add personas', () => {
    const builtin = mkdtempSync(join(tmpdir(), 'rein-builtin-'));
    const user = mkdtempSync(join(tmpdir(), 'rein-user-'));
    write(builtin, 'en', 'architect', 'built-in architect');
    write(builtin, 'pt-BR', 'architect', 'arquiteto embutido');
    write(user, 'en', 'architect', 'my architect');
    write(user, 'en', 'scratch', 'scratch persona');
    write(user, 'en', 'Bad Name', 'ignored');

    const catalog = loadPersonas(builtin, user);
    expect([...catalog.keys()]).toEqual(['architect', 'scratch']);
    const architect = catalog.get('architect')!;
    expect(architect.variants.get('en')).toMatchObject({ source: 'user', body: 'my architect' });
    expect(architect.variants.get('pt-BR')).toMatchObject({ source: 'built-in', body: 'arquiteto embutido' });
  });
});

describe('resolveVariant', () => {
  it('falls back to English when the language is missing', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-res-'));
    write(root, 'en', 'solo', 'english only');
    const persona = loadPersonas(root, '/nonexistent').get('solo')!;
    expect(resolveVariant(persona, 'en')).toMatchObject({ fellBack: false });
    expect(resolveVariant(persona, 'pt-BR')).toMatchObject({ fellBack: true, variant: { lang: 'en' } });
  });
});
