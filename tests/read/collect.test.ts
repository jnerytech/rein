import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { projectKeyDir, projectPaths } from '../../src/project.js';
import { collect, MAX_FILES, MAX_FILE_BYTES } from '../../src/read/collect.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

/** Built here so that no file of the repository holds what looks like a key. */
const KEY = `sk-ant-${'a'.repeat(24)}`;
const OUTSIDE = 'what lies outside the project';
const windows = process.platform === 'win32';

let base: string;
let root: string;

beforeEach(() => {
  base = tmpDir('rein-read-');
  root = join(base, 'shop');
  mkdirSync(root, { recursive: true });
  sh(root, 'init', '--quiet');
  vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
  return () => vi.unstubAllEnvs();
});

const put = (path: string, text = `# ${path}\n`) => write(join(root, path), text);
const teamBoard = (run: string, text: string) => write(join(base, 'state', 'rein', 'teams', run, 'board.md'), text);
const gathered = (runs: string[] = [], lang: 'en' | 'pt-BR' = 'en') => collect(root, process.env, runs, lang);
const paths = (runs: string[] = []) => gathered(runs).sources.map((source) => `${source.group} ${source.path}`);

describe('what rein read gathers', () => {
  it('takes the specs, research, notes, facts, instructions, boards and ADRs, and nothing else', () => {
    for (const path of [
      '.rein/specs/b.md',
      '.rein/specs/a.md',
      '.rein/specs/a.txt',
      '.rein/specs/below/c.md',
      '.rein/research/r.md',
      '.rein/research/demo.html',
      '.rein/memory/shop-team-01_developer-01.md',
      '.rein/memory/solo_shop.md',
      '.rein/memory/MEMORY.md',
      '.rein/memory/INDEX.md',
      '.rein/memory/unreviewed-subject.md',
      '.rein/memory/inbox/candidate.md',
      '.rein/memory/inbox/done/candidate.md',
      '.rein/memory/archive/retired.md',
      '.rein/memory/facts/fact.md',
      '.rein/runs/shop-team-01/board.md',
      '.rein/runs/shop-team-01/plan.md',
      '.rein/runs/unrecorded-01/board.md',
      '.rein/board/board.md',
      '.rein/board/other.md',
      '.rein/boards/shop-team-00.md',
      '.rein/worktrees/dev/.rein/specs/w.md',
      '.rein/personas/en/all.md',
      '.rein/teams/t.md',
      'docs/adr/0001-first.md',
      'docs/adr/index.json',
      'docs/guide.md',
      'README.md',
    ]) put(path);
    put('.rein/config.json', '{}');
    teamBoard('shop-team-02', '# kept outside\n');
    teamBoard('elsewhere-01', '# another project\n');

    expect(paths(['shop-team-01', 'shop-team-02'])).toEqual([
      'specs .rein/specs/a.md',
      'specs .rein/specs/b.md',
      'research .rein/research/r.md',
      'notes .rein/memory/shop-team-01_developer-01.md',
      'notes .rein/memory/solo_shop.md',
      'facts .rein/memory/facts/fact.md',
      'instructions .rein/personas/en/all.md',
      'boards .rein/runs/shop-team-01/board.md',
      'boards teams/shop-team-02/board.md',
      'boards .rein/board/board.md',
      'boards .rein/boards/shop-team-00.md',
      'adrs docs/adr/0001-first.md',
    ]);
    expect(gathered().project).toBe('shop');
  });

  it('takes the context and the personas of the project from both layers, and one written in the language of the page in place of the English one', () => {
    const own = join(projectKeyDir(projectPaths(root, process.env, () => {}).key, process.env), 'personas');
    write(join(own, 'en', 'all.md'), 'private\n');
    for (const path of ['en/all.md', 'en/developer.md', 'en/baker.md', 'en/miller.md', 'pt-BR/baker.md', 'pt-BR/all.md', 'pt-BR/cook.md', 'fr/baker.md', 'en/README.md', 'en/Bad Name.md', 'en/.hidden.md', 'en/baker.edited.md']) put(`.rein/personas/${path}`);
    write(join(base, 'config', 'rein', 'personas', 'en', 'mine.md'), 'of every project\n');
    const shown = (lang: 'en' | 'pt-BR') => gathered([], lang).sources.map(({ group, path, copies }) => [group, path, copies]);
    const context = [['instructions', 'personas/en/all.md', 'context-private'], ['instructions', '.rein/personas/en/all.md', 'context-repo'], ['instructions', '.rein/personas/en/developer.md', 'context-repo']];
    expect(shown('en')).toEqual([...context, ['instructions', '.rein/personas/en/baker.md', 'persona-repo'], ['instructions', '.rein/personas/en/miller.md', 'persona-repo'], ['instructions', '.rein/personas/pt-BR/cook.md', undefined]]);
    expect(shown('pt-BR')).toEqual([...context, ['instructions', '.rein/personas/pt-BR/baker.md', undefined], ['instructions', '.rein/personas/pt-BR/cook.md', undefined], ['instructions', '.rein/personas/en/miller.md', 'persona-repo']]);
    // One that cannot be shown hides nothing.
    put('.rein/personas/en/cook.md');
    put('.rein/personas/pt-BR/cook.md', `use ${KEY} here\n`);
    expect(shown('pt-BR')).toContainEqual(['instructions', '.rein/personas/en/cook.md', 'persona-repo']);
  });

  it('follows no run id that is a path', () => {
    put('secret/board.md');
    expect(paths(['../../secret', '..', 'a/b'])).toEqual([]);
  });

  it('reads the folders of a project whose files are kept outside the repository', () => {
    put('.rein/config.json', '{"storage":"external"}');
    put('.rein/specs/in-repo.md');
    const keyDir = projectKeyDir(projectPaths(root, process.env, () => {}).key, process.env);
    write(join(keyDir, 'specs', 'out.md'), '# out\n');
    write(join(keyDir, 'memory', 'facts', 'fact.md'), '# fact\n');
    expect(paths()).toEqual(['specs specs/out.md', 'facts memory/facts/fact.md']);
  });

  it.each([
    ['.rein'],
    ['.rein/specs'],
    ['.rein/research'],
    ['.rein/memory'],
    ['.rein/memory/facts'],
    ['.rein/runs'],
    ['.rein/runs/shop-team-01'],
    ['.rein/board'],
    ['.rein/personas'],
    ['.rein/personas/en'],
    ['.rein/boards'],
    ['docs'],
    ['docs/adr'],
  ])('goes through no link where %s is', (folder) => {
    const outside = join(base, 'outside');
    // Every place a file could be found through the link.
    for (const path of ['board.md', 'a.md', 'solo_a.md', 'facts/a.md', 'specs/a.md', 'research/a.md', 'memory/solo_a.md', 'memory/facts/a.md', 'runs/shop-team-01/board.md', 'shop-team-01/board.md', 'board/board.md', 'boards/a.md', 'adr/a.md', 'personas/en/all.md', 'en/all.md', 'all.md']) {
      write(join(outside, path), OUTSIDE);
    }
    mkdirSync(join(root, folder, '..'), { recursive: true });
    symlinkSync(outside, join(root, folder), 'junction');
    const { sources, leftOut } = gathered(['shop-team-01']);
    expect(sources.map((source) => source.text)).toEqual([]);
    expect(leftOut.length).toBeGreaterThan(0);
    expect(new Set(leftOut.map(({ why }) => why))).toEqual(new Set(['unreadable']));
  });

  it.runIf(!windows)('reads no file that is a link', () => {
    write(join(base, 'outside.md'), OUTSIDE);
    mkdirSync(join(root, '.rein', 'specs'), { recursive: true });
    symlinkSync(join(base, 'outside.md'), join(root, '.rein', 'specs', 'link.md'));
    teamBoard('other', OUTSIDE);
    mkdirSync(join(root, '.rein', 'runs', 'shop-team-01'), { recursive: true });
    symlinkSync(join(base, 'outside.md'), join(root, '.rein', 'runs', 'shop-team-01', 'board.md'));
    expect(gathered(['shop-team-01'])).toEqual({
      project: 'shop',
      sources: [],
      leftOut: [
        { path: '.rein/specs/link.md', why: 'unreadable' },
        { path: '.rein/runs/shop-team-01/board.md', why: 'unreadable' },
      ],
    });
  });

  it.runIf(!windows)('does not wait on a pipe, nor open a folder', () => {
    mkdirSync(join(root, '.rein', 'specs', 'folder.md'), { recursive: true });
    execFileSync('mkfifo', [join(root, '.rein', 'specs', 'pipe.md')]);
    expect(gathered().leftOut).toEqual([
      { path: '.rein/specs/folder.md', why: 'unreadable' },
      { path: '.rein/specs/pipe.md', why: 'unreadable' },
    ]);
  });

  it('leaves out a file that looks like it holds a key, and names it without the key', () => {
    put('.rein/specs/keyed.md', `# Spec\n\nuse ${KEY} here\n`);
    put(`.rein/specs/${KEY}.md`, 'nothing');
    const { sources, leftOut } = gathered();
    expect(sources).toEqual([]);
    expect(leftOut).toEqual([
      { path: '.rein/specs/keyed.md', why: 'key' },
      { path: '.rein/specs/…', why: 'key' },
    ]);
  });

  it('leaves out a file too large, and what passes the total', () => {
    put('.rein/specs/a-large.md', 'x'.repeat(MAX_FILE_BYTES + 1));
    for (let n = 10; n < 22; n++) put(`.rein/specs/b${n}.md`, 'x'.repeat(MAX_FILE_BYTES));
    const { sources, leftOut } = gathered();
    expect(sources).toHaveLength(10);
    expect(leftOut).toEqual([
      { path: '.rein/specs/a-large.md', why: 'size' },
      { path: '.rein/specs/b20.md', why: 'size' },
      { path: '.rein/specs/b21.md', why: 'size' },
    ]);
  });

  it('takes no more files than the limit', () => {
    mkdirSync(join(root, '.rein', 'specs'), { recursive: true });
    for (let n = 1000; n <= 1000 + MAX_FILES; n++) writeFileSync(join(root, '.rein', 'specs', `f${n}.md`), 'x');
    const { sources, leftOut } = gathered();
    expect(sources).toHaveLength(MAX_FILES);
    expect(leftOut).toEqual([{ path: `.rein/specs/f${1000 + MAX_FILES}.md`, why: 'count' }]);
  });

  it('reads nothing of a project that has nothing, and writes nothing there', () => {
    rmSync(join(root, '.rein'), { recursive: true, force: true });
    expect(gathered(['gone-01'])).toEqual({ project: 'shop', sources: [], leftOut: [] });
    expect(sh(root, 'status', '--porcelain', '--ignored')).toBe('');
  });
});
