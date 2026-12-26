/** Writing the team's notes (ADR 0023, section 1a): who may write and delete which. */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_HANDOFF_BYTES, noteText } from '../../src/notes.js';
import { notesFolder } from '../../src/project.js';
import { removeMember } from '../../src/team/commands.js';
import { NOW, OTHER, RUN, world } from '../fakes/notes-world.js';
import { sh, write } from '../fakes/repo.js';

describe('writing a note', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('writes the caller\'s own note in a folder git does not see, with its line in the index', () => {
    const w = world();
    expect(w.as('developer-01', { text: 'The build is slow.\r\n\u001b[2JSecond line.\n' })).toBe(`Saved ${join(w.folder, `${RUN}_developer-01.md`)}. The index has its line.`);
    expect(w.note(`${RUN}_developer-01`)).toBe(
      `---\nname: ${RUN}_developer-01\ndescription: "what was learned"\nmetadata:\n  type: project\n  author: ${RUN}_developer-01\n  modified: ${NOW.toISOString()}\n---\n\nThe build is slow.\nSecond line.\n`,
    );
    expect(w.index()).toBe(`# Team notes\n\n- [${RUN}_developer-01](${RUN}_developer-01.md) — what was learned\n`);
    expect(sh(w.cwd, 'status', '--porcelain', '--untracked-files=all')).not.toContain('memory');
    expect(notesFolder(w.runs.read(RUN), w.env)).toBe(w.folder);
  });

  it('refuses another session\'s note, and lets that lead delete it', () => {
    const w = world();
    w.as('developer-01', { text: 'mine' });
    expect(w.code('devops-01', { text: '', subject: `${RUN}_developer-01` })).toBe('not_yours');
    expect(w.code('devops-01', { text: 'over it', subject: `${RUN}_developer-01` })).toBe('bad_subject');
    expect(w.code('lead', { text: 'over it', subject: `${RUN}_developer-01` })).toBe('bad_subject');
    expect(w.code('lead', { text: '', subject: `${RUN}_developer-01` })).toBe(`Deleted ${RUN}_developer-01.md.`);
    expect(w.files()).toEqual([]);
    expect(() => w.index()).toThrow();
    expect(w.code('lead', { text: '', subject: `${RUN}_developer-01` })).toBe('no_note');
    w.as('developer-01', { text: 'mine again' });
    expect(w.code('developer-01', { text: '' })).toBe(`Deleted ${RUN}_developer-01.md.`);
  });

  it('says how a session\'s note is named where a delete gives a name it cannot take', () => {
    const w = world();
    expect(() => w.as('lead', { text: '', subject: 'Developer 01' })).toThrow('give its name: <run>_<member>');
    expect(() => w.as('lead', { text: 'x', subject: 'Developer 01' })).not.toThrow('give its name');
  });

  it('keeps the handoff to the lead, and lists it first', () => {
    const w = world();
    w.as('developer-01', { text: 'x' });
    expect(w.code('developer-01', { text: 'x', subject: 'handoff' })).toBe('lead_only');
    w.as('lead', { text: 'h'.repeat(MAX_HANDOFF_BYTES), subject: 'handoff', description: 'where the work stopped' });
    expect(w.index().split('\n')[2]).toBe(`- [${RUN}_handoff](${RUN}_handoff.md) — where the work stopped`);
    expect(w.code('developer-01', { text: '', subject: `${RUN}_handoff` })).toBe('lead_only');
    expect(w.code('lead', { text: '', subject: 'handoff' })).toBe(`Deleted ${RUN}_handoff.md.`);
  });

  it('writes a note with a subject as a candidate: in the inbox, in no index, and never over another\'s', () => {
    const w = world();
    const file = join(w.folder, 'inbox', 'build.md');
    expect(w.as('developer-01', { text: 'x', subject: 'build' })).toBe(`Saved ${file} as a candidate: a review decides whether it becomes a fact, and no session loads it before. Who needs it now has to be told.`);
    expect(w.files()).toEqual([]);
    expect(() => w.index()).toThrow();
    expect(w.note(join('inbox', 'build'))).toContain(`  author: ${RUN}_developer-01\n  source: "a test"\n  modified: ${NOW.toISOString()}\n`);
    expect(w.as('developer-01', { text: 'y', subject: 'build' })).toContain(' It replaced your candidate of that name.');
    expect(w.as('devops-01', { text: 'z', subject: 'build' })).toContain(`${join(w.folder, 'inbox', 'build-2.md')} as a candidate`);
    expect(w.as('devops-01', { text: 'z', subject: 'build' })).toContain('The name build is taken, so this one is build-2.');
    expect(w.note(join('inbox', 'build'))).toMatch(/\ny\n$/);
    expect(sh(w.cwd, 'status', '--porcelain', '--untracked-files=all')).not.toContain('memory');
  });

  it('keeps a candidate to its author and that lead while the author is at work', () => {
    const w = world();
    w.as('developer-01', { text: 'x', subject: 'build' });
    expect(w.code('devops-01', { text: '', subject: 'build' })).toBe('not_yours');
    expect(w.code('lead', { text: '', subject: 'build' }, OTHER)).toBe('not_yours');
    expect(w.code('developer-01', { text: '', subject: 'build' })).toBe('Took back the candidate build.');
    expect(existsSync(join(w.folder, 'inbox', 'build.md'))).toBe(false);
    expect(existsSync(join(w.folder, 'inbox', 'done', 'build.md'))).toBe(true);
    // A name that was dealt with is not taken again.
    expect(w.as('developer-01', { text: 'x', subject: 'build' })).toContain('build-2.md');
    expect(w.code('lead', { text: '', subject: 'build-2' })).toBe('Took back the candidate build-2.');

    w.as('developer-01', { text: 'x', subject: 'mail' });
    removeMember(w.runs.read(RUN), 'developer-01', () => {}, {}, NOW, w.ports);
    expect(w.code('devops-01', { text: '', subject: 'mail' })).toBe('Took back the candidate mail.');
  });

  it('deletes a note with a subject from before reviews, and leaves a reviewed fact to a review', () => {
    const w = world();
    write(join(w.folder, '.gitignore'), '*\n');
    write(join(w.folder, 'by-hand.md'), 'no head');
    write(join(w.folder, 'facts', 'kept.md'), 'a fact');
    expect(w.code('developer-01', { text: '', subject: 'by-hand' })).toBe('Deleted by-hand.md.');
    expect(() => w.as('lead', { text: '', subject: 'kept' })).toThrow('kept is a reviewed fact: only a review changes it.');
    expect(w.code('lead', { text: '', subject: 'none' })).toBe('no_note');
    w.as('lead', { text: 'x', subject: 'theirs' }, OTHER);
    w.live(OTHER, false);
    expect(w.code('developer-01', { text: '', subject: 'theirs' })).toBe('Took back the candidate theirs.');
  });

  it('lets a lead delete the notes of a team with no live session, and none of a live one', () => {
    const w = world();
    w.as('developer-01', { text: 'x' }, OTHER);
    w.as('lead', { text: 'x', subject: 'handoff' }, OTHER);
    expect(w.code('lead', { text: '', subject: `${OTHER}_developer-01` })).toBe('not_yours');
    expect(w.code('lead', { text: '', subject: `${OTHER}_handoff` })).toBe('not_yours');
    w.live(OTHER, false);
    expect(w.code('developer-01', { text: '', subject: `${OTHER}_developer-01` })).toBe('not_yours');
    expect(w.code('lead', { text: '', subject: `${OTHER}_developer-01` })).toBe(`Deleted ${OTHER}_developer-01.md.`);
    expect(w.code('lead', { text: '', subject: `${OTHER}_handoff` })).toBe(`Deleted ${OTHER}_handoff.md.`);
    // A run whose record is gone has no live session.
    write(join(w.folder, 'shop-team-09_developer-01.md'), noteText({ name: 'shop-team-09_developer-01', description: 'd', modified: '' }, 't'));
    expect(w.code('lead', { text: '', subject: 'shop-team-09_developer-01' })).toMatch(/^Deleted/);
  });

  it('takes a run whose record cannot be read for one at work', () => {
    const w = world();
    w.as('developer-01', { text: 'x' }, OTHER);
    w.as('developer-01', { text: 'x', subject: 'build' }, OTHER);
    w.live(OTHER, false);
    writeFileSync(join(w.env.XDG_STATE_HOME!, 'rein', 'teams', `${OTHER}.json`), '{');
    expect(w.code('lead', { text: '', subject: `${OTHER}_developer-01` })).toBe('not_yours');
    expect(w.code('lead', { text: '', subject: 'build' })).toBe('not_yours');
  });

  it('says whose note it replaced', () => {
    const w = world();
    write(join(w.folder, '.gitignore'), '*\n');
    write(join(w.folder, `${RUN}_developer-01.md`), 'no head');
    expect(w.as('developer-01', { text: 'x' })).toContain('It replaced a note that no session wrote.');
    expect(w.as('developer-01', { text: 'y' })).not.toContain('replaced');
  });
});
