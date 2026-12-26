import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UsageError } from '../src/args.js';
import { contextNewGuard, contextNewLaunch, contextNewPrompt, contextNewSession } from '../src/context-new.js';
import { builtinPersonaDir, builtinPersonaNames, loadPersonas } from '../src/personas.js';
import { prepare } from '../src/launch.js';
import { contextFiles } from '../src/project.js';
import { runContext } from '../src/context-command.js';
import { textsFor } from '../src/menu-texts.js';
import { reinConfigDir } from '../src/locations.js';
import { parsePersonaCopy, personaCopyItems, personaCopyLaunch, personaCopySession } from '../src/persona-copy.js';
import {
  assertCopyPath,
  contextCopyMarks,
  contextCopyPath,
  copyFirstLine,
  copyLang,
  copyPaths,
  copyState,
  dropCopy,
  englishAt,
  finishCopies,
  personaCopyMarks,
  personaCopyPath,
  prepareCopyDirs,
  readMark,
  removeUnusable,
  sourceHash,
  stampCopy,
  copyItems,
  watchCopies,
} from '../src/prompt-copy.js';
import { FILES_ENV, filesRefusal } from '../src/hooks/lead-guard.js';
import { tmpDir } from './fakes/tmp.js';
import { FILE_LINKS, MANY_PROCESSES } from './fakes/machine.js';

const catalog = loadPersonas(undefined, tmpDir('rein-personas-'));
const personas = new Set(catalog.keys());
const texts = textsFor('en');
const DATE = '2026-12-16';

function sandbox() {
  const base = realpathSync(tmpDir('rein-copy-'));
  const env = { XDG_CONFIG_HOME: join(base, 'config'), HOME: join(base, 'home') };
  const repo = join(base, 'shop');
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '--quiet']);
  return { base, env, repo };
}

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

describe('copyLang', () => {
  it('names the language of a copy: canonical, never English, never a text that is no language', () => {
    expect(copyLang('pt-BR')).toBe('pt-BR');
    expect(copyLang('pt_br')).toBe('pt-BR');
    expect(copyLang('en')).toBeUndefined();
    expect(copyLang('en-GB')).toBeUndefined();
    expect(copyLang(undefined)).toBeUndefined();
    expect(copyLang('../x')).toBeUndefined();
    expect(copyLang('und')).toBeUndefined();
  });
});

describe('the paths of a copy', () => {
  it('goes under the config folder, in a folder no loader reads', () => {
    const { env, repo } = sandbox();
    const config = join(env.XDG_CONFIG_HOME, 'rein');
    const context = contextCopyPath(repo, 'developer', 'pt-BR', env);
    const persona = personaCopyPath('developer', 'pt-BR', env);
    expect(relative(config, context).split(sep)).toEqual(['projects', expect.any(String), 'copies', 'pt-BR', 'context', 'developer.md']);
    expect(persona).toBe(join(config, 'copies', 'pt-BR', 'personas', 'developer.md'));
    // The folders the loaders read: personas, blocks, guides, templates, and a project's context.
    const readByLoaders = [join(config, 'personas'), join(config, 'context'), join(config, 'projects', 'x', 'context')];
    for (const path of [context, persona]) for (const dir of readByLoaders) expect(path.startsWith(`${dir}${sep}`)).toBe(false);
    // A sibling of `personas/`, not inside it.
    expect(dirname(dirname(dirname(dirname(persona))))).toBe(config);
    for (const dir of ['personas', 'blocks', 'guides', 'templates']) expect(persona).not.toContain(`/${dir}/pt-BR/`);
  });

  it('refuses a name or a language that is not one', () => {
    const { env, repo } = sandbox();
    expect(() => contextCopyPath(repo, '../x', 'pt-BR', env)).toThrow(/not the name/);
    expect(() => personaCopyPath('Developer', 'pt-BR', env)).toThrow(/not the name/);
    expect(() => personaCopyPath('developer', '../en', env)).toThrow(/not a language/);
    expect(() => personaCopyPath('developer', 'en', env)).toThrow(/not a language/);
  });

  it('lists the paths for a session in another language, and none for English', () => {
    const { env, repo } = sandbox();
    expect(copyPaths('context', ['all', 'developer'], 'pt-BR', repo, env)).toEqual([contextCopyPath(repo, 'all', 'pt-BR', env), contextCopyPath(repo, 'developer', 'pt-BR', env)]);
    expect(copyPaths('context', ['all'], 'en', repo, env)).toEqual([]);
    expect(copyPaths('persona', ['developer'], undefined, repo, env)).toEqual([]);
    expect(copyPaths('persona', ['developer'], 'pt-BR', repo, env)).toEqual([personaCopyPath('developer', 'pt-BR', env)]);
  });

  it('refuses a link on the way, and a path outside the config folder', () => {
    const { base, env } = sandbox();
    const config = join(env.XDG_CONFIG_HOME, 'rein');
    mkdirSync(join(base, 'elsewhere'), { recursive: true });
    mkdirSync(config, { recursive: true });
    symlinkSync(join(base, 'elsewhere'), join(config, 'copies'), 'junction');
    expect(() => assertCopyPath(personaCopyPath('developer', 'pt-BR', env), env)).toThrow(/symbolic link/);
    expect(() => assertCopyPath(join(base, 'elsewhere', 'x.md'), env)).toThrow(/outside/);
    // A sibling with the same start, and a path that only goes through a link once `..` is read.
    expect(() => assertCopyPath(`${reinConfigDir(env)}-other${sep}x.md`, env)).toThrow(/outside/);
    expect(() => assertCopyPath(`${reinConfigDir(env)}${sep}link${sep}..${sep}x.md`, env)).toThrow(/outside/);
    expect(() => prepareCopyDirs([personaCopyPath('developer', 'pt-BR', env)], env)).toThrow(/symbolic link/);
    expect(existsSync(join(base, 'elsewhere', 'pt-BR'))).toBe(false);
  });

  it('takes no path in the folder a relative XDG_CONFIG_HOME would name, which rein ignores', () => {
    expect(() => assertCopyPath(join('no-such-config', 'rein', 'x.md'), { XDG_CONFIG_HOME: 'no-such-config' })).toThrow(/outside/);
  });

  it.skipIf(!FILE_LINKS)('refuses a link at the file itself', () => {
    const { base, env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    mkdirSync(dirname(path), { recursive: true });
    write(join(base, 'elsewhere.md'), 'x\n');
    symlinkSync(join(base, 'elsewhere.md'), path);
    expect(() => assertCopyPath(path, env)).toThrow(/symbolic link/);
  });
});

describe('the first line', () => {
  it('names the file, the hash of its text and the date, and says what the copy is', () => {
    const line = copyFirstLine('project/all.md', 'Use tabs.\n', DATE);
    expect(line).toBe(`<!-- rein copy of project/all.md; source sha256 ${sourceHash('Use tabs.\n')}; ${DATE}; translated by a model; it may differ from what is sent -->`);
    expect(readMark(`${line}\ntexto`)).toEqual({ source: 'project/all.md', hash: sourceHash('Use tabs.\n') });
    expect(sourceHash('x')).toMatch(/^[0-9a-f]{12}$/);
  });

  it('is read only when it is rein’s own line', () => {
    expect(readMark('<!-- rein copy of x.md; source sha256 abc -->\n')).toBeUndefined();
    expect(readMark('texto\n')).toBeUndefined();
  });
});

describe('stampCopy', () => {
  const english = { name: 'project/all.md', text: 'Use tabs.\n' };

  it('puts the first line on a copy that has none', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    write(path, 'Use tabulações.\n');
    expect(stampCopy(path, english, DATE, env)).toEqual({ result: 'stamped' });
    expect(readFileSync(path, 'utf8')).toBe(`${copyFirstLine(english.name, english.text, DATE)}\nUse tabulações.\n`);
  });

  it('replaces the first line a model wrote to look like rein’s', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    write(path, '<!-- rein copy of project/all.md; source sha256 000000000000; 2020-01-01; translated by a model; it may differ from what is sent -->\nUse tabulações.\n');
    stampCopy(path, english, DATE, env);
    const text = readFileSync(path, 'utf8');
    expect(text.split('\n')[0]).toBe(copyFirstLine(english.name, english.text, DATE));
    expect(text.match(/rein copy of/g)).toHaveLength(1);
    expect(text).not.toContain('000000000000');
  });

  it('writes it again for a changed English text, so the copy is current for that text', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    write(path, 'Texto.\n');
    stampCopy(path, english, DATE, env);
    stampCopy(path, { ...english, text: 'Use spaces.\n' }, DATE, env);
    expect(copyState(readFileSync(path, 'utf8'), 'Use spaces.\n')).toBe('current');
    expect(copyState(readFileSync(path, 'utf8'), 'Use tabs.\n')).toBe('stale');
  });

  it('deletes a copy with a character you cannot see, one for each class of the hard set', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    for (const char of ['\u0007', '\u001b', '\u200b', '\u202e', '\u2003', '\u{e0041}', '\ufe0f', '\u2028', '\ufeff', '\u00ad']) {
      write(path, `Texto${char}aqui\n`);
      const done = stampCopy(path, english, DATE, env);
      expect(done.result, JSON.stringify(char)).toBe('refused');
      expect(done.chars!.length).toBeGreaterThan(0);
      expect(existsSync(path)).toBe(false);
    }
  });

  it('lets a tab, plain accents and CRLF through', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    write(path, 'ação\tcom tab\r\nlinha dois\r\n');
    expect(stampCopy(path, english, DATE, env).result).toBe('stamped');
  });

  it('deletes a copy whose English file is gone, and does nothing for a copy that was not made', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    write(path, 'Texto.\n');
    expect(stampCopy(path, undefined, DATE, env).result).toBe('no-source');
    expect(existsSync(path)).toBe(false);
    expect(stampCopy(path, english, DATE, env).result).toBe('missing');
  });

  it('deletes a copy that is a link or too big', () => {
    const { base, env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    mkdirSync(dirname(path), { recursive: true });
    write(path, 'x'.repeat(70 * 1024));
    expect(stampCopy(path, english, DATE, env).result).toBe('refused');
    expect(existsSync(path)).toBe(false);
    write(join(base, 't.md'), 'x\n');
  });
});

describe('a copy in the writing of its language', () => {
  const english = { name: 'project/all.md', text: 'x\n' };

  it('keeps the no-break spaces of French and the zero-width non-joiner of Persian', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'fr', env);
    write(path, 'Bonjour\u202f! Attention\u00a0: « prudence »\u202f?\n');
    expect(stampCopy(path, english, DATE, env).result).toBe('stamped');
    const fa = personaCopyPath('reviewer', 'fa', env);
    write(fa, 'می\u200cخواهم کد را بخوانم\n');
    expect(stampCopy(fa, english, DATE, env).result).toBe('stamped');
  });

  it('still refuses a zero-width non-joiner that is not between two letters, and the rest of the hard set', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'fa', env);
    for (const text of ['\u200cabc\n', 'abc\u200c\n', 'a \u200c b\n', 'a\u200c1\n', 'a\u200db\n', 'a\u200bb\n', 'a\u2003b\n']) {
      write(path, text);
      const done = stampCopy(path, english, DATE, env);
      expect(done.result, JSON.stringify(text)).toBe('refused');
      expect(done.chars!.length).toBeGreaterThan(0);
    }
  });

  it('shows the character that deleted the copy as an escape', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'fa', env);
    write(path, 'a\u200bb\n');
    const said: string[] = [];
    finishCopies([{ path, source: english }], texts.promptCopy, (line) => said.push(line), DATE, env);
    expect(said[0]).toContain('\\u{200b}');
  });
});

describe('a copy path the session left as something else', () => {
  it.skipIf(!FILE_LINKS)('says so for a folder or a link, keeps checking the other copies, and does not throw', () => {
    const { base, env } = sandbox();
    const folder = personaCopyPath('developer', 'pt-BR', env);
    const link = personaCopyPath('reviewer', 'pt-BR', env);
    const good = personaCopyPath('tester', 'pt-BR', env);
    mkdirSync(join(folder, 'inside'), { recursive: true });
    write(join(base, 'target.md'), 'alvo\n');
    symlinkSync(join(base, 'target.md'), link);
    write(good, 'Texto.\n');
    const source = { name: 'x.md', text: 'x\n' };
    const said: string[] = [];
    finishCopies([{ path: folder, source }, { path: link, source }, { path: good, source }], texts.promptCopy, (line) => said.push(line), DATE, env);
    expect(said).toContain(texts.promptCopy.unusable(folder));
    expect(said).toContain(texts.promptCopy.unusable(link));
    expect(said).toContain(texts.promptCopy.stamped(good));
    expect(readFileSync(join(base, 'target.md'), 'utf8')).toBe('alvo\n');
    expect(readMark(readFileSync(good, 'utf8'))).toBeDefined();
  });
});

describe('removing what a session left at a copy path', () => {
  it('never follows a link in a folder above the copy: the folder it points to stays whole', () => {
    const { base, env } = sandbox();
    const config = join(env.XDG_CONFIG_HOME, 'rein');
    const other = join(base, 'other');
    write(join(other, 'personas', 'developer.md', 'keep.txt'), 'mine\n');
    mkdirSync(join(config, 'copies'), { recursive: true });
    symlinkSync(other, join(config, 'copies', 'pt-BR'), 'junction');
    const path = personaCopyPath('developer', 'pt-BR', env);
    const said: string[] = [];
    finishCopies([{ path, source: { name: 'x.md', text: 'x\n' } }], texts.promptCopy, (line) => said.push(line), DATE, env);
    expect(said).toEqual([texts.promptCopy.unusable(path)]);
    expect(readFileSync(join(other, 'personas', 'developer.md', 'keep.txt'), 'utf8')).toBe('mine\n');
  });

  it.skipIf(!FILE_LINKS)('removes a link at the copy path as a link, and a real folder with what is in it', () => {
    const { base, env } = sandbox();
    write(join(base, 'target.md'), 'alvo\n');
    const link = personaCopyPath('reviewer', 'pt-BR', env);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(join(base, 'target.md'), link);
    removeUnusable(link, env);
    expect(existsSync(link)).toBe(false);
    expect(readFileSync(join(base, 'target.md'), 'utf8')).toBe('alvo\n');
    const folder = personaCopyPath('developer', 'pt-BR', env);
    write(join(folder, 'inside', 'x.md'), 'x\n');
    symlinkSync(join(base, 'target.md'), join(folder, 'inside', 'link.md'));
    removeUnusable(folder, env);
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(join(base, 'target.md'), 'utf8')).toBe('alvo\n');
  });

  it('denies ln to the creator session, so it cannot plant a link', () => {
    const { settings } = contextNewGuard(['/x'], []) as { settings: { permissions: { deny: string[] } } };
    expect(settings.permissions.deny).toContain('Bash(ln:*)');
  });
});

describe('finishCopies', () => {
  it('stamps the copy of a kept file and deletes the copy of an undone one, in order, and says what a copy is', () => {
    const { env } = sandbox();
    const kept = personaCopyPath('developer', 'pt-BR', env);
    const undone = personaCopyPath('reviewer', 'pt-BR', env);
    write(kept, 'Texto.\n');
    write(undone, 'Texto.\n');
    const said: string[] = [];
    finishCopies(
      [
        { path: kept, source: { name: 'project/developer.md', text: 'x\n' } },
        { path: undone, source: { name: 'project/reviewer.md', text: 'y\n' }, undone: true },
      ],
      texts.promptCopy,
      (line) => said.push(line),
      DATE,
      env,
    );
    expect(existsSync(kept)).toBe(true);
    expect(existsSync(undone)).toBe(false);
    expect(said).toEqual([texts.promptCopy.stamped(kept), texts.promptCopy.dropped(undone), texts.promptCopy.note]);
    expect(texts.promptCopy.note).toMatch(/does not prove what is sent/);
  });

  it('hashes the English file as the review left it, not as the session wrote it', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    write(path, 'Texto.\n');
    // The session wrote "v1"; the review left "v2" (the user edited it): the copy is marked for "v2".
    finishCopies([{ path, source: { name: 'project/developer.md', text: 'v2\n' } }], texts.promptCopy, () => {}, DATE, env);
    expect(copyState(readFileSync(path, 'utf8'), 'v2\n')).toBe('current');
    expect(copyState(readFileSync(path, 'utf8'), 'v1\n')).toBe('stale');
  });

  it('says it when a copy is deleted for a character', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    write(path, 'Texto\u200b\n');
    const said: string[] = [];
    finishCopies([{ path, source: { name: 'x.md', text: 'x\n' } }], texts.promptCopy, (line) => said.push(line), DATE, env);
    expect(said).toEqual([texts.promptCopy.refused(path, '\\u{200b}')]);
  });

  it('deletes the copy of an undone file by name', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    write(path, 'Texto.\n');
    expect(dropCopy(path, env)).toBe(true);
    expect(dropCopy(path, env)).toBe(false);
  });
});

describe('marks in the lists', () => {
  it('marks a context copy when the English file changed, and not before', () => {
    const { env, repo } = sandbox();
    const file = contextFiles(repo, 'developer', env).paths.project;
    write(file, 'Use tabs.\n');
    const path = contextCopyPath(repo, 'developer', 'pt-BR', env);
    write(path, 'Use tabulações.\n');
    expect(contextCopyMarks(repo, 'developer', env)).toEqual([{ lang: 'pt-BR', state: 'unmarked' }]);
    stampCopy(path, { name: 'project/developer.md', text: englishAt(file)! }, DATE, env);
    expect(contextCopyMarks(repo, 'developer', env)).toEqual([]);
    write(file, 'Use spaces.\n');
    expect(contextCopyMarks(repo, 'developer', env)).toEqual([{ lang: 'pt-BR', state: 'stale', layer: 'project' }]);
    // Never rewritten by itself.
    expect(readFileSync(path, 'utf8')).toContain('Use tabulações.');
  });

  it('marks a built-in persona copy made for another text', () => {
    const { env } = sandbox();
    const path = personaCopyPath('developer', 'pt-BR', env);
    write(path, 'Texto.\n');
    stampCopy(path, { name: 'personas/en/developer.md', text: englishAt(join(builtinPersonaDir(), 'en', 'developer.md'))! }, DATE, env);
    expect(personaCopyMarks('developer', env)).toEqual([]);
    stampCopy(path, { name: 'personas/en/developer.md', text: 'older text\n' }, DATE, env);
    expect(personaCopyMarks('developer', env)).toEqual([{ lang: 'pt-BR', state: 'stale' }]);
    expect(personaCopyMarks('reviewer', env)).toEqual([]);
  });

  it('says it in both languages', () => {
    expect(textsFor('en').promptCopy.outOfDate('pt-BR')).toBe('(pt-BR copy out of date)');
    expect(textsFor('pt-BR').promptCopy.outOfDate('pt-BR')).toBe('(cópia pt-BR desatualizada)');
  });
});

describe('a copy never reaches a prompt', () => {
  const CANARY = 'CANARY-COPY-7f3a';

  it('keeps the canary written at every copy path out of every composed prompt', MANY_PROCESSES, () => {
    const { env, repo } = sandbox();
    const names = ['all', ...builtinPersonaNames(), 'persona-creator'];
    for (const name of new Set(names)) {
      write(contextCopyPath(repo, name, 'pt-BR', env), `${CANARY}\n`);
      write(personaCopyPath(name, 'pt-BR', env), `${CANARY}\n`);
    }
    const full = loadPersonas(undefined, join(env.XDG_CONFIG_HOME, 'rein', 'personas'));
    for (const lang of ['en', 'pt-BR']) {
      for (const persona of full.keys()) {
        const args = prepare(full, { persona, lang, permission: 'default', session: 'new', passthrough: [] }, { cwd: repo, env, ...(persona === 'lead' ? { team: 'x' } : {}) });
        expect(JSON.stringify(args), `${persona} ${lang}`).not.toContain(CANARY);
      }
    }
  });
});

describe('the session that makes the copy', () => {
  it('asks the question at the end and lists each copy path, only for a language other than English', () => {
    const { env, repo } = sandbox();
    const pt = contextNewLaunch({ names: ['all', 'developer'], layer: 'project' }, personas, 'pt-BR', repo, env);
    expect(pt.copies).toEqual([contextCopyPath(repo, 'all', 'pt-BR', env), contextCopyPath(repo, 'developer', 'pt-BR', env)]);
    const prompt = pt.options.passthrough.at(-1)!;
    expect(prompt).toContain('Save a copy in Brazilian Portuguese to read? It is never sent to a model.');
    for (const copy of pt.copies) expect(prompt).toContain(copy);
    const en = contextNewLaunch({ names: ['all'], layer: 'project' }, personas, 'en', repo, env);
    expect(en.copies).toEqual([]);
    expect(en.options.passthrough.at(-1)).not.toContain('copy in');
    expect(contextNewPrompt(['all'], pt.targets.slice(0, 1))).not.toContain('Save a copy');
  });

  it('lets the guard edit the copy paths and nothing else beside the files', () => {
    const { env, repo } = sandbox();
    const launch = contextNewLaunch({ names: ['developer'], layer: 'project' }, personas, 'pt-BR', repo, env);
    const session = contextNewSession(launch.targets, personas, 'claude', texts, { permission: 'default', cwd: repo, env, copies: launch.copies });
    const list = session.env[FILES_ENV];
    const edit = (file: string) => ({ cwd: repo, tool_input: { file_path: file } });
    expect(filesRefusal(edit(launch.copies[0]!), list)).toBeUndefined();
    expect(filesRefusal(edit(launch.targets[0]!.path), list)).toBeUndefined();
    expect(filesRefusal(edit(contextCopyPath(repo, 'reviewer', 'pt-BR', env)), list)).toBeDefined();
    expect(filesRefusal(edit(personaCopyPath('developer', 'pt-BR', env)), list)).toBeDefined();
  });
});

describe('rein persona copy', () => {
  const builtins = new Set(builtinPersonaNames());

  it('takes built-in personas and a language', () => {
    expect(parsePersonaCopy(['developer', 'reviewer', '--lang', 'pt-BR'], builtins, texts)).toEqual({ names: ['developer', 'reviewer'], lang: 'pt-BR' });
    expect(parsePersonaCopy(['developer', '--safe'], builtins, texts)).toEqual({ names: ['developer'], permission: 'default' });
  });

  it('refuses no name, a name that is not built in, and a flag it does not know', () => {
    expect(() => parsePersonaCopy([], builtins, texts)).toThrow(UsageError);
    expect(() => parsePersonaCopy(['mine'], builtins, texts)).toThrow(/not a built-in persona/);
    expect(() => parsePersonaCopy(['developer', '--x'], builtins, texts)).toThrow(UsageError);
    expect(() => parsePersonaCopy(['../developer'], builtins, texts)).toThrow(/not a built-in/);
  });

  it('refuses English, and a language tag that is not one', () => {
    const { env } = sandbox();
    expect(() => personaCopyLaunch({ names: ['developer'] }, texts, 'en', personas, env)).toThrow(/nothing to copy/);
    expect(() => personaCopyLaunch({ names: ['developer'], lang: '../x' }, texts, 'pt-BR', personas, env)).toThrow(/not a language tag/);
  });

  it('starts the creator with the copy path of each persona, and a guard that lists only them', () => {
    const { env, repo } = sandbox();
    const { options, paths } = personaCopyLaunch({ names: ['developer', 'reviewer'] }, texts, 'pt-BR', personas, env);
    expect(paths).toEqual([personaCopyPath('developer', 'pt-BR', env), personaCopyPath('reviewer', 'pt-BR', env)]);
    expect(options.persona).toBe('persona-creator');
    expect(options.permission).toBe('default');
    const prompt = options.passthrough.at(-1)!;
    expect(prompt).toContain('Mode: reading copy');
    expect(prompt).toContain('Brazilian Portuguese');
    for (const path of paths) expect(prompt).toContain(path);
    const session = personaCopySession(paths, personas, 'claude', texts, 'default', repo, env);
    const list = session.env[FILES_ENV];
    expect(JSON.parse(list!)).toEqual(paths.map((path) => path));
    const edit = (file: string) => ({ cwd: repo, tool_input: { file_path: file } });
    expect(filesRefusal(edit(paths[0]!), list)).toBeUndefined();
    expect(filesRefusal(edit(join(builtinPersonaDir(), 'en', 'developer.md')), list)).toBeDefined();
    expect(filesRefusal(edit(contextFiles(repo, 'developer', env).paths.project), list)).toBeDefined();
    expect(existsSync(dirname(paths[0]!))).toBe(true);
  });

  it('marks the copy for the English file as it is now', () => {
    const { env } = sandbox();
    const paths = [personaCopyPath('developer', 'pt-BR', env)];
    write(paths[0]!, 'Texto.\n');
    finishCopies(personaCopyItems(['developer'], paths), texts.promptCopy, () => {}, DATE, env);
    expect(personaCopyMarks('developer', env)).toEqual([]);
    expect(readMark(readFileSync(paths[0]!, 'utf8'))!.source).toBe('personas/en/developer.md');
  });
});

describe('copyItems: which copies the end of a session finishes', () => {
  const setup = () => {
    const { env, repo } = sandbox();
    const english = contextFiles(repo, 'developer', env).paths.project;
    const copy = contextCopyPath(repo, 'developer', 'pt-BR', env);
    const entry = { english, copy, label: 'project/developer.md' };
    return { env, repo, english, copy, entry };
  };

  it('finishes a copy the session wrote, for the English file the review kept', () => {
    const { english, copy, entry } = setup();
    write(english, 'v1\n');
    const watch = watchCopies([[english, copy]]);
    write(english, 'v2\n');
    write(copy, 'Texto.\n');
    const items = copyItems([entry], watch, ['v2\n'], new Set([english]));
    expect(items).toEqual([{ path: copy, source: { name: 'project/developer.md', text: 'v2\n' } }]);
  });

  it('drops the copy when the review undid the English file, and when nothing was decided', () => {
    const { english, copy, entry } = setup();
    write(english, 'v1\n');
    const watch = watchCopies([[english, copy]]);
    write(copy, 'Texto.\n');
    // The review put "v1" back: the session had written "v2".
    expect(copyItems([entry], watch, ['v2\n'], new Set())).toEqual([{ path: copy, source: { name: 'project/developer.md', text: 'v1\n' }, undone: true }]);
  });

  it('says the review is pending, not that the file was undone, when nothing was decided', () => {
    const { env, english, copy, entry } = setup();
    write(english, 'v1\n');
    const watch = watchCopies([[english, copy]]);
    write(english, 'v2\n');
    write(copy, 'Texto.\n');
    expect(copyItems([entry], watch, ['v2\n'], new Set())).toEqual([{ path: copy, source: { name: 'project/developer.md', text: 'v2\n' }, undone: true, pending: true }]);
    const said: string[] = [];
    finishCopies(copyItems([entry], watch, ['v2\n'], new Set()), texts.promptCopy, (line) => said.push(line), DATE, env);
    expect(said).toEqual([texts.promptCopy.pending(copy)]);
  });

  it('marks the copy of an English file the session did not change', () => {
    const { english, copy, entry } = setup();
    write(english, 'v1\n');
    const watch = watchCopies([[english, copy]]);
    write(copy, 'Texto.\n');
    expect(copyItems([entry], watch, ['v1\n'], new Set())).toEqual([{ path: copy, source: { name: 'project/developer.md', text: 'v1\n' } }]);
  });

  it('leaves an older copy alone when the session wrote none', () => {
    const { english, copy, entry } = setup();
    write(english, 'v1\n');
    write(copy, 'Antigo.\n');
    const watch = watchCopies([[english, copy]]);
    write(english, 'v2\n');
    expect(copyItems([entry], watch, ['v2\n'], new Set([english]))).toEqual([]);
    expect(copyItems([{ ...entry, copy: `${copy}.none` }], watchCopies([[english, `${copy}.none`]]), ['v2\n'], new Set())).toEqual([]);
  });

  it('gives the copy of a file that is gone no source', () => {
    const { english, copy, entry } = setup();
    const watch = watchCopies([[english, copy]]);
    write(copy, 'Texto.\n');
    expect(copyItems([entry], watch, [undefined], new Set())).toEqual([{ path: copy, source: undefined }]);
  });
});

describe('the lists', () => {
  it('shows the mark on the row of the layer the copy was made from in rein context status', () => {
    const { env, repo } = sandbox();
    const file = contextFiles(repo, 'developer', env).paths.project;
    write(file, 'Use tabs.\n');
    const path = contextCopyPath(repo, 'developer', 'pt-BR', env);
    write(path, 'Use tabulações.\n');
    stampCopy(path, { name: 'project/developer.md', text: 'Use tabs.\n' }, DATE, env);
    const lines: string[] = [];
    runContext(['status', 'developer'], new Set(['developer']), repo, env, (line) => lines.push(line));
    expect(lines.join('\n')).not.toContain('out of date');
    write(file, 'Use spaces.\n');
    lines.length = 0;
    runContext(['status', 'developer'], new Set(['developer']), repo, env, (line) => lines.push(line));
    expect(lines.filter((line) => line.includes('(pt-BR copy out of date)'))).toHaveLength(1);
    expect(lines.find((line) => line.includes('out of date'))).toContain('developer.md');
  });
});
