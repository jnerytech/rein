import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { reinConfigDir, reinStateDir } from '../../src/locations.js';
import { messagesText } from '../../src/message.js';
import { lookupProject } from '../../src/project.js';
import { runProject, storageStatus } from '../../src/project-command.js';
import { setWorktrees, type WorktreesRequest } from '../../src/project-worktrees.js';
import { removeCommand, stopRun } from '../../src/team/commands.js';
import { printStatus } from '../../src/team/status-view.js';
import { prune, pruneRuns } from '../../src/team/prune.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { isWindowsDrive, type Machine } from '../../src/place-rules.js';
import { fsRunStore, stateDir, type TeamRun } from '../../src/team/registry.js';
import { setTeam } from '../../src/team/set.js';
import { sweepRun } from '../../src/team/sweep.js';
import { hasLeftovers } from '../../src/team/workspace.js';
import { realGit } from '../../src/git-port.js';
import { userConfigFile } from '../../src/worktrees-choice.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { POSIX_MODES, stubHome, WINDOWS } from '../fakes/machine.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0005, sections 9.1 to 9.6: the user chooses where worktrees go, only in the user's configuration, and rein
// refuses a folder that could not keep a member's files. Real git, real record files, real folders.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-23T12:00:00Z');
/** Root can write anywhere. */
const ROOT = process.getuid?.() === 0;

interface Fixture {
  base: string;
  repo: string;
  env: NodeJS.ProcessEnv;
  ports: FakePorts;
  /** A folder the user may choose. */
  chosen: string;
  warnings: string[];
}

function gitRepo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  sh(dir, 'init', '-q', '-b', 'main');
  write(join(dir, 'a.txt'), 'a');
  sh(dir, 'add', '.');
  sh(dir, 'commit', '-q', '-m', 'a');
  return dir;
}

function fixture(project = 'shop'): Fixture {
  const base = realpathSync(tmpDir('rein-place-'));
  const repo = gitRepo(join(base, project));
  const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config') };
  stubHome(join(base, 'home'));
  mkdirSync(join(base, 'home'));
  const ports = fakePorts(NOW, env);
  ports.git = realGit(env);
  Object.assign(ports, { runs: fsRunStore({ dir: stateDir(env) }) });
  const { warnings } = ports;
  return { base, repo, env, ports, chosen: join(base, 'chosen'), warnings };
}

const choose = (f: Fixture, value: string, extra: Partial<WorktreesRequest> = {}, cwd = f.repo): string[] =>
  setWorktrees(cwd, { value, ...extra }, { env: f.env, machine: f.ports.machine });

const start = (f: Fixture, worktrees = true): void => {
  startTeam({ ...teamFromPersonas(['developer']), ...(worktrees ? {} : { worktrees: false }) }, 'team', catalog, { cwd: f.repo }, f.ports);
  f.ports.host.starts.length = 0;
};

const theRun = (f: Fixture): TeamRun => f.ports.runs.list()[0]!;
const developer = (f: Fixture): TeamRun['members'][number] => theRun(f).members.find((m) => m.name === 'developer-01')!;
const worktreeOf = (f: Fixture): string => developer(f).worktree!.root;
const defaultPlace = (f: Fixture): string => join(f.base, 'home', 'rein', 'shop', 'worktrees');
/** Where the worktrees of a team with a version 5 record are. */
const branches = (f: Fixture): string => sh(f.repo, 'branch', '--list', 'rein/*').trim();
const recordFile = (f: Fixture): string => join(stateDir(f.env), `${theRun(f).run}.json`);

/** Nothing of a run that was refused: no record, no branch, no worktree. */
function nothingMade(f: Fixture): void {
  expect(f.ports.runs.list()).toEqual([]);
  expect(branches(f)).toBe('');
  expect(sh(f.repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
}

/** A machine where `drive` is a Windows drive seen from WSL, wherever it is mounted. */
const windowsDrive = (...drive: string[]): Partial<Machine> => ({
  mounts: () => ['/dev/sdd / ext4 rw 0 0', ...drive.map((at) => `C:\\134 ${at.replaceAll(' ', '\\040')} 9p rw,noatime,aname=drvfs;path=C:\\;uid=1000 0 0`)].join('\n'),
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('knows a Windows drive by its filesystem, wherever it is mounted', () => {
  const mounts = [
    '/dev/sdd / ext4 rw 0 0',
    'drivers /usr/lib/wsl/drivers 9p rw,aname=drivers;fmask=222 0 0',
    'C:\\134 /mnt/c 9p rw,aname=drvfs;path=C:\\;uid=1000 0 0',
    'D:\\134 /home/u/my\\040disk drvfs rw 0 0',
    'none /mnt/c/linux tmpfs rw 0 0',
  ].join('\n');
  expect(['/mnt/c/x', '/home/u/my disk/a'].map((path) => isWindowsDrive(path, mounts))).toEqual([true, true]);
  expect(['/mnt/cx', '/usr/lib/wsl/drivers/x', '/mnt/c/linux/a', '/home/u'].map((path) => isWindowsDrive(path, mounts))).toEqual([false, false, false, false]);
});

/** The line of `rein project store` that says where the worktrees go. */
function worktreesLineOf(f: ReturnType<typeof fixture>): string | undefined {
  return messagesText(storageStatus(f.repo, f.env)).split('\n').find((line) => line.includes('Worktrees of new teams'))?.trim();
}

describe.skipIf(WINDOWS)('where worktrees go', () => {
  it("is this project's choice, else the one for all projects, else the project's own .rein/worktrees", () => {
    const f = fixture();
    start(f);
    expect(worktreeOf(f)).toBe(join(f.repo, '.rein', 'worktrees', 'shop-team-01', 'developer-01'));
    stopRun(theRun(f), f.ports);
    f.ports.runs.remove('shop-team-01');

    const all = join(f.base, 'all');
    expect(choose(f, all, { allProjects: true })[0]).toBe(`Worktrees of new teams: ${join(all, 'shop', 'worktrees')} (your choice for all projects).`);
    start(f);
    expect(worktreeOf(f)).toBe(join(all, 'shop', 'worktrees', 'shop-team-02', 'developer-01'));
    expect(JSON.parse(readFileSync(userConfigFile(f.env), 'utf8'))).toEqual({ worktrees: { dir: all, mount: expect.any(String) } });
  });

  it("puts this project's choice before the one for all projects, and takes it back with default", () => {
    const f = fixture();
    choose(f, join(f.base, 'all'), { allProjects: true });
    expect(choose(f, f.chosen)[0]).toContain(`${f.chosen} (this project's choice)`);
    expect(choose(f, join(f.base, 'all2'), { allProjects: true })).toContain('This project has its own choice, which wins over this one.');
    expect(worktreesLineOf(f)).toBe(`Worktrees of new teams: ${f.chosen} (this project's choice).`);
    start(f);
    expect(worktreeOf(f)).toBe(join(f.chosen, 'shop-team-01', 'developer-01'));
    expect(theRun(f).options.worktrees!.dir).toBe(join(f.chosen, 'shop-team-01'));
    choose(f, 'default');
    expect(worktreesLineOf(f)).toBe(`Worktrees of new teams: ${join(f.base, 'all2', 'shop', 'worktrees')} (your choice for all projects).`);
    // The team that runs keeps its place.
    addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    expect(theRun(f).members.at(-1)!.worktree!.root).toBe(join(f.chosen, 'shop-team-01', 'developer-02'));
  });

  it('takes ~/ for the home folder, keeps the real path, and makes the folders for the user alone', () => {
    const f = fixture();
    mkdirSync(join(f.base, 'real'));
    symlinkSync(join(f.base, 'real'), join(f.base, 'home', 'link'), 'junction');
    const before = process.umask(0o002);
    try {
      choose(f, '~/link/wt');
      start(f);
    } finally {
      process.umask(before);
    }
    const run = join(f.base, 'real', 'wt', 'shop-team-01');
    expect(theRun(f).options.worktrees!.dir).toBe(run);
    if (POSIX_MODES) expect([dirname(run), run].map((dir) => statSync(dir).mode & 0o777)).toEqual([0o700, 0o700]);
  });

  it('is not read from the repository', () => {
    const f = fixture();
    const elsewhere = { dir: join(f.base, 'theirs'), mount: '/' };
    write(join(f.repo, '.rein', 'config.json'), JSON.stringify({ worktrees: elsewhere }));
    write(join(f.repo, '.rein', 'teams', 'team.json'), JSON.stringify({ members: ['developer'], worktrees: elsewhere }));
    vi.stubEnv('REIN_WORKTREES', elsewhere.dir);
    start(f);
    expect(worktreeOf(f)).toBe(join(f.repo, '.rein', 'worktrees', 'shop-team-01', 'developer-01'));
  });

  it('is not changed from inside a session, nor on Windows', () => {
    const f = fixture();
    const set = (env: NodeJS.ProcessEnv, platform?: NodeJS.Platform) => () => setWorktrees(f.repo, { value: f.chosen }, { env, platform });
    expect(set({ ...f.env, CLAUDECODE: '1' })).toThrow('from inside a Claude Code session');
    expect(set({ ...f.env, REIN_TEAM_MEMBER: 'reviewer-01' })).toThrow('from inside a Claude Code session');
    expect(set(f.env, 'win32')).toThrow('on native Windows');
    expect(existsSync(join(reinConfigDir(f.env), 'projects'))).toBe(false);
  });

  it('is asked with rein project store, on its own', () => {
    const f = fixture();
    const out: string[] = [];
    const store = (...argv: string[]) => runProject(['store', ...argv], { activeRuns: () => [] }, f.repo, f.env, (said) => out.push(typeof said === 'string' ? said : messagesText([said])));
    store('--worktrees', f.chosen);
    expect(out[0]).toContain(f.chosen);
    for (const argv of [
      ['--worktrees'],
      ['repo', '--worktrees', f.chosen],
      ['--worktrees', f.chosen, '--board', 'run'],
      ['--all-projects'],
      ['--copy-ignored'],
      ['--worktrees', 'default', '--copy-ignored'],
    ]) {
      expect(() => store(...argv), argv.join(' ')).toThrow('Usage');
    }
    expect(() => store('--worktrees', 'some/folder')).toThrow('is not a full path');
    expect(() => store('--worktrees', 'repo', '--all-projects')).toThrow('one project');
    expect(lookupProject(f.repo, f.env).recorded).toBe(true);
  });

  it('counts a run id as taken when its folder is where the run would go now', () => {
    const f = fixture();
    choose(f, f.chosen);
    mkdirSync(join(f.chosen, 'shop-team-01'), { recursive: true });
    expect(hasLeftovers('shop-team-01', f.repo, f.ports)).toBe(true);
    start(f);
    expect(theRun(f).run).toBe('shop-team-02');
  });
});

describe.skipIf(WINDOWS)('prune when the folder the team ran in is not found', () => {
  /** A stopped team of `shop/packages/a`, with a commit of its member that is not merged. */
  function stoppedInSubfolder(f: Fixture): { run: string; wt: string } {
    const cwd = join(f.repo, 'packages', 'a');
    write(join(cwd, 'b.txt'), 'b');
    sh(f.repo, 'add', '.');
    sh(f.repo, 'commit', '-q', '-m', 'b');
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd }, f.ports);
    const wt = worktreeOf(f);
    write(join(wt, 'work.txt'), 'work');
    sh(wt, 'add', '.');
    sh(wt, 'commit', '-q', '-m', 'work');
    stopRun(theRun(f), f.ports);
    f.ports.folderExists = existsSync;
    f.warnings.length = 0;
    return { run: theRun(f).run, wt };
  }

  it('keeps unmerged work as always while the repository is there, and does not send to --discard as for a disk away', () => {
    const f = fixture();
    const { run, wt } = stoppedInSubfolder(f);
    rmSync(join(f.repo, 'packages'), { recursive: true });
    expect(pruneRuns([theRun(f)], f.ports)).toEqual([]);
    expect(f.warnings.join('\n')).toContain(`rein: ${run} kept: its worktrees hold work (developer-01); merge it, or run rein team prune --discard ${run}`);
    expect(f.warnings.join('\n')).not.toContain('may only be away');
    expect(existsSync(join(wt, 'work.txt'))).toBe(true);
  });

  it('says what --discard deletes, and what to delete by hand, when the repository is not found either', () => {
    const f = fixture();
    // Kept outside the repository, and chosen for all projects: what still names the folder once the project is gone.
    choose(f, f.chosen, { allProjects: true });
    const { run, wt } = stoppedInSubfolder(f);
    rmSync(f.repo, { recursive: true });
    const hand = `. If the project is gone for good, delete ${wt} by hand first`;
    expect(pruneRuns([theRun(f)], f.ports)).toEqual([]);
    expect(f.warnings.join('\n')).toContain(`rein team prune --discard ${run} deletes it, with work that is not merged${hand}`);
    f.warnings.length = 0;
    expect(pruneRuns([theRun(f)], f.ports, { discard: true })).toEqual([]);
    expect(f.warnings.join('\n')).toContain(hand);
    rmSync(wt, { recursive: true });
    expect(pruneRuns([theRun(f)], f.ports, { discard: true })).toEqual([run]);
  });
});

describe.skipIf(WINDOWS)('prune of a run whose record names a folder rein did not make', () => {
  it('does not tell the user to delete it', () => {
    const f = fixture();
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports);
    stopRun(theRun(f), f.ports);
    f.ports.folderExists = existsSync;
    const own = join(f.base, 'documents');
    mkdirSync(own);
    const run = theRun(f);
    run.members[0]!.worktree!.root = own;
    rmSync(f.repo, { recursive: true });
    f.warnings.length = 0;
    pruneRuns([run], f.ports);
    expect(f.warnings.join('\n')).toContain('delete the worktrees of developer-01 by hand first');
    expect(f.warnings.join('\n')).not.toContain(own);
  });
});

describe.skipIf(WINDOWS)('the default place, ~/rein/<project>/worktrees', () => {
  it('is shared by two projects with one name, each run with its own id and folder', () => {
    const f = fixture();
    choose(f, '~/rein', { allProjects: true });
    start(f);
    const g = { ...f, repo: gitRepo(join(f.base, 'other', 'shop')) };
    start(g);
    const [first, second] = f.ports.runs.list();
    expect([first!.run, second!.run]).toEqual(['shop-team-01', 'shop-team-02']);
    expect(second!.options.worktrees!.dir).toBe(join(defaultPlace(f), 'shop-team-02'));
    for (const run of [first!, second!]) expect(existsSync(join(run.members[0]!.worktree!.root, 'a.txt'))).toBe(true);

    stopRun(first!, f.ports);
    expect(pruneRuns([first!], f.ports)).toEqual(['shop-team-01']);
    expect(readdirSync(defaultPlace(f))).toEqual(['shop-team-02']);
    expect(sh(g.repo, 'worktree', 'list')).toContain('shop-team-02');
  });

  it('is refused for a repository at ~/rein, with the command that chooses another, and nothing is made', () => {
    const f = fixture('rein');
    const g = { ...f, repo: gitRepo(join(f.base, 'home', 'rein')) };
    // ~/rein is where a run goes when its project takes no rein files: inside this repository, then.
    runProject(['store', 'external'], { activeRuns: () => [] }, g.repo, g.env, () => {});
    expect(() => start(g)).toThrow(/is inside this repository\. .*rein project store --worktrees/);
    nothingMade(g);
    expect(existsSync(join(g.repo, 'rein'))).toBe(false);

    choose(g, g.chosen);
    start(g);
    expect(worktreeOf(g)).toBe(join(g.chosen, theRun(g).run, 'developer-01'));
  });

  it('works when the home folder is a git repository, and says what that means', () => {
    const f = fixture();
    gitRepo(join(f.base, 'home'));
    choose(f, '~/rein', { allProjects: true });
    start(f);
    expect(worktreeOf(f)).toBe(join(defaultPlace(f), 'shop-team-01', 'developer-01'));
    expect(f.warnings.some((line) => line.includes('Your home folder is a git repository'))).toBe(true);
  });

  it.each(['the session', 'the worktree'])('has no run folder left when a start fails at %s', (which) => {
    const f = fixture();
    if (which === 'the session') {
      f.ports.host.start = () => {
        throw new Error('tmux went away');
      };
    } else {
      const git = f.ports.git;
      f.ports.git = (cwd, args, input) => (args[0] === 'worktree' && args[1] === 'add' ? { ok: false, out: '', err: 'disk full' } : git(cwd, args, input));
    }
    expect(() => start(f)).toThrow(which === 'the session' ? 'tmux went away' : 'disk full');
    expect(readdirSync(join(f.repo, '.rein', 'worktrees'))).toEqual(['.gitignore']);
    nothingMade(f);
  });
});

describe.skipIf(WINDOWS)('a folder rein does not use', () => {
  const refused = (f: Fixture, value: string, message: string | RegExp, extra: Partial<WorktreesRequest> = {}): void => {
    expect(() => choose(f, value, extra)).toThrow(message);
    expect(worktreesLineOf(f)).toContain('(the default)');
    expect(existsSync(userConfigFile(f.env))).toBe(false);
  };

  it('is one in this repository or in a linked worktree of it', () => {
    const f = fixture();
    sh(f.repo, 'worktree', 'add', '-q', join(f.base, 'linked'), '-b', 'other');
    refused(f, join(f.repo, 'trees'), 'is inside this repository');
    refused(f, join(f.base, 'linked', 'trees'), 'is inside this repository');
  });

  it('is one in another repository, unless that is the home folder', () => {
    const f = fixture();
    refused(f, join(gitRepo(join(f.base, 'theirs')), 'trees'), 'inside another git repository');
    gitRepo(join(f.base, 'home'));
    const lines = choose(f, join(f.base, 'home', 'trees'));
    expect(lines.join('\n')).toContain('Your home folder is a git repository');
  });

  it('is one where rein or Claude Code keep their files', () => {
    const f = fixture('rein');
    const kept = 'where rein or Claude Code keep their own files';
    refused(f, reinStateDir(f.env), kept);
    refused(f, stateDir(f.env), kept);
    // `<folder>/<project>/worktrees` with ~/.config and a project called rein is rein's own folder.
    refused(f, join(f.base, 'config'), kept, { allProjects: true });
    refused(f, join(f.base, 'home', '.claude', 'trees'), kept);
    refused({ ...f, env: { ...f.env, CLAUDE_CONFIG_DIR: join(f.base, 'account') } }, join(f.base, 'account'), kept);
  });

  it('is one another user can change', () => {
    const f = fixture();
    const open = join(f.base, 'open');
    mkdirSync(open);
    chmodSync(open, 0o777);
    refused(f, join(open, 'trees'), 'Run chmod go-w');
    chmodSync(open, 0o1777);
    expect(choose(f, join(open, 'trees'))[0]).toContain('trees');
    choose(f, 'default');

    f.ports.machine = { uid: process.getuid!() + 1 };
    refused(f, join(f.base, 'trees'), 'belongs to another user');
  });

  it("accepts a folder its group can write only when the group is the user's own", () => {
    const f = fixture();
    const shared = join(f.base, 'shared');
    mkdirSync(shared);
    chmodSync(shared, 0o775);
    const { gid } = statSync(shared);
    f.ports.machine = { gid: gid + 1 };
    expect(() => choose(f, join(shared, 'trees'))).toThrow('Run chmod go-w');
    // The private group of the user: the primary one, with the user's number.
    f.ports.machine = { uid: statSync(shared).uid, gid: statSync(shared).uid };
    if (gid === statSync(shared).uid) expect(choose(f, join(shared, 'trees'))[0]).toContain('trees');
  });

  it('is one a permission rule would not match, or one too long for a member', () => {
    const f = fixture();
    refused(f, join(f.base, 'a(1)'), 'does not match as written');
    refused(f, join(f.base, 'a\u0007'), 'does not match as written');
    refused(f, join(f.base, 'x'.repeat(100), 'y'.repeat(100)), 'longer than 200 characters');
  });

  it('is a file', () => {
    const f = fixture();
    write(join(f.base, 'file'), 'x');
    refused(f, join(f.base, 'file', 'trees'), 'is not a folder');
  });

  it('is warned of, not refused, on a Windows drive', () => {
    const f = fixture();
    f.ports.machine = windowsDrive(join(f.base, 'drive'));
    expect(choose(f, join(f.base, 'drive', 'trees')).join('\n')).toContain('is on a Windows drive');
    start(f);
    expect(f.warnings.filter((line) => line.includes('is on a Windows drive'))).toHaveLength(1);
  });

  it('stops a start that would make it, leaving no run, branch or folder', () => {
    const f = fixture();
    choose(f, f.chosen);
    mkdirSync(f.chosen);
    chmodSync(f.chosen, 0o777);
    expect(() => start(f)).toThrow('Run chmod go-w');
    nothingMade(f);
    expect(existsSync(join(f.chosen, 'shop-team-01'))).toBe(false);
  });

  it.skipIf(ROOT)('stops a start when rein cannot write there', () => {
    const f = fixture();
    choose(f, join(f.chosen, 'trees'));
    mkdirSync(f.chosen, { mode: 0o500 });
    try {
      expect(() => start(f)).toThrow('cannot write to');
      nothingMade(f);
    } finally {
      chmodSync(f.chosen, 0o700);
    }
  });

  it('stops a start while nothing is mounted where the chosen folder was', () => {
    const f = fixture();
    const disk = join(f.base, 'disk');
    mkdirSync(disk);
    writeFileSync(join(f.base, 'config.json'), '');
    mkdirSync(reinConfigDir(f.env), { recursive: true });
    writeFileSync(userConfigFile(f.env), JSON.stringify({ worktrees: { dir: join(disk, 'trees'), mount: disk } }));
    expect(() => start(f)).toThrow(`nothing is mounted at ${disk}`);
    nothingMade(f);
    expect(existsSync(join(disk, 'trees'))).toBe(false);
  });

  it('keeps a new member out once others can change the run folder', () => {
    const f = fixture();
    choose(f, f.chosen);
    start(f);
    chmodSync(f.chosen, 0o777);
    expect(() => addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports)).toThrow('Run chmod go-w');
    expect(branches(f).split('\n')).toHaveLength(1);
  });
});

describe.skipIf(WINDOWS)('settings rein cannot read', () => {
  it('stop a start, naming the file', () => {
    const f = fixture();
    choose(f, f.chosen);
    const record = join(reinConfigDir(f.env), 'projects', lookupProject(f.repo, f.env).key, 'project.json');
    for (const [file, text] of [
      [record, '{'],
      [record, JSON.stringify({ path: f.repo, worktrees: { dir: 'relative' } })],
      [userConfigFile(f.env), '['],
      [userConfigFile(f.env), JSON.stringify({ worktrees: 'repo' })],
    ] as const) {
      const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
      write(file, text);
      expect(() => start(f), text).toThrow(file);
      nothingMade(f);
      write(file, before ?? '{}');
    }
  });
});

describe.skipIf(WINDOWS)('the place "repo"', () => {
  it('is .rein/worktrees, which git never sees', () => {
    const f = fixture();
    expect(choose(f, 'repo').join('\n')).toContain('git clean -ffdx');
    start(f);
    expect(worktreeOf(f)).toBe(join(f.repo, '.rein', 'worktrees', 'shop-team-01', 'developer-01'));
    expect(existsSync(join(worktreeOf(f), 'a.txt'))).toBe(true);
    expect(sh(f.repo, 'status', '--porcelain').trim()).toBe('');
    addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    // Switching where the project's files are kept leaves the worktrees where they are.
    runProject(['store', 'external'], { activeRuns: () => [] }, f.repo, f.env, () => {});
    expect(existsSync(join(worktreeOf(f), 'a.txt'))).toBe(true);
  });

  it('is refused when a part of its path appears, open to others, while rein is about to make it', () => {
    const f = fixture();
    choose(f, f.chosen);
    const git = f.ports.git;
    f.ports.git = (cwd, args, input) => {
      // After the check of who can write on the path, and before the folders are made: once the run is claimed.
      if (args.includes('--git-common-dir') && f.ports.runs.list().length > 0 && !existsSync(f.chosen)) {
        mkdirSync(f.chosen);
        chmodSync(f.chosen, 0o777);
      }
      return git(cwd, args, input);
    };
    expect(() => start(f)).toThrow(`Run chmod go-w`);
    expect(existsSync(join(f.chosen, 'shop-team-01'))).toBe(false);
    nothingMade(f);
  });

  it('is refused as a link, or with a .gitignore that lets files through', () => {
    const f = fixture();
    mkdirSync(join(f.repo, '.rein'));
    mkdirSync(join(f.base, 'elsewhere'));
    symlinkSync(join(f.base, 'elsewhere'), join(f.repo, '.rein', 'worktrees'), 'junction');
    expect(() => choose(f, 'repo')).toThrow('is a symbolic link');

    const g = fixture();
    choose(g, 'repo');
    write(join(g.repo, '.rein', 'worktrees', '.gitignore'), '!*\n');
    expect(() => start(g)).toThrow('lets git see files');
    nothingMade(g);
  });
});

// A worktree has only what git tracks: the start of a team says when that leaves the `.env` behind.
describe.skipIf(WINDOWS)('a .env that members will miss', () => {
  const list = (f: Fixture): string => join(f.repo, '.worktreeinclude');
  const told = (f: Fixture): string[] => linesOf(f.ports.info).filter((line) => line.includes('.env'));
  function withEnv(ignored = '.env\n'): Fixture {
    const f = fixture();
    write(join(f.repo, '.gitignore'), ignored);
    write(join(f.repo, 'sub', 'a.txt'), 'a');
    sh(f.repo, 'add', '.gitignore', 'sub/a.txt');
    sh(f.repo, 'commit', '-q', '-m', 'ignore');
    return f;
  }

  it('is said once at the start, naming the file to write and no value', () => {
    const f = withEnv();
    write(join(f.repo, '.env'), 'TOKEN=fake-value\n');
    start(f);
    expect(told(f)).toEqual([`  The members' folders will not have your .env, which git ignores. To have rein copy it to new ones, where their folder can keep it private, write the line .env in ${list(f)}.`]);
    expect([...f.ports.info, ...f.warnings].join('\n')).not.toContain('fake-value');
    expect(existsSync(list(f))).toBe(false);
    expect(existsSync(join(worktreeOf(f), '.env'))).toBe(false);
  });

  it.each([
    ['there is none', (_f: Fixture) => {}],
    ['git tracks it', (f: Fixture) => {
      write(join(f.repo, '.env'), 'A=1\n');
      sh(f.repo, 'add', '-f', '.env');
      sh(f.repo, 'commit', '-q', '-m', 'env');
    }],
    ['.worktreeinclude is there', (f: Fixture) => {
      write(join(f.repo, '.env'), 'A=1\n');
      write(list(f), 'other\n');
    }],
    ['.worktreeinclude is a link that leads nowhere', (f: Fixture) => {
      write(join(f.repo, '.env'), 'A=1\n');
      symlinkSync(join(f.base, 'nowhere'), list(f));
    }],
    ['it is a folder, as of a Python environment', (f: Fixture) => write(join(f.repo, '.env', 'pyvenv.cfg'), 'x')],
  ])('is not said when %s', (_when, arrange) => {
    const f = withEnv();
    arrange(f);
    start(f);
    expect(told(f)).toEqual([]);
  });

  it('is not said of a .env that git does not ignore, nor of a team without worktrees', () => {
    const open = withEnv('other\n');
    write(join(open.repo, '.env'), 'A=1\n');
    start(open);
    expect(told(open)).toEqual([]);
    const shared = withEnv();
    write(join(shared.repo, '.env'), 'A=1\n');
    start(shared, false);
    expect(told(shared)).toEqual([]);
  });

  it('is said of one in the subfolder the team runs in, with the file at the root, in the team\'s language', () => {
    const f = withEnv();
    write(join(f.repo, 'sub', '.env'), 'A=1\n');
    startTeam({ ...teamFromPersonas(['developer']), lang: 'pt-BR' }, 'team', catalog, { cwd: join(f.repo, 'sub') }, f.ports);
    expect(told(f)).toEqual([expect.stringMatching(/^ {2}As pastas dos membros não terão o seu \.env/)]);
    expect(told(f)[0]).toContain(list(f));
  });

  it('is said to a dynamic team that starts with the lead alone', () => {
    const f = withEnv();
    write(join(f.repo, '.env'), 'A=1\n');
    startTeam({ ...teamFromPersonas([]), dynamic: {} }, 'team', catalog, { cwd: f.repo }, f.ports);
    expect(told(f)).toHaveLength(1);
  });
});

describe.skipIf(WINDOWS)('ignored files', () => {
  const withSecret = (f: Fixture): Fixture => {
    write(join(f.repo, '.gitignore'), '.env\n');
    write(join(f.repo, '.worktreeinclude'), '.env\n');
    sh(f.repo, 'add', '.');
    sh(f.repo, 'commit', '-q', '-m', 'ignore');
    write(join(f.repo, '.env'), 'TOKEN=fake\n');
    return f;
  };
  const copied = (f: Fixture): boolean => existsSync(join(worktreeOf(f), '.env'));
  const skipped = 'developer-01: not copied: .env. The folder ';
  const onDrive = 'is on a Windows drive, where Windows programs can read them';
  const noModes = 'keeps no permissions, so others could read them';
  /** What rein says of `.env`: whether it was copied, the run's folder and why that folder protects nothing. */
  const said = (f: Fixture, what: 'copied' | 'not copied', why: string): string =>
    `rein: developer-01: ${what}: .env. The folder ${theRun(f).options.worktrees!.dir} ${why}.${what === 'copied' ? '' : ' To have them copied for teams started from now on: rein project store --worktrees <folder>|repo --copy-ignored.'}`;

  it('are copied into a folder that keeps mode 700', () => {
    const f = withSecret(fixture());
    start(f);
    expect(copied(f)).toBe(true);
    expect(f.warnings).toEqual([]);
  });

  it.each([
    ['a folder that does not keep modes', noModes, (): Partial<Machine> => ({ keepsMode: () => false })],
    ['a Windows drive, also one that keeps modes', onDrive, (f: Fixture): Partial<Machine> => windowsDrive(f.chosen)],
    ['a Windows drive with the repository on it', onDrive, (f: Fixture): Partial<Machine> => windowsDrive(f.base)],
    ['a folder without modes, with the repository on a Windows drive', noModes, (f: Fixture): Partial<Machine> => ({ ...windowsDrive(f.repo), keepsMode: () => false })],
  ])('are left out of %s, each named with the folder and why', (_, why, machine) => {
    const f = withSecret(fixture());
    choose(f, f.chosen);
    f.ports.machine = machine(f);
    start(f);
    expect(copied(f)).toBe(false);
    expect(f.warnings).toContain(said(f, 'not copied', why));
  });

  // The rest of the way to the folder has to be root's: a temporary folder of the user's own, as macOS's, belongs to that other owner too.
  it.skipIf(!WINDOWS && statSync(tmpdir()).uid === process.getuid!())('start on a Windows drive whose files show as another owner, who cannot be asked there', () => {
    const f = fixture();
    choose(f, f.chosen);
    f.ports.machine = { ...windowsDrive(f.base), uid: process.getuid!() + 1 };
    start(f);
    expect(existsSync(join(worktreeOf(f), 'a.txt'))).toBe(true);
  });

  it('are copied to the default place, in the Linux home, when the repository is on a Windows drive', () => {
    const f = withSecret(fixture());
    f.ports.machine = windowsDrive(f.repo);
    start(f);
    expect(copied(f)).toBe(true);
    expect(f.warnings.filter((line) => line.includes('.env'))).toEqual([]);
  });

  it('are copied with --copy-ignored, and named each time, also when the worktree is made again', () => {
    const f = withSecret(fixture());
    f.ports.machine = windowsDrive(f.chosen);
    choose(f, f.chosen, { copyIgnored: true });
    start(f);
    expect(copied(f)).toBe(true);
    expect(theRun(f).options.worktrees!.copyIgnored).toBe(true);
    const line = said(f, 'copied', onDrive);
    expect(f.warnings).toContain(line);

    stopRun(theRun(f), f.ports);
    expect(existsSync(worktreeOf(f))).toBe(false);
    f.warnings.length = 0;
    resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
    expect(copied(f)).toBe(true);
    expect(f.warnings).toContain(line);
  });

  it('are copied with --copy-ignored and repo, and left out without it', () => {
    const f = withSecret(fixture());
    f.ports.machine = windowsDrive(f.base);
    choose(f, 'repo');
    start(f);
    expect(copied(f)).toBe(false);
    expect(f.warnings).toContain(said(f, 'not copied', onDrive));

    stopRun(theRun(f), f.ports);
    f.ports.runs.remove(theRun(f).run);
    choose(f, 'repo', { copyIgnored: true });
    start(f);
    expect(theRun(f).options.worktrees!.copyIgnored).toBe(true);
    expect(copied(f)).toBe(true);
    // Choosing again without the flag takes the permission back.
    choose(f, 'repo');
    const record = join(reinConfigDir(f.env), 'projects', lookupProject(f.repo, f.env).key, 'project.json');
    expect(readFileSync(record, 'utf8')).not.toContain('worktreesCopyIgnored');
  });
});

describe.skipIf(WINDOWS)('the folder of the worktrees', () => {
  it('is said at the start, and always by status', () => {
    const f = fixture();
    choose(f, f.chosen);
    start(f);
    const folder = join(f.chosen, 'shop-team-01');
    expect(f.ports.info.join('\n')).toContain(`under ${folder}, made from main.`);
    f.ports.info.length = 0;
    printStatus(theRun(f), f.ports);
    expect(linesOf(f.ports.info)).toContain(`  worktrees folder: ${folder}`);

    f.ports.runs.update(theRun(f).run, (run) => {
      run.options.worktrees!.dir = join(f.base, 'other');
    });
    f.ports.info.length = 0;
    printStatus(theRun(f), f.ports);
    expect(f.ports.info.join('\n')).toContain('worktrees folder: the run record names');
  });
});

describe.skipIf(WINDOWS)('refresh', () => {
  it('does not stop a member whose worktree it could not make again', () => {
    const f = fixture();
    choose(f, f.chosen);
    start(f);
    const member = developer(f);
    f.ports.claude.save(member.worktree!.cwd, member.session, 'conversation', NOW);
    f.ports.claude.live.set(member.session, 'idle');
    sh(f.repo, 'worktree', 'remove', '--force', '--force', worktreeOf(f));
    chmodSync(f.chosen, 0o777);
    const stopped: string[] = [];
    f.ports.host.stop = (id) => {
      stopped.push(id);
      return true;
    };
    expect(() => refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports)).toThrow('Run chmod go-w');
    expect(stopped).toEqual([]);
  });
});

describe.skipIf(WINDOWS)('--discard', () => {
  const RUN = 'shop-team-01';

  /** A stopped team in the chosen folder; its questions are kept in `asked` and answered by `answer`. */
  function team(answer?: boolean): Fixture & { asked: string[]; member: string } {
    const f = fixture();
    choose(f, f.chosen);
    start(f);
    const member = join(f.chosen, RUN, 'developer-01');
    // A file that is not committed: stopping keeps the worktree.
    write(join(member, 'wip.txt'), 'wip');
    stopRun(theRun(f), f.ports);
    const asked: string[] = [];
    if (answer !== undefined) f.ports.ask = (question) => (asked.push(question), answer);
    f.warnings.length = 0;
    return { ...f, asked, member };
  }

  /** The user's own worktree, on branch `mine`, where the member's was, locked with rein's text. */
  function takenOver(f: ReturnType<typeof team>): void {
    sh(f.repo, 'worktree', 'remove', '--force', '--force', f.member);
    sh(f.repo, 'worktree', 'add', '-q', f.member, '-b', 'mine');
    sh(f.repo, 'worktree', 'lock', '--reason', `rein team ${RUN}`, f.member);
    write(join(f.member, 'wip.txt'), 'wip');
  }

  const remove = (f: Fixture) => removeCommand(theRun(f), 'developer-01', true, f.ports);
  const prunes = (f: Fixture) => prune({ runs: [RUN], all: false, yes: true, dryRun: false, discard: true }, { cwd: f.repo, interactive: false, ports: f.ports });
  const kept = (f: Fixture & { member: string }): void => {
    expect(existsSync(join(f.member, 'wip.txt'))).toBe(true);
    expect(f.warnings.join('\n')).toContain('--discard deletes it only after a yes in a terminal');
  };

  it("does not ask about the member's worktree in rein's own folder", () => {
    const f = team(false);
    remove(f);
    expect(f.asked).toEqual([]);
    expect(existsSync(f.member)).toBe(false);
  });

  it('keeps without a terminal what it would ask about, also with --yes', async () => {
    const f = team();
    takenOver(f);
    expect(await prunes(f)).toEqual([]);
    kept(f);
    expect(f.ports.runs.list()).toHaveLength(1);
    remove(f);
    kept(f);
    expect(developer(f).removedAt).toBeDefined();
  });

  it.each([
    ['rein team remove', async (f: Fixture) => remove(f)],
    ['rein team prune', async (f: Fixture) => void (await prunes(f))],
  ])("asks before %s deletes another branch's worktree at the member's path", async (_, run) => {
    const no = team(false);
    takenOver(no);
    await run(no);
    expect(no.asked).toEqual([expect.stringContaining(`${no.member} (on mine)`)]);
    expect(no.asked[0]).toContain('Uncommitted files in them are lost');
    kept(no);

    const yes = team(true);
    takenOver(yes);
    await run(yes);
    expect(existsSync(yes.member)).toBe(false);
    expect(sh(yes.repo, 'branch', '--list', 'mine').trim()).toContain('mine');
  });

  it("asks about a folder only the record names, though it is on the member's branch", () => {
    const f = team(false);
    const moved = join(f.base, 'theirs', RUN, 'developer-01');
    mkdirSync(dirname(moved), { recursive: true });
    sh(f.repo, 'worktree', 'move', '--force', '--force', f.member, moved);
    f.ports.runs.update(RUN, (run) => {
      run.options.worktrees!.dir = dirname(moved);
      run.members[0]!.worktree = { ...run.members[0]!.worktree!, root: moved, cwd: moved };
    });
    remove(f);
    expect(f.asked).toEqual([expect.stringContaining(`${moved} (on rein/${RUN}/developer-01)`)]);
    expect(existsSync(join(moved, 'wip.txt'))).toBe(true);
  });

  it('asks once the user has chosen another folder since the team started', () => {
    const f = team(false);
    choose(f, join(f.base, 'later'));
    remove(f);
    expect(f.asked).toHaveLength(1);
    kept(f);
  });

  it('asks nothing from inside a Claude Code session, and keeps it', () => {
    const f = team(true);
    takenOver(f);
    f.env.CLAUDECODE = '1';
    remove(f);
    expect(f.asked).toEqual([]);
    kept(f);
  });
});

// ADR 0005, section 10: the project's .rein/worktrees and ~/rein/<project>/worktrees are both rein's own places.
describe.skipIf(WINDOWS)("rein's two places", () => {
  const RUN = 'shop-team-01';
  const insideOf = (f: Fixture): string => join(f.repo, '.rein', 'worktrees', RUN);

  it.each([
    ['repo', 'default'],
    ['default', 'repo'],
  ])('discards without asking a team made with %s after the choice became %s', (made, now) => {
    const f = fixture();
    choose(f, made);
    start(f);
    const member = worktreeOf(f);
    write(join(member, 'wip.txt'), 'wip');
    stopRun(theRun(f), f.ports);
    choose(f, now);
    const asked: string[] = [];
    f.ports.ask = (question) => (asked.push(question), false);
    removeCommand(theRun(f), 'developer-01', true, f.ports);
    expect(asked).toEqual([]);
    expect(existsSync(member)).toBe(false);
  });

  it('asks about a worktree that a link at .rein/worktrees leads to', () => {
    const f = fixture();
    choose(f, f.chosen);
    start(f);
    const member = worktreeOf(f);
    write(join(member, 'wip.txt'), 'wip');
    stopRun(theRun(f), f.ports);
    choose(f, 'default');
    mkdirSync(join(f.repo, '.rein'), { recursive: true });
    symlinkSync(f.chosen, join(f.repo, '.rein', 'worktrees'), 'junction');
    const asked: string[] = [];
    f.ports.ask = (question) => (asked.push(question), false);
    removeCommand(theRun(f), 'developer-01', true, f.ports);
    expect(asked).toHaveLength(1);
    expect(existsSync(join(member, 'wip.txt'))).toBe(true);
  });

  it('counts a folder left inside the project as leftovers, whatever the choice is', () => {
    const f = fixture();
    expect(hasLeftovers(RUN, f.repo, f.ports)).toBe(false);
    mkdirSync(insideOf(f), { recursive: true });
    expect(hasLeftovers(RUN, f.repo, f.ports)).toBe(true);
  });

  it.each(['repo', 'default'])("keeps a member's git from reaching past its run folder (%s), with the user's own limit kept", (made) => {
    const f = fixture();
    choose(f, made);
    start(f);
    f.env.GIT_CEILING_DIRECTORIES = f.base;
    runMemberSession(RUN, 'developer-01', catalog, undefined, f.ports);
    const limit = f.ports.execs.at(-1)!.hooks!.env!.GIT_CEILING_DIRECTORIES!;
    const member = worktreeOf(f);
    expect(limit.split(':')).toEqual([dirname(member), f.base]);
    const env = { ...GIT_ENV, GIT_CEILING_DIRECTORIES: limit };
    expect(realGit(env)(member, ['rev-parse', '--show-toplevel']).out.trim()).toBe(member);
    rmSync(join(member, '.git'));
    expect(realGit(env)(member, ['rev-parse', '--show-toplevel']).ok).toBe(false);
  });

  it('sets no limit for a member in the main checkout', () => {
    const f = fixture();
    start(f, false);
    runMemberSession(RUN, 'developer-01', catalog, undefined, f.ports);
    expect(f.ports.execs.at(-1)!.hooks!.env).not.toHaveProperty('GIT_CEILING_DIRECTORIES');
  });

  it('writes the .gitignore again on a sweep, after git clean -fdx deleted it', () => {
    const f = fixture();
    choose(f, 'repo');
    start(f);
    const ignore = join(f.repo, '.rein', 'worktrees', '.gitignore');
    rmSync(ignore);
    sweepRun(RUN, f.ports, { dryRun: true });
    expect(existsSync(ignore)).toBe(false);
    sweepRun(RUN, f.ports);
    expect(readFileSync(ignore, 'utf8')).toContain('\n*\n');
    expect(sh(f.repo, 'status', '--porcelain').trim()).toBe('');
  });
});

// ADR 0005, section 10: with no choice made the worktrees go inside the project, else in ~/rein, and rein says why.
describe.skipIf(WINDOWS)('the default place', () => {
  const RUN = 'shop-team-01';
  const inside = (f: Fixture): string => join(f.repo, '.rein', 'worktrees', RUN, 'developer-01');
  const outside = (f: Fixture): string => join(defaultPlace(f), RUN, 'developer-01');
  const wentOutside = (f: Fixture): string[] => f.warnings.filter((line) => line.startsWith(`rein: worktrees go to ${defaultPlace(f)}`));

  it("is .rein/worktrees with nothing set up, out of git's sight", () => {
    const f = fixture();
    start(f);
    expect(worktreeOf(f)).toBe(inside(f));
    expect(sh(f.repo, 'status', '--porcelain').trim()).toBe('');
    expect(f.warnings).toEqual([]);
    expect(worktreesLineOf(f)).toContain(join(f.repo, '.rein', 'worktrees'));
  });

  const link = (f: Fixture): void => {
    mkdirSync(join(f.repo, '.rein'));
    mkdirSync(join(f.base, 'elsewhere'));
    symlinkSync(join(f.base, 'elsewhere'), join(f.repo, '.rein', 'worktrees'), 'junction');
  };

  it.each([
    ['the project keeps no rein files', '', (f: Fixture) => void runProject(['store', 'external'], { activeRuns: () => [] }, f.repo, f.env, () => {})],
    ['a link is in the way', 'is a symbolic link', link],
    ['a .gitignore lets files through', 'lets git see files', (f: Fixture) => write(join(f.repo, '.rein', 'worktrees', '.gitignore'), '!*\n')],
    [
      'others can write there',
      'chmod go-w',
      (f: Fixture) => {
        mkdirSync(join(f.repo, '.rein'));
        chmodSync(join(f.repo, '.rein'), 0o777);
      },
    ],
    ['the project is on a Windows drive', 'Windows drive', (f: Fixture) => void (f.ports.machine = windowsDrive(f.repo))],
  ])('is ~/rein, with one line saying why, when %s', (_, why, setUp) => {
    const f = fixture();
    setUp(f);
    start(f);
    expect(worktreeOf(f)).toBe(outside(f));
    expect(wentOutside(f)).toHaveLength(1);
    expect(wentOutside(f)[0]).toContain(why);
  });

  /** A project below a folder with the list separator in its name: git's limit on where it looks cannot name such a path. */
  const separated = (): Fixture => {
    const f = fixture();
    return { ...f, repo: gitRepo(join(f.base, 'a:b', 'shop')) };
  };

  it("is ~/rein when the folder's path has the separator of git's list", () => {
    const f = separated();
    start(f);
    expect(worktreeOf(f)).toBe(outside(f));
    expect(wentOutside(f)).toHaveLength(1);
  });

  it('is not left for ~/rein by a choice of repo, which is refused instead', () => {
    const f = separated();
    expect(() => choose(f, 'repo')).toThrow(':');
    nothingMade(f);
  });

  it('refuses the start when ~/rein cannot be used either', () => {
    const f = fixture();
    link(f);
    mkdirSync(join(f.base, 'home', 'rein'));
    chmodSync(join(f.base, 'home', 'rein'), 0o777);
    expect(() => start(f)).toThrow('chmod go-w');
    nothingMade(f);
  });

  it('gives way to a folder chosen for all projects, and repo puts one project inside again', () => {
    const f = fixture();
    choose(f, join(f.base, 'all'), { allProjects: true });
    choose(f, 'repo');
    start(f);
    expect(worktreeOf(f)).toBe(inside(f));
  });

  it('says that repo for all projects is the default already', () => {
    const f = fixture();
    expect(() => choose(f, 'repo', { allProjects: true })).toThrow('default --all-projects');
  });

  it('leaves a team that started in ~/rein there', () => {
    const f = fixture();
    const old = join(f.base, 'home', 'rein');
    mkdirSync(old);
    choose(f, old, { allProjects: true });
    start(f);
    choose(f, 'default', { allProjects: true });
    addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports);
    expect(theRun(f).members.at(-1)!.worktree!.root).toBe(join(defaultPlace(f), RUN, 'developer-02'));
    expect(sweepRun(RUN, f.ports).map((entry) => entry.outcome)).toEqual(['unchanged', 'unchanged']);
    stopRun(theRun(f), f.ports);
    expect(readdirSync(join(defaultPlace(f), RUN))).toEqual([]);
  });
});
