import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeMember, stopRun } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, startTeam } from '../../src/team/launch.js';
import { pruneRuns } from '../../src/team/prune.js';
import { fsRunStore, stateDir, type TeamRun } from '../../src/team/registry.js';
import { leadArgs, sessionResumeId } from '../../src/team/session-args.js';
import { setTeam } from '../../src/team/set.js';
import { sweepRun } from '../../src/team/sweep.js';
import { runWorktreesDir } from '../../src/team/workspace.js';
import { realGit } from '../../src/team/worktree.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0005, section 9.3: a run records its own worktrees folder, and a team with a version 5 record keeps
// the folder under the state folder. Real git and real record files; the state folder is reached through a link.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-22T12:00:00Z');

interface Fixture {
  base: string;
  repo: string;
  env: NodeJS.ProcessEnv;
  ports: FakePorts;
  /** `<stateDir>/worktrees` with its links resolved: where the runs' folders are without another choice. */
  place: string;
}

function fixture(): Fixture {
  const base = realpathSync(tmpDir('rein-folder-'));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  write(join(repo, 'a.txt'), 'a');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-q', '-m', 'a');
  mkdirSync(join(base, 'state-real'));
  // A junction on Windows, which needs no extra right; elsewhere an ordinary link.
  symlinkSync(join(base, 'state-real'), join(base, 'state'), 'junction');
  const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), HOME: base };
  const ports = fakePorts(NOW, env);
  ports.git = realGit(env);
  // The record files matter here: what version each write leaves.
  Object.assign(ports, { runs: fsRunStore({ dir: stateDir(env) }) });
  return { base, repo, env, ports, place: join(base, 'state-real', 'rein', 'teams', 'worktrees') };
}

const theRun = (f: Fixture): TeamRun => f.ports.runs.list()[0]!;
const memberNamed = (f: Fixture, name: string) => theRun(f).members.find((m) => m.name === name)!;
const recordFile = (f: Fixture) => join(stateDir(f.env), `${theRun(f).run}.json`);
const onDisk = (f: Fixture): TeamRun => JSON.parse(readFileSync(recordFile(f), 'utf8')) as TeamRun;

function start(f: Fixture, worktrees = true): void {
  startTeam({ ...teamFromPersonas(['developer']), ...(worktrees ? {} : { worktrees: false }) }, 'team', catalog, { cwd: f.repo }, f.ports);
  f.ports.host.starts.length = 0;
}

/** The record as rein 0.52 wrote it: version 5, and no worktrees folder. */
function asVersion5(f: Fixture): void {
  const file = recordFile(f);
  const record = onDisk(f);
  record.schemaVersion = 5;
  delete record.options.worktrees?.dir;
  writeFileSync(file, JSON.stringify(record));
}

/** Saves a conversation for each member, under the folder it works in. */
function saveConversations(f: Fixture): void {
  for (const m of theRun(f).members) f.ports.claude.save(m.worktree?.cwd ?? f.repo, m.session, `conversation of ${m.name}`, NOW);
}

/** The member up and idle; stopping it in the host ends its session. */
function idle(f: Fixture, name: string): void {
  const { session } = memberNamed(f, name);
  f.ports.claude.live.set(session, 'idle');
  const stop = f.ports.host.stop.bind(f.ports.host);
  f.ports.host.stop = (id) => {
    f.ports.claude.live.delete(session);
    return stop(id);
  };
}

const resumes = (f: Fixture, name: string) => sessionResumeId(theRun(f), memberNamed(f, name), f.ports) !== undefined;

const denyRules = (f: Fixture): string[] => {
  const argv = leadArgs(theRun(f), catalog, undefined, undefined, f.ports);
  const value = argv[argv.indexOf('--settings') + 1]!;
  const settings = JSON.parse(value.startsWith('{') ? value : readFileSync(value, 'utf8')) as { permissions: { deny: string[] } };
  return settings.permissions.deny;
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('a new run', () => {
  it('records its worktrees folder, with links resolved, and version 6', () => {
    const f = fixture();
    start(f);
    const { run, options } = onDisk(f);
    expect(onDisk(f).schemaVersion).toBe(6);
    expect(options.worktrees!.dir).toBe(join(f.place, run));
    expect(memberNamed(f, 'developer-01').worktree!.root).toBe(join(f.place, run, 'developer-01'));
  });

  it('is version 6 without worktrees too, and gets its folder when they are turned on', () => {
    const f = fixture();
    start(f, false);
    expect(onDisk(f).schemaVersion).toBe(6);
    expect(onDisk(f).options.worktrees).toBeUndefined();
    setTeam(theRun(f), { worktrees: true }, catalog, f.ports);
    expect(onDisk(f).options.worktrees!.dir).toBe(join(f.place, theRun(f).run));
  });
});

describe('the folder of a run', () => {
  it('is the recorded one, whatever the state folder is now', () => {
    const run = { run: 'a-01', options: { worktrees: { base: 'main', dir: join(tmpDir('rein-dir-'), 'a-01') } } } as unknown as TeamRun;
    expect(runWorktreesDir(run, { XDG_STATE_HOME: '/elsewhere' })).toBe(run.options.worktrees!.dir);
  });

  it('is the one under the state folder when the record names no path', () => {
    const f = fixture();
    for (const dir of [undefined, 7, null, 'relative/a-01']) {
      const run = { run: 'a-01', options: { worktrees: { base: 'main', dir } } } as unknown as TeamRun;
      expect(runWorktreesDir(run, f.env)).toBe(join(f.place, 'a-01'));
    }
  });

  it('is where a new member goes, and what the lead may not edit', () => {
    const f = fixture();
    start(f);
    const elsewhere = join(f.base, 'elsewhere', theRun(f).run);
    f.ports.runs.update(theRun(f).run, (run) => {
      run.options.worktrees!.dir = elsewhere;
    });
    const { member } = addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    expect(member.worktree!.root).toBe(join(elsewhere, 'developer-02'));
    expect(existsSync(join(elsewhere, 'developer-02', 'a.txt'))).toBe(true);
    expect(denyRules(f).some((rule) => rule.includes('/elsewhere/'))).toBe(true);
    expect(denyRules(f).some((rule) => rule.includes('state-real/rein/teams/worktrees'))).toBe(false);
  });
});

describe('a team with a version 5 record', () => {
  it('is resumed, added to and refreshed in the old folder, with its conversations, and stays at 5', () => {
    const f = fixture();
    start(f);
    asVersion5(f);
    const folder = join(f.place, theRun(f).run);
    expect(runWorktreesDir(theRun(f), f.env)).toBe(folder);
    saveConversations(f);
    expect(resumes(f, 'developer-01')).toBe(true);

    stopRun(theRun(f), f.ports);
    expect(onDisk(f).schemaVersion).toBe(5);
    resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
    expect(onDisk(f).schemaVersion).toBe(5);
    expect(resumes(f, 'developer-01')).toBe(true);

    addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    expect(onDisk(f).schemaVersion).toBe(5);
    expect(onDisk(f).options.worktrees).not.toHaveProperty('dir');
    expect(memberNamed(f, 'developer-02').worktree!.root).toBe(join(folder, 'developer-02'));

    saveConversations(f);
    idle(f, 'developer-01');
    refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports);
    expect(onDisk(f).schemaVersion).toBe(5);
    expect(memberNamed(f, 'developer-01').worktree!.root).toBe(join(folder, 'developer-01'));
    expect(resumes(f, 'developer-01')).toBe(true);
    expect(denyRules(f).some((rule) => rule.includes('state-real/rein/teams/worktrees'))).toBe(true);
  });

  it('is swept, has a member removed, is stopped and is pruned from the old folder', () => {
    const f = fixture();
    start(f);
    addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    asVersion5(f);
    const folder = join(f.place, theRun(f).run);
    write(join(folder, 'developer-01', 'wip.txt'), 'wip');

    removeMember(theRun(f), 'developer-02', () => undefined, {}, NOW, f.ports);
    sweepRun(theRun(f).run, f.ports, { members: ['developer-02'], leaving: true });
    expect(existsSync(join(folder, 'developer-02'))).toBe(false);
    expect(onDisk(f).schemaVersion).toBe(5);

    stopRun(theRun(f), f.ports);
    expect(existsSync(join(folder, 'developer-01', 'wip.txt'))).toBe(true);
    expect(onDisk(f).schemaVersion).toBe(5);

    rmSync(join(folder, 'developer-01', 'wip.txt'));
    const run = theRun(f);
    expect(pruneRuns([run], f.ports)).toEqual([run.run]);
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(dirname(folder))).toBe(true);
    expect(sh(f.repo, 'worktree', 'list')).not.toContain(run.run);
  });

  it('without worktrees gets them in the old folder, with no folder in the record, also when turned off and on again', () => {
    const f = fixture();
    start(f, false);
    asVersion5(f);
    setTeam(theRun(f), { worktrees: true }, catalog, f.ports);
    expect(onDisk(f).schemaVersion).toBe(5);
    expect(onDisk(f).options.worktrees).not.toHaveProperty('dir');
    addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    expect(memberNamed(f, 'developer-02').worktree!.root).toBe(join(f.place, theRun(f).run, 'developer-02'));

    setTeam(theRun(f), { worktrees: false }, catalog, f.ports);
    setTeam(theRun(f), { worktrees: true }, catalog, f.ports);
    expect(onDisk(f).schemaVersion).toBe(5);
    expect(onDisk(f).options.worktrees).not.toHaveProperty('dir');
  });
});
