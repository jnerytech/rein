/** The candidates (ADR 0026, section 1): their names, what was dealt with, and the subjects from before reviews. */
import { utimesSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addCandidate, closeCandidate, listCandidates, moveSubjects, purgeDone } from '../../src/memory/inbox.js';
import { memoryProject } from '../fakes/memory.js';

const A = 'rein-cc-01_developer-01';
const B = 'rein-cc-01_developer-02';

describe('a candidate', () => {
  it('replaces its writer’s own, and takes another name beside another writer’s or one already dealt with', () => {
    const p = memoryProject();
    expect(addCandidate(p.folder, p.note('build', { author: A }), 'one')).toBe('build');
    expect(addCandidate(p.folder, p.note('build', { author: A }), 'two')).toBe('build');
    expect(addCandidate(p.folder, p.note('build', { author: B }), 'three')).toBe('build-2');
    closeCandidate(p.folder, 'build');
    expect(addCandidate(p.folder, p.note('build', { author: A }), 'four')).toBe('build-3');
    expect(p.text('inbox/done/build.md')).toContain('two');
    expect(listCandidates(p.folder).map((one) => `${one.name}: ${one.body}`)).toEqual(['build-2: three', 'build-3: four']);
  });

  it('that was dealt with stays for 90 days', () => {
    const p = memoryProject();
    addCandidate(p.folder, p.note('old'), 'x');
    closeCandidate(p.folder, 'old');
    addCandidate(p.folder, p.note('new'), 'x');
    closeCandidate(p.folder, 'new');
    const day = (date: string) => new Date(`${date}T12:00:00Z`);
    utimesSync(join(p.folder, 'inbox', 'done', 'old.md'), day('2026-01-01'), day('2026-01-01'));
    utimesSync(join(p.folder, 'inbox', 'done', 'new.md'), day('2026-12-01'), day('2026-12-01'));
    purgeDone(p.folder, day('2026-12-25'));
    expect([p.has('inbox/done/old.md'), p.has('inbox/done/new.md')]).toEqual([false, true]);
  });
});

describe('the subjects from before reviews', () => {
  it('become candidates that say so, and the state of the work stays where it was', () => {
    const p = memoryProject();
    p.put('.', 'build', 'npm run build');
    p.put('.', 'tmux', 'own socket', { source: 'docs' });
    p.put('.', A, 'where I am');
    p.put('.', 'rein-cc-01_handoff', 'next');
    expect(moveSubjects(p.folder).sort()).toEqual(['build', 'tmux']);
    expect([p.has('build.md'), p.has('tmux.md'), p.has(`${A}.md`), p.has('rein-cc-01_handoff.md')]).toEqual([false, false, true, true]);
    expect(listCandidates(p.folder).map((one) => `${one.name}: ${one.note.source}: ${one.body}`).sort()).toEqual(['build: written before reviews: npm run build', 'tmux: docs: own socket']);
    expect(moveSubjects(p.folder)).toEqual([]);
  });
});
