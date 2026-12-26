/** Writing the team's notes (ADR 0023, section 1a): who may write and delete which, the limits and the refusals. */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { takeLock } from '../../src/file-lock.js';
import { MAX_HANDOFF_BYTES, MAX_NOTE_BYTES, MAX_NOTES, noteText } from '../../src/notes.js';
import { START_MS, TRIGGER_COUNT } from '../../src/memory/auto.js';
import { listPreferences, preferencesDir } from '../../src/memory/preferences.js';
import { lookupProject, notesFolder, projectKeyDir } from '../../src/project.js';
import { withProjectLock } from '../../src/project-storage.js';
import { projectKey } from '../../src/context.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { writeNote, type NoteRequest } from '../../src/team/notes.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import type { LiveSession } from '../../src/claude-store.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

/** Told of each program rein runs: git, which it asks synchronously. */
const programs = vi.hoisted(() => ({ ran: (_args: readonly string[]): void => {} }));
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  const spawnSync = (...call: Parameters<typeof real.spawnSync>): ReturnType<typeof real.spawnSync> => {
    programs.ran((call[1] ?? []) as string[]);
    return real.spawnSync(...call);
  };
  return { ...real, spawnSync: spawnSync as typeof real.spawnSync };
});

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-23T12:00:00Z');
const RUN = 'shop-team-01';
const OTHER = 'shop-team-02';

/** A repository with two teams: a devops, a developer and a reviewer the record says runs on opencode, then a developer. */
function world() {
  const base = realpathSync(tmpDir('rein-team-notes-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  sh(cwd, 'init', '--quiet');
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  startTeam({ ...teamFromPersonas(['devops', 'developer', 'reviewer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
  startTeam({ ...teamFromPersonas(['developer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
  runs.update(RUN, (latest) => {
    latest.members[2]!.program = { name: 'opencode', session: 'ses_1' };
  });
  /** Marks every session of a run as open, or as gone. */
  const live = (id: string, up = true) => {
    const run = runs.read(id);
    for (const { session } of [run.lead, ...run.members]) {
      if (up) fake.claude.live.set(session, 'idle');
      else fake.claude.live.delete(session);
    }
    if (!up) fake.host.sessions.clear();
  };
  live(RUN);
  live(OTHER);
  /** The ports of a command run inside a session of `id`: `lead`, or a member. */
  const inside = (name: string, id = RUN): TeamPorts => {
    const run = runs.read(id);
    const session = name === 'lead' ? run.lead.session : run.members.find((m) => m.name === name)!.session;
    const claude = fake.claude.liveSessions().find((s) => s.name === session)?.id;
    const own = name === 'reviewer-01' ? { REIN_TEAM_MEMBER: name } : { CLAUDE_CODE_SESSION_ID: claude };
    return { ...ports, env: { ...env, REIN_TEAM_RUN: id, ...own } };
  };
  const folder = join(cwd, '.rein', 'memory');
  const note = (name: string) => readFileSync(join(folder, `${name}.md`), 'utf8');
  const index = () => readFileSync(join(folder, 'MEMORY.md'), 'utf8');
  const files = () => readdirSync(folder).filter((name) => name.endsWith('.md') && name !== 'MEMORY.md').sort();
  const as = (who: string, request: Partial<NoteRequest> & { text: string }, id = RUN) =>
    writeNote({ description: 'what was learned', source: 'a test', ...request }, inside(who, id));
  /** The code of the refusal of a note, or what was done. */
  const code = (who: string, request: Partial<NoteRequest> & { text: string }, id = RUN) => {
    try {
      return as(who, request, id);
    } catch (err) {
      return (err as { code?: string }).code;
    }
  };
  return { base, cwd, env, ports, fake, runs, live, inside, folder, note, index, files, as, code };
}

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
    expect(() => w.as('developer-01', { text: 'x', subject: 'one-more' })).toThrow('`rein memory review`');
    expect(w.code('developer-01', { text: 'y', subject: 'mine' })).toMatch(/^Saved/);
  });

  it('refuses a key, naming its line and never showing it, and leaves none behind', () => {
    const w = world();
    const key = `sk-ant-${'FAKE'.repeat(6)}`;
    for (const request of [{ text: `first\n${key}` }, { text: 'x', description: `key ${key}` }, { text: `x\n${key}`, subject: 'keys' }]) {
      let refused: Error | undefined;
      try {
        w.as('developer-01', request);
      } catch (err) {
        refused = err as Error;
      }
      expect((refused as { code?: string }).code).toBe('has_key');
      expect(refused!.message).not.toContain('FAKE');
      if (request.description === undefined) expect(refused!.message).toContain('Line 2 ');
    }
    const left = readdirSync(w.base, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !entry.parentPath.includes('.git'));
    expect(left.filter((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8').includes(key))).toEqual([]);
  });

  it('refuses a session that is none of the team\'s', () => {
    const w = world();
    const asked = { description: 'd', text: 'x' };
    expect(() => writeNote(asked, { ...w.ports, env: w.env })).toThrow(expect.objectContaining({ code: 'no_team_session' }));
    expect(() => writeNote(asked, { ...w.ports, env: { ...w.env, REIN_TEAM_RUN: RUN, CLAUDE_CODE_SESSION_ID: 'nobody' } })).toThrow(expect.objectContaining({ code: 'not_a_session' }));
    expect(w.code('reviewer-01', { text: 'x' })).toBe('another_program');
  });

  it('writes nothing through a link, in a folder git tracks, or over what is no file', () => {
    const w = world();
    const elsewhere = tmpDir('rein-team-notes-elsewhere-');
    mkdirSync(join(w.cwd, '.rein'), { recursive: true });
    symlinkSync(elsewhere, w.folder, 'junction');
    expect(w.code('developer-01', { text: 'x' })).toBe('unsafe_folder');
    expect(readdirSync(elsewhere)).toEqual([]);

    const tracked = world();
    write(join(tracked.folder, 'shared.md'), 'x');
    sh(tracked.cwd, 'add', '-f', '.rein/memory/shared.md');
    expect(tracked.code('developer-01', { text: 'x' })).toBe('unsafe_folder');

    const over = world();
    mkdirSync(join(over.folder, `${RUN}_developer-01.md`), { recursive: true });
    write(join(over.folder, '.gitignore'), '*\n');
    expect(over.code('developer-01', { text: 'x' })).toBe('unsafe_folder');
    write(join(over.folder, 'inbox'), 'a file');
    expect(over.code('developer-01', { text: 'x', subject: 'build' })).toBe('unsafe_folder');

    const linked = world();
    const away = tmpDir('rein-team-notes-inbox-');
    write(join(linked.folder, '.gitignore'), '*\n');
    symlinkSync(away, join(linked.folder, 'inbox'), 'junction');
    expect(linked.code('developer-01', { text: 'x', subject: 'build' })).toBe('unsafe_folder');
    expect(readdirSync(away)).toEqual([]);
  });

  it('writes in the private folder of a project that keeps its files outside', () => {
    const w = world();
    write(join(w.cwd, '.rein', 'config.json'), JSON.stringify({ storage: 'external' }));
    const folder = join(w.env.XDG_CONFIG_HOME!, 'rein', 'projects', projectKey(w.cwd), 'memory');
    // The team started when the files were in `.rein/`, where it has no note yet.
    expect(w.as('developer-01', { text: 'x' })).toContain(folder);
    expect(notesFolder(w.runs.read(RUN), w.env)).toBe(folder);
  });

  /** From here on a wait for the lock takes no time: only the clock it goes by moves. `then` runs once, `at` ms of it in. */
  function waitsAtOnce(at = Infinity, then = (): void => {}): void {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    let due: number | undefined = Date.now() + at;
    vi.spyOn(Atomics, 'wait').mockImplementation((_array: unknown, _index: number, _value: unknown, ms?: number) => {
      vi.setSystemTime(Date.now() + ms!);
      if (due !== undefined && Date.now() >= due) {
        due = undefined;
        then();
      }
      return 'timed-out';
    });
  }

  // git is slow to start on Windows, and every writer of a team waits for the one that holds the lock.
  it('asks git nothing while it holds the project\'s lock', () => {
    const w = world();
    const lock = join(projectKeyDir(projectKey(w.cwd), w.env), 'store.lock');
    const asked: string[] = [];
    const locked: string[] = [];
    programs.ran = (args) => void (existsSync(lock) ? locked : asked).push(args.join(' '));
    try {
      w.as('developer-01', { text: 'x' });
      w.as('developer-01', { subject: 'build', description: 'd', text: 't', source: 'x', check_file: 'a.txt', check_text: 'b', paths: 'src' });
      w.as('developer-01', { subject: 'build', text: '' });
    } finally {
      programs.ran = () => {};
    }
    expect(asked.length).toBeGreaterThan(0);
    expect(locked).toEqual([]);
  });

  it('waits for its turn in a long line of writers', () => {
    const w = world();
    const dir = projectKeyDir(projectKey(w.cwd), w.env);
    mkdirSync(dir, { recursive: true });
    const release = takeLock(join(dir, 'store.lock'), () => new Error('held'));
    // What thirty sessions of a slow machine writing at once may hold it for.
    waitsAtOnce(45_000, release);
    expect(w.as('developer-01', { text: 'x' })).toContain('Saved ');
  });

  it('says so when the project\'s lock is held', () => {
    const w = world();
    waitsAtOnce();
    expect(withProjectLock(projectKey(w.cwd), w.env, () => w.code('developer-01', { text: 'x' }))).toBe('busy');
  });
});

describe('the notes folder of a run', () => {
  it('is the one it started with while that holds notes, and only one of the project\'s two places', () => {
    const w = world();
    w.as('developer-01', { text: 'x' });
    write(join(w.cwd, '.rein', 'config.json'), JSON.stringify({ storage: 'external' }));
    const run = w.runs.read(RUN);
    expect(notesFolder(run, w.env)).toBe(w.folder);
    const forged = join(w.base, 'forged');
    write(join(forged, 'note.md'), 'x');
    expect(notesFolder({ ...run, options: { memory: forged } }, w.env)).not.toBe(forged);
  });
});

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

describe('the review a team asks for by itself', () => {
  const due = () => {
    const w = world();
    const started: (readonly string[])[] = [];
    const ports = (name: string): TeamPorts => ({ ...w.inside(name), startReview: (_cwd, _env, args) => void started.push(args) });
    const propose = (name: string, i: number) => writeNote({ subject: `s${i}`, description: 'd', text: 't', source: 'x' }, ports(name));
    return { ...w, started, propose };
  };

  it('starts when a candidate a session writes makes one due, as that session', () => {
    const w = due();
    w.ports.runs.update(RUN, (latest) => {
      latest.members[1]!.gateway = 'work';
    });
    for (let i = 1; i < TRIGGER_COUNT; i++) w.propose('lead', i);
    writeNote({ description: 'd', text: 't', source: 'x' }, { ...w.inside('lead'), startReview: (_cwd, _env, args) => void w.started.push(args) });
    expect(w.started).toEqual([]);
    w.propose('developer-01', TRIGGER_COUNT);
    expect(w.started).toEqual([['memory', 'review', '--auto', '--profile', 'work']]);
  });

  it('starts one for many notes written while it has not begun, and another only if it never marks its day', () => {
    const w = due();
    for (let i = 1; i <= TRIGGER_COUNT + 5; i++) w.propose('lead', i);
    expect(w.started).toHaveLength(1);
    const later = new Date(NOW.getTime() + START_MS);
    writeNote({ subject: 'late', description: 'd', text: 't', source: 'x' }, { ...w.inside('lead'), now: () => later, startReview: (_cwd, _env, args) => void w.started.push(args) });
    expect(w.started).toHaveLength(2);
  });

  it('starts none while the team is stopped over its quota limit', () => {
    const w = due();
    w.ports.runs.update(RUN, (latest) => {
      latest.quotaState = { level: 'stopped', since: NOW.getTime(), windows: {} };
    });
    for (let i = 1; i <= TRIGGER_COUNT; i++) w.propose('lead', i);
    expect(w.started).toEqual([]);
  });

  it('is asked for at a team start', () => {
    const w = due();
    for (let i = 1; i <= TRIGGER_COUNT; i++) w.propose('lead', i);
    w.started.length = 0;
    // Long after the one the tenth note started, which here never ran.
    const later = new Date(NOW.getTime() + START_MS);
    startTeam({ ...teamFromPersonas(['developer']), lang: 'en' }, 'team', catalog, { cwd: w.cwd }, { ...w.ports, now: () => later, startReview: (_cwd, _env, args) => void w.started.push(args) });
    expect(w.started).toEqual([['memory', 'review', '--auto', '--no-env']]);
  });
});
