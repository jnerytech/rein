import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { setWorktrees } from '../../src/project-worktrees.js';
import { removeMember, stopRun } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { absoluteRulePath } from '../../src/team/lead-settings.js';
import { prune, pruneRuns } from '../../src/team/prune.js';
import { fsRunStore, stateDir, type TeamRun } from '../../src/team/registry.js';
import { leadArgs, sessionResumeId } from '../../src/team/session-args.js';
import { setTeam } from '../../src/team/set.js';
import { confirmDiscard, sweepRun } from '../../src/team/sweep.js';
import { hasLeftovers, runWorktreesDir } from '../../src/team/workspace.js';
import { realGit } from '../../src/team/worktree.js';
import { stubHome } from '../fakes/machine.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0005, sections 9.3 and 9.5: a run records its own worktrees folder, a team with a version 5 record keeps
// the folder under the state folder, and rein deletes only what it can tell it made. Real git and real record files; the home and state folders are reached through links.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-22T12:00:00Z');

interface Fixture {
  base: string;
  repo: string;
  env: NodeJS.ProcessEnv;
  ports: FakePorts;
  /** `~/rein/repo/worktrees` with its links resolved: where the runs' folders are without another choice. */
  place: string;
  /** `<stateDir>/worktrees` with its links resolved: where those of a version 5 record are. */
  old: string;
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
  mkdirSync(join(base, 'home-real'));
  // A junction on Windows, which needs no extra right; elsewhere an ordinary link.
  symlinkSync(join(base, 'state-real'), join(base, 'state'), 'junction');
  symlinkSync(join(base, 'home-real'), join(base, 'home'), 'junction');
  stubHome(join(base, 'home'));
  mkdirSync(join(base, 'home', '.claude'));
  const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), HOME: join(base, 'home') };
  const ports = fakePorts(NOW, env);
  ports.git = realGit(env);
  // The record files matter here: what version each write leaves.
  Object.assign(ports, { runs: fsRunStore({ dir: stateDir(env) }) });
  const place = join(base, 'home-real', 'rein', 'repo', 'worktrees');
  return { base, repo, env, ports, place, old: join(base, 'state-real', 'rein', 'teams', 'worktrees') };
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

/** A team started when the worktrees were under the state folder: its folder is there, and its record names none. */
function startAsBefore(f: Fixture): void {
  // The choice is refused on Windows, where these tests run with the platform of a team's ports.
  const at = { env: f.env, machine: f.ports.machine, platform: 'linux' as const };
  setWorktrees(f.repo, { value: f.old }, at);
  start(f);
  setWorktrees(f.repo, { value: 'default' }, at);
  asVersion5(f);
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
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('a new run', () => {
  it('records its worktrees folder, with links resolved, and version 7', () => {
    const f = fixture();
    start(f);
    const { run, options } = onDisk(f);
    expect(onDisk(f).schemaVersion).toBe(7);
    expect(options.worktrees!.dir).toBe(join(f.place, run));
    expect(memberNamed(f, 'developer-01').worktree!.root).toBe(join(f.place, run, 'developer-01'));
  });

  it('is version 7 without worktrees too, and gets its folder when they are turned on', () => {
    const f = fixture();
    start(f, false);
    expect(onDisk(f).schemaVersion).toBe(7);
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

  it('is the one under the state folder when the record names none, and no other that rein would not record', () => {
    const f = fixture();
    const named = (dir: unknown) => ({ run: 'a-01', options: { lang: 'en', worktrees: { base: 'main', dir } } }) as unknown as TeamRun;
    expect(runWorktreesDir(named(undefined), f.env)).toBe(join(f.old, 'a-01'));
    for (const dir of [7, null, '', 'relative/a-01', f.place, join(f.place, 'b-01'), `${f.place}/x/../a-01`, `${join(f.place, 'a-01')}/`, '/']) {
      expect(() => runWorktreesDir(named(dir), f.env), String(dir)).toThrow('is not one rein makes for this run');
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
    // A member can write the record: the folders it names for the members stay denied, wherever `dir` points.
    const old = memberNamed(f, 'developer-01').worktree!.root;
    expect(denyRules(f)).toContain(`Edit(${absoluteRulePath(old)}/**)`);
  });

  it('refuses a folder not named for the run: no new member, no lead, and prune keeps the run', () => {
    const f = fixture();
    start(f);
    const { run } = theRun(f);
    f.ports.runs.update(run, (r) => {
      r.options.worktrees!.dir = join(f.base, 'elsewhere');
    });
    const before = readFileSync(recordFile(f), 'utf8');
    expect(() => addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports)).toThrow('is not one rein makes for this run');
    expect(() => denyRules(f)).toThrow('is not one rein makes for this run');
    expect(readFileSync(recordFile(f), 'utf8')).toBe(before);
    expect(existsSync(join(f.base, 'elsewhere'))).toBe(false);
    stopRun(theRun(f), f.ports);
    expect(pruneRuns([theRun(f)], f.ports, { discard: true })).toEqual([]);
    expect(existsSync(join(f.place, run, 'developer-01', 'a.txt'))).toBe(true);
  });
});

describe('a team with a version 5 record', () => {
  it('is resumed, added to and refreshed in the old folder, with its conversations, and stays at 5', () => {
    const f = fixture();
    startAsBefore(f);
    const folder = join(f.old, theRun(f).run);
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
    startAsBefore(f);
    addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    const folder = join(f.old, theRun(f).run);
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
    expect(f.ports.warnings.join('\n')).toContain("keeps its worktrees in rein's state folder");
    addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    expect(memberNamed(f, 'developer-02').worktree!.root).toBe(join(f.old, theRun(f).run, 'developer-02'));

    setTeam(theRun(f), { worktrees: false }, catalog, f.ports);
    setTeam(theRun(f), { worktrees: true }, catalog, f.ports);
    expect(onDisk(f).schemaVersion).toBe(5);
    expect(onDisk(f).options.worktrees).not.toHaveProperty('dir');
  });
});

// ADR 0005, section 9.5: what rein deletes. The record is a file a member can write, so it is checked against git and the disk.
describe('safe removal', () => {
  /** A run of one developer, stopped, with everything in its worktree merged: nothing but the checks keeps it. */
  function merged(f = fixture(), version = 7) {
    if (version === 5) startAsBefore(f);
    else start(f);
    stopRun(theRun(f), { ...f.ports, git: () => ({ ok: false, out: '', err: 'kept for the test' }) });
    f.ports.warnings.length = 0;
    const { run } = theRun(f);
    const member = memberNamed(f, 'developer-01').worktree!;
    return { f, run, folder: join(version === 5 ? f.old : f.place, run), wt: member.root, branch: member.branch };
  }
  const change = (f: Fixture, edit: (run: TeamRun) => void) => f.ports.runs.update(theRun(f).run, edit);
  const branches = (f: Fixture) => sh(f.repo, 'branch', '--format=%(refname:short)').split('\n');
  const discard = (f: Fixture, id = theRun(f).run) =>
    sweepRun(id, f.ports, { leaving: true, discard: true, confirmed: confirmDiscard(id, f.ports) });
  const said = (f: Fixture) => f.ports.warnings.join('\n');

  it.each(['member', 'run'])('keeps a worktree whose %s folder is a link that leads nowhere', (which) => {
    const { f, folder, wt, branch } = merged();
    write(join(wt, 'wip.txt'), 'wip');
    const at = which === 'member' ? wt : folder;
    const moved = join(f.base, 'moved');
    renameSync(at, moved);
    symlinkSync(moved, at, 'junction');
    renameSync(moved, join(f.base, 'unplugged'));
    for (const opts of [{ leaving: true }, { leaving: true, discard: true }]) {
      expect(sweepRun(theRun(f).run, f.ports, opts)).toMatchObject([{ outcome: 'kept', refused: true }]);
    }
    expect(said(f)).toContain('goes through a link');
    expect(branches(f)).toContain(branch);
    expect(sh(f.repo, 'worktree', 'list')).toContain('developer-01');
  });

  it.each([false, true])('prunes a run whose project folder and worktree are both gone (discard %s)', (discard) => {
    const { f, run } = merged();
    sweepRun(run, f.ports, { leaving: true });
    rmSync(f.repo, { recursive: true, force: true });
    expect(pruneRuns([theRun(f)], f.ports, { discard })).toEqual([run]);
  });

  it('keeps a run whose worktree is gone while the project is there and git fails', () => {
    const { f, run } = merged();
    sweepRun(run, f.ports, { leaving: true });
    f.ports.git = () => ({ ok: false, out: '', err: 'broken for the test' });
    expect(pruneRuns([theRun(f)], f.ports, { discard: true })).toEqual([]);
    expect(said(f)).toContain('git does not confirm');
  });

  it('reads the lock from git\'s files when git does not list it, as before 2.31', () => {
    const { f, wt } = merged();
    sh(wt, 'checkout', '-q', '--detach');
    const git = f.ports.git;
    f.ports.git = (cwd, args, input) => {
      const result = git(cwd, args, input);
      return args.includes('--porcelain') && args[0] === 'worktree' ? { ...result, out: result.out.replace(/^locked.*\n/gm, '') } : result;
    };
    // On no branch, so it takes a yes.
    f.ports.ask = () => true;
    expect(discard(f)).toMatchObject([{ outcome: 'discarded' }]);
    expect(existsSync(wt)).toBe(false);
  });

  it('says in a dry run with --discard what the real one keeps', async () => {
    const { f, run, wt } = merged();
    rmSync(join(wt, '.git'));
    await prune({ runs: [run], all: false, yes: true, dryRun: true, discard: true }, { ports: f.ports, cwd: f.repo, interactive: false });
    const lines = f.ports.info.join('\n');
    expect(lines).not.toContain('Would delete');
    expect(lines).toContain(`${run} is skipped`);
  });

  /** A second checkout of the member's branch, which git itself only makes when forced. */
  const useBranchElsewhere = (f: Fixture, branch: string) => sh(f.repo, 'worktree', 'add', '-q', '--force', join(f.base, 'other'), branch);

  it('does not stop a member that could not start again when it is refreshed', () => {
    const f = fixture();
    start(f);
    useBranchElsewhere(f, memberNamed(f, 'developer-01').worktree!.branch);
    idle(f, 'developer-01');
    expect(() => refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports)).toThrow('in use in');
    expect(f.ports.claude.live.size).toBe(1);
    expect(f.ports.host.starts).toEqual([]);
  });

  it('leaves out of a resume the member that could not start, and brings back the others', () => {
    const f = fixture();
    start(f);
    addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    // git fails for the stop, so it leaves the worktrees where they are.
    stopRun(theRun(f), { ...f.ports, git: () => ({ ok: false, out: '', err: 'kept for the test' }) });
    useBranchElsewhere(f, memberNamed(f, 'developer-01').worktree!.branch);
    f.ports.host.starts.length = 0;
    f.ports.warnings.length = 0;
    resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
    expect(f.ports.host.starts).toHaveLength(1);
    expect(said(f)).toMatch(/developer-01: git shows the branch .* in use in/);
  });

  it('starts nothing on a resume when the record names a folder not named for the run', () => {
    const f = fixture();
    start(f);
    stopRun(theRun(f), f.ports);
    f.ports.host.starts.length = 0;
    change(f, (r) => {
      r.options.worktrees!.dir = join(f.base, 'elsewhere');
    });
    const before = readFileSync(recordFile(f), 'utf8');
    expect(() => resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports)).toThrow('is not one rein makes for this run');
    expect(f.ports.host.starts).toEqual([]);
    expect(readFileSync(recordFile(f), 'utf8')).toBe(before);
  });

  it('does not turn worktrees on in a run folder that is a link to another name', () => {
    const f = fixture();
    start(f, false);
    const data = join(f.base, 'data');
    mkdirSync(data);
    mkdirSync(f.place, { recursive: true });
    symlinkSync(data, join(f.place, theRun(f).run), 'junction');
    const before = readFileSync(recordFile(f), 'utf8');
    expect(() => setTeam(theRun(f), { worktrees: true }, catalog, f.ports)).toThrow('goes through a link');
    expect(readFileSync(recordFile(f), 'utf8')).toBe(before);
  });

  it('keeps a member folder that became a link, and what it leads to', () => {
    const { f, wt, branch } = merged();
    const moved = join(f.base, 'moved');
    renameSync(wt, moved);
    symlinkSync(moved, wt, 'junction');
    expect(discard(f)).toMatchObject([{ outcome: 'kept', refused: true }]);
    expect(said(f)).toContain('goes through a link');
    expect(existsSync(join(moved, 'a.txt'))).toBe(true);
    expect(branches(f)).toContain(branch);
    expect(pruneRuns([theRun(f)], f.ports, { discard: true })).toEqual([]);
    expect(existsSync(join(moved, 'a.txt'))).toBe(true);
  });

  it.each([6, 5])('keeps the run folder that became a link, and what it leads to (record version %i)', (version) => {
    const { f, folder, branch } = merged(fixture(), version);
    const moved = join(f.base, 'moved');
    renameSync(folder, moved);
    symlinkSync(moved, folder, 'junction');
    expect(pruneRuns([theRun(f)], f.ports, { discard: true })).toEqual([]);
    expect(said(f)).toContain('goes through a link');
    expect(existsSync(join(moved, 'developer-01', 'a.txt'))).toBe(true);
    expect(branches(f)).toContain(branch);
  });

  it.each([6, 5])('leaves an empty run folder that is a link, and says so, when the run is pruned (record version %i)', (version) => {
    const { f, run, folder } = merged(fixture(), version);
    // Removed and swept: the record names no worktree any more, so only the folder is left to prune.
    removeMember(theRun(f), 'developer-01', () => undefined, {}, NOW, f.ports);
    sweepRun(run, f.ports, { members: ['developer-01'], leaving: true });
    expect(memberNamed(f, 'developer-01').worktree).toBeUndefined();
    const moved = join(f.base, 'moved');
    renameSync(folder, moved);
    symlinkSync(moved, folder, 'junction');
    expect(pruneRuns([theRun(f)], f.ports)).toEqual([run]);
    expect(said(f)).toContain('is a link, so rein keeps it and the folder it leads to');
    expect(lstatSync(folder).isSymbolicLink()).toBe(true);
    expect(existsSync(moved)).toBe(true);
    // A link takes the run's id, also one that leads nowhere.
    rmSync(moved, { recursive: true });
    expect(hasLeftovers(run, f.repo, f.ports)).toBe(true);
  });

  it('keeps the run, and says why, while a recorded worktree would be under a link', () => {
    const { f, folder } = merged();
    expect(discard(f)).toMatchObject([{ outcome: expect.stringMatching(/removed|discarded/) }]);
    const moved = join(f.base, 'moved');
    renameSync(folder, moved);
    symlinkSync(moved, folder, 'junction');
    expect(pruneRuns([theRun(f)], f.ports)).toEqual([]);
    expect(said(f)).toContain('goes through a link');
    expect(existsSync(moved)).toBe(true);
    expect(lstatSync(folder).isSymbolicLink()).toBe(true);
  });

  it('keeps everything of a run that another record names', () => {
    const a = merged();
    const f = a.f;
    const fileA = recordFile(f);
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports);
    const b = f.ports.runs.list().find((r) => r.run !== a.run)!;
    const rootB = b.members[0]!.worktree!.root;
    const recordA = readFileSync(fileA, 'utf8');
    // A's record rewritten as B's.
    writeFileSync(fileA, JSON.stringify({ ...b, stoppedAt: NOW.toISOString() }));
    expect(() => discard(f, a.run)).toThrow('names another run');
    // A's record that keeps its id, with B's folder and members.
    writeFileSync(fileA, JSON.stringify({ ...(JSON.parse(recordA) as TeamRun), members: b.members, options: b.options }));
    expect(discard(f, a.run)).toMatchObject([{ outcome: 'kept', refused: true }]);
    expect(pruneRuns([f.ports.runs.read(a.run)], f.ports, { discard: true })).toEqual([]);
    expect(existsSync(join(rootB, 'a.txt'))).toBe(true);
    expect(branches(f)).toContain(b.members[0]!.worktree!.branch);
  });

  it.each([
    ['the branch main', (f: Fixture, run: TeamRun) => void (run.members[0]!.worktree!.branch = 'main')],
    ['another path', (f: Fixture, run: TeamRun) => void (run.members[0]!.worktree!.root = f.repo)],
    ['a member ".."', (f: Fixture, run: TeamRun) => {
      run.members[0]!.name = '..';
      run.members[0]!.worktree!.root = f.place;
      run.members[0]!.worktree!.branch = `rein/${run.run}/..`;
    }],
  ])('deletes nothing for a record that names %s', (_, edit) => {
    const { f, wt, branch } = merged();
    change(f, (run) => edit(f, run));
    expect(discard(f)).toMatchObject([{ outcome: 'kept', refused: true }]);
    expect(said(f)).toContain('does not name');
    expect(existsSync(join(wt, 'a.txt'))).toBe(true);
    expect(existsSync(join(f.repo, 'a.txt'))).toBe(true);
    expect(branches(f)).toEqual(expect.arrayContaining(['main', branch]));
  });

  it('keeps a branch that git shows in use in another folder, and starts no member over it', () => {
    const { f, wt, branch } = merged();
    sh(f.repo, 'worktree', 'unlock', wt);
    sh(f.repo, 'worktree', 'remove', wt);
    sh(f.repo, 'worktree', 'add', join(f.base, 'mine'), branch);
    expect(discard(f)).toMatchObject([{ outcome: 'kept', refused: true }]);
    expect(said(f)).toContain(`git shows the branch ${branch} in use`);
    expect(branches(f)).toContain(branch);
    f.ports.warnings.length = 0;
    resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
    expect(f.ports.host.starts).toEqual([]);
    expect(said(f)).toContain(`developer-01: git shows the branch ${branch} in use`);
    expect(existsSync(join(f.base, 'mine', 'a.txt'))).toBe(true);
  });

  it('keeps a worktree without its .git file, and does not start its member', () => {
    const { f, run, wt, branch } = merged();
    rmSync(join(wt, '.git'));
    expect(discard(f)).toMatchObject([{ outcome: 'kept', refused: true }]);
    expect(said(f)).toContain('git does not confirm');
    expect(existsSync(join(wt, 'a.txt'))).toBe(true);
    expect(branches(f)).toContain(branch);
    f.ports.execs.length = 0; // The lead's own start.
    expect(() => runMemberSession(run, 'developer-01', catalog, undefined, f.ports)).toThrow('git does not confirm');
    expect(f.ports.execs).toEqual([]);
  });

  it("leaves the user's own files in the place when the run is pruned", () => {
    const { f, run, folder, wt } = merged();
    write(join(f.place, 'mine.txt'), 'mine');
    write(join(folder, 'notes.txt'), 'mine');
    expect(pruneRuns([theRun(f)], f.ports)).toEqual([run]);
    expect(existsSync(wt)).toBe(false);
    expect(readFileSync(join(f.place, 'mine.txt'), 'utf8')).toBe('mine');
    expect(readFileSync(join(folder, 'notes.txt'), 'utf8')).toBe('mine');
  });
});
