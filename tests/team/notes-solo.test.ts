/** Writing notes outside a team's own: a preference of the user's (ADR 0026) and a single session's notes (ADR 0024). */
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listPreferences, preferencesDir } from '../../src/memory/preferences.js';
import { lookupProject } from '../../src/project.js';
import { writeNote, type NoteRequest } from '../../src/team/notes.js';
import { type TeamPorts } from '../../src/team/ports.js';
import { type LiveSession } from '../../src/claude-store.js';
import { RUN, world } from '../fakes/notes-world.js';
import { write } from '../fakes/repo.js';

describe("proposing a preference of the user's (ADR 0026, section 2)", () => {
  const RULE = { type: 'preference', subject: 'reply-short', text: 'Reply in a few lines.' };
  const dirOf = (w: ReturnType<typeof world>) => preferencesDir(lookupProject(w.cwd, w.env).key, w.env);

  it('waits for the user when the lead proposes it, and is no note', () => {
    const w = world();
    expect(w.code('lead', RULE)).toContain('No session loads it before the user says yes in a terminal');
    expect(listPreferences(dirOf(w), 'waiting')).toEqual([{ name: 'reply-short', rule: 'Reply in a few lines.', source: 'a test', author: `${RUN}_lead-01` }]);
    expect(listPreferences(dirOf(w), 'accepted')).toEqual([]);
    expect(existsSync(w.folder)).toBe(false);
  });

  it('is refused from a member, and in any form but one short line that names itself and its source', () => {
    const w = world();
    expect(w.code('developer-01', RULE)).toBe('lead_only');
    expect(w.code('lead', { ...RULE, subject: undefined })).toBe('bad_subject');
    expect(w.code('lead', { ...RULE, subject: `${RUN}_lead` })).toBe('bad_subject');
    expect(w.code('lead', { ...RULE, text: '' })).toBe('bad_text');
    expect(w.code('lead', { ...RULE, text: 'one\ntwo' })).toBe('bad_text');
    expect(w.code('lead', { ...RULE, text: 'x'.repeat(151) })).toBe('bad_text');
    expect(w.code('lead', { ...RULE, source: '' })).toBe('bad_source');
    expect(listPreferences(dirOf(w), 'waiting')).toEqual([]);
  });
});

describe('writing a note as a single session (ADR 0024)', () => {
  /** The open single sessions, beside the teams' of `world()`. */
  function solo() {
    const w = world();
    const open = new Map<string, LiveSession>();
    const teams = w.fake.claude.liveSessions.bind(w.fake.claude);
    w.fake.claude.liveSessions = () => [...teams(), ...open.values()];
    const session = (id: string, name: string, more: Partial<LiveSession> = {}, cwd = w.cwd) => {
      open.set(id, { id, name, nameSource: 'user', pid: 1, cwd, ...more });
      return id;
    };
    const portsOf = (id: string, persona = 'architect', folder = open.get(id)?.cwd ?? w.cwd): TeamPorts => ({
      ...w.ports,
      env: { ...w.env, CLAUDE_CODE_SESSION_ID: id, REIN_SOLO_PERSONA: persona, REIN_SOLO_FOLDER: folder },
    });
    const by = (id: string, request: Partial<NoteRequest> & { text: string }, persona?: string, folder?: string) => {
      try {
        return writeNote({ description: 'what was learned', source: 'a test', ...request }, portsOf(id, persona, folder));
      } catch (err) {
        return (err as { code?: string }).code;
      }
    };
    return { ...w, open, session, portsOf, by };
  }
  const A = 'aaaaaaaa-1111';
  const B = 'bbbbbbbb-2222';

  it('writes its own note, named after its session, and a subject', () => {
    const w = solo();
    w.session(A, 'Shop Architect-01');
    expect(w.by(A, { text: 'mine' })).toBe(`Saved ${join(w.folder, 'solo_shop-architect-01.md')}. The index has its line.`);
    w.by(A, { text: 'for all', subject: 'how-to-build' });
    expect(w.files()).toEqual(['solo_shop-architect-01.md']);
    expect(w.note(join('inbox', 'how-to-build'))).toContain('author: solo_shop-architect-01');
    // Its own note may be another session's work under the same name: it is told.
    expect(w.by(A, { text: 'again' })).toContain('It replaced a note that solo_shop-architect-01 wrote on 2026-12-23.');
  });

  it('writes nothing for a claude opened from inside it, which has the id of the session rein started and one of its own', () => {
    const w = solo();
    w.session(A, 'shop-architect-01');
    w.session(B, 'shop-4f', { nameSource: 'derived' });
    const from = (id: string): TeamPorts => ({ ...w.portsOf(id), env: { ...w.portsOf(id).env, REIN_SOLO_SESSION: A } });
    for (const request of [{ text: 'mine' }, { text: 'for all', subject: 'how-to-build' }]) {
      expect(() => writeNote({ description: 'd', ...request }, from(B))).toThrow(/opened from inside a session/);
    }
    expect(existsSync(w.folder)).toBe(false);
    writeNote({ description: 'd', text: 'mine' }, from(A));
    expect(w.files()).toEqual(['solo_shop-architect-01.md']);
  });

  it('keeps the same note after /clear, and goes by its id when Claude Code made up the name', () => {
    const w = solo();
    w.session(A, 'shop-architect-01');
    w.by(A, { text: 'before' });
    w.open.delete(A);
    w.session(B, 'shop-architect-01');
    w.by(B, { text: 'after' });
    w.session(A, 'shop-4f', { nameSource: 'derived' });
    w.by(A, { text: 'made up' });
    w.session('cccccccc-3333', 'a title', { nameSource: undefined });
    w.by('cccccccc-3333', { text: 'no source' });
    expect(w.files()).toEqual(['solo_aaaaaaaa.md', 'solo_cccccccc.md', 'solo_shop-architect-01.md']);
  });

  it('gives two folders with the same last part a note each, also after a cd', () => {
    const w = solo();
    const folders = ['apps', 'old'].map((parent) => join(w.cwd, parent, 'web'));
    folders.forEach((folder) => mkdirSync(folder, { recursive: true }));
    w.session(A, 'web-architect-01', {}, folders[0]);
    w.session(B, 'web-architect-01', {}, folders[1]);
    w.by(A, { text: 'one' });
    w.by(B, { text: 'two' });
    expect(w.files()).toEqual([expect.stringMatching(/^solo_web-architect-01-[0-9a-f]{4}\.md$/), expect.stringMatching(/^solo_web-architect-01-[0-9a-f]{4}\.md$/)]);
    // The session's record may say another folder after a `cd`: the one rein started it in counts.
    w.session(A, 'web-architect-01', { cwd: w.cwd }, folders[0]);
    w.by(A, { text: 'one again' }, 'architect', folders[0]);
    expect(w.files()).toHaveLength(2);
  });

  it('refuses the lead\'s persona, a claude rein did not start and a session it does not find', () => {
    const w = solo();
    w.session(A, 'shop-lead-01');
    expect(w.by(A, { text: 'x' }, 'lead')).toBe('reads_only');
    expect(w.by(A, { text: 'x' }, '')).toBe('no_team_session');
    expect(w.by(A, { text: 'x' }, 'architect', '')).toBe('no_team_session');
    expect(w.by(B, { text: 'x' })).toBe('not_a_session');
    expect(w.by(A, { text: 'x', subject: 'handoff' })).toBe('lead_only');
  });

  it('closes the subjects and the note of an open single session to others, and opens them once it is closed', () => {
    const w = solo();
    w.session(A, 'shop-architect-01');
    w.session(B, 'shop-developer-01');
    w.by(A, { text: 'a', subject: 'how-to-build' });
    w.by(A, { text: 'a' });
    expect(w.by(B, { text: '', subject: 'how-to-build' })).toBe('not_yours');
    expect(w.by(B, { text: '', subject: 'solo_shop-architect-01' })).toBe('not_yours');
    expect(w.by(B, { text: 'b', subject: 'solo_shop-architect-01' })).toBe('bad_subject');
    // A team's lead, too, and a member: until now it took `solo` for a team that was over.
    expect(w.code('lead', { text: '', subject: 'solo_shop-architect-01' })).toBe('not_yours');
    expect(w.code('lead', { text: '', subject: 'how-to-build' })).toBe('not_yours');
    w.open.delete(A);
    expect(w.code('developer-01', { text: '', subject: 'solo_shop-architect-01' })).toBe('not_yours');
    expect(w.by(B, { text: '', subject: 'how-to-build' })).toBe('Took back the candidate how-to-build.');
    expect(w.by(B, { text: '', subject: 'solo_shop-architect-01' })).toBe('Deleted solo_shop-architect-01.md.');
    w.session(A, 'shop-architect-02');
    w.by(A, { text: 'a' });
    w.open.delete(A);
    expect(w.code('lead', { text: '', subject: 'solo_shop-architect-02' })).toBe('Deleted solo_shop-architect-02.md.');
  });

  it('takes a note as open while any session of that name is, whatever folder mark it has', () => {
    const w = solo();
    w.session(A, 'web-architect-01');
    w.session(B, 'shop-developer-01');
    write(join(w.folder, 'solo_web-architect-01-3fa9.md'), 'x');
    write(join(w.folder, 'solo_aaaaaaaa.md'), 'x');
    expect(w.by(B, { text: '', subject: 'solo_web-architect-01-3fa9' })).toBe('not_yours');
    expect(w.by(B, { text: '', subject: 'solo_aaaaaaaa' })).toBe('not_yours');
    w.open.delete(A);
    expect(w.by(B, { text: '', subject: 'solo_web-architect-01-3fa9' })).toBe('Deleted solo_web-architect-01-3fa9.md.');
  });

  it('never changes or deletes the note of a team', () => {
    const w = solo();
    w.as('developer-01', { text: 'team work' });
    w.live(RUN, false);
    w.session(A, 'shop-architect-01');
    for (const subject of [`${RUN}_developer-01`, `${RUN}_handoff`]) expect(w.by(A, { text: '', subject })).toBe('not_yours');
  });
});
