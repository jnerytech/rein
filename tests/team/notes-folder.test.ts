/** Writing the team's notes (ADR 0023, section 1a): the folder they are written in, and the lock the writers share. */
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeLock } from '../../src/file-lock.js';
import { notesFolder, projectKeyDir } from '../../src/project.js';
import { withProjectLock } from '../../src/project-storage.js';
import { projectKey } from '../../src/context.js';
import { writeNote } from '../../src/team/notes.js';
import { NOW, RUN, world } from '../fakes/notes-world.js';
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

describe('writing a note', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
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
