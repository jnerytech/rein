/** What stops a member from starting, the same for every command that starts one (ADR 0005, section 9.4). */
import { mkdirSync, realpathSync, renameSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsageError } from '../../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, startTeam } from '../../src/team/launch.js';
import { requireCanStart, requireNoQuestions } from '../../src/team/start-checks.js';
import { realGit } from '../../src/git-port.js';
import { stubHome } from '../fakes/machine.js';
import { saveAllProjectsChoice } from '../../src/worktrees-choice.js';
import { realPorts } from '../../src/team/ports.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-22T12:00:00Z');

interface Fixture {
  repo: string;
  ports: FakePorts;
  /** Takes away the disk that holds the runs' worktrees. */
  unmount(): void;
}

/** A repository with real git, whose worktrees are on a disk of their own, as far as the ports say. */
function fixture(): Fixture {
  const base = realpathSync(tmpDir('rein-checks-'));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  write(join(repo, 'a.txt'), 'a');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-q', '-m', 'a');
  const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), HOME: base };
  const ports = fakePorts(NOW, env);
  ports.git = realGit(env);
  stubHome(base);
  mkdirSync(join(base, '.claude'));
  // These cases are about a place outside the project, which the user chose here; inside it is the default (ADR 0005, section 10).
  saveAllProjectsChoice(env, { dir: join(base, 'rein'), mount: '/' });
  const disk = join(base, 'rein', 'repo', 'worktrees');
  mkdirSync(disk, { recursive: true });
  let mounted = true;
  ports.deviceOf = (path) => statSync(path).dev + (mounted && (path === disk || path.startsWith(disk + sep)) ? 1 : 0);
  return {
    repo,
    ports,
    unmount() {
      renameSync(disk, `${disk}.away`);
      mkdirSync(disk);
      mounted = false;
    },
  };
}

const theRun = (f: Fixture) => f.ports.runs.list()[0]!;

/** A team with one developer, in a worktree of its own. */
function started(): Fixture {
  const f = fixture();
  startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports);
  f.ports.host.starts.length = 0;
  return f;
}

/** Each command that starts a member of a team that is there, with what it needs first. */
const COMMANDS = {
  add: (f: Fixture) => {
    f.ports.host.sessions.clear();
    removeMember(theRun(f), 'developer-01', () => undefined, {}, NOW, f.ports);
    return () => void addMember(theRun(f), 'developer-01', {}, catalog, NOW, f.ports);
  },
  resume: (f: Fixture) => {
    f.ports.host.sessions.clear();
    return () => resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
  },
  refresh: (f: Fixture) => {
    const member = theRun(f).members[0]!;
    f.ports.claude.live.set(member.session, 'idle');
    f.ports.claude.save(member.worktree!.cwd, member.session, 'conversation', NOW);
    return () => refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports);
  },
};

const PROBLEMS: Record<string, { make: (f: Fixture) => void; says: RegExp }> = {
  'no host': { make: (f) => void (f.ports.host.checkError = new UsageError('no host here')), says: /no host here/ },
  'a folder Claude Code has not trusted': { make: (f) => void f.ports.claude.untrusted.add(f.repo), says: /has not trusted/ },
  'the warning about skipped permission checks, not accepted yet': { make: (f) => void (f.ports.bypass = 'asks'), says: /nobody has accepted Claude Code's warning/ },
  'a worktree whose disk is not there': { make: (f) => f.unmount(), says: /nothing is mounted at/ },
  'a member on another program': {
    make: (f) => void f.ports.runs.update(theRun(f).run, (run) => void (run.members[0]!.program = { name: 'opencode', session: 'ses_1' })),
    says: /runs on another program than Claude Code/,
  },
};

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** A resume does not refuse a member on another program: it leaves it down (ADR 0021, step 1f). */
const refusedBy = (command: keyof typeof COMMANDS): string[] => Object.keys(PROBLEMS).filter((problem) => command !== 'resume' || problem !== 'a member on another program');

describe.each(Object.keys(COMMANDS) as (keyof typeof COMMANDS)[])('%s', (command) => {
  it.each(refusedBy(command))('refuses %s, and changes nothing', (problem) => {
    const f = started();
    const run = COMMANDS[command](f);
    PROBLEMS[problem]!.make(f);
    const before = theRun(f);
    const sessions = [...f.ports.host.sessions.keys()];
    expect(run).toThrow(PROBLEMS[problem]!.says);
    expect(theRun(f)).toEqual(before);
    expect(f.ports.host.starts).toEqual([]);
    expect([...f.ports.host.sessions.keys()]).toEqual(sessions);
  });
});

it('brings a team back without its member on another program, and says so', () => {
  const f = started();
  const resume = COMMANDS.resume(f);
  PROBLEMS['a member on another program']!.make(f);
  resume();
  expect(f.ports.host.starts).toEqual([]);
  expect(f.ports.warnings.join('\n')).toContain('developer-01');
});

describe('a new team', () => {
  // Its worktrees are new and no member of it runs on another program.
  it.each(['no host', 'a folder Claude Code has not trusted', 'the warning about skipped permission checks, not accepted yet'])('is refused for %s, and nothing is recorded', (problem) => {
    const f = fixture();
    PROBLEMS[problem]!.make(f);
    expect(() => startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports)).toThrow(PROBLEMS[problem]!.says);
    expect(f.ports.runs.list()).toEqual([]);
    expect(f.ports.host.starts).toEqual([]);
  });

  it('is not refused for worktrees whose disk is not there yet', () => {
    const f = fixture();
    f.unmount();
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports);
    expect(f.ports.host.starts).toHaveLength(1);
  });
});

describe('refresh', () => {
  it('restarts the others when one member is on another program', () => {
    const f = fixture();
    startTeam(teamFromPersonas(['developer', 'debugger']), 'team', catalog, { cwd: f.repo }, f.ports);
    const [first, second] = theRun(f).members;
    f.ports.claude.live.set(second!.session, 'idle');
    f.ports.claude.save(second!.worktree!.cwd, second!.session, 'conversation', NOW);
    const stop = f.ports.host.stop.bind(f.ports.host);
    f.ports.host.stop = (id) => {
      f.ports.claude.live.delete(second!.session);
      return stop(id);
    };
    f.ports.runs.update(theRun(f).run, (run) => void (run.members[0]!.program = { name: 'opencode', session: 'ses_1' }));
    f.ports.host.starts.length = 0;
    expect(() => refreshMembers(theRun(f), [first!.name, second!.name], {}, catalog, f.ports)).toThrow(/runs on another program/);
    expect(f.ports.host.starts).toHaveLength(1);
  });
});

describe('when there is more than one problem', () => {
  it('tells them in one order: the program, the worktree, the host, the trust, the warning', () => {
    const f = started();
    for (const problem of Object.values(PROBLEMS)) problem.make(f);
    const check = () => requireCanStart(theRun(f), theRun(f).members, f.ports);
    expect(check).toThrow(PROBLEMS['a member on another program']!.says);
    f.ports.runs.update(theRun(f).run, (run) => void delete run.members[0]!.program);
    expect(check).toThrow(PROBLEMS['a worktree whose disk is not there']!.says);
    expect(() => requireCanStart(theRun(f), theRun(f).members, f.ports, ['places'])).toThrow(PROBLEMS['no host']!.says);
    expect(() => requireCanStart(theRun(f), theRun(f).members, f.ports, ['places', 'host'])).toThrow(PROBLEMS['a folder Claude Code has not trusted']!.says);
    f.ports.claude.untrusted.clear();
    expect(() => requireCanStart(theRun(f), theRun(f).members, f.ports, ['places', 'host'])).toThrow(PROBLEMS['the warning about skipped permission checks, not accepted yet']!.says);
    expect(() => requireCanStart(theRun(f), [], f.ports)).not.toThrow();
  });
});

describe('the warning about skipped permission checks (ADR 0012, section 5)', () => {
  it('is not looked at for a team that does not skip them, nor for a lead alone', () => {
    const f = fixture();
    f.ports.bypass = 'asks';
    startTeam({ ...teamFromPersonas(['developer']), permission: 'default' }, 'team', catalog, { cwd: f.repo }, f.ports);
    expect(f.ports.host.starts).toHaveLength(1);
    startTeam({ ...teamFromPersonas([]), dynamic: {} }, 'alone', catalog, { cwd: f.repo }, f.ports);
    expect(f.ports.runs.list()).toHaveLength(2);
  });

  it('is told, and the team starts, when rein cannot tell whether it was accepted', () => {
    const f = fixture();
    f.ports.bypass = 'unknown';
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports);
    expect(f.ports.host.starts).toHaveLength(1);
    expect(f.ports.warnings.filter((line) => line.includes('rein cannot tell whether'))).toHaveLength(1);
  });

  it('stops a start with nobody at a terminal too, and prints nothing there', () => {
    const f = started();
    const { members } = theRun(f);
    f.ports.warnings.length = 0;
    f.ports.bypass = 'unknown';
    requireNoQuestions(theRun(f), members, f.ports);
    expect(f.ports.warnings).toEqual([]);
    f.ports.bypass = 'asks';
    expect(() => requireNoQuestions(theRun(f), members, f.ports)).toThrow(/nobody has accepted/);
    f.ports.runs.update(theRun(f).run, (run) => void (run.members[0]!.program = { name: 'opencode', session: 'ses_1' }));
    expect(() => requireNoQuestions(theRun(f), theRun(f).members, f.ports)).not.toThrow();
  });

  it('is read by the real ports: a project file cannot accept the warning, the user’s own settings can', () => {
    const f = fixture();
    const claude = join(f.repo, '..', '.claude');
    const worktree = join(f.repo, '..', 'worktree');
    const real = realPorts(f.ports.env);
    // This machine may have a policy of its own, or be one whose policy rein does not read.
    const before = [...real.bypassWarnings(claude, f.repo, [worktree])];
    expect(before).toHaveLength(1);
    // A settings.local.json in the team's or the member's folder, a project file, does not accept for the person.
    write(join(worktree, '.claude', 'settings.local.json'), '{"skipDangerousModePermissionPrompt":true}');
    write(join(f.repo, '.claude', 'settings.local.json'), '{"skipDangerousModePermissionPrompt":true}');
    expect([...real.bypassWarnings(claude, f.repo, [worktree, f.repo])]).toEqual(before);
    // The person's own settings, read from the team's folder, do.
    write(join(claude, 'settings.json'), '{"skipDangerousModePermissionPrompt":true}');
    expect([...real.bypassWarnings(claude, f.repo, [worktree, f.repo])]).toEqual(['settled']);
  });
});
