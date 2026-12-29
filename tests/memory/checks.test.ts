/** When a note with a subject is to check (ADR 0026, section 1): each reason, and what rein reads for it. */
import { execFileSync } from 'node:child_process';
import { realpathSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { committedCheck, repositoryPath, toCheck, type Fact } from '../../src/memory/checks.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const NOW = new Date('2026-12-24T12:00:00Z');
const BEFORE = '2026-12-10T12:00:00Z';
const WRITTEN = '2026-12-20T12:00:00.000Z';
const AFTER = '2026-12-22T12:00:00Z';

/** `git <args>` in `root`, with a commit it makes dated `at`. */
const dated = (root: string, at: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, env: { ...GIT_ENV, GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at } });

function repo() {
  const root = realpathSync(tmpDir('rein-checks-'));
  sh(root, 'init', '--quiet', '-b', 'main');
  /** Commits `files`, as made at `at`. */
  const commit = (files: Record<string, string>, at = BEFORE) => {
    for (const [name, text] of Object.entries(files)) write(join(root, name), text);
    sh(root, 'add', '-A', '-f');
    dated(root, at, 'commit', '--quiet', '--allow-empty', '-m', 'c');
  };
  /** Why the note with `fact` is to check, undefined when it is not. */
  const why = (fact: Partial<Fact>) => toCheck([{ name: 'n', modified: WRITTEN, ...fact }], root, NOW).get('n');
  return { root, commit, why };
}

const gone = (file: string) => `its check does not find the text in ${file} as committed`;
const CHANGED = 'a commit changed its paths since it was written';

describe('the check of a note', () => {
  it('holds while the committed file has the text, whatever is on the disk', () => {
    const r = repo();
    r.commit({ 'package.json': '{"node": ">=26.15"}\n', 'docs/ação.md': 'linha um\nlinha dois\n' });
    const check = { file: 'package.json', text: '">=26.15"' };
    expect(r.why({ check })).toBeUndefined();
    write(join(r.root, 'package.json'), 'changed, not committed');
    expect(r.why({ check })).toBeUndefined();
    expect(r.why({ check: { file: 'package.json', text: 'not committed' } })).toBe(gone('package.json'));
    r.commit({ 'package.json': '{"node": ">=28"}\n' });
    expect(r.why({ check })).toBe(gone('package.json'));
    expect(r.why({ check: { file: 'missing.md', text: 'x' } })).toBe(gone('missing.md'));
    expect(r.why({ check: { file: 'docs', text: 'linha' } })).toBe(gone('docs'));
  });

  it('is answered for every note from one reading, each with its own file', () => {
    const r = repo();
    r.commit({ 'a.txt': 'ação ééé\n', 'b.txt': 'ação ééé\n', 'c.txt': 'third\n' });
    const facts = ['a', 'b', 'c'].map((name) => ({ name, modified: WRITTEN, check: { file: `${name}.txt`, text: 'third' } }));
    expect([...toCheck(facts, r.root, NOW).keys()]).toEqual(['a', 'b']);
  });

  it.runIf(process.platform !== 'win32')('follows no link', () => {
    const r = repo();
    write(join(r.root, 'real.txt'), 'the text\n');
    symlinkSync('real.txt', join(r.root, 'link.txt'));
    r.commit({});
    expect(r.why({ check: { file: 'link.txt', text: 'the text' } })).toBe(gone('link.txt'));
    // Nor one on the disk where the commit has a plain file.
    unlinkSync(join(r.root, 'link.txt'));
    expect(r.why({ check: { file: 'real.txt', text: 'the text' } })).toBeUndefined();
  });

  it('searches no file whose name says it may hold a secret', () => {
    const r = repo();
    r.commit({ '.env': 'TOKEN=fake\n', 'keys/id_fake': 'fake\n' });
    // Not "the text is not there": rein did not look.
    expect(r.why({ check: { file: '.env', text: 'TOKEN' } })).toBe('rein could not check it');
    expect(r.why({ check: { file: 'keys/id_fake', text: 'fake' } })).toBe('rein could not check it');
  });

  it('says it could not check where git cannot answer', () => {
    const facts = [
      { name: 'check', modified: WRITTEN, check: { file: 'a', text: 'b' } },
      { name: 'paths', modified: WRITTEN, paths: ['a'] },
      { name: 'plain', modified: WRITTEN },
    ];
    const unchecked = [['check', 'rein could not check it'], ['paths', 'rein could not check it']];
    // No repository, and one with no commit to read.
    expect([...toCheck(facts, undefined, NOW)]).toEqual(unchecked);
    expect([...toCheck(facts, repo().root, NOW)]).toEqual(unchecked);
    // A review is told the same, and never that the text is not there.
    expect(committedCheck(undefined, { file: 'a', text: 'b' })).toBeUndefined();
    expect(committedCheck(repo().root, { file: 'a', text: 'b' })).toBeUndefined();
  });

  it('tells a review that the text is not there only where it looked for it', () => {
    const r = repo();
    r.commit({ 'a.txt': 'one\nthe text\nthree\n', 'big.txt': `${'x'.repeat(1024 * 1024)}the text\n`, '.env': 'the text\n' });
    const check = (file: string, text = 'the text') => committedCheck(r.root, { file, text });
    expect(check('a.txt')).toEqual({ found: true, lines: expect.stringContaining('one\nthe text\nthree') });
    expect(check('a.txt', 'another')).toEqual({ found: false });
    expect(check('none.txt')).toEqual({ found: false });
    expect([check('big.txt'), check('.env')]).toEqual([undefined, undefined]);
  });

  it('fetches nothing that a partial clone does not have', () => {
    const r = repo();
    r.commit({ 'a.txt': 'the text\n' });
    sh(r.root, 'config', 'uploadpack.allowFilter', 'true');
    const clone = join(realpathSync(tmpDir('rein-partial-')), 'clone');
    sh(r.root, 'clone', '--quiet', '--no-checkout', '--filter=blob:none', pathToFileURL(r.root).href, clone);
    const missing = () => sh(clone, 'rev-list', '--objects', '--missing=print', 'HEAD').split('\n').filter((line) => line.startsWith('?'));
    expect(missing()).toHaveLength(1);
    expect(toCheck([{ name: 'n', modified: WRITTEN, check: { file: 'a.txt', text: 'the text' } }], clone, NOW).get('n')).toBe('rein could not check it');
    expect(missing()).toHaveLength(1);
  });
});

describe('the paths of a note', () => {
  it('mark it once a later commit changes a file of them', () => {
    const r = repo();
    r.commit({ 'src/a.ts': '1', 'other.ts': '1' });
    r.commit({ 'other.ts': '2' }, AFTER);
    expect(r.why({ paths: ['src/a.ts'] })).toBeUndefined();
    r.commit({ 'src/a.ts': '2' }, AFTER);
    expect(r.why({ paths: ['src/a.ts'] })).toBe(CHANGED);
    expect(r.why({ paths: ['src'] })).toBe(CHANGED);
    expect(r.why({ paths: ['src/a.ts'], modified: '2026-12-23T00:00:00.000Z' })).toBeUndefined();
  });

  it('are names, never patterns', () => {
    const r = repo();
    r.commit({ 'src/a.ts': '1' }, AFTER);
    for (const path of ['src/*.ts', ':(glob)src/**', 'sr?']) expect(r.why({ paths: [path] })).toBeUndefined();
  });

  it('count what a merge brought in from the day of the merge', () => {
    const r = repo();
    r.commit({ 'a.txt': '1' });
    sh(r.root, 'checkout', '--quiet', '-b', 'side');
    r.commit({ 'b.txt': '1' });
    sh(r.root, 'checkout', '--quiet', 'main');
    r.commit({ 'c.txt': '1' });
    dated(r.root, AFTER, 'merge', '--quiet', '--no-ff', '-m', 'm', 'side');
    expect(r.why({ paths: ['b.txt'] })).toBe(CHANGED);
  });
});

describe('the age of a note', () => {
  const daysOld = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

  it.each([
    ['learning', 90],
    [undefined, 90],
    ['reference', 180],
  ] as const)('marks a %s after %i days', (type, days) => {
    const r = repo();
    expect(r.why({ type, modified: daysOld(days - 1) })).toBeUndefined();
    expect(r.why({ type, modified: daysOld(days + 1) })).toBe(`older than ${days} days`);
  });

  it('marks no decision, and no note that says no date', () => {
    const r = repo();
    expect(r.why({ type: 'decision', modified: daysOld(1000) })).toBeUndefined();
    expect(r.why({ modified: '' })).toBeUndefined();
  });
});

describe('repositoryPath', () => {
  it.each(['src/a.ts', './src/a.ts', 'src\\a.ts', 'src/x/../a.ts', 'src/a.ts/'])('takes %j as src/a.ts', (written) => {
    expect(repositoryPath(written)).toBe('src/a.ts');
  });

  it.each(['', '  ', '.', '..', '../a', 'a/../..', '/etc/passwd', 'C:\\a', 'a\nb'])('refuses %j', (written) => {
    expect(repositoryPath(written)).toBeUndefined();
  });
});
