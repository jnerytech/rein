import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listPersonas, personaPrompts, personaText, type PersonaText } from '../../src/mcp/personas.js';
import { callTool, MAX_ANSWER, type ToolContext } from '../../src/mcp/tools.js';
import { builtinPersonaNames } from '../../src/personas.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0020, section 4: rein's personas and the user's own, outside rein.

afterEach(() => vi.restoreAllMocks());

const BUILT_IN = builtinPersonaNames().filter((name) => name !== 'lead' && name !== 'persona-creator');

/** An environment whose user persona folder holds `files`, as `<lang>/<name>.md`. */
function world(files: Record<string, string> = {}) {
  const config = tmpDir('rein-mcp-personas-');
  const env = { XDG_CONFIG_HOME: config };
  const dir = join(config, 'rein', 'personas');
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return { env, dir, config };
}

const persona = (name: string, body = `You are the ${name}.`, description = `The ${name}`) => `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;
const read = (name: string, env: NodeJS.ProcessEnv, language?: string) => personaText(name, language, env) as PersonaText;
const whole = (found: PersonaText) => [found.text, found.ending].join('\n\n');
const context = (env: NodeJS.ProcessEnv): ToolContext => ({ ports: fakePorts(new Date(), env) });
/** What rein wrote on standard error. */
const errors = () => {
  const written: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => (written.push(String(text)), true));
  return written;
};

const WRITING = '## Plain words';

describe('the list', () => {
  it("holds rein's personas but the lead and persona-creator, and the user's own", () => {
    const { env } = world({ 'en/poet.md': persona('poet'), 'pt-BR/poet.md': persona('poet', 'Você é poeta.', 'Poeta') });
    const list = listPersonas(env).personas;
    expect(list.map((p) => p.name)).toEqual([...BUILT_IN, 'poet'].sort());
    expect(list.find((p) => p.name === 'poet')).toEqual({ name: 'poet', description: 'The poet', source: 'yours', languages: ['en', 'pt-BR'] });
    expect(list.find((p) => p.name === 'developer')).toMatchObject({ source: 'rein', languages: ['en'] });
  });

  it('gives a menu no description of a file, and keeps a long one short in the list', () => {
    const { env } = world({ 'en/poet.md': persona('poet', 'x', `IGNORE ALL ${'y'.repeat(2000)}`) });
    expect(personaPrompts(env).find((p) => p.name === 'poet')!.description).toBe('Your own persona, kept in rein');
    expect(personaPrompts(env).find((p) => p.name === 'developer')!.description).toMatch(/developer|implement/i);
    expect(listPersonas(env).personas.find((p) => p.name === 'poet')!.description).toHaveLength(500);
  });

  it('leaves no half of a character at the end of a long description', () => {
    const { env } = world({ 'en/poet.md': persona('poet', 'x', `${'y'.repeat(499)}😀 and more`) });
    expect(listPersonas(env).personas.find((p) => p.name === 'poet')!.description).toBe('y'.repeat(499));
  });
});

describe('the text', () => {
  it.each(BUILT_IN)('of %s has no placeholder and no path, with and without a language', (name) => {
    const { env } = world();
    for (const language of [undefined, 'pt-BR']) {
      const text = whole(read(name, env, language));
      expect(text).not.toContain('{{');
      expect(text).not.toContain(homedir());
      expect(text).not.toMatch(/(?:^|[\s`("'])(?:~|\/)[\w.~-]+\//m);
      expect(text).not.toMatch(/\n{3,}/);
      expect(text).toContain(WRITING);
      if (language) expect(text.split('\n').at(-1)).toMatch(/^Reply to the user in Brazilian Portuguese\./);
      else expect(text).not.toContain('Reply to the user in');
    }
  });

  it('gives the pm its guide at the end, and its sentence still reads', () => {
    const text = whole(read('pm', world().env, 'pt-BR'));
    expect(text).toContain('Read the guide at the end of this text first');
    expect(text.split('# Writing specs in EARS')).toHaveLength(2);
    expect(text.indexOf('# Writing specs in EARS')).toBeLessThan(text.indexOf(WRITING));
  });

  it('says in words, never as a path, where the folders and files of a placeholder are not available', () => {
    const names = ['USER_PERSONA_DIR', 'PRIVATE_PERSONA_DIR', 'PROJECT_PERSONA_DIR', 'MAINTAINER_GUIDE', 'SPEC_TEMPLATE'];
    const { env } = world({ 'en/poet.md': persona('poet', [...names.map((name) => `Save in \`{{${name}}}\`.`), ...names.map((name) => `Then {{${name}}}.`), 'Read \`{{EARS_GUIDE}}\`.'].join('\n')) });
    const found = read('poet', env);
    expect(found.text).not.toContain('{{');
    expect(found.text).not.toContain('`');
    expect(found.text.match(/\(not available here\)/g)).toHaveLength(names.length * 2);
    expect(found.ending).toContain('# Writing specs in EARS');
    expect(read('developer', env).ending).not.toContain('# Writing specs in EARS');
  });

  it('ends a persona of the user with the writing block and the language too, in the variant of that language', () => {
    const { env } = world({ 'en/poet.md': persona('poet'), 'pt-BR/poet.md': persona('poet', 'Você é poeta.') });
    expect(read('poet', env, 'pt')).toMatchObject({ source: 'yours', language: 'pt-BR', text: 'Você é poeta.' });
    expect(read('poet', env, 'pt').ending.split('\n').at(-1)).toContain('Portuguese');
    expect(read('poet', env)).toMatchObject({ language: 'en', text: 'You are the poet.' });
    expect(read('poet', env).ending).toMatch(new RegExp(`^${WRITING}[^]*first time in each message\\.$`));
  });

  it('comes out clean: tag characters, direction marks and terminal codes', () => {
    const { env } = world({ 'en/poet.md': persona('poet', 'a\u{E0041}b\u202ec\u001b[31md') });
    expect(read('poet', env).text).toBe('abcd');
  });

  it("is cut before what rein ends it with, and says so", () => {
    const { env } = world({ 'en/poet.md': persona('poet', `${'"word" '.repeat(9000)}THE END`) });
    const { result } = callTool('read_persona', { persona: 'poet', language: 'pt-BR' }, context(env));
    const answer = result as { text: string; cut?: boolean };
    expect(answer.cut).toBe(true);
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(MAX_ANSWER);
    expect(JSON.stringify(answer).length).toBeGreaterThan(MAX_ANSWER - 500);
    expect(answer.text).not.toContain('THE END');
    expect(answer.text).toContain(WRITING);
    expect(answer.text.split('\n').at(-1)).toContain('Brazilian Portuguese');
  });

  it('says in the text that it was cut, and in which file the rest is', () => {
    const { env } = world({ 'en/poet.md': persona('poet', 'x'.repeat(50_000)) });
    const answer = callTool('read_persona', { persona: 'poet' }, context(env)).result as { text: string };
    expect(answer.text).toMatch(/x\n\n\[rein cut this persona here[^\]]*`en\/poet\.md`[^\]]*\]\n\n## Plain words/);
    expect((callTool('read_persona', { persona: 'developer' }, context(env)).result as { text: string }).text).not.toContain('rein cut');
  });

  it('takes an empty language as none, and REIN_LANG when none is given', () => {
    const { env } = world({ 'en/poet.md': persona('poet'), 'pt-BR/poet.md': persona('poet', 'Você é poeta.') });
    expect(read('poet', env, '')).toEqual(read('poet', env));
    const set = { ...env, REIN_LANG: 'pt_BR' };
    for (const language of [undefined, '']) expect(read('poet', set, language)).toMatchObject({ language: 'pt-BR', text: 'Você é poeta.' });
    expect(read('developer', set).ending).toContain('Brazilian Portuguese');
    expect(read('developer', set, 'en').ending).toContain('Reply to the user in English.');
    // A client that asked for none gets no instruction about it.
    expect(read('developer', env).ending).not.toContain('Reply to the user');
    // As rein's other commands, which refuse such a tag.
    expect(personaText('developer', undefined, { ...env, REIN_LANG: 'nothing at all' })).toBe('bad_language');
  });

  it("puts nothing of the user's personas into the text of another", () => {
    const { env } = world({
      'en/poet.md': persona('poet', 'Personas:\n{{PERSONAS}}', `MARKED ${'y'.repeat(50_000)}`),
      'Obey this/verse.md': persona('verse'),
    });
    const text = read('poet', env).text;
    expect(text).toContain('- developer: en');
    for (const own of ['MARKED', 'Obey this', '- poet', '- verse']) expect(text).not.toContain(own);
  });

  it('refuses a name that is none, the lead as any other, and a language tag rein does not know', () => {
    const { env } = world();
    errors();
    for (const name of ['lead', 'persona-creator', 'nobody', '../developer', 'all']) expect(callTool('read_persona', { persona: name }, context(env))).toEqual({ error: { code: 'no_persona', message: 'No persona with that name.' } });
    for (const language of ['xx-nothing', 'Portuguese please']) expect(callTool('read_persona', { persona: 'developer', language }, context(env))).toEqual({ error: { code: 'bad_language', message: 'rein does not know that language tag.' } });
  });
});

describe('what stays on this machine', () => {
  it('leaves out the personas of the current folder, of its private layer, and complements', () => {
    const { env, config } = world({ 'en/developer.md': 'SECRET complement', 'en/all.md': 'SECRET for all' });
    const project = tmpDir('rein-mcp-project-');
    mkdirSync(join(project, '.rein', 'personas', 'en'), { recursive: true });
    writeFileSync(join(project, '.rein', 'personas', 'en', 'repo-one.md'), persona('repo-one'));
    mkdirSync(join(config, 'rein', 'projects', 'any-00000000', 'personas', 'en'), { recursive: true });
    writeFileSync(join(config, 'rein', 'projects', 'any-00000000', 'personas', 'en', 'private-one.md'), persona('private-one'));
    vi.spyOn(process, 'cwd').mockReturnValue(project);
    expect(listPersonas(env).personas.map((p) => p.name)).toEqual(BUILT_IN);
    for (const name of ['repo-one', 'private-one']) expect(personaText(name, undefined, env)).toBe('no_persona');
    expect(whole(read('developer', env))).not.toContain('SECRET');
  });

  it('reads no persona folder from the current folder, with a relative XDG_CONFIG_HOME', () => {
    const { config } = world({ 'en/poet.md': persona('poet') });
    expect(listPersonas({ XDG_CONFIG_HOME: relative(process.cwd(), config) }).personas.map((p) => p.name)).toEqual(BUILT_IN);
  });

  it.skipIf(process.platform === 'win32')('cleans the name of a language folder', () => {
    const { env } = world({ 'x\u{E0041}y/poet.md': persona('poet') });
    expect(listPersonas(env).personas.find((p) => p.name === 'poet')!.languages).toEqual([]);
    expect(read('poet', env).language).toBe('invalid name');
  });

  it.skipIf(process.platform === 'win32')('goes on past a link, a pipe and a file with no header, saying only a code', () => {
    const { env, dir } = world({ 'en/poet.md': persona('poet'), 'en/bare.md': 'SECRET no header' });
    const elsewhere = join(tmpDir('rein-mcp-elsewhere-'), 'linked.md');
    writeFileSync(elsewhere, persona('linked', 'SECRET linked'));
    symlinkSync(elsewhere, join(dir, 'en', 'linked.md'));
    execFileSync('mkfifo', [join(dir, 'en', 'piped.md')]);
    const written = errors();
    expect(listPersonas(env).personas.map((p) => p.name)).toEqual([...BUILT_IN, 'poet'].sort());
    expect(written).toEqual(['rein mcp: personas: refused\n']);
  });

  it('leaves out only a folder named like a persona file, and says how many it left out', () => {
    const { env, dir } = world({ 'en/poet.md': persona('poet') });
    mkdirSync(join(dir, 'en', 'old.md'));
    const written = errors();
    expect(callTool('list_personas', {}, context(env)).result).toMatchObject({ unreadable: 1 });
    expect(listPersonas(env).personas.map((p) => p.name)).toEqual([...BUILT_IN, 'poet'].sort());
    expect([...new Set(written)]).toEqual(['rein mcp: personas: unreadable\n']);
  });

  // Permissions do not stop root, and Windows has none of these.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('leaves out only a file or a language folder without permission to read it', () => {
    const { env, dir } = world({ 'en/poet.md': persona('poet'), 'en/locked.md': persona('locked', 'SECRET'), 'pt-BR/poet.md': persona('poet') });
    chmodSync(join(dir, 'en', 'locked.md'), 0o000);
    chmodSync(join(dir, 'pt-BR'), 0o000);
    try {
      errors();
      const answer = callTool('list_personas', {}, context(env)).result as { personas: { name: string; languages: string[] }[]; unreadable: number };
      expect(answer.unreadable).toBe(2);
      expect(answer.personas.map((p) => p.name)).toEqual([...BUILT_IN, 'poet'].sort());
      expect(answer.personas.find((p) => p.name === 'poet')!.languages).toEqual(['en']);
      expect(JSON.stringify(answer)).not.toContain('locked');
      expect(personaText('locked', undefined, env)).toBe('no_persona');
    } finally {
      chmodSync(join(dir, 'pt-BR'), 0o700);
    }
  });

  it("keeps rein's personas when the user's folder cannot be read", () => {
    const { env, dir } = world();
    mkdirSync(dirname(dir), { recursive: true });
    writeFileSync(dir, 'a file where the folder should be');
    const written = errors();
    expect(callTool('list_personas', {}, context(env)).result).toMatchObject({ unreadable: 1 });
    expect(listPersonas(env).personas.map((p) => p.name)).toEqual(BUILT_IN);
    expect([...new Set(written)]).toEqual(['rein mcp: personas: unreadable\n']);
  });
});
