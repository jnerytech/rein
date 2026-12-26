/** `rein memory status` (ADR 0026, step 1), and `install` and `uninstall` (section 4). */
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMemory } from '../../src/memory/command.js';
import { installAtStart } from '../../src/memory/start.js';
import { MENU_TEXTS, type MenuTexts } from '../../src/menu-texts.js';
import { noteText, type Note } from '../../src/notes.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const NOW = new Date('2026-12-24T12:00:00Z');

function project() {
  const base = realpathSync(tmpDir('rein-memory-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  sh(cwd, 'init', '--quiet');
  sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'c');
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
  const folder = join(cwd, '.rein', 'memory');
  write(join(folder, '.gitignore'), '*\n');
  const add = (name: string, over: Partial<Note> = {}) => write(join(folder, `${name}.md`), noteText({ name, description: name, modified: '2026-12-23T12:00:00.000Z', ...over }, 'text'));
  return { folder, add, status: (texts?: MenuTexts) => runMemory(['status'], cwd, env, NOW, texts) };
}

describe('rein memory status', () => {
  it('prints in the language asked for, the reasons to check too', () => {
    const p = project();
    expect(p.status(MENU_TEXTS['pt-BR'])).toBe(`Nenhuma nota com assunto em ${p.folder}.`);
    p.add('old', { modified: '2026-01-01T00:00:00.000Z' });
    expect(p.status(MENU_TEXTS['pt-BR']).split('\n')).toEqual([
      `1 nota com assunto em ${p.folder}: 1 a conferir, 1 sem checagem.`,
      '- old (fonte: escrita antes das revisões): tem mais de 90 dias',
    ]);
  });

  it('counts the notes with a subject, and says why each to check is', () => {
    const p = project();
    expect(p.status()).toBe(`No note with a subject in ${p.folder}.`);
    p.add('fine', { source: 'the user', type: 'decision' });
    p.add('old', { modified: '2026-01-01T00:00:00.000Z' });
    p.add('wrong', { source: 'the CI file', check: { file: 'ci.yml', text: 'node' } });
    p.add('shop-team-01_developer-01', { modified: '2026-01-01T00:00:00.000Z' });
    expect(p.status().split('\n')).toEqual([
      `3 notes with a subject in ${p.folder}: 2 to check, 2 with no check.`,
      expect.stringMatching(/^- (old|wrong) /),
      expect.stringMatching(/^- (old|wrong) /),
    ]);
    expect(p.status()).toContain('- old (source: written before reviews): older than 90 days');
    expect(p.status()).toContain('- wrong (source: the CI file): its check does not find the text in ci.yml as committed');
  });

  it('takes nothing but status', () => {
    for (const argv of [[], ['review'], ['status', 'x']]) expect(() => runMemory(argv)).toThrow('Usage: rein memory [status');
  });
});

describe('rein memory install and uninstall', () => {
  function repository() {
    const base = realpathSync(tmpDir('rein-memory-'));
    const root = join(base, 'shop');
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
    write(join(root, 'README.md'), 'shop\n');
    sh(root, 'init', '--quiet');
    sh(root, 'add', '.');
    sh(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'c');
    const run = (...argv: string[]) => runMemory(argv, root, env, NOW);
    return { base, root, env, run };
  }

  it('writes the files, and takes all of them out again', () => {
    const p = repository();
    expect(p.run('install')).toContain('git does not see them.');
    expect(p.run('install')).toBe("rein's memory is in this repository already.");
    const out = p.run('uninstall');
    expect(out).toContain('rein removed .claude/settings.local.json');
    expect(out).toContain('`rein memory install` does.');
    expect(out).not.toContain('git rm');
    expect(existsSync(join(p.root, '.claude'))).toBe(false);
    expect(readFileSync(join(p.root, '.git', 'info', 'exclude'), 'utf8')).not.toContain('rein');
    expect(sh(p.root, 'status', '--porcelain')).toBe('');
    // It stays out: a start does not bring it back.
    installAtStart(p.root, p.env, MENU_TEXTS.en.memory, [], () => {});
    expect(existsSync(join(p.root, '.claude'))).toBe(false);
  });

  it('names the command for the facts git tracks, and does not run it', () => {
    const p = repository();
    write(join(p.root, '.rein', 'memory', 'facts', 'one.md'), 'one\n');
    sh(p.root, 'add', '--force', '.rein/memory/facts/one.md');
    expect(p.run('uninstall')).toContain('run git rm -r --cached .rein/memory.');
    expect(sh(p.root, 'ls-files', '.rein/memory')).toBe('.rein/memory/facts/one.md');
  });

  it('with --all-projects only says whether rein installs by itself', () => {
    const p = repository();
    p.run('uninstall', '--all-projects');
    installAtStart(p.root, p.env, MENU_TEXTS.en.memory, [], () => {});
    expect(existsSync(join(p.root, '.claude'))).toBe(false);
    p.run('install', '--all-projects');
    expect(existsSync(join(p.root, '.claude'))).toBe(false);
    installAtStart(p.root, p.env, MENU_TEXTS.en.memory, [], () => {});
    expect(existsSync(join(p.root, '.claude'))).toBe(true);
  });

  it('says why it writes nothing, and takes no other word', () => {
    const p = repository();
    const plain = join(p.base, 'plain');
    mkdirSync(plain);
    expect(() => runMemory(['install'], plain, p.env)).toThrow('rein installs nothing here: this folder is in no git repository.');
    expect(() => p.run('install', 'now')).toThrow(/^Usage: rein memory /);
    expect(() => p.run('uninstall', '--all-projects', 'x')).toThrow(/^Usage: rein memory /);
  });
});
