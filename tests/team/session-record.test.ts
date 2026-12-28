import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { parseSessionRecord, sessionRecordPath } from '../../src/shared/session-record.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { projectKey } from '../../src/context.js';
import { reinConfigDir } from '../../src/locations.js';
import { printStatus } from '../../src/team/status-view.js';
import { addMember, createRun, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { claimRun, deleteRun, listRuns, readRun, stateDir, writeRun } from '../../src/team/registry.js';
import { isContextOutOfDate, readSessionRecord, sessionContext, writeSessionRecord } from '../../src/team/session-record.js';
import { fakePorts, linesOf } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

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
    process.env.XDG_STATE_HOME = tmpDir('rein-state-');
    delete process.env.REIN_AUTOCOMPACT;
    vi.clearAllMocks();
  });
  afterEach(() => {
    process.env.XDG_STATE_HOME = saved.state;
    delete process.env.CLAUDE_CONFIG_DIR;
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
    const base = { schemaVersion: 1, session: 's', startedAt: 't', autocompact: '1M' };
    const context = { files: ['/a/all.md'], digest: '00c0ffee' };
    expect(parseSessionRecord({ ...base, context })).toEqual({ ...base, context });
    // A context that is not one is left out; the rest still reads.
    expect(parseSessionRecord({ ...base, context: { files: [1], digest: 'x' } })).toEqual(base);
    expect(parseSessionRecord({ ...base, context: 'x' })).toEqual(base);
  });

  it('let a member session start without taking the run lock', () => {
    const cwd = tmpDir('rein-cwd-');
    // The member's start looks for Claude Code's folder.
    process.env.CLAUDE_CONFIG_DIR = tmpDir('rein-claude-');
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
    // The run record is left as it was; the session's window is in its own file, and it is the one
    // the member was created with, not the one this environment would give.
    expect(readFileSync(join(stateDir(), `${run.run}.json`), 'utf8')).toBe(before);
    expect(readSessionRecord(run.run, run.members[0]!.session)?.autocompact).toBe('400000');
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
    writeSessionRecord(run.run, run.lead.session, { autocompact: '256000' });
    expect(readdirSync(stateDir()).sort()).toEqual([run.run, `${run.run}.json`]);
    expect(listRuns().map((r) => r.run)).toEqual([run.run]);
    expect(readRun(run.run).run).toBe(run.run);
  });
});

describe("a session's project context", () => {
  /** A project folder, ports that keep runs and session records on disk, and the context files of `persona`. */
  function sandbox() {
    const base = tmpDir('rein-context-');
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    const env = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const { runs, sessions } = realPorts(env);
    const ports = fakePorts(new Date(), env);
    const real: TeamPorts = { ...ports, runs, sessions };
    const config = reinConfigDir(env);
    const files = (persona: string) =>
      [join(config, 'personas', 'en'), join(config, 'projects', projectKey(cwd), 'personas', 'en'), join(cwd, '.rein', 'personas', 'en')].flatMap((dir) => [
        join(dir, 'all.md'),
        join(dir, `${persona}.md`),
      ]);
    const write = (path: string, text: string) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    };
    const recorded = (run: string, session: string) => readSessionRecord(run, session, stateDir(env))?.context;
    return { cwd, env, ports: real, files, write, recorded };
  }

  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('is recorded by every launch of a team session: lead and members, on start, add and resume', () => {
    const { cwd, env, ports, files, write, recorded } = sandbox();
    write(files('developer')[2]!, 'Project rule.');
    const expected = (persona: string) => {
      const context = sessionContext(cwd, persona, env);
      expect(context.files).toEqual(files(persona));
      return context;
    };

    // start: the lead records as it opens, and each member's process records its own.
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd }, ports);
    const run = ports.runs.list()[0]!;
    expect(recorded(run.run, run.lead.session)).toEqual(expected('lead'));
    runMemberSession(run.run, 'developer-01', catalog, undefined, ports);
    expect(recorded(run.run, run.members[0]!.session)).toEqual(expected('developer'));

    // add: rein starts the member's process, which records.
    write(files('reviewer')[3]!, 'Check the migrations.');
    const { member } = addMember(ports.runs.read(run.run), 'reviewer', {}, catalog, undefined, ports);
    runMemberSession(run.run, member.name, catalog, undefined, ports);
    expect(recorded(run.run, member.session)).toEqual(expected('reviewer'));

    // resume: the lead and the members that start again record what the files say now.
    const before = recorded(run.run, run.lead.session)!;
    write(files('lead')[0]!, 'A new preference.');
    resumeTeam(ports.runs.read(run.run), catalog, { interactive: true }, ports);
    expect(recorded(run.run, run.lead.session)).toEqual(expected('lead'));
    expect(recorded(run.run, run.lead.session)!.digest).not.toBe(before.digest);
    runMemberSession(run.run, 'developer-01', catalog, undefined, ports);
    expect(recorded(run.run, run.members[0]!.session)).toEqual(expected('developer'));
  });

  it('is out of date once a file it takes appears, changes or goes, and not for any other', () => {
    const { cwd, env, files, write } = sandbox();
    const mine = files('developer');
    const context = sessionContext(cwd, 'developer', env);
    expect(isContextOutOfDate(context)).toBe(false);
    // Another persona's file, and a file with nothing in it, change nothing.
    write(files('reviewer')[3]!, 'For the reviewer.');
    write(mine[0]!, '\n');
    expect(isContextOutOfDate(context)).toBe(false);

    write(mine[3]!, 'For the developer.');
    expect(isContextOutOfDate(context)).toBe(true);
    const current = sessionContext(cwd, 'developer', env);
    write(mine[3]!, 'For the developer.\n\n');
    expect(isContextOutOfDate(current)).toBe(false);
    write(mine[3]!, 'For the developer, changed.');
    expect(isContextOutOfDate(current)).toBe(true);
    rmSync(mine[3]!);
    expect(isContextOutOfDate(current)).toBe(true);
    // Records from before the field say nothing.
    expect(isContextOutOfDate(undefined)).toBe(false);
  });

  it('is told apart in rein team status, for the sessions that are up', () => {
    const ports = fakePorts();
    const run = createRun(teamFromPersonas(['developer', 'reviewer', 'tester']), 'team', '/repos/imgx');
    ports.runs.claim(run);
    const [developer, reviewer, tester] = run.members;
    for (const session of [run.lead.session, developer!.session, tester!.session]) ports.outdated.add(session);
    ports.claude.live.set(run.lead.session, 'idle');
    ports.claude.live.set(developer!.session, 'busy');
    ports.claude.live.set(reviewer!.session, 'idle');
    // The tester is down: it takes the current files when it comes back.

    printStatus(run, ports);
    const line = (name: string) => linesOf(ports.info).find((l) => l.startsWith(`    ${name} `))!;
    expect(line('tester-01')).toContain('stopped');
    const said = ports.info.join('\n');
    // Only the developer: the tester is down, and the reviewer has the current files.
    expect(said).toContain(`The project's context changed after these members started: developer-01. To restart them with it:\n    rein team refresh developer-01 --run ${run.run}\n`);
    expect(said).toContain(`The project's context changed after the lead started. Tell it what changed, or type /exit in it and run:\n    rein team resume ${run.run}`);
  });

  it('is read from the record on disk, so status sees a change made after the start', () => {
    const { cwd, ports, files, write } = sandbox();
    const run = createRun(teamFromPersonas(['developer']), 'team', cwd);
    ports.runs.claim(run);
    const { session } = run.members[0]!;
    ports.sessions.record(run.run, session);
    expect(ports.sessions.isContextOutOfDate(run.run, session)).toBe(false);
    write(files('developer')[3]!, 'A new rule.');
    expect(ports.sessions.isContextOutOfDate(run.run, session)).toBe(true);
    // A session with no record says nothing.
    expect(ports.sessions.isContextOutOfDate(run.run, run.lead.session)).toBe(false);
  });
});
