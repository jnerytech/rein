/** Writing the team's notes (ADR 0023, section 1a): the names and the limits it refuses. */
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_HANDOFF_BYTES, MAX_NOTE_BYTES, MAX_NOTES, noteText } from '../../src/notes.js';
import { world } from '../fakes/notes-world.js';
import { write } from '../fakes/repo.js';

describe('writing a note', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ['memory'],
    ['con'],
    ['com1'],
    ['Build'],
    ['a b'],
    ['../escape'],
    ['a/b'],
    ['a.md'],
    ['-a'],
    [''],
    ['a'.repeat(65)],
  ])('refuses the subject %j', (subject) => {
    const w = world();
    expect(w.code('developer-01', { text: 'x', subject })).toBe('bad_subject');
  });

  it('refuses what is over a limit, and writes nothing', () => {
    const w = world();
    expect(w.code('developer-01', { text: 'é'.repeat(MAX_NOTE_BYTES / 2 + 1) })).toBe('too_long');
    expect(w.code('lead', { text: 'x'.repeat(MAX_HANDOFF_BYTES + 1), subject: 'handoff' })).toBe('too_long');
    expect(w.code('developer-01', { text: 'x', description: 'd'.repeat(151) })).toBe('bad_description');
    expect(w.code('developer-01', { text: 'x', description: ' \n ' })).toBe('bad_description');
    expect(w.code('developer-01', { text: '\u0007' })).toBe('bad_text');
    expect(() => w.files()).toThrow();
    expect(w.code('developer-01', { text: 'é'.repeat(MAX_NOTE_BYTES / 2), description: 'd'.repeat(150) })).toMatch(/^Saved/);
  });

  it('counts no handoff among the notes there may be', () => {
    const w = world();
    write(join(w.folder, '.gitignore'), '*\n');
    for (let i = 0; i < MAX_NOTES; i++) write(join(w.folder, `n${i}.md`), noteText({ name: `n${i}`, description: 'd', modified: '' }, 't'));
    expect(w.code('developer-01', { text: 'x' })).toBe('too_many');
    expect(w.code('lead', { text: 'x', subject: 'handoff' })).toMatch(/^Saved/);
    expect(w.code('developer-01', { text: 'x', subject: 'n0' })).toMatch(/^Saved/);
  });

  it('takes no more candidates than there may be notes, and lets each writer replace its own', () => {
    const w = world();
    w.as('developer-01', { text: 'x', subject: 'mine' });
    for (let i = 1; i < MAX_NOTES; i++) write(join(w.folder, 'inbox', `n${i}.md`), noteText({ name: `n${i}`, description: 'd', modified: '' }, 't'));
    expect(() => w.as('developer-01', { text: 'x', subject: 'one-more' })).toThrow('`rein memory curate`');
    expect(w.code('developer-01', { text: 'y', subject: 'mine' })).toMatch(/^Saved/);
  });
});
