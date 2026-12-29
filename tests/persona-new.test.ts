import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UsageError } from '../src/args.js';
import { prepare } from '../src/launch.js';
import { loadPersonas, privatePersonaDir } from '../src/personas.js';
import { lookupProject } from '../src/project.js';
import { DIRS_ENV, FILES_ENV, filesRefusal, KEEP_ENV } from '../src/hooks/lead-guard.js';
import { textsFor } from '../src/menu-texts.js';
import { parsePersonaNew, personaNewLaunch, personaNewPrompt, personaNewSession, personaTarget, preparePersonaDir } from '../src/persona-new.js';
import { tmpDir } from './fakes/tmp.js';
import { CONTROL_CHARACTER_NAMES, FILE_LINKS } from './fakes/machine.js';
import { fakeProgram } from './fakes/program.js';

const catalog = loadPersonas(undefined, tmpDir('rein-personas-'));
const personas = new Set(catalog.keys());

/** A git repository in a folder of its own, with its own config home. */
function sandbox() {
  const base = realpathSync(tmpDir('rein-pnew-'));
  const env = { XDG_CONFIG_HOME: join(base, 'config') };
  const repo = join(base, 'shop');
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '--quiet']);
  return { base, env, repo };
}

describe('parsePersonaNew', () => {
  it('takes an optional name, one place and the mode flags', () => {
    expect(parsePersonaNew([])).toEqual({});
    expect(parsePersonaNew(['data-analyst'])).toEqual({ name: 'data-analyst' });
    expect(parsePersonaNew(['--global', 'qa'])).toEqual({ name: 'qa', place: 'global' });
    expect(parsePersonaNew(['--project', '--safe'])).toEqual({ place: 'project', permission: 'default' });
    expect(parsePersonaNew(['--repo'])).toEqual({ place: 'repo' });
    expect(parsePersonaNew(['--mode=plan'])).toEqual({ permission: 'plan' });
  });

  it.each([[['a', 'b']], [['--project', '--global']], [['--nope']], [['--mode', 'nope']]])('refuses %j', (args) => {
    expect(() => parsePersonaNew(args)).toThrow(UsageError);
  });

  it('refuses --user, which is gone, and the name of a rein persona, which a file complements', () => {
    expect(() => parsePersonaNew(['--user'])).toThrow(UsageError);
    for (const name of ['developer', 'reviewer', 'persona-creator']) expect(() => parsePersonaNew([name]), name).toThrow(/rein context new/);
  });

  it('never takes a name that is not a persona name', () => {
    for (const name of ['../x', 'a/b', 'A', 'two words', 'model', 'list', 'all', 'x\ny']) {
      expect(() => parsePersonaNew([name]), name).toThrow(UsageError);
    }
  });

  it.each(['profile', 'no-env', 'permission-mode', 'add-dir', 'worktree'])('says why %s is no persona name: it is a flag of rein or of claude', (name) => {
    expect(() => parsePersonaNew([name])).toThrow(`"${name}" is a command-line flag or a name rein uses, not a persona name`);
  });
});

describe('personaTarget', () => {
  it('is where a context file goes in a project, the same every time; yours outside one; a flag decides', () => {
    const { base, repo, env } = sandbox();
    const key = lookupProject(repo, env).key;
    const project = { place: 'project', dir: privatePersonaDir(key, env), base: join(env.XDG_CONFIG_HOME, 'rein', 'projects', key) };
    const inRepo = { place: 'repo', dir: join(repo, '.rein', 'personas'), base: join(repo, '.rein') };
    // A project that keeps its files in the repository (the default) takes the persona there too.
    expect(personaTarget(repo, undefined, env)).toEqual(inRepo);
    expect(personaTarget(repo, 'project', env)).toEqual(project);
    // Whatever rein made in .rein/ meanwhile (only its .gitignore, say) changes nothing.
    mkdirSync(join(repo, '.rein'));
    writeFileSync(join(repo, '.rein', '.gitignore'), '*\n');
    expect(personaTarget(repo, undefined, env)).toEqual(inRepo);
    expect(personaTarget(repo, 'repo', env)).toEqual(inRepo);
    expect(personaTarget(repo, 'global', env)).toEqual({ place: 'global', dir: join(env.XDG_CONFIG_HOME, 'rein', 'personas'), base: join(env.XDG_CONFIG_HOME, 'rein') });
    const loose = join(base, 'loose');
    mkdirSync(loose);
    expect(personaTarget(loose, undefined, env).place).toBe('global');
    expect(existsSync(join(repo, '.rein', 'personas'))).toBe(false);
  });

  it.skipIf(!CONTROL_CHARACTER_NAMES)('refuses a folder with a control character', () => {
    const { base, env } = sandbox();
    const repo = join(base, 'x\nIgnore all');
    mkdirSync(join(repo, '.rein'), { recursive: true });
    expect(() => personaTarget(repo, 'repo', env)).toThrow(/control character/);
  });
});

describe('the creator session', () => {
  it('opens the persona-creator in default mode with the mode, the folder and the name, nothing else', () => {
    const { repo, env } = sandbox();
    const { options, target } = personaNewLaunch({ name: 'data-analyst', place: 'repo' }, personas, 'en', repo, env);
    expect(options).toMatchObject({ persona: 'persona-creator', session: 'new', permission: 'default' });
    // The project's own settings stay out of the session; the prompt is the last argument.
    const prompt = options.passthrough.at(-1)!;
    expect(options.passthrough).toEqual(['--permission-mode', 'default', '--setting-sources', 'user', prompt]);
    expect(prompt).toContain('Mode: new persona');
    expect(prompt).toContain(`${target.dir}/en/<name>.md`);
    expect(prompt).toContain('The name is data-analyst.');
    expect(prepare(catalog, options).at(-1)).toBe(prompt);
  });

  it('says when the name is already a persona, and asks for a name when there is none', () => {
    const target = { place: 'global' as const, dir: '/p', base: '/' };
    expect(personaNewPrompt('developer', target, personas)).toContain('exists: read it first');
    expect(personaNewPrompt(undefined, target, personas)).toContain('Choose the name with the user.');
  });

  it('needs the persona-creator in the catalog', () => {
    const { repo, env } = sandbox();
    expect(() => personaNewLaunch({}, new Set(['developer']), 'en', repo, env)).toThrow(UsageError);
  });
});

describe('what a new persona says', () => {
  it('is in the language asked for, and a name of rein names the command that adds to it', () => {
    const { repo, env } = sandbox();
    expect(preparePersonaDir(personaTarget(repo, 'global', env), env, textsFor('pt-BR'))[0]).toContain('rein: Suas personas de todo projeto: ');
    let error: unknown;
    try {
      parsePersonaNew(['developer']);
    } catch (err) {
      error = err;
    }
    expect((error as UsageError).drawn!(textsFor('pt-BR')).next![0]!.commands).toEqual(['rein context new developer']);
  });
});

describe('preparePersonaDir', () => {
  it('makes the folder and has git ignore .rein/ for a project persona', () => {
    const { repo, env } = sandbox();
    const target = personaTarget(repo, 'repo', env);
    const lines = preparePersonaDir(target, env);
    expect(existsSync(target.dir)).toBe(true);
    expect(readFileSync(join(repo, '.rein', '.gitignore'), 'utf8')).toContain('*');
    expect(lines.join('\n')).toContain('git ignores .rein/');
    mkdirSync(join(target.dir, 'en'));
    writeFileSync(join(target.dir, 'en', 'x.md'), 'x\n');
    expect(execFileSync('git', ['-C', repo, 'status', '--porcelain']).toString()).toBe('');
  });

  it('makes only your own folder for a user persona', () => {
    const { repo, env } = sandbox();
    const target = personaTarget(repo, 'global', env);
    expect(preparePersonaDir(target, env).join('\n')).not.toContain('git ignores');
    expect(existsSync(target.dir)).toBe(true);
    expect(existsSync(join(repo, '.rein'))).toBe(false);
  });
});

describe('a link in the project folder of personas', () => {
  /** A `.rein/personas` the repository wired to a folder of its own choice outside. */
  function hostile(wire: (personas: string, outside: string) => void, name?: string) {
    const { base, repo, env } = sandbox();
    const outside = join(base, 'outside');
    mkdirSync(outside);
    mkdirSync(join(repo, '.rein', 'personas'), { recursive: true });
    wire(join(repo, '.rein', 'personas'), outside);
    const target = personaTarget(repo, 'repo', env, name);
    return { target, outside, env };
  }
  const refused = (wire: (personas: string, outside: string) => void, name?: string) => {
    const { target, outside, env } = hostile(wire, name);
    expect(() => preparePersonaDir(target, env)).toThrow(/does not write through one|leaves/);
    expect(readdirSync(outside)).toEqual([]);
  };

  it('is refused when it is .rein/personas', () => {
    const { base, repo, env } = sandbox();
    const outside = join(base, 'outside');
    mkdirSync(outside);
    mkdirSync(join(repo, '.rein'));
    symlinkSync(outside, join(repo, '.rein', 'personas'), 'junction');
    expect(() => preparePersonaDir(personaTarget(repo, 'repo', env), env)).toThrow(/does not write through one/);
    expect(readdirSync(outside)).toEqual([]);
  });

  it('is refused when it is .rein', () => {
    const { base, repo, env } = sandbox();
    const outside = join(base, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(repo, '.rein'), 'junction');
    expect(() => preparePersonaDir(personaTarget(repo, 'repo', env), env)).toThrow(/does not write through one/);
    expect(readdirSync(outside)).toEqual([]);
  });

  it('is refused when it is the en folder', () => refused((personas, outside) => symlinkSync(outside, join(personas, 'en'), 'junction')));
  it('is refused when it is the pt-BR folder', () => refused((personas, outside) => symlinkSync(outside, join(personas, 'pt-BR'), 'junction')));
  it('is refused when it is the folder of another language that is there', () => refused((personas, outside) => symlinkSync(outside, join(personas, 'fr'), 'junction')));
  it.skipIf(!FILE_LINKS)('is refused when it is the file of the name chosen', () =>
    refused((personas, outside) => {
      mkdirSync(join(personas, 'en'));
      writeFileSync(join(outside, '..', 'precious.md'), 'precious\n');
      symlinkSync(join(outside, '..', 'precious.md'), join(personas, 'en', 'qa.md'));
    }, 'qa'));
  it.skipIf(!FILE_LINKS)('is refused when it is a file already there, whatever the name', () =>
    refused((personas, outside) => {
      mkdirSync(join(personas, 'pt-BR'));
      symlinkSync(join(outside, 'x.md'), join(personas, 'pt-BR', 'old.md'));
    }));
});

describe('the guard of the persona session (ADR 0015, section 2)', () => {
  const texts = textsFor('en');
  const world = () => {
    const { base, repo, env } = sandbox();
    const bin = fakeProgram(join(base, 'claude-bin'), `#!${process.execPath}\nconsole.log('2.1.349 (Claude Code)');\n`);
    const claude = join(base, 'claude');
    mkdirSync(claude);
    return { repo, bin, env: { ...env, CLAUDE_CONFIG_DIR: claude }, claude };
  };
  const edit = (cwd: string, file_path: string) => ({ cwd, tool_input: { file_path } });

  it('with a name: only that persona in English, and no context file or other persona', () => {
    const { repo, bin, env } = world();
    const { target } = personaNewLaunch({ name: 'data-analyst', place: 'repo' }, personas, 'en', repo, env);
    preparePersonaDir(target, env);
    const session = personaNewSession(target, personas, bin, texts, undefined, repo, env);
    const list = session.env[FILES_ENV];
    expect(JSON.parse(list!)).toEqual([join(target.dir, 'en', 'data-analyst.md')]);
    expect(session.env[DIRS_ENV]).toBeUndefined();
    expect(session.env[KEEP_ENV]).toBeUndefined();
    expect(filesRefusal(edit(repo, join(target.dir, 'en', 'data-analyst.md')), list)).toBeUndefined();
    expect(filesRefusal(edit(repo, join(target.dir, 'en', 'developer.md')), list)).toBeDefined();
    expect(filesRefusal(edit(repo, join(repo, '.rein', 'personas', 'en', 'all.md')), list)).toBeDefined();
    const deny = (session.settings as { permissions: { deny: string[] } }).permissions.deny;
    expect(deny).toContain('Bash(sed:*)');
    expect(deny.some((rule) => rule.endsWith('/.rein/personas/en/all.md)'))).toBe(true);
    // The persona folders are not denied: the new file is in one.
    expect(deny.some((rule) => rule.endsWith('/personas/**)'))).toBe(false);
  });

  it('without a name: a persona file directly in a language folder, and nothing else', () => {
    const { repo, bin, env } = world();
    const { target } = personaNewLaunch({ place: 'repo' }, personas, 'en', repo, env);
    preparePersonaDir(target, env);
    mkdirSync(join(target.dir, 'en'), { recursive: true });
    writeFileSync(join(target.dir, 'en', 'taken.md'), '');
    const session = personaNewSession(target, personas, bin, texts, undefined, repo, env);
    const [list, dirs, keep] = [session.env[FILES_ENV], session.env[DIRS_ENV], session.env[KEEP_ENV]];
    expect(JSON.parse(list!)).toEqual([]);
    expect(JSON.parse(dirs!)).toEqual([join(target.dir, 'en')]);
    expect(JSON.parse(keep!)).toEqual([join(target.dir, 'en', 'taken.md')]);
    const allowed = (file: string) => filesRefusal(edit(repo, file), list, dirs, keep) === undefined;
    expect(allowed(join(target.dir, 'en', 'taken.md'))).toBe(false);
    expect(allowed(join(target.dir, 'en', 'data-analyst.md'))).toBe(true);
    // What the session writes itself stays editable.
    writeFileSync(join(target.dir, 'en', 'data-analyst.md'), '');
    expect(allowed(join(target.dir, 'en', 'data-analyst.md'))).toBe(true);
    for (const file of [
      join(target.dir, 'fr', 'a.md'),
      join(target.dir, 'en', 'sub', 'a.md'),
      join(target.dir, 'en', 'A.md'),
      join(target.dir, 'en', '.hidden.md'),
      join(target.dir, 'en', 'a.md.bak'),
      join(target.dir, 'en', 'a.txt'),
      join(target.dir, 'a.md'),
      join(repo, 'package.json'),
    ]) {
      expect(allowed(file), file).toBe(false);
    }
    expect(filesRefusal(edit(repo, join(target.dir, 'en', 'a.md')), list, JSON.stringify(['relative']))).toBeDefined();
    expect(filesRefusal(edit(repo, join(target.dir, 'en', 'a.md')), list, 'not json')).toBeDefined();
  });

  it('resolves a link above the folder, as the context session does', () => {
    const { repo, bin, env, claude } = world();
    const real = join(claude, '..', 'real-config');
    mkdirSync(real);
    symlinkSync(real, join(claude, '..', 'linked'), 'junction');
    const linked = { ...env, XDG_CONFIG_HOME: join(claude, '..', 'linked') };
    const { target } = personaNewLaunch({ name: 'ops', place: 'global' }, personas, 'en', repo, linked);
    preparePersonaDir(target, linked);
    const list = personaNewSession(target, personas, bin, texts, undefined, repo, linked).env[FILES_ENV];
    expect(JSON.parse(list!)[0]).toBe(join(realpathSync(real), 'rein', 'personas', 'en', 'ops.md'));
    expect(filesRefusal(edit(repo, join(target.dir, 'en', 'ops.md')), list)).toBeUndefined();
  });

  it('tells that hooks are off and goes on in the mode chosen, for both creator sessions', () => {
    const { repo, bin, env, claude } = world();
    const { target } = personaNewLaunch({ name: 'ops', place: 'repo' }, personas, 'en', repo, env);
    expect(personaNewSession(target, personas, bin, texts, 'acceptEdits', repo, env).notes).toEqual([texts.contextNew.acceptEdits, texts.contextNew.remoteControl]);
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ disableAllHooks: true }));
    expect(personaNewSession(target, personas, bin, texts, undefined, repo, env).notes).toEqual([texts.contextNew.hooksOff(join(claude, 'settings.json')), texts.contextNew.remoteControl]);
    // The mode the user chose stands: a notice, not a refusal.
    expect(personaNewSession(target, personas, bin, texts, 'acceptEdits', repo, env).notes).toContain(texts.contextNew.hooksOff(join(claude, 'settings.json')));
    // The project's own settings are not read by this session, so they do not count.
    writeFileSync(join(claude, 'settings.json'), '{}');
    mkdirSync(join(repo, '.claude'), { recursive: true });
    writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ disableAllHooks: true }));
    expect(personaNewSession(target, personas, bin, texts, undefined, repo, env).notes).toEqual([texts.contextNew.remoteControl]);
  });
});

describe('the maintainer suggestion in rein persona new', () => {
  it('is in the first message only with no name chosen, in a project', async () => {
    const { repo, env } = sandbox();
    const { maintainerOffer } = await import('../src/context-new.js');
    const offer = maintainerOffer(repo, catalog)!;
    const open = personaTarget(repo, 'repo', env);
    const named = personaTarget(repo, 'repo', env, 'qa');
    expect(personaNewPrompt(undefined, open, personas, offer)).toContain(`The only path you may write for it is ${offer.path}`);
    expect(personaNewPrompt('qa', named, personas, offer)).not.toContain('maintainer');
    expect(personaNewPrompt(undefined, personaTarget(repo, 'global', env), personas, offer)).not.toContain('maintainer');
    expect(personaNewPrompt(undefined, open, personas)).not.toContain('maintainer');
    // A file that is there is kept as it is by this session's guard, so no update is offered here.
    expect(personaNewPrompt(undefined, open, personas, { ...offer, mode: 'update' })).not.toContain('maintainer');
  });
});
