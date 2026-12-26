/** Where a note with a subject came from (ADR 0026). */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { world } from '../fakes/notes-world.js';
import { sh, write } from '../fakes/repo.js';

describe('where a note with a subject came from (ADR 0026)', () => {
  it('has to be said, and is stored with what checks it', () => {
    const w = world();
    expect(w.code('developer-01', { text: 'x', subject: 'build', source: ' ' })).toBe('bad_source');
    // A tool server started before an update of rein offers no `source` to give.
    expect(() => w.as('developer-01', { text: 'x', subject: 'build', source: undefined })).toThrow('A `write_note` with no `source` argument is from before an update of rein');
    expect(w.code('developer-01', { text: 'x', subject: 'build', source: 'x'.repeat(101) })).toBe('bad_source');
    write(join(w.cwd, 'ci.yml'), 'node: 26\n');
    sh(w.cwd, 'add', 'ci.yml');
    sh(w.cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'ci');
    // The commit is of today, after the day the fake clock writes the note on: what its paths say is tested apart.
    const request = { text: 'x', subject: 'build', source: 'the CI file', type: 'reference', paths: 'src, ci.yml\n', check_file: './ci.yml', check_text: 'node: 26' };
    expect(w.as('developer-01', { ...request, paths: undefined })).not.toContain('to check');
    w.as('developer-01', request);
    expect(w.note(join('inbox', 'build'))).toContain('  type: reference\n');
    expect(w.note(join('inbox', 'build'))).toContain('  source: "the CI file"\n  paths: ["src","ci.yml"]\n  check_file: "ci.yml"\n  check_text: "node: 26"\n');
    expect(w.as('developer-01', { ...request, check_text: 'node: 28' })).toContain(' It reads as to check already: its check does not find the text in ci.yml as committed.');
  });

  it.each([
    [{ type: 'rumour' }, 'bad_type'],
    [{ paths: '../up' }, 'bad_path'],
    [{ paths: 'a,'.repeat(11) }, 'bad_path'],
    [{ check_file: 'a' }, 'bad_check'],
    [{ check_text: 'a' }, 'bad_check'],
    [{ check_file: 'a', check_text: 'one\ntwo' }, 'bad_check'],
    [{ check_file: 'a', check_text: 'x'.repeat(201) }, 'bad_check'],
    [{ check_file: 'config/.env', check_text: 'a' }, 'bad_check'],
    [{ check_file: '/etc/passwd', check_text: 'a' }, 'bad_path'],
    [{ source: `ghp_${'FAKE'.repeat(9)}` }, 'has_key'],
    [{ check_file: 'a', check_text: `ghp_${'FAKE'.repeat(9)}` }, 'has_key'],
  ])('refuses %j', (given, code) => {
    const w = world();
    expect(w.code('developer-01', { text: 'x', subject: 'build', ...given })).toBe(code);
  });

  it('is not asked of a session\'s own note or the handoff, and no deletion needs it', () => {
    const w = world();
    expect(w.code('developer-01', { text: 'x', source: undefined, type: 'rumour' })).toMatch(/^Saved/);
    expect(w.code('lead', { text: 'x', subject: 'handoff', source: undefined })).toMatch(/^Saved/);
    w.as('lead', { text: 'x', subject: 'build' });
    expect(w.code('lead', { text: '', subject: 'build', source: undefined })).toBe('Took back the candidate build.');
  });
});
