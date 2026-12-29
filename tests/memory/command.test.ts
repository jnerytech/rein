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
import { wordsOf } from '../fakes/memory.js';

const NOW = new Date('2026-12-24T12:00:00Z');

const UNREAD = 'No conversation is read yet: rein says so first, at a start in a terminal.';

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
  /** A fact as a person may write its file, with `lines` of metadata. */
  const byHand = (name: string, ...lines: string[]) =>
    write(join(folder, 'facts', `${name}.md`), `---\nname: ${name}\ndescription: ${name}\nmetadata:\n${lines.map((line) => `  ${line}\n`).join('')}  modified: 2026-12-23T12:00:00.000Z\n---\n\ntext\n`);
  return { cwd, folder, add, byHand, status: (texts?: MenuTexts) => wordsOf(...runMemory(['status'], cwd, env, NOW, texts)) };
}

describe('rein memory status', () => {
  it('prints in the language asked for, the reasons to check too', () => {
    const p = project();
    expect(p.status(MENU_TEXTS['pt-BR'])).toBe(`A memória deste projeto ainda não tem fatos.\n\n  A memória fica em ${p.folder}.\n  Nenhuma conversa é lida ainda: o rein avisa antes, ao abrir uma sessão num terminal.`);
    p.add('old', { modified: '2026-01-01T00:00:00.000Z' });
    expect(p.status(MENU_TEXTS['pt-BR']).split('\n')).toEqual([
      'A memória deste projeto tem 1 fato. 1 está por conferir.',
      '',
      '    old  tem mais de 90 dias (fonte: escrita antes das revisões)',
      '',
      `  A memória fica em ${p.folder}.`,
      '  1 fato não indica um trecho de arquivo que o confirme.',
      '  Nenhuma conversa é lida ainda: o rein avisa antes, ao abrir uma sessão num terminal.',
    ]);
  });

  it('counts the notes with a subject, and says why each to check is', () => {
    const p = project();
    expect(p.status()).toBe(`This project's memory has no facts yet.\n\n  The memory is in ${p.folder}.\n  ${UNREAD}`);
    p.add('fine', { source: 'the user', type: 'decision' });
    p.add('old', { modified: '2026-01-01T00:00:00.000Z' });
    p.add('wrong', { source: 'the CI file', check: { file: 'ci.yml', text: 'node' } });
    p.add('shop-team-01_developer-01', { modified: '2026-01-01T00:00:00.000Z' });
    expect(p.status().split('\n')).toEqual([
      "This project's memory has 3 facts. 2 are to check.",
      '',
      expect.stringMatching(/^ {4}(old|wrong) /),
      expect.stringMatching(/^ {4}(old|wrong) /),
      '',
      `  The memory is in ${p.folder}.`,
      '  2 facts name no text of a file that would confirm them.',
      `  ${UNREAD}`,
    ]);
    expect(p.status()).toContain('    old    older than 90 days (source: written before reviews)');
    expect(p.status()).toContain('    wrong  its check does not find the text in ci.yml as committed (source: the CI file)');
  });

  it('names the facts whose check or paths it cannot read, and says what to do with each', () => {
    const p = project();
    write(join(p.cwd, 'big.txt'), 'node 26\n'.repeat(150_000));
    write(join(p.cwd, 'ci.yml'), 'node 26\n');
    sh(p.cwd, 'add', 'big.txt', 'ci.yml');
    sh(p.cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'files');
    p.byHand('fine', 'paths: ["ci.yml"]', 'check_file: "ci.yml"', 'check_text: "node 26"');
    p.byHand('env', 'check_file: ".env"', 'check_text: "PORT"');
    p.byHand('large', 'check_file: "big.txt"', 'check_text: "node 26"');
    p.byHand('outside', 'check_file: "../ci.yml"', 'check_text: "node 26"');
    p.byHand('half', 'check_file: "ci.yml"');
    p.byHand('plain', 'paths: src/a.ts, src/b.ts');
    p.byHand('some', 'paths: ["ci.yml", "/etc/hosts"]');
    p.byHand('block', 'paths:', '  - ci.yml');
    const said = p.status();
    expect(said).toContain('nothing can confirm env: name another file in check_file.');
    expect(said).toContain('the committed file that confirms large: it is over 1 MiB or not fetched.');
    expect(said).toContain('rein cannot read the check of half, outside. Write check_file');
    expect(said).toContain('some paths of block, plain, some, so a change there goes unseen.');
    expect(said).toContain('After you edit a fact, rein asks your yes to it at the next start in a terminal.');
    expect(said).not.toContain('rein could not ask git');
    expect(said).not.toContain('text in .env');
    const pt = p.status(MENU_TEXTS['pt-BR']);
    expect(pt).toContain('então nada confirma env: dê outro arquivo em check_file.');
    expect(pt).toContain('a conferência de half, outside.');
    expect(pt).toContain('alguns caminhos de block, plain, some,');
  });

  it('says nothing of that where it can read them all, and names those git cannot be asked about', () => {
    const p = project();
    p.add('wrong', { check: { file: 'ci.yml', text: 'node' } });
    expect(p.status()).not.toMatch(/cannot|could not|After you edit/);
    // With no commit, git has no answer.
    sh(p.cwd, 'update-ref', '-d', 'HEAD');
    expect(p.status()).toContain('rein could not ask git about wrong: check that this is a git repository with a commit.');
    expect(p.status()).not.toContain('After you edit');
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
    const run = (...argv: string[]) => wordsOf(...runMemory(argv, root, env, NOW));
    return { base, root, env, run };
  }

  it('writes the files, and takes all of them out again', () => {
    const p = repository();
    expect(p.run('install')).toContain('git does not see these files.');
    expect(p.run('install')).toBe("rein's memory is in this repository already.");
    const out = p.run('uninstall');
    expect(out).toMatch(/^rein took its memory files out of this repository\.\n\n(?: {4}.*\n)* {4}\.claude\/settings\.local\.json\n/);
    expect(out).toContain('\n    rein memory install');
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
    expect(p.run('uninstall')).toContain('\n    git rm -r --cached .rein/memory\n');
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
