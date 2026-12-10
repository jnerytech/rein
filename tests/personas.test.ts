import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  builtinPersonaDir,
  findProjectRoot,
  loadPersonas,
  matchLang,
  parsePersonaFile,
  personaList,
  personaTuning,
  pickTuning,
  projectPersonaDir,
  readBlock,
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
      invalid: [],
    });
  });

  it('treats a file without frontmatter as all body', () => {
    expect(parsePersonaFile('Just a prompt')).toEqual({ description: '', body: 'Just a prompt', invalid: [] });
  });

  it('reads model and effort, with or without quotes, and `default`', () => {
    expect(parsePersonaFile('---\ndescription: d\nmodel: opus\neffort: medium\n---\nBody')).toEqual({
      description: 'd',
      body: 'Body',
      model: 'opus',
      effort: 'medium',
      invalid: [],
    });
    expect(parsePersonaFile(`---\nmodel: "claude-opus-5-5"\neffort: 'xhigh'\n---\nBody`)).toMatchObject({
      model: 'claude-opus-5-5',
      effort: 'xhigh',
    });
    expect(parsePersonaFile('---\nmodel: sonnet[1m]\n---\nBody').model).toBe('sonnet[1m]');
    expect(parsePersonaFile('---\nmodel: default\neffort: default\n---\nBody')).toMatchObject({
      model: 'default',
      effort: 'default',
    });
  });

  it('leaves out invalid values and says why', () => {
    const parsed = parsePersonaFile('---\nmodel: opus 4\neffort: turbo\n---\nBody');
    expect(parsed.model).toBeUndefined();
    expect(parsed.effort).toBeUndefined();
    expect(parsed.invalid).toEqual(['invalid model "opus 4"', 'invalid effort "turbo" (expected low, medium, high, xhigh, max)']);
  });
});

describe('persona tuning', () => {
  it('records frontmatter problems with the file path', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-tune-'));
    write(root, 'en', 'x', '---\nmodel: opus\neffort: turbo\n---\nbody');
    const persona = loadPersonas(root, '/nonexistent').get('x')!;
    const path = join(root, 'en', 'x.md');
    expect(persona.variants.get('en')!.warnings).toEqual([
      `${path}: invalid effort "turbo" (expected low, medium, high, xhigh, max); ignoring it`,
    ]);
    expect(personaTuning(persona, 'en')).toEqual({ model: 'opus', warnings: persona.variants.get('en')!.warnings });
  });

  it('falls back to the English variant per field, and `default` stops it', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-tune-'));
    write(root, 'en', 'x', '---\nmodel: opus\neffort: medium\n---\nbody');
    write(root, 'pt-BR', 'x', '---\neffort: high\n---\ncorpo');
    write(root, 'en', 'y', '---\nmodel: opus\neffort: medium\n---\nbody');
    write(root, 'pt-BR', 'y', '---\nmodel: default\n---\ncorpo');
    write(root, 'en', 'z', 'no frontmatter');
    const catalog = loadPersonas(root, '/nonexistent');
    expect(personaTuning(catalog.get('x')!, 'pt-BR')).toEqual({ model: 'opus', effort: 'high', warnings: [] });
    expect(personaTuning(catalog.get('x')!, 'fr')).toEqual({ model: 'opus', effort: 'medium', warnings: [] });
    expect(personaTuning(catalog.get('y')!, 'pt-BR')).toEqual({ effort: 'medium', warnings: [] });
    expect(personaTuning(catalog.get('z')!, 'en')).toEqual({ warnings: [] });
  });

  it('takes only the winning variant of each language: a user file without a model drops the built-in one', () => {
    const builtin = mkdtempSync(join(tmpdir(), 'rein-builtin-'));
    const user = mkdtempSync(join(tmpdir(), 'rein-user-'));
    write(builtin, 'en', 'architect', '---\nmodel: opus\neffort: medium\n---\nbuilt-in');
    write(builtin, 'pt-BR', 'architect', '---\nmodel: opus\neffort: medium\n---\nembutido');
    write(user, 'en', 'architect', 'my architect');
    const architect = loadPersonas(builtin, user).get('architect')!;
    expect(personaTuning(architect, 'en')).toEqual({ warnings: [] });
    expect(personaTuning(architect, 'pt-BR')).toEqual({ model: 'opus', effort: 'medium', warnings: [] });
  });

  it('picks the first candidate that sets each field', () => {
    expect(pickTuning({ model: 'sonnet' }, { model: 'opus', effort: 'low' }, { effort: 'high' })).toEqual({
      model: 'sonnet',
      effort: 'low',
    });
    expect(pickTuning(undefined, {}, { model: 'opus', effort: 'medium' })).toEqual({ model: 'opus', effort: 'medium' });
    // `default` sets the field to nothing: later candidates are not consulted.
    expect(pickTuning({ model: 'default' }, { model: 'opus', effort: 'high' })).toEqual({ effort: 'high' });
    expect(pickTuning()).toEqual({});
  });
});

describe('loadPersonas', () => {
  it('ships the built-in personas in en and pt-BR', () => {
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    expect([...catalog.keys()]).toEqual([
      'architect', 'backend', 'coordinator', 'debugger', 'developer', 'devops', 'frontend',
      'persona-creator', 'pm', 'refactorer', 'researcher', 'reviewer', 'sdd', 'security', 'tech-writer', 'tester',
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

  it('takes the same primary language, case ignored, without falling back', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-res-'));
    write(root, 'en', 'dev', 'english');
    write(root, 'pt-PT', 'dev', 'europeu');
    write(root, 'pt-BR', 'dev', 'brasileiro');
    const persona = loadPersonas(root, '/nonexistent').get('dev')!;
    expect(resolveVariant(persona, 'pt-PT')).toMatchObject({ fellBack: false, variant: { lang: 'pt-PT' } });
    // Not exact: the first in name order with the same primary subtag.
    for (const lang of ['pt', 'pt_br', 'PT-AO', 'pt-BR']) {
      expect(resolveVariant(persona, lang)).toMatchObject({ fellBack: false, variant: { lang: 'pt-BR' } });
    }
    expect(resolveVariant(persona, 'fr')).toMatchObject({ fellBack: true, variant: { lang: 'en' } });
    expect(resolveVariant(persona, 'en-US')).toMatchObject({ fellBack: false, variant: { lang: 'en' } });
  });
});

describe('matchLang', () => {
  it('takes the exact tag, then the first with the same primary subtag, else none', () => {
    const langs = ['pt-PT', 'en', 'pt-BR'];
    expect(matchLang('pt-PT', langs)).toBe('pt-PT');
    expect(matchLang('pt', langs)).toBe('pt-BR');
    expect(matchLang('PT_pt', langs)).toBe('pt-BR');
    expect(matchLang('fr', langs)).toBeUndefined();
    expect(matchLang('pt', [])).toBeUndefined();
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

  it('fills {{CLAUDE_CODE}} with the shared block in the session language, else English, else nothing', () => {
    const blocks = mkdtempSync(join(tmpdir(), 'rein-blocks-'));
    write(blocks, 'en', 'claude-code', '\nUse subagents wisely. Cost: $& and $1 stay as written.\n');
    write(blocks, 'pt-BR', 'claude-code', 'Use subagents com critério.');
    const catalog = loadPersonas(blocks, '/nonexistent');
    const render = (lang?: string, blockDir = blocks) =>
      renderPersona('Body.\n\n{{CLAUDE_CODE}}\n{{UNKNOWN}}', { userDir: '/u', projectDir: '/p', catalog, lang, blockDir });
    expect(render()).toBe('Body.\n\nUse subagents wisely. Cost: $& and $1 stay as written.\n{{UNKNOWN}}');
    expect(render('pt-BR')).toBe('Body.\n\nUse subagents com critério.\n{{UNKNOWN}}');
    expect(render('fr')).toContain('Use subagents wisely.');
    // No block (e.g. a user persona with the placeholder on an older install): it renders empty.
    expect(render('en', mkdtempSync(join(tmpdir(), 'rein-blocks-')))).toBe('Body.\n\n\n{{UNKNOWN}}');
    expect(readBlock('nope', 'en', blocks)).toBe('');
  });

  it('takes the block in the language of the persona text, before the other placeholders', () => {
    const blocks = mkdtempSync(join(tmpdir(), 'rein-blocks-'));
    write(blocks, 'en', 'claude-code', 'English block.');
    write(blocks, 'pt-BR', 'claude-code', 'Bloco em português.');
    const catalog = loadPersonas(blocks, '/nonexistent');
    const context = { userDir: '/u', projectDir: '/p', catalog, blockDir: blocks };
    // A pt-BR session on an English-only persona: the English block, matching the text around it.
    expect(renderPersona('{{CLAUDE_CODE}}', { ...context, lang: 'pt-BR', textLang: 'en' })).toBe('English block.');
    // Text that another placeholder inserts may quote the marker; it is not expanded.
    expect(renderPersona('{{CLAUDE_CODE}}\n{{TEAM}}', { ...context, team: 'Use {{CLAUDE_CODE}} in a persona.' })).toBe(
      'English block.\nUse {{CLAUDE_CODE}} in a persona.',
    );
  });

  it('shows the model and effort each persona runs with in the session language', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-render-'));
    write(root, 'en', 'architect', '---\ndescription: Designs\nmodel: opus\neffort: medium\n---\na');
    write(root, 'pt-BR', 'architect', '---\ndescription: Desenha\neffort: high\n---\na');
    write(root, 'en', 'tester', '---\neffort: high\n---\nt');
    write(root, 'en', 'plain', 'p');
    const catalog = loadPersonas(root, '/nonexistent');
    const render = (lang?: string) => renderPersona('{{PERSONAS}}', { userDir: '/u', projectDir: '/p', catalog, lang });
    expect(render()).toBe(
      '- architect: en, pt-BR (opus, medium) — Designs\n- plain: en\n- tester: en (default model, high)',
    );
    expect(render('pt-BR')).toContain('- architect: en, pt-BR (opus, high) — Designs');
  });
});

describe('personaList', () => {
  it('shows model·effort, `-` for a missing field and ⚠ for an ignored value', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-list-'));
    write(root, 'en', 'architect', '---\ndescription: Designs\nmodel: opus\neffort: medium\n---\na');
    write(root, 'pt-BR', 'architect', '---\ndescription: Desenha\nmodel: opus\neffort: medium\n---\na');
    write(root, 'en', 'broken', '---\ndescription: Broken\nmodel: sonnet\neffort: turbo\n---\nb');
    write(root, 'en', 'plain', '---\ndescription: Plain\n---\np');
    expect(personaList(loadPersonas(root, '/nonexistent'), 'en')).toEqual([
      '  --architect  [en, pt-BR]  opus·medium  Designs',
      '  --broken     [en]         sonnet·- ⚠   Broken',
      '  --plain      [en]         -            Plain',
    ]);
  });

  it('leaves the column out when no persona declares a model or effort', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-list-'));
    write(root, 'en', 'plain', '---\ndescription: Plain\n---\np');
    expect(personaList(loadPersonas(root, '/nonexistent'), 'en')).toEqual(['  --plain  [en]  Plain']);
  });
});
