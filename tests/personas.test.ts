import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  builtinPersonaDir,
  findProjectRoot,
  loadPersonas,
  parsePersonaFile,
  projectPersonaDir,
  renderPersona,
  resolveVariant,
} from '../src/personas.js';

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
  it('ships the built-in personas in en and pt-BR', () => {
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    expect([...catalog.keys()]).toEqual([
      'architect', 'backend', 'coordinator', 'debugger', 'developer', 'devops', 'frontend',
      'persona-creator', 'pm', 'refactorer', 'reviewer', 'sdd', 'security', 'tech-writer', 'tester',
    ]);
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

describe('project personas', () => {
  it('finds the project root by .rein, then .git, then the folder itself', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-proj-'));
    const deep = join(root, 'repo', 'src', 'lib');
    mkdirSync(deep, { recursive: true });
    expect(findProjectRoot(deep)).toBe(deep);

    mkdirSync(join(root, 'repo', '.git'));
    expect(findProjectRoot(deep)).toBe(join(root, 'repo'));
    expect(projectPersonaDir(deep)).toBe(join(root, 'repo', '.rein', 'personas'));

    mkdirSync(join(root, 'repo', 'src', '.rein'));
    expect(findProjectRoot(deep)).toBe(join(root, 'repo', 'src'));
  });

  it('does not look above the repository root', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-proj-'));
    mkdirSync(join(root, '.rein'));
    mkdirSync(join(root, 'repo', '.git'), { recursive: true });
    expect(findProjectRoot(join(root, 'repo'))).toBe(join(root, 'repo'));
  });

  it('lets project files override user and built-in ones', () => {
    const builtin = mkdtempSync(join(tmpdir(), 'rein-builtin-'));
    const user = mkdtempSync(join(tmpdir(), 'rein-user-'));
    const project = mkdtempSync(join(tmpdir(), 'rein-project-'));
    write(builtin, 'en', 'architect', 'built-in');
    write(user, 'en', 'architect', 'user');
    write(project, 'en', 'architect', 'project');
    write(project, 'en', 'dba', 'project dba');

    const catalog = loadPersonas(builtin, user, project);
    expect(catalog.get('architect')!.variants.get('en')).toMatchObject({ source: 'project', body: 'project' });
    expect(catalog.get('dba')!.variants.get('en')).toMatchObject({ source: 'project' });
    expect(loadPersonas(builtin, user).get('architect')!.variants.get('en')!.source).toBe('user');
  });
});

describe('renderPersona', () => {
  it('fills the placeholders', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-render-'));
    write(root, 'en', 'architect', 'a');
    write(root, 'pt-BR', 'architect', 'a');
    const catalog = loadPersonas(root, '/nonexistent');
    const text = renderPersona('{{USER_PERSONA_DIR}} | {{PROJECT_PERSONA_DIR}}\n{{PERSONAS}}', {
      userDir: '/u',
      projectDir: '/p/.rein/personas',
      catalog,
    });
    expect(text).toBe('/u | /p/.rein/personas\n- architect: en, pt-BR');
  });
});
