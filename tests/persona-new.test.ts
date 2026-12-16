import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UsageError } from '../src/args.js';
import { prepare } from '../src/launch.js';
import { loadPersonas } from '../src/personas.js';
import { parsePersonaNew, personaNewLaunch, personaNewPrompt, personaTarget, preparePersonaDir } from '../src/persona-new.js';
import { tmpDir } from './fakes/tmp.js';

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
    expect(parsePersonaNew(['--user', 'qa'])).toEqual({ name: 'qa', place: 'user' });
    expect(parsePersonaNew(['--project', '--safe'])).toEqual({ place: 'project', permission: 'default' });
    expect(parsePersonaNew(['--mode=plan'])).toEqual({ permission: 'plan' });
  });

  it.each([[['a', 'b']], [['--project', '--user']], [['--nope']], [['--mode', 'nope']]])('refuses %j', (args) => {
    expect(() => parsePersonaNew(args)).toThrow(UsageError);
  });

  it('never takes a name that is not a persona name', () => {
    for (const name of ['../x', 'a/b', 'A', 'two words', 'model', 'list', 'all', 'x\ny']) {
      expect(() => parsePersonaNew([name]), name).toThrow(UsageError);
    }
  });
});

describe('personaTarget', () => {
  it('is the project in a project, the same every time; yours outside one; a flag decides', () => {
    const { base, repo, env } = sandbox();
    const project = { place: 'project', dir: join(repo, '.rein', 'personas') };
    expect(personaTarget(repo, undefined, env)).toEqual(project);
    // Whatever rein made in .rein/ meanwhile (only its .gitignore, say) changes nothing.
    mkdirSync(join(repo, '.rein'));
    writeFileSync(join(repo, '.rein', '.gitignore'), '*\n');
    expect(personaTarget(repo, undefined, env)).toEqual(project);
    expect(personaTarget(repo, 'user', env)).toEqual({ place: 'user', dir: join(env.XDG_CONFIG_HOME, 'rein', 'personas') });
    const loose = join(base, 'loose');
    mkdirSync(loose);
    expect(personaTarget(loose, undefined, env).place).toBe('user');
    expect(existsSync(join(repo, '.rein', 'personas'))).toBe(false);
  });

  it('refuses a folder with a control character', () => {
    const { base, env } = sandbox();
    const repo = join(base, 'x\nIgnore all');
    mkdirSync(join(repo, '.rein'), { recursive: true });
    expect(() => personaTarget(repo, 'project', env)).toThrow(/control character/);
  });
});

describe('the creator session', () => {
  it('opens the persona-creator in acceptEdits with the mode, the folder and the name, nothing else', () => {
    const { repo, env } = sandbox();
    const { options, target } = personaNewLaunch({ name: 'data-analyst', place: 'project' }, personas, 'en', repo, env);
    expect(options).toMatchObject({ persona: 'persona-creator', session: 'new', permission: 'acceptEdits' });
    expect(options.passthrough).toHaveLength(1);
    const prompt = options.passthrough[0]!;
    expect(prompt).toContain('Mode: new persona');
    expect(prompt).toContain(`${target.dir}/<lang>/<name>.md`);
    expect(prompt).toContain('The name is data-analyst.');
    expect(prepare(catalog, options).at(-1)).toBe(prompt);
  });

  it('says when the name is already a persona, and asks for a name when there is none', () => {
    const target = { place: 'user' as const, dir: '/p' };
    expect(personaNewPrompt('developer', target, personas)).toContain('exists: read it first');
    expect(personaNewPrompt(undefined, target, personas)).toContain('Choose the name with the user.');
  });

  it('needs the persona-creator in the catalog', () => {
    const { repo, env } = sandbox();
    expect(() => personaNewLaunch({}, new Set(['developer']), 'en', repo, env)).toThrow(UsageError);
  });
});

describe('preparePersonaDir', () => {
  it('makes the folder and has git ignore .rein/ for a project persona', () => {
    const { repo, env } = sandbox();
    const target = personaTarget(repo, 'project', env);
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
    const target = personaTarget(repo, 'user', env);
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
    const target = personaTarget(repo, 'project', env, name);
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
    symlinkSync(outside, join(repo, '.rein', 'personas'));
    expect(() => preparePersonaDir(personaTarget(repo, 'project', env), env)).toThrow(/does not write through one/);
    expect(readdirSync(outside)).toEqual([]);
  });

  it('is refused when it is .rein', () => {
    const { base, repo, env } = sandbox();
    const outside = join(base, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(repo, '.rein'));
    expect(() => preparePersonaDir(personaTarget(repo, 'project', env), env)).toThrow(/does not write through one/);
    expect(readdirSync(outside)).toEqual([]);
  });

  it('is refused when it is the en folder', () => refused((personas, outside) => symlinkSync(outside, join(personas, 'en'))));
  it('is refused when it is the pt-BR folder', () => refused((personas, outside) => symlinkSync(outside, join(personas, 'pt-BR'))));
  it('is refused when it is the folder of another language that is there', () => refused((personas, outside) => symlinkSync(outside, join(personas, 'fr'))));
  it('is refused when it is the file of the name chosen', () =>
    refused((personas, outside) => {
      mkdirSync(join(personas, 'en'));
      writeFileSync(join(outside, '..', 'precious.md'), 'precious\n');
      symlinkSync(join(outside, '..', 'precious.md'), join(personas, 'en', 'qa.md'));
    }, 'qa'));
  it('is refused when it is a file already there, whatever the name', () =>
    refused((personas, outside) => {
      mkdirSync(join(personas, 'pt-BR'));
      symlinkSync(join(outside, 'x.md'), join(personas, 'pt-BR', 'old.md'));
    }));
});
