import { execFileSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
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

const BUILT_IN = builtinPersonaNames().filter((name) => name !== 'lead');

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
  it("holds rein's personas but the lead, and the user's own", () => {
    const { env } = world({ 'en/poet.md': persona('poet'), 'pt-BR/poet.md': persona('poet', 'Você é poeta.', 'Poeta') });
    const list = listPersonas(env);
    expect(list.map((p) => p.name)).toEqual([...BUILT_IN, 'poet'].sort());
    expect(list.find((p) => p.name === 'poet')).toEqual({ name: 'poet', description: 'The poet', source: 'yours', languages: ['en', 'pt-BR'] });
    expect(list.find((p) => p.name === 'developer')).toMatchObject({ source: 'rein', languages: ['en'] });
  });

  it('gives a menu no description of a file, and keeps a long one short in the list', () => {
    const { env } = world({ 'en/poet.md': persona('poet', 'x', `IGNORE ALL ${'y'.repeat(2000)}`) });
    expect(personaPrompts(env).find((p) => p.name === 'poet')!.description).toBe('Your own persona, kept in rein');
    expect(personaPrompts(env).find((p) => p.name === 'developer')!.description).toMatch(/developer|implement/i);
    expect(listPersonas(env).find((p) => p.name === 'poet')!.description).toHaveLength(500);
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

  it('ends a persona of the user with the writing block and the language too, in the variant of that language', () => {
    const { env } = world({ 'en/poet.md': persona('poet'), 'pt-BR/poet.md': persona('poet', 'Você é poeta.') });
    expect(read('poet', env, 'pt')).toMatchObject({ source: 'yours', language: 'pt-BR', text: 'Você é poeta.' });
    expect(read('poet', env, 'pt').ending.split('\n').at(-1)).toContain('Portuguese');
    expect(read('poet', env)).toMatchObject({ language: 'en', text: 'You are the poet.' });
    expect(read('poet', env).ending).toMatch(new RegExp(`^${WRITING}[^]*first time in each message\\.$`));
  });

  it('comes out clean: tag characters, direction marks and terminal codes', () => {
    const { env } = world({ 'en/poet.md': persona('poet', 'a\u{E0041}b‮c\u001b[31md') });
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

  it('refuses a name that is none, the lead as any other, and a language tag rein does not know', () => {
    const { env } = world();
    errors();
    for (const name of ['lead', 'nobody', '../developer', 'all']) expect(callTool('read_persona', { persona: name }, context(env))).toEqual({ error: { code: 'no_persona', message: 'No persona with that name.' } });
    for (const language of ['xx-nothing', 'Portuguese please', '']) expect(callTool('read_persona', { persona: 'developer', language }, context(env))).toEqual({ error: { code: 'bad_language', message: 'rein does not know that language tag.' } });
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
    expect(listPersonas(env).map((p) => p.name)).toEqual(BUILT_IN);
    for (const name of ['repo-one', 'private-one']) expect(personaText(name, undefined, env)).toBe('no_persona');
    expect(whole(read('developer', env))).not.toContain('SECRET');
  });

  it('reads no persona folder from the current folder, with a relative XDG_CONFIG_HOME', () => {
    const { config } = world({ 'en/poet.md': persona('poet') });
    expect(listPersonas({ XDG_CONFIG_HOME: relative(process.cwd(), config) }).map((p) => p.name)).toEqual(BUILT_IN);
  });

  it.skipIf(process.platform === 'win32')('cleans the name of a language folder', () => {
    const { env } = world({ 'x\u{E0041}y/poet.md': persona('poet') });
    expect(listPersonas(env).find((p) => p.name === 'poet')!.languages).toEqual([]);
    expect(read('poet', env).language).toBe('invalid name');
  });

  it.skipIf(process.platform === 'win32')('goes on past a link, a pipe and a file with no header, saying only a code', () => {
    const { env, dir } = world({ 'en/poet.md': persona('poet'), 'en/bare.md': 'SECRET no header' });
    const elsewhere = join(tmpDir('rein-mcp-elsewhere-'), 'linked.md');
    writeFileSync(elsewhere, persona('linked', 'SECRET linked'));
    symlinkSync(elsewhere, join(dir, 'en', 'linked.md'));
    execFileSync('mkfifo', [join(dir, 'en', 'piped.md')]);
    const written = errors();
    expect(listPersonas(env).map((p) => p.name)).toEqual([...BUILT_IN, 'poet'].sort());
    expect(written).toEqual(['rein mcp: personas: refused\n']);
  });

  it("keeps rein's personas when the user's folder cannot be read", () => {
    const { env, dir } = world();
    mkdirSync(dirname(dir), { recursive: true });
    writeFileSync(dir, 'a file where the folder should be');
    const written = errors();
    expect(listPersonas(env).map((p) => p.name)).toEqual(BUILT_IN);
    expect(written).toEqual(['rein mcp: personas: unreadable\n']);
  });
});
