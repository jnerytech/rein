import { spawnSync } from 'node:child_process';
import { runFolderName } from '../../src/place-rules.js';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AmbiguousRunError,
  claimRun,
  deleteRun,
  listRuns,
  readRun,
  resolveResumableRun,
  resolveRun,
  runDir,
  runIdAfter,
  runsHere,
  sameProject,
  sessionNameFor,
  tmuxNameFor,
  writeRun,
  type TeamRun,
  updateRun,
} from '../../src/team/registry.js';
import { tmpDir } from '../fakes/tmp.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import type { UsageError } from '../../src/errors.js';

function run(id: string, cwd: string, startedAt: string, stoppedAt: string | null = null): TeamRun {
  return {
    run: id,
    team: 'team',
    cwd,
    startedAt,
    lead: { persona: 'lead', autocompact: 'off', session: sessionNameFor(id, 'lead') },
    members: [{ name: 'tester', persona: 'tester', session: sessionNameFor(id, 'tester'), host: { kind: 'tmux', id: tmuxNameFor(id, 'tester') }, addedAt: startedAt, autocompact: 'off' }],
    options: { lang: 'en', permission: 'yolo', workDir: runDir(id) },
    stoppedAt,
  };
}

/** The next id as `createRun` asks for it: past the runs of the registry and those taken meanwhile. */
const nextId = (cwd: string, team: string, dir: string, taken: string[] = []): string => runIdAfter(cwd, team, [...listRuns(dir).map((r) => r.run), ...taken]);

describe('team registry', () => {
  it('names sessions and tmux sessions', () => {
    expect(sessionNameFor('imgx-team-01', 'tester')).toBe('imgx-team-01-tester');
    expect(tmuxNameFor('my.app-team-01', 'tester')).toBe('rein-my-app-team-01-tester');
  });

  it('writes, reads and lists runs newest first', () => {
    const dir = tmpDir('rein-state-');
    writeRun(run('a-team-01', '/a', '2026-01-01T00:00:00Z'), dir);
    writeRun(run('a-team-02', '/a', '2026-02-01T00:00:00Z'), dir);
    expect(readRun('a-team-01', dir).members[0]!.name).toBe('tester');
    expect(listRuns(dir).map((r) => r.run)).toEqual(['a-team-02', 'a-team-01']);
    expect(() => readRun('missing', dir)).toThrow(/No team run "missing"/);
  });

  it('numbers runs per folder and team', () => {
    const dir = tmpDir('rein-state-');
    expect(nextId('/repos/imgx', 'team', dir)).toBe('imgx-team-01');
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z'), dir);
    expect(nextId('/repos/imgx', 'team', dir)).toBe('imgx-team-02');
    expect(nextId('/repos/imgx', 'feature', dir)).toBe('imgx-feature-01');
    expect(nextId('/repos/imgx', 'team', dir, ['imgx-team-02'])).toBe('imgx-team-03');
  });

  it('keeps run ids to lowercase letters, digits and hyphens', () => {
    expect(runFolderName('/repos/imgx')).toBe('imgx');
    expect(runFolderName('/repos/My App')).toBe('my-app');
    expect(runFolderName('/repos/x;y')).toBe('x-y');
    expect(runFolderName('/repos/my.app--v2_')).toBe('my-app-v2');
    expect(runFolderName('/repos/.cfg')).toBe('cfg');
    expect(runFolderName('/repos/Projeção')).toBe('projecao');
    expect(runFolderName('/repos/日本')).toBe('root');
    expect(runFolderName('/')).toBe('root');
    const dir = tmpDir('rein-state-');
    expect(nextId('/repos/My App', 'team', dir)).toBe('my-app-team-01');
  });

  it('still finds runs whose id kept the raw folder name, by their folder', () => {
    const dir = tmpDir('rein-state-');
    writeRun(run('My App-team-01', '/repos/My App', '2026-01-01T00:00:00Z'), dir);
    expect(runsHere('/repos/My App', dir).map((r) => r.run)).toEqual(['My App-team-01']);
    expect(resolveRun(undefined, '/repos/My App', () => true, dir).run).toBe('My App-team-01');
    expect(resolveResumableRun(undefined, '/repos/My App/src', () => true, dir).run).toBe('My App-team-01');
    expect(nextId('/repos/My App', 'team', dir)).toBe('my-app-team-01');
  });

  it('numbers past a run from before normalization whose tmux names would collide', () => {
    const dir = tmpDir('rein-state-');
    writeRun(run('my.app-team-01', '/repos/my.app', '2026-01-01T00:00:00Z'), dir);
    expect(nextId('/repos/my.app', 'team', dir)).toBe('my-app-team-02');
    expect(nextId('/repos/my.app', 'team', dir, ['my.app-team-02'])).toBe('my-app-team-03');
  });

  it('claims a run id once, writing the record whole', () => {
    const dir = tmpDir('rein-state-');
    const first = run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z');
    expect(claimRun(first, dir)).toBe(true);
    expect(claimRun({ ...first, cwd: '/other' }, dir)).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, 'imgx-team-01.json'), 'utf8'))).toEqual(first);
    expect(readdirSync(dir)).toEqual(['imgx-team-01.json']);
    deleteRun('imgx-team-01', dir);
    expect(existsSync(join(dir, 'imgx-team-01.json'))).toBe(false);
    deleteRun('imgx-team-01', dir);
  });

  it('resolves the active run of a folder', () => {
    const dir = tmpDir('rein-state-');
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'), dir);
    writeRun(run('imgx-team-02', '/repos/imgx', '2026-02-01T00:00:00Z'), dir);
    writeRun(run('other-team-01', '/repos/other', '2026-02-01T00:00:00Z'), dir);
    const active = (r: TeamRun) => !r.stoppedAt;

    expect(resolveRun(undefined, '/repos/imgx/src', active, dir).run).toBe('imgx-team-02');
    expect(resolveRun('imgx-team-01', '/anywhere', active, dir).run).toBe('imgx-team-01');
    expect(() => resolveRun(undefined, '/repos/none', active, dir)).toThrow(/No running team/);
    expect(resolveRun(undefined, '/repos/imgx', () => false, dir, true).run).toBe('imgx-team-02');

    writeRun(run('imgx-team-03', '/repos/imgx', '2026-03-01T00:00:00Z'), dir);
    let error: unknown;
    try {
      resolveRun(undefined, '/repos/imgx', active, dir);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(AmbiguousRunError);
    expect((error as AmbiguousRunError).runs.map((r) => r.run)).toEqual(['imgx-team-03', 'imgx-team-02']);
  });

  it('names the newest team of the folder that is not running, and how to see the others', () => {
    const dir = tmpDir('rein-state-');
    const none = () => false;
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'), dir);
    expect(() => resolveRun(undefined, '/repos/imgx', none, dir)).toThrow(
      'No team is running in this folder. Team imgx-team-01 is stopped: bring it back with rein team resume imgx-team-01.',
    );
    // Not stopped and not up, as after a restart of the machine.
    writeRun(run('imgx-team-02', '/repos/imgx', '2026-02-01T00:00:00Z'), dir);
    expect(() => resolveRun(undefined, '/repos/imgx', none, dir)).toThrow(
      'Of the 2 stopped teams here, imgx-team-02 is the newest: bring it back with rein team resume imgx-team-02. rein team list shows the others.',
    );
  });

  it('gives the command that was run when it also acts on a stopped team', () => {
    const dir = tmpDir('rein-state-');
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'), dir);
    let error: unknown;
    try {
      resolveRun(undefined, '/repos/imgx', () => false, dir, false, 'rein team sweep');
    } catch (err) {
      error = err;
    }
    const commands = (error as UsageError).drawn!(MENU_TEXTS.en).next!.flatMap((next) => next.commands);
    expect(commands).toEqual(['rein team sweep --run imgx-team-01', 'rein team resume imgx-team-01']);
  });

  it('resolves the run to resume', () => {
    const dir = tmpDir('rein-state-');
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'), dir);
    writeRun(run('imgx-team-02', '/repos/imgx', '2026-02-01T00:00:00Z'), dir);
    writeRun(run('imgx-team-03', '/repos/imgx', '2026-03-01T00:00:00Z'), dir);
    writeRun(run('other-team-01', '/repos/other', '2026-02-01T00:00:00Z'), dir);
    const down = new Set(['imgx-team-02']);
    const resumable = (r: TeamRun) => down.has(r.run);

    expect(runsHere('/repos/imgx/src', dir).map((r) => r.run)).toEqual(['imgx-team-03', 'imgx-team-02', 'imgx-team-01']);
    // Only the run with something down, and never the stopped one, without a name.
    expect(resolveResumableRun(undefined, '/repos/imgx', resumable, dir).run).toBe('imgx-team-02');
    // A stopped run is accepted when named.
    expect(resolveResumableRun('imgx-team-01', '/anywhere', resumable, dir).stoppedAt).not.toBeNull();

    down.add('imgx-team-03');
    let error: unknown;
    try {
      resolveResumableRun(undefined, '/repos/imgx', resumable, dir);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(AmbiguousRunError);
    expect((error as Error).message).toMatch(/can be resumed/);
    expect((error as AmbiguousRunError).runs.map((r) => r.run)).toEqual(['imgx-team-03', 'imgx-team-02']);

    expect(() => resolveResumableRun(undefined, '/repos/imgx', () => false, dir)).toThrow(
      'No team here is waiting to come back. You stopped imgx-team-01: to bring it back, run rein team resume imgx-team-01.',
    );
    expect(() => resolveResumableRun(undefined, '/repos/none', () => true, dir)).toThrow(/^Nothing to resume here\.$/);
    writeRun(run('imgx-team-04', '/repos/imgx', '2026-04-01T00:00:00Z', '2026-04-02T00:00:00Z'), dir);
    expect(() => resolveResumableRun(undefined, '/repos/imgx', () => false, dir)).toThrow(/You stopped .*, .*: to bring one back, run rein team resume <run>\./);
  });

  it('takes a team started at the root of the disk as one of that folder alone', () => {
    expect(sameProject('/', '/')).toBe(true);
    expect(sameProject('/', '/repos/imgx')).toBe(false);
    expect(sameProject('/repos/imgx', '/')).toBe(false);
    // A name that begins with two dots is a folder inside, not the way up.
    expect(sameProject('/repos', '/repos/..imgx')).toBe(true);
  });

  it('resumes the session own team from $REIN_TEAM_RUN, unless it was stopped', () => {
    const dir = tmpDir('rein-state-');
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'), dir);
    writeRun(run('imgx-team-02', '/repos/imgx', '2026-02-01T00:00:00Z'), dir);
    const all = () => true;

    expect(resolveResumableRun(undefined, '/anywhere', all, dir, 'imgx-team-02').run).toBe('imgx-team-02');
    // Only <run>/--run counts as naming a stopped team; the environment does not.
    expect(() => resolveResumableRun(undefined, '/repos/imgx', all, dir, 'imgx-team-01')).toThrow(
      'No team here is waiting to come back. You stopped imgx-team-01: to bring it back, run rein team resume imgx-team-01.',
    );
    expect(resolveResumableRun('imgx-team-01', '/repos/imgx', all, dir, 'imgx-team-02').run).toBe('imgx-team-01');
  });
});

describe('a record that is not a plain file', () => {
  it.skipIf(process.platform === 'win32')('stops no listing and no read: a named pipe would make them wait', () => {
    const dir = tmpDir();
    writeFileSync(join(dir, 'a-team-02.json'), JSON.stringify({ schemaVersion: 7, run: 'a-team-02', team: 'team', cwd: '/x', startedAt: '2026-12-22T09:00:00.000Z', lead: { persona: 'lead', autocompact: 'off', session: 'a-team-02-lead-01' }, members: [], options: {}, stoppedAt: null }));
    expect(spawnSync('mkfifo', [join(dir, 'a-team-01.json')]).status).toBe(0);
    expect(listRuns(dir).map((r) => r.run)).toEqual(['a-team-02']);
    expect(() => readRun('a-team-01', dir)).toThrow(/not a regular file/);
  });

  it('is a folder, or a link to one', () => {
    const dir = tmpDir();
    mkdirSync(join(dir, 'a-team-01.json'));
    // 'junction': a link to a folder that Windows makes without privilege.
    symlinkSync(join(dir, 'a-team-01.json'), join(dir, 'a-team-02.json'), 'junction');
    expect(listRuns(dir)).toEqual([]);
    for (const id of ['a-team-01', 'a-team-02']) expect(() => readRun(id, dir)).toThrow(/not a regular file/);
  });

  // A link to a file takes a privilege on Windows, which also follows it.
  it.skipIf(process.platform === 'win32')('is a link to a file', () => {
    const dir = tmpDir();
    writeFileSync(join(dir, 'elsewhere'), '{}');
    symlinkSync(join(dir, 'elsewhere'), join(dir, 'a-team-01.json'));
    expect(listRuns(dir)).toEqual([]);
    expect(() => readRun('a-team-01', dir)).toThrow(/not a regular file/);
  });
});

describe('a record that is read-only here, as a member on opencode sees it', () => {
  it('is refused in words, not with the error of the lock', () => {
    const dir = tmpDir('rein-state-');
    writeRun(run('t1', '/p', '2026-01-01T00:00:00.000Z'), dir);
    const erofs = () => {
      throw Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' });
    };
    expect(() => updateRun('t1', erofs, { dir })).toThrow('is read-only here, so nothing was changed');
  });
});
