import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { parseSessionRecord, sessionRecordPath } from '../../src/shared/session-record.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { createRun, runMemberSession } from '../../src/team/launch.js';
import { claimRun, deleteRun, listRuns, readRun, stateDir, writeRun } from '../../src/team/registry.js';
import { readSessionRecord, writeSessionRecord } from '../../src/team/session-record.js';

// Starting a session runs claude in this process: never a real one.
const launch = vi.hoisted(() => vi.fn());
vi.mock('../../src/launch.js', async (original) => ({ ...(await original<object>()), launch }));
// …and the run lock, watched: a session must start without it.
const lock = vi.hoisted(() => ({ withRunLock: vi.fn(), updateRun: vi.fn() }));
vi.mock('../../src/team/registry.js', async (original) => {
  const real = await original<typeof import('../../src/team/registry.js')>();
  lock.withRunLock.mockImplementation(real.withRunLock);
  lock.updateRun.mockImplementation(real.updateRun);
  return { ...real, ...lock };
});

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

describe('session records', () => {
  const saved = { state: process.env.XDG_STATE_HOME, autocompact: process.env.REIN_AUTOCOMPACT, cwd: process.cwd() };
  beforeEach(() => {
    process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'rein-state-'));
    delete process.env.REIN_AUTOCOMPACT;
    vi.clearAllMocks();
  });
  afterEach(() => {
    process.env.XDG_STATE_HOME = saved.state;
    if (saved.autocompact === undefined) delete process.env.REIN_AUTOCOMPACT;
    else process.env.REIN_AUTOCOMPACT = saved.autocompact;
    process.chdir(saved.cwd);
  });

  it('live next to the run record, one file per session, written whole', () => {
    expect(sessionRecordPath('/s', 'app-team-01', 'app-team-01-tester-01')).toBe('/s/app-team-01/sessions/app-team-01-tester-01.json');
    const now = new Date('2026-12-10T20:00:00Z');
    writeSessionRecord('app-team-01', 'app-team-01-tester-01', { autocompact: '256000' }, stateDir(), now);
    const path = join(stateDir(), 'app-team-01', 'sessions', 'app-team-01-tester-01.json');
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      schemaVersion: 1,
      session: 'app-team-01-tester-01',
      startedAt: '2026-12-10T20:00:00.000Z',
      autocompact: '256000',
    });
    expect(readdirSync(join(stateDir(), 'app-team-01', 'sessions'))).toEqual(['app-team-01-tester-01.json']);
    // The next start replaces it.
    writeSessionRecord('app-team-01', 'app-team-01-tester-01', { autocompact: 'off' });
    expect(readSessionRecord('app-team-01', 'app-team-01-tester-01')?.autocompact).toBe('off');
  });

  it('read as missing when absent, unreadable or not a session record', () => {
    expect(readSessionRecord('app-team-01', 'nobody')).toBeUndefined();
    const dir = join(stateDir(), 'app-team-01', 'sessions');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'half.json'), '{"schemaVersion": 1,');
    expect(readSessionRecord('app-team-01', 'half')).toBeUndefined();
    expect(parseSessionRecord({ session: 's', startedAt: 't', autocompact: '1M' })).toBeUndefined();
    expect(parseSessionRecord({ schemaVersion: 1, session: 's', startedAt: 't' })).toBeUndefined();
    // A newer version: known fields only.
    expect(parseSessionRecord({ schemaVersion: 2, session: 's', startedAt: 't', autocompact: '1M', worktree: '/w' })).toEqual({
      schemaVersion: 2,
      session: 's',
      startedAt: 't',
      autocompact: '1M',
    });
  });

  it('let a member session start without taking the run lock', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'rein-cwd-'));
    const run = createRun(teamFromPersonas(['tester']), 'team', cwd);
    writeRun(run);
    process.env.REIN_AUTOCOMPACT = '500000';
    const before = readFileSync(join(stateDir(), `${run.run}.json`), 'utf8');
    runMemberSession(run.run, 'tester-01', catalog);
    expect(launch).toHaveBeenCalledOnce();
    expect(lock.withRunLock).not.toHaveBeenCalled();
    expect(lock.updateRun).not.toHaveBeenCalled();
    expect(existsSync(join(stateDir(), `${run.run}.lock`))).toBe(false);
    expect(existsSync(join(stateDir(), `${run.run}.json.lock`))).toBe(false);
    // The run record is left as it was; the session's window is in its own file.
    expect(readFileSync(join(stateDir(), `${run.run}.json`), 'utf8')).toBe(before);
    expect(readSessionRecord(run.run, run.members[0]!.session)?.autocompact).toBe('500000');
  });

  it('go with the run when a failed start deletes it, so a reused id starts clean', () => {
    const run = createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx');
    expect(claimRun(run)).toBe(true);
    writeSessionRecord(run.run, run.members[0]!.session, { autocompact: '256000' });
    deleteRun(run.run);
    expect(readdirSync(stateDir())).toEqual([]);
    expect(claimRun(run)).toBe(true);
    expect(readSessionRecord(run.run, run.members[0]!.session)).toBeUndefined();
    // A run that never had session records deletes as before.
    deleteRun(run.run);
    expect(existsSync(join(stateDir(), `${run.run}.json`))).toBe(false);
  });

  it('are not runs: listRuns ignores the <run>/ folder', () => {
    const run = createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx');
    writeRun(run);
    writeSessionRecord(run.run, run.members[0]!.session, { autocompact: '256000' });
    writeSessionRecord(run.run, run.coordinator.session, { autocompact: '256000' });
    expect(readdirSync(stateDir()).sort()).toEqual([run.run, `${run.run}.json`]);
    expect(listRuns().map((r) => r.run)).toEqual([run.run]);
    expect(readRun(run.run).run).toBe(run.run);
  });
});
