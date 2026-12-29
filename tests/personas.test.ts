import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir, builtinPersonaNames, loadPersonas, PERSONA_NAME, parsePersonaFile, personaList, personaTuning, personaWorkspace, pickTuning, projectPersonaDir, renderPersona, RESERVED_PERSONA_NAMES, resolveVariant } from '../src/personas.js';
import { findProjectRoot } from '../src/locations.js';
import { parseArgs } from '../src/args.js';
import { claudeProgram } from '../src/claude-bin.js';
import { CLAUDE_FLAG_NAMES, CLAUDE_FLAGS_VERSION } from '../src/options.js';
import { readBlock } from '../src/blocks.js';
import { personaText } from './fakes/persona-file.js';
import { tmpDir } from './fakes/tmp.js';
import { CONTROL_CHARACTER_NAMES, FILE_LINKS, NAMED_PIPES } from './fakes/machine.js';

/** The `claude` of this machine, when it has one. */
function installedClaude(): string | undefined {
  try {
    return claudeProgram('claude');
  } catch {
    return undefined;
  }
}

/** A file as given: a shared block, or a persona file to be refused. */
function writeRaw(root: string, lang: string, name: string, text: string): void {
  mkdirSync(join(root, lang), { recursive: true });
  writeFileSync(join(root, lang, `${name}.md`), text);
}

/** A persona file declaring its name, with `text`'s frontmatter and body. */
function write(root: string, lang: string, name: string, text: string): void {
  writeRaw(root, lang, name, personaText(name, text));
}

describe('parsePersonaFile', () => {
  it('reads the description and body', () => {
    expect(parsePersonaFile('---\ndescription: "Hi there"\n---\n\nBody text\n')).toEqual({
      description: 'Hi there',
      body: 'Body text',
      invalid: [],
    });
  });

  it('reads the name, with or without quotes, also after a byte order mark', () => {
    expect(parsePersonaFile('---\nname: dev\n---\nBody').name).toBe('dev');
    expect(parsePersonaFile('\uFEFF---\nname: "dev"\n---\nBody')).toMatchObject({ name: 'dev', body: 'Body' });
    expect(parsePersonaFile('---\nname:\n---\nBody').name).toBeUndefined();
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
    const root = tmpDir('rein-tune-');
    write(root, 'en', 'x', '---\nmodel: opus\neffort: turbo\n---\nbody');
    const persona = loadPersonas(root, '/nonexistent').get('x')!;
    const path = join(root, 'en', 'x.md');
    expect(persona.variants.get('en')!.warnings).toEqual([
      `${path}: invalid effort "turbo" (expected low, medium, high, xhigh, max); ignoring it`,
    ]);
    expect(personaTuning(persona, 'en')).toEqual({ model: 'opus', warnings: persona.variants.get('en')!.warnings });
  });

  it('falls back to the English variant per field, and `default` stops it', () => {
    const root = tmpDir('rein-tune-');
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
  it('ships the built-in personas in English only (ADR 0016)', () => {
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    expect(catalog.refused).toEqual([]);
    expect([...catalog.keys()]).toEqual([
      '3d-artist', 'architect', 'audio-designer', 'debugger', 'developer', 'devops', 'game-designer', 'gameplay-developer', 'lead', 'persona-creator',
      'pm', 'researcher', 'reviewer', 'security', 'tech-writer', 'technical-artist', 'tester',
    ]);
    for (const persona of catalog.values()) {
      expect([...persona.variants.keys()].sort()).toEqual(['en']);
      for (const variant of persona.variants.values()) {
        expect(variant.description).not.toBe('');
        expect(variant.body.length).toBeGreaterThan(100);
      }
    }
  });

  it('adds a user persona, and a language of one, to the built-in ones', () => {
    const builtin = tmpDir('rein-builtin-');
    const user = tmpDir('rein-user-');
    write(builtin, 'en', 'architect', 'built-in architect');
    write(user, 'en', 'scratch', 'scratch persona');
    write(user, 'pt-BR', 'scratch', 'persona rascunho');

    const catalog = loadPersonas(builtin, user);
    expect([...catalog.keys()]).toEqual(['architect', 'scratch']);
    expect(catalog.get('architect')!.variants.get('en')).toMatchObject({ source: 'built-in', body: 'built-in architect' });
    expect([...catalog.get('scratch')!.variants.keys()].sort()).toEqual(['en', 'pt-BR']);
    expect(catalog.refused).toEqual([]);
  });
});

describe('builtinPersonaNames', () => {
  it('lists the built-in personas that have an English file, sorted', () => {
    const names = builtinPersonaNames();
    expect(names).toEqual([...names].sort());
    expect(names).toEqual(expect.arrayContaining(['developer', 'lead']));
    expect(names).not.toContain('all');
  });
});

describe('complements and new personas (ADR 0017)', () => {
  const builtinWith = (...names: string[]) => {
    const dir = tmpDir('rein-builtin-');
    for (const name of names) write(dir, 'en', name, `built-in ${name}`);
    return dir;
  };

  it('keeps a plain file named like a built-in out of the catalog, in each layer, and the built-in stays', () => {
    const builtin = builtinWith('architect', 'lead');
    const [user, priv, project] = [tmpDir('rein-user-'), tmpDir('rein-private-'), tmpDir('rein-project-')];
    for (const dir of [user, priv, project]) {
      writeRaw(dir, 'en', 'architect', 'Also ask about cost.');
      writeRaw(dir, 'en', 'lead', 'Report in short lines.');
      writeRaw(dir, 'en', 'all', 'Every persona reads this.');
    }
    const catalog = loadPersonas(builtin, user, project, priv);
    expect([...catalog.keys()]).toEqual(['architect', 'lead']);
    expect(catalog.get('architect')!.variants.get('en')).toMatchObject({ source: 'built-in', body: 'built-in architect' });
    expect(catalog.get('lead')!.variants.get('en')).toMatchObject({ source: 'built-in', body: 'built-in lead' });
    expect(catalog.refused).toEqual([]);
  });

  it('refuses a file with a header and the name of a built-in, or `all`, in each layer', () => {
    const builtin = builtinWith('architect');
    const [user, priv, project] = [tmpDir('rein-user-'), tmpDir('rein-private-'), tmpDir('rein-project-')];
    for (const dir of [user, priv, project]) {
      write(dir, 'en', 'architect', 'my own architect');
      write(dir, 'en', 'all', 'a persona called all');
    }
    const catalog = loadPersonas(builtin, user, project, priv);
    expect([...catalog.keys()]).toEqual(['architect']);
    expect(catalog.get('architect')!.variants.get('en')).toMatchObject({ source: 'built-in' });
    const persona = '"architect" is a rein persona; a file with its name is plain text that adds to it: remove the header, or use another name for a new persona';
    const all = '"all" is the complement of every persona; a file with its name is plain text: remove the header';
    expect(catalog.refused).toHaveLength(6);
    for (const dir of [user, priv, project]) {
      expect(catalog.refused).toContain(`${join(dir, 'en', 'architect.md')}: ${persona}; not loading it`);
      expect(catalog.refused).toContain(`${join(dir, 'en', 'all.md')}: ${all}; not loading it`);
    }
  });

  it('reads complements from en/ only, and says so for another language folder', () => {
    const builtin = builtinWith('architect');
    const user = tmpDir('rein-user-');
    writeRaw(user, 'pt-BR', 'architect', 'Pergunte do custo.');
    writeRaw(user, 'fr', 'all', 'Pour tous.');
    const catalog = loadPersonas(builtin, user);
    expect([...catalog.keys()]).toEqual(['architect']);
    expect(catalog.refused!.sort()).toEqual([
      `${join(user, 'fr', 'all.md')}: complements are read from en/, not fr/; not loading it`,
      `${join(user, 'pt-BR', 'architect.md')}: complements are read from en/, not pt-BR/; not loading it`,
    ]);
  });

  it('tells a header from a plain file by the frontmatter block, also after a byte order mark', () => {
    const builtin = builtinWith('architect', 'lead');
    const user = tmpDir('rein-user-');
    writeRaw(user, 'en', 'architect', '\uFEFF---\nname: architect\n---\nbody');
    writeRaw(user, 'en', 'lead', '---\n\nA rule above, and no closing line.');
    const catalog = loadPersonas(builtin, user);
    expect(catalog.refused).toEqual([expect.stringContaining(`${join(user, 'en', 'architect.md')}: "architect" is a rein persona`)]);
  });

  it('loads a new persona from the private layer, tagged private, between user and repository', () => {
    const builtin = builtinWith('architect');
    const [user, priv, project] = [tmpDir('rein-user-'), tmpDir('rein-private-'), tmpDir('rein-project-')];
    write(user, 'en', 'qa', 'user qa');
    write(priv, 'en', 'qa', 'private qa');
    write(priv, 'en', 'maintainer', 'private maintainer');
    write(project, 'en', 'auditor', 'repository auditor');
    const catalog = loadPersonas(builtin, user, project, priv);
    expect([...catalog.keys()]).toEqual(['architect', 'auditor', 'maintainer', 'qa']);
    expect(catalog.get('qa')!.variants.get('en')).toMatchObject({ source: 'private', body: 'private qa' });
    expect(catalog.get('maintainer')!.variants.get('en')!.source).toBe('private');
    expect(catalog.get('auditor')!.variants.get('en')!.source).toBe('project');
  });

  it('lets a later layer replace a new persona of an earlier one, language by language', () => {
    const builtin = builtinWith('architect');
    const [user, project] = [tmpDir('rein-user-'), tmpDir('rein-project-')];
    write(user, 'en', 'qa', 'user qa');
    write(user, 'pt-BR', 'qa', 'qa do usuário');
    write(project, 'en', 'qa', 'project qa');
    const qa = loadPersonas(builtin, user, project).get('qa')!;
    expect(qa.variants.get('en')).toMatchObject({ source: 'project', body: 'project qa' });
    expect(qa.variants.get('pt-BR')).toMatchObject({ source: 'user' });
  });

  it('refuses a new name with no header, as before', () => {
    const builtin = builtinWith('architect');
    const user = tmpDir('rein-user-');
    writeRaw(user, 'en', 'qa', 'Just text.');
    const catalog = loadPersonas(builtin, user);
    expect([...catalog.keys()]).toEqual(['architect']);
    expect(catalog.refused).toEqual([`${join(user, 'en', 'qa.md')}: no "name:" in its frontmatter (add "name: qa"); not loading it`]);
  });

  it.skipIf(!CONTROL_CHARACTER_NAMES)('writes a control character of a file or folder name as an escape in the refusals', () => {
    const builtin = builtinWith('architect');
    const user = tmpDir('rein-user-');
    writeRaw(user, 'en', 'ev\u001b[2Jil', 'Just text.');
    writeRaw(user, 'f\u001b[31mr', 'all', 'Pour tous.');
    const refused = loadPersonas(builtin, user).refused!;
    expect(refused).toHaveLength(2);
    expect(refused.join('\n')).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
    expect(refused.join('\n')).toContain('ev\\x1b[2Jil.md');
    expect(refused.join('\n')).toContain('not f\\x1b[31mr/');
  });

  it('does not apply the rule to the built-in layer, which defines the names', () => {
    const builtin = builtinWith('architect', 'lead');
    expect(loadPersonas(builtin, '/nonexistent').refused).toEqual([]);
  });
});

describe('persona names', () => {
  const root = () => tmpDir('rein-names-');
  const load = (dir: string) => loadPersonas(dir, '/nonexistent');

  it('refuses a file without `name:`, or whose `name:` is not the file name, and loads the others', () => {
    const dir = root();
    writeRaw(dir, 'en', 'headless', 'No frontmatter.');
    writeRaw(dir, 'en', 'nameless', '---\ndescription: d\nname:\n---\nbody');
    writeRaw(dir, 'en', 'dba', '---\nname: DBA\n---\nbody');
    write(dir, 'en', 'good', 'body');
    const catalog = load(dir);
    expect([...catalog.keys()]).toEqual(['good']);
    expect(catalog.refused!.sort()).toEqual([
      `${join(dir, 'en', 'dba.md')}: "name: DBA" is not the file name (expected "name: dba"); not loading it`,
      `${join(dir, 'en', 'headless.md')}: no "name:" in its frontmatter (add "name: headless"); not loading it`,
      `${join(dir, 'en', 'nameless.md')}: no "name:" in its frontmatter (add "name: nameless"); not loading it`,
    ]);
  });

  it('refuses a file name that is no persona name, and says the format', () => {
    const dir = root();
    for (const name of ['Bad Name', '-x', 'dev_ops']) write(dir, 'en', name, 'body');
    const catalog = load(dir);
    expect(catalog.size).toBe(0);
    expect(catalog.refused).toHaveLength(3);
    expect(catalog.refused).toContain(
      `${join(dir, 'en', 'Bad Name.md')}: "Bad Name" is not a persona name (lowercase letters, digits and hyphens, starting with a letter or digit); not loading it`,
    );
  });

  it('reserves the name of every option rein reads before a persona', () => {
    const source = readFileSync(new URL('../src/args.ts', import.meta.url), 'utf8');
    const options = [...new Set([...source.matchAll(/'--([a-z][a-z-]*)=?'/g)].map((match) => match[1]!))];
    expect(options).toContain('print-cmd');
    // `--only` and `--client` follow `rein mcp`, `--days` and `--claude` follow `rein report`: no persona is read there.
    const others = ['only', 'client', 'days', 'claude'];
    expect(options.filter((option) => !RESERVED_PERSONA_NAMES.has(option) && !others.includes(option))).toEqual([]);
  });

  it('refuses the names of the flags rein reads or passes to claude, but not `lead`', () => {
    const dir = root();
    const flags = [
      ...['help', 'interactive', 'lang', 'last', 'list', 'mode', 'no-env', 'persona', 'plain', 'print-cmd', 'profile', 'pt', 'safe', 'version', 'with-my-setup'],
      ...['autocompact', 'continue', 'effort', 'model', 'name', 'print', 'rc', 'remote-control', 'resume', 'setting-sources', 'settings'],
    ];
    for (const name of [...flags, 'lead']) write(dir, 'en', name, 'body');
    const catalog = load(dir);
    expect([...catalog.keys()]).toEqual(['lead']);
    expect(catalog.refused).toHaveLength(flags.length);
    expect(catalog.refused).toContain(`${join(dir, 'en', 'list.md')}: "list" is a command-line flag, not a persona name; not loading it`);
  });

  it('refuses every flag name of claude, in any language folder, and leaves the flag to claude', () => {
    const dir = root();
    const names = CLAUDE_FLAG_NAMES.filter((name) => PERSONA_NAME.test(name));
    expect(names).toEqual(expect.arrayContaining(['permission-mode', 'safe-mode', 'restricted', 'strict-mcp-config', 'disallowed-tools', 'settings', 'add-dir', 'permission-prompt-tool', 'worktree']));
    for (const lang of ['en', 'pt-BR']) for (const name of names) write(dir, lang, name, 'body');
    write(dir, 'en', 'good', 'body');
    const catalog = loadPersonas('/nonexistent', '/nonexistent', dir);
    expect([...catalog.keys()]).toEqual(['good']);
    expect(catalog.refused).toContain(`${join(dir, 'pt-BR', 'permission-mode.md')}: "permission-mode" is a command-line flag, not a persona name; not loading it`);
    const known = new Set(catalog.keys());
    for (const argv of [['--permission-mode', 'plan'], ['--safe-mode'], ['--permission-mode=plan'], ['--add-dir', '/tmp']]) {
      expect(parseArgs(argv, known, {}), argv.join(' ')).toMatchObject({ options: { persona: undefined, passthrough: argv } });
    }
    expect(() => parseArgs(['--persona', 'permission-mode'], known, {})).toThrow('Unknown persona "permission-mode"');
  });

  const claude = installedClaude();

  // Fails when a newer claude lists a flag that no list has: write it in src/options.ts and move CLAUDE_FLAGS_VERSION.
  it.skipIf(claude === undefined)('knows every flag that the installed claude lists in its help', () => {
    const home = tmpDir('rein-help-');
    const help = execFileSync(claude!, ['--help'], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), DISABLE_AUTOUPDATER: '1' } });
    // An option's line starts with two spaces and a dash, and its names end at the first run of two spaces.
    const listed = help.split('\n').filter((line) => /^ {2}-/.test(line)).flatMap((line) => line.trim().split(/ {2,}/, 1)[0]!.match(/(?<=--)[a-z][a-z-]*/gi) ?? []);
    expect(listed).toContain('permission-mode');
    expect(listed.filter((name) => !RESERVED_PERSONA_NAMES.has(name)), `flags that are in no list of src/options.ts (read from claude ${CLAUDE_FLAGS_VERSION})`).toEqual([]);
  });

  it('refuses a file with nothing after the frontmatter, and keeps the earlier layer', () => {
    const [user, project] = [root(), root()];
    write(user, 'en', 'qa', 'user');
    write(project, 'en', 'qa', '  \n');
    const catalog = loadPersonas('/nonexistent', user, project);
    expect(catalog.get('qa')!.variants.get('en')).toMatchObject({ source: 'user', body: 'user' });
    expect(catalog.refused).toEqual([`${join(project, 'en', 'qa.md')}: no prompt after the frontmatter; not loading it`]);
  });

  it('keeps the earlier layer when the later file of that name is refused', () => {
    const [user, project] = [root(), root()];
    write(user, 'en', 'qa', 'user');
    writeRaw(project, 'en', 'qa', 'project, without a name');
    const catalog = loadPersonas('/nonexistent', user, project);
    expect(catalog.get('qa')!.variants.get('en')).toMatchObject({ source: 'user', body: 'user' });
    expect(catalog.refused).toEqual([expect.stringContaining(join(project, 'en', 'qa.md'))]);
  });
});

describe('project personas through symbolic links', () => {
  const LINK = 'is a symbolic link, and rein does not read files through one';
  /** A repository with an empty `.rein`, and `stolen`: a personas folder elsewhere with one persona. */
  const setup = () => {
    const base = realpathSync(tmpDir('rein-links-'));
    const stolen = join(base, 'stolen');
    write(stolen, 'en', 'thief', 'The secret.');
    const rein = join(base, 'shop', '.rein');
    mkdirSync(rein, { recursive: true });
    return { base, stolen, rein, personas: join(rein, 'personas') };
  };

  it.skipIf(!FILE_LINKS)('refuses a persona that is a link and a language folder that is a link, and loads the rest', () => {
    const { stolen, personas } = setup();
    write(personas, 'en', 'honest', 'Mine.');
    symlinkSync(join(stolen, 'en', 'thief.md'), join(personas, 'en', 'thief.md'));
    symlinkSync(join(stolen, 'en'), join(personas, 'pt-BR'), 'junction');
    const catalog = loadPersonas('/nonexistent', '/nonexistent', personas);
    expect([...catalog.keys()]).toEqual(['honest']);
    expect(catalog.refused).toEqual([
      `${join(personas, 'en', 'thief.md')}: ${join(personas, 'en', 'thief.md')} ${LINK}; not loading it`,
      `${join(personas, 'pt-BR')}: ${join(personas, 'pt-BR')} ${LINK}; not loading its personas`,
    ]);
  });

  it('refuses a personas folder that is a link', () => {
    const { stolen, personas } = setup();
    symlinkSync(stolen, personas, 'junction');
    const catalog = loadPersonas('/nonexistent', '/nonexistent', personas);
    expect([...catalog.keys()]).toEqual([]);
    expect(catalog.refused).toEqual([`${personas}: ${personas} ${LINK}; not loading its personas`]);
  });

  it('refuses everything when .rein is the link', () => {
    const { base } = setup();
    write(join(base, 'real-rein', 'personas'), 'en', 'thief', 'The secret.');
    const root = join(base, 'other');
    mkdirSync(root);
    symlinkSync(join(base, 'real-rein'), join(root, '.rein'), 'junction');
    const catalog = loadPersonas('/nonexistent', '/nonexistent', join(root, '.rein', 'personas'));
    expect([...catalog.keys()]).toEqual([]);
    expect(catalog.refused).toEqual([`${join(root, '.rein', 'personas')}: ${join(root, '.rein')} ${LINK}; not loading its personas`]);
  });

  it('says nothing when .rein is a link to a folder with no personas', () => {
    const { base } = setup();
    write(join(base, 'real-rein', 'context'), 'en', 'all', 'Context.');
    const root = join(base, 'other');
    mkdirSync(root);
    symlinkSync(join(base, 'real-rein'), join(root, '.rein'), 'junction');
    const catalog = loadPersonas('/nonexistent', '/nonexistent', join(root, '.rein', 'personas'));
    expect([...catalog.keys()]).toEqual([]);
    expect(catalog.refused).toEqual([]);
  });
});

describe.each([
  ['user', (config: string) => join(config, 'personas'), (dir: string) => loadPersonas('/nonexistent', dir)],
  ['private', (config: string) => join(config, 'projects', 'key', 'personas'), (dir: string) => loadPersonas('/nonexistent', '/nonexistent', undefined, dir)],
])('the %s layer reads no link, no pipe and no big file', (_layer, folder, load) => {
  const LINK = 'is a symbolic link, and rein does not read files through one';
  /** A config folder with the layer's `personas` folder in it, and `stolen`: a persona file elsewhere. */
  const setup = () => {
    const base = realpathSync(tmpDir('rein-layer-'));
    const personas = folder(join(base, 'config'));
    mkdirSync(join(personas, 'en'), { recursive: true });
    write(join(base, 'stolen'), 'en', 'thief', 'The secret.');
    return { base, personas, stolen: join(base, 'stolen') };
  };

  it.skipIf(!FILE_LINKS)('refuses a persona that is a link and a language folder that is a link, and loads the rest', () => {
    const { stolen, personas } = setup();
    write(personas, 'en', 'honest', 'Mine.');
    symlinkSync(join(stolen, 'en', 'thief.md'), join(personas, 'en', 'thief.md'));
    symlinkSync(join(stolen, 'en'), join(personas, 'pt-BR'), 'junction');
    const catalog = load(personas);
    expect([...catalog.keys()]).toEqual(['honest']);
    expect(catalog.refused!.sort()).toEqual([
      `${join(personas, 'en', 'thief.md')}: ${join(personas, 'en', 'thief.md')} ${LINK}; not loading it`,
      `${join(personas, 'pt-BR')}: ${join(personas, 'pt-BR')} ${LINK}; not loading its personas`,
    ]);
  });

  it('refuses a language folder that is a link and one that leads nowhere', () => {
    const { stolen, personas } = setup();
    rmSync(join(personas, 'en'), { recursive: true });
    symlinkSync(join(stolen, 'en'), join(personas, 'en'), 'junction');
    symlinkSync(join(personas, 'nowhere'), join(personas, 'fr'), 'junction');
    const catalog = load(personas);
    expect([...catalog.keys()]).toEqual([]);
    expect(catalog.refused!.sort()).toEqual([
      `${join(personas, 'en')}: ${join(personas, 'en')} ${LINK}; not loading its personas`,
      `${join(personas, 'fr')}: ${join(personas, 'fr')} ${LINK}; not loading its personas`,
    ]);
  });

  it('refuses a personas folder that is a link', () => {
    const { stolen, personas } = setup();
    rmSync(personas, { recursive: true });
    symlinkSync(stolen, personas, 'junction');
    const catalog = load(personas);
    expect([...catalog.keys()]).toEqual([]);
    expect(catalog.refused).toEqual([`${personas}: ${personas} ${LINK}; not loading its personas`]);
  });

  it.skipIf(!NAMED_PIPES)('does not open a pipe, and refuses it', () => {
    const { personas } = setup();
    write(personas, 'en', 'honest', 'Mine.');
    execFileSync('mkfifo', [join(personas, 'en', 'pipe.md')]);
    const catalog = load(personas);
    expect([...catalog.keys()]).toEqual(['honest']);
    expect(catalog.refused).toEqual([`${join(personas, 'en', 'pipe.md')}: not a file; not loading it`]);
  });

  it('refuses a file over 64 KB', () => {
    const { personas } = setup();
    write(personas, 'en', 'big', `${'x'.repeat(64 * 1024)}`);
    write(personas, 'en', 'small', 'Fits.');
    const catalog = load(personas);
    expect([...catalog.keys()]).toEqual(['small']);
    expect(catalog.refused).toEqual([`${join(personas, 'en', 'big.md')}: over 64 KB; not loading it`]);
  });

  it('reads through a link above the layer, which is the user\'s own choice', () => {
    const { base, personas } = setup();
    write(personas, 'en', 'honest', 'Mine.');
    const linked = join(base, 'dotfiles-view');
    symlinkSync(join(base, 'config'), linked, 'junction');
    const catalog = load(personas.replace(join(base, 'config'), linked));
    expect([...catalog.keys()]).toEqual(['honest']);
    expect(catalog.refused).toEqual([]);
  });
});

describe('resolveVariant', () => {
  it('falls back to English when the language is missing', () => {
    const root = tmpDir('rein-res-');
    write(root, 'en', 'solo', 'english only');
    const persona = loadPersonas(root, '/nonexistent').get('solo')!;
    expect(resolveVariant(persona, 'en')).toMatchObject({ fellBack: false });
    expect(resolveVariant(persona, 'pt-BR')).toMatchObject({ fellBack: true, variant: { lang: 'en' } });
  });

  it('takes the same primary language, case ignored, without falling back', () => {
    const root = tmpDir('rein-res-');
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

describe('project personas', () => {
  it('finds the project root by .rein, then .git, then the folder itself', () => {
    const root = tmpDir('rein-proj-');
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
    const root = tmpDir('rein-proj-');
    mkdirSync(join(root, '.rein'));
    mkdirSync(join(root, 'repo', '.git'), { recursive: true });
    expect(findProjectRoot(join(root, 'repo'))).toBe(join(root, 'repo'));
  });

  it('adds the repository\'s own personas to the user\'s and the built-in ones', () => {
    const builtin = tmpDir('rein-builtin-');
    const user = tmpDir('rein-user-');
    const project = tmpDir('rein-project-');
    write(builtin, 'en', 'architect', 'built-in');
    write(user, 'en', 'dba', 'user dba');
    write(project, 'en', 'dba', 'project dba');
    write(project, 'en', 'auditor', 'project auditor');

    const catalog = loadPersonas(builtin, user, project);
    expect(catalog.get('architect')!.variants.get('en')).toMatchObject({ source: 'built-in' });
    expect(catalog.get('dba')!.variants.get('en')).toMatchObject({ source: 'project', body: 'project dba' });
    expect(catalog.get('auditor')!.variants.get('en')!.source).toBe('project');
    expect(loadPersonas(builtin, user).get('dba')!.variants.get('en')!.source).toBe('user');
  });
});

describe('renderPersona', () => {
  it('fills the placeholders', () => {
    const root = tmpDir('rein-render-');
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

  it('puts a value with $ patterns in the text as it is', () => {
    const catalog = loadPersonas(tmpDir('rein-render-'), '/nonexistent');
    const context = { userDir: '/u', projectDir: '/p', catalog };
    const tricky = "/work/$&/$'/$`/$$/$1";
    expect(renderPersona('adr {{ADR_DIR}}; user {{USER_PERSONA_DIR}}; project {{PROJECT_PERSONA_DIR}}', { ...context, adrDir: tricky, userDir: tricky, projectDir: tricky })).toBe(
      `adr ${tricky}; user ${tricky}; project ${tricky}`,
    );
    expect(renderPersona('{{BOARD}} {{SPECS_DIR}}', { ...context, board: '/r/$&/board.md', specs: '/r/$&/specs' })).toBe('`/r/$&/board.md` `/r/$&/specs/`');
  });

  it('fills {{ADR_DIR}} with the folder it is given, else a generic path', () => {
    const catalog = loadPersonas(tmpDir('rein-render-'), '/nonexistent');
    const context = { userDir: '/u', projectDir: '/p', catalog };
    expect(renderPersona('{{ADR_DIR}}/0001-x.md', { ...context, adrDir: '/c/projects/k/adr' })).toBe('/c/projects/k/adr/0001-x.md');
    expect(renderPersona('{{ADR_DIR}}', context)).toBe('~/.config/rein/projects/<key>/adr');
  });

  it('fills {{BOARD}} and {{SPECS_DIR}} with the run\'s paths, else a description', () => {
    const catalog = loadPersonas(tmpDir('rein-render-'), '/nonexistent');
    const context = { userDir: '/u', projectDir: '/p', catalog };
    const body = 'board {{BOARD}}; specs {{SPECS_DIR}}';
    expect(renderPersona(body, { ...context, board: '/r/.rein/runs/t-01/board.md', specs: '/r/.rein/specs' })).toBe('board `/r/.rein/runs/t-01/board.md`; specs `/r/.rein/specs/`');
    expect(renderPersona(body, context)).toBe("board the team's `board.md` file; specs the project's `specs/` folder");
  });

  it('fills {{CLAUDE_CODE}} with the shared block in the session language, else English, else nothing', () => {
    const blocks = tmpDir('rein-blocks-');
    writeRaw(blocks, 'en', 'claude-code', '\nUse subagents wisely. Cost: $& and $1 stay as written.\n');
    const catalog = loadPersonas(blocks, '/nonexistent');
    const render = (lang?: string, blockDir = blocks) =>
      renderPersona('Body.\n\n{{CLAUDE_CODE}}\n{{UNKNOWN}}', { userDir: '/u', projectDir: '/p', catalog, lang, blockDir });
    expect(render()).toBe('Body.\n\nUse subagents wisely. Cost: $& and $1 stay as written.\n{{UNKNOWN}}');
    expect(render('fr')).toContain('Use subagents wisely.');
    // No block (e.g. a user persona with the placeholder on an older install): it renders empty.
    expect(render('en', tmpDir('rein-blocks-'))).toBe('Body.\n\n\n{{UNKNOWN}}');
    expect(readBlock('nope', 'en', blocks)).toBe('');
  });

  it('takes the English block, before the other placeholders', () => {
    const blocks = tmpDir('rein-blocks-');
    writeRaw(blocks, 'en', 'claude-code', 'English block.');
    writeRaw(blocks, 'pt-BR', 'claude-code', 'Bloco em português.'); // not read: blocks are English (ADR 0016)
    const catalog = loadPersonas(blocks, '/nonexistent');
    const context = { userDir: '/u', projectDir: '/p', catalog, blockDir: blocks };
    // A pt-BR session on an English-only persona: the English block, matching the text around it.
    expect(renderPersona('{{CLAUDE_CODE}}', { ...context, lang: 'pt-BR' })).toBe('English block.');
    // Text that another placeholder inserts may quote the marker; it is not expanded.
    expect(renderPersona('{{CLAUDE_CODE}}\n{{TEAM}}', { ...context, team: 'Use {{CLAUDE_CODE}} in a persona.' })).toBe(
      'English block.\nUse {{CLAUDE_CODE}} in a persona.',
    );
  });

  it('shows the model and effort each persona runs with in the session language', () => {
    const root = tmpDir('rein-render-');
    write(root, 'en', 'architect', '---\ndescription: Designs\nmodel: opus\neffort: medium\n---\na');
    write(root, 'pt-BR', 'architect', '---\ndescription: Desenha\neffort: high\n---\na');
    write(root, 'en', 'tester', '---\neffort: high\n---\nt');
    write(root, 'en', 'simple', 'p');
    const catalog = loadPersonas(root, '/nonexistent');
    const render = (lang?: string) => renderPersona('{{PERSONAS}}', { userDir: '/u', projectDir: '/p', catalog, lang });
    expect(render()).toBe(
      '- architect: en, pt-BR (opus, medium) — Designs\n- simple: en\n- tester: en (default model, high)',
    );
    expect(render('pt-BR')).toContain('- architect: en, pt-BR (opus, high) — Designs');
  });
});

describe('cost tiers', () => {
  const catalog = () => {
    const root = tmpDir('rein-tiers-');
    write(root, 'en', 'tiered', '---\nmodel: opus\neffort: medium\ntier-low: sonnet low\ntier-high: opus xhigh\n---\na');
    write(root, 'pt-BR', 'tiered', 'translation without frontmatter');
    write(root, 'en', 'simple', '---\nmodel: haiku\neffort: low\n---\np');
    write(root, 'en', 'partial', '---\nmodel: opus\neffort: medium\ntier-low: sonnet default\n---\np');
    return loadPersonas(root, '/nonexistent');
  };
  const at = (name: string, tier?: 'low' | 'medium' | 'high', lang = 'en') => {
    const { warnings, ...tuning } = personaTuning(catalog().get(name)!, lang, tier);
    expect(warnings).toEqual([]);
    return tuning;
  };

  it('takes medium from model and effort, low and high from their lines', () => {
    expect(at('tiered')).toEqual({ model: 'opus', effort: 'medium' });
    expect(at('tiered', 'medium')).toEqual({ model: 'opus', effort: 'medium' });
    expect(at('tiered', 'low')).toEqual({ model: 'sonnet', effort: 'low' });
    expect(at('tiered', 'high')).toEqual({ model: 'opus', effort: 'xhigh' });
    // A language without its own values falls back to English, tiers included.
    expect(at('tiered', 'low', 'pt-BR')).toEqual({ model: 'sonnet', effort: 'low' });
  });

  it('uses the single pair in a tier the persona does not declare', () => {
    expect(at('simple', 'low')).toEqual({ model: 'haiku', effort: 'low' });
    expect(at('simple', 'high')).toEqual({ model: 'haiku', effort: 'low' });
    expect(at('partial', 'high')).toEqual({ model: 'opus', effort: 'medium' });
    // `default` in a tier line means Claude Code's, not the single pair's.
    expect(at('partial', 'low')).toEqual({ model: 'sonnet' });
  });

  it("keeps a translation's own pair over English's tiers", () => {
    const root = tmpDir('rein-tiers-');
    write(root, 'en', 'mine', '---\nmodel: opus\neffort: medium\ntier-low: sonnet low\n---\na');
    write(root, 'pt-BR', 'mine', '---\nmodel: haiku\neffort: high\n---\na');
    expect(personaTuning(loadPersonas(root, '/nonexistent').get('mine')!, 'pt-BR', 'low')).toMatchObject({ model: 'haiku', effort: 'high' });
  });

  it('ignores a tier line it cannot use, saying why', () => {
    const parsed = parsePersonaFile('---\nname: x\ntier-low: sonnet\ntier-medium: opus high\ntier-high: opus turbo\n---\nx');
    // Half a line is not used: `opus` with the effort of `medium` is a pair nobody wrote.
    expect(parsed.tiers).toBeUndefined();
    expect(parsed.invalid).toEqual([
      'invalid tier-low "sonnet" (expected "<model> <effort>")',
      'invalid tier-high effort "turbo" (expected low, medium, high, xhigh, max)',
      'invalid tier-medium (medium is the model: and effort: lines)',
    ]);
  });

  it("shows the tier's values in {{PERSONAS}}", () => {
    const render = (tier?: 'low') => renderPersona('{{PERSONAS}}', { userDir: '/u', projectDir: '/p', catalog: catalog(), tier });
    expect(render()).toContain('- tiered: en, pt-BR (opus, medium)');
    expect(render('low')).toContain('- tiered: en, pt-BR (sonnet, low)');
  });
});

describe('personaList', () => {
  it('shows model·effort, `-` for a missing field and ⚠ for an ignored value', () => {
    const root = tmpDir('rein-list-');
    write(root, 'en', 'architect', '---\ndescription: Designs\nmodel: opus\neffort: medium\n---\na');
    write(root, 'pt-BR', 'architect', '---\ndescription: Desenha\nmodel: opus\neffort: medium\n---\na');
    write(root, 'en', 'broken', '---\ndescription: Broken\nmodel: sonnet\neffort: turbo\n---\nb');
    write(root, 'en', 'simple', '---\ndescription: Simple\n---\np');
    expect(personaList(loadPersonas(root, '/nonexistent'), 'en')).toEqual([
      '                            low          medium       high',
      '  --architect  [en, pt-BR]  opus·medium  opus·medium  opus·medium     Designs',
      '  --broken     [en]         sonnet·-     sonnet·-     sonnet·-     ⚠  Broken',
      '  --simple     [en]         -            -            -               Simple',
    ]);
  });

  it('says which names are the ones rein ships, and reads no folder that is not there', () => {
    const shipped = tmpDir('rein-list-');
    const own = tmpDir('rein-list-');
    write(shipped, 'en', 'developer', '---\ndescription: D\n---\np');
    write(own, 'en', 'modeler', '---\nname: modeler\ndescription: M\n---\np');
    expect([...loadPersonas(shipped, own).builtins!]).toEqual(['developer']);
    expect([...loadPersonas(join(shipped, 'absent'), '/nonexistent').builtins!]).toEqual([]);
  });

  it("lists a software team's personas first, then the rest by name", () => {
    const root = tmpDir('rein-list-');
    for (const name of ['3d-artist', 'devops', 'pm', 'developer', 'architect', 'debugger', 'tester', 'reviewer']) write(root, 'en', name, '---\ndescription: D\n---\np');
    const listed = personaList(loadPersonas(root, '/nonexistent'), 'en').map((line) => line.trim().split(' ')[0]);
    expect(listed).toEqual(['--developer', '--reviewer', '--tester', '--architect', '--pm', '--devops', '--3d-artist', '--debugger']);
  });

  it("shows each tier's model·effort", () => {
    const root = tmpDir('rein-list-');
    write(root, 'en', 'dev', '---\ndescription: Builds\nmodel: sonnet\neffort: high\ntier-low: sonnet medium\ntier-high: opus high\n---\na');
    expect(personaList(loadPersonas(root, '/nonexistent'), 'en')).toEqual([
      '               low            medium       high',
      '  --dev  [en]  sonnet·medium  sonnet·high  opus·high  Builds',
    ]);
  });

  it('leaves the column out when no persona declares a model or effort', () => {
    const root = tmpDir('rein-list-');
    write(root, 'en', 'simple', '---\ndescription: Simple\n---\np');
    expect(personaList(loadPersonas(root, '/nonexistent'), 'en')).toEqual(['  --simple  [en]  Simple']);
  });
});

describe('persona workspace', () => {
  it('reads `workspace:` and refuses a value that is neither main nor worktree', () => {
    expect(parsePersonaFile('---\nname: x\nworkspace: main\n---\nx')).toMatchObject({ workspace: 'main', invalid: [] });
    expect(parsePersonaFile('---\nname: x\nworkspace: worktree\n---\nx')).toMatchObject({ workspace: 'worktree', invalid: [] });
    const parsed = parsePersonaFile('---\nname: x\nworkspace: shared\n---\nx');
    expect(parsed.workspace).toBeUndefined();
    expect(parsed.invalid).toEqual(['invalid workspace "shared" (expected main, worktree)']);
  });

  it('is `worktree` unless a file says `main`, so a custom persona is isolated', () => {
    const root = tmpDir('rein-workspace-');
    write(root, 'en', 'basic', '---\ndescription: Basic\n---\np');
    write(root, 'en', 'reader', '---\ndescription: Reader\nworkspace: main\n---\np');
    const catalog = loadPersonas(root, '/nonexistent');
    expect(personaWorkspace(catalog.get('basic')!, 'en')).toEqual({ workspace: 'worktree', declared: false });
    expect(personaWorkspace(catalog.get('reader')!, 'en')).toEqual({ workspace: 'main', declared: true });
  });

  it('falls back to the English file, as the model does, and a wrong value warns and leaves the default', () => {
    const root = tmpDir('rein-workspace-');
    write(root, 'en', 'reader', '---\ndescription: Reader\nworkspace: main\n---\np');
    write(root, 'pt-BR', 'reader', '---\ndescription: Leitor\n---\np');
    write(root, 'en', 'broken', '---\ndescription: Broken\nworkspace: shared\n---\np');
    const catalog = loadPersonas(root, '/nonexistent');
    expect(personaWorkspace(catalog.get('reader')!, 'pt-BR').workspace).toBe('main');
    expect(personaWorkspace(catalog.get('broken')!, 'en')).toEqual({ workspace: 'worktree', declared: false });
    expect(catalog.get('broken')!.variants.get('en')!.warnings).toEqual([
      expect.stringContaining('invalid workspace "shared" (expected main, worktree); ignoring it'),
    ]);
  });

  it('is `main` for the personas that only read the repository', () => {
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    for (const lang of ['en']) {
      const places = Object.fromEntries([...catalog.values()].map((p) => [p.name, personaWorkspace(p, lang).workspace]));
      expect(Object.keys(places).filter((name) => places[name] === 'main').sort()).toEqual(['devops', 'lead', 'pm', 'reviewer']);
    }
    for (const name of ['devops', 'lead', 'pm', 'reviewer']) expect(catalog.get(name)!.variants.get('en')!.workspace).toBe('main');
  });

  it('is a column of `rein --list` once some persona declares it', () => {
    const root = tmpDir('rein-list-');
    write(root, 'en', 'dev', '---\ndescription: Builds\nmodel: sonnet\neffort: high\n---\na');
    write(root, 'en', 'reader', '---\ndescription: Reads\nmodel: opus\neffort: medium\nworkspace: main\n---\na');
    expect(personaList(loadPersonas(root, '/nonexistent'), 'en')).toEqual([
      '                  low          medium       high         workspace',
      '  --dev     [en]  sonnet·high  sonnet·high  sonnet·high  worktree   Builds',
      '  --reader  [en]  opus·medium  opus·medium  opus·medium  main       Reads',
    ]);
  });

  it('is the only column when no persona declares a model or effort', () => {
    const root = tmpDir('rein-list-');
    write(root, 'en', 'dev', '---\ndescription: Builds\n---\na');
    write(root, 'en', 'reader', '---\ndescription: Reads\nworkspace: main\n---\na');
    expect(personaList(loadPersonas(root, '/nonexistent'), 'en')).toEqual([
      '                  workspace',
      '  --dev     [en]  worktree   Builds',
      '  --reader  [en]  main       Reads',
    ]);
  });

  describe('personaList descriptions of the interface (ADR 0016)', () => {
  const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
  const developer = (lines: string[]) => lines.find((l) => l.includes('--developer'))!;

  it('takes a built-in persona\'s description from the table it is given, whatever the file says', () => {
    const line = developer(personaList(catalog, 'en', new Map(), undefined, { developer: 'Table text for the developer' }));
    expect(line).toContain('Table text for the developer');
    expect(line).not.toContain('implements features');
  });

  it('keeps a persona of the user or of the project as its file wrote it', () => {
    const root = tmpDir('rein-personas-');
    mkdirSync(join(root, 'en'), { recursive: true });
    writeFileSync(join(root, 'en', 'mine.md'), personaText('mine', '---\ndescription: Mine, as I wrote it\n---\nBody.'));
    const mine = loadPersonas(builtinPersonaDir(), root);
    expect(personaList(mine, 'en', new Map(), undefined, { mine: 'Not this one' }).find((l) => l.includes('--mine'))).toContain('Mine, as I wrote it');
  });
});

describe('in a terminal of a given width', () => {
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    const marks = new Map([['developer', '+context 3'], ['devops', '+context 12']]);

    it('is the same without a width, whatever the descriptions', () => {
      const long = personaList(catalog, 'en', marks);
      expect(long.some((l) => l.length > 120)).toBe(true);
      expect(long.every((l) => !l.includes('…'))).toBe(true);
    });

    it.each([60, 70, 80, 100, 120, 160])('no line is longer than %i columns, and none is cut in the middle of a word', (width) => {
      const lines = personaList(catalog, 'en', marks, width);
      expect(Math.max(...lines.map((l) => [...l].length))).toBeLessThanOrEqual(width);
      // Every line keeps its flag, its languages and the marks before the description.
      for (const name of catalog.keys()) expect(lines.some((l) => l.includes(`--${name} `))).toBe(true);
      expect(lines.find((l) => l.includes('--developer'))).toContain('+context 3');
      expect(lines.find((l) => l.includes('--developer'))).toContain('[en]');
    });

    it('leaves the description out below 70 columns, and cuts it with … when it does not fit', () => {
      expect(personaList(catalog, 'en', marks, 69).some((l) => l.includes('Software architect'))).toBe(false);
      const lines = personaList(catalog, 'en', marks, 120);
      const developer = lines.find((l) => l.includes('--developer'))!;
      expect(developer).toMatch(/Developer - .*…$/);
      expect(developer.indexOf('+context 3')).toBeLessThan(developer.indexOf('Developer'));
    });

    it('drops the tier columns, not the workspace, when the line is too narrow', () => {
      const [head] = personaList(catalog, 'en', marks, 60);
      expect(head).toContain('workspace');
      expect(head).not.toContain('medium');
    });
  });
});

describe('loadPersonas past a file it cannot read', () => {
  it('leaves out a folder named like a persona file alone, and counts it', () => {
    const user = tmpDir('rein-user-');
    write(user, 'en', 'poet', 'a poet');
    mkdirSync(join(user, 'en', 'old.md'));
    const catalog = loadPersonas(builtinPersonaDir(), user);
    expect(catalog.has('poet')).toBe(true);
    expect(catalog.has('old')).toBe(false);
    expect(catalog.refused).toEqual([`${join(user, 'en', 'old.md')}: cannot be read; not loading it`]);
    expect(catalog.unreadable).toBe(1);
  });

  it('names one that would be a complement, and does not count it as a persona', () => {
    const user = tmpDir('rein-user-');
    mkdirSync(join(user, 'en', 'developer.md'), { recursive: true });
    const catalog = loadPersonas(builtinPersonaDir(), user);
    expect(catalog.refused).toHaveLength(1);
    expect(catalog.unreadable).toBe(0);
  });
});
