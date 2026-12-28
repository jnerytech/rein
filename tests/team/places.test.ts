import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefusedError } from '../../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { stubHome } from '../fakes/machine.js';
import { removeCommand, removeMember, stopRun } from '../../src/team/commands.js';
import { printStatus } from '../../src/team/status-view.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { prune, pruneRuns } from '../../src/team/prune.js';
import { setTeam } from '../../src/team/set.js';
import { sweepRun } from '../../src/team/sweep.js';
import { realGit } from '../../src/git-port.js';
import { saveAllProjectsChoice } from '../../src/worktrees-choice.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';

// ADR 0005, section 9.4: a worktree whose disk is not mounted is not a deleted one. Real git; the disk
// is the folder of the team's worktrees, whose device number the ports answer and whose content a
// rename takes away.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-22T12:00:00Z');
/** Whether a folder without permissions really refuses this process. */
const PERMISSIONS = process.platform !== 'win32' && process.getuid?.() !== 0;

interface Fixture {
  repo: string;
  env: NodeJS.ProcessEnv;
  ports: FakePorts;
  /** The disk's mount point: the folder that holds the runs' worktrees folders, `~/rein/repo/worktrees`. */
  disk: string;
  unmount(): void;
  mount(): void;
}

function fixture(): Fixture {
  const base = realpathSync(tmpDir('rein-places-'));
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
  const away = `${disk}.away`;
  let mounted = true;
  ports.deviceOf = (path) => statSync(path).dev + (mounted && (path === disk || path.startsWith(disk + sep)) ? 1 : 0);
  return {
    repo,
    env,
    ports,
    disk,
    unmount() {
      renameSync(disk, away);
      mkdirSync(disk);
      mounted = false;
    },
    mount() {
      rmdirSync(disk);
      renameSync(away, disk);
      mounted = true;
    },
  };
}

const theRun = (f: Fixture) => f.ports.runs.list()[0]!;
const developer = (f: Fixture) => theRun(f).members.find((m) => m.name === 'developer-01')!;
const branches = (f: Fixture) => sh(f.repo, 'branch', '--list', 'rein/*', '--format=%(refname:short)').split('\n').filter(Boolean);
/** Whether git still lists the worktree. Git writes forward slashes on Windows too. */
const listed = (f: Fixture, path: string) =>
  sh(f.repo, 'worktree', 'list', '--porcelain').split('\n').some((line) => line.startsWith('worktree ') && resolve(line.slice('worktree '.length)) === path);

/** A team with one developer, who has an uncommitted file in its worktree; no commit, so its branch reads as merged. */
function started(): Fixture & { wt: string; branch: string } {
  const f = fixture();
  startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports);
  const { root, branch } = developer(f).worktree!;
  write(join(root, 'wip.txt'), 'wip');
  f.ports.host.starts.length = 0;
  return Object.assign(f, { wt: root, branch });
}

/** `started()` with the member down, as after a restart of the machine. */
function down(): ReturnType<typeof started> {
  const f = started();
  f.ports.host.sessions.clear();
  return f;
}

/** `started()` with the member up and idle, its conversation saved. */
function running(): ReturnType<typeof started> {
  const f = started();
  const dev = developer(f);
  f.ports.claude.live.set(dev.session, 'idle');
  f.ports.claude.save(dev.worktree!.cwd, dev.session, 'conversation', NOW);
  const stop = f.ports.host.stop.bind(f.ports.host);
  f.ports.host.stop = (id) => {
    f.ports.claude.live.delete(dev.session);
    return stop(id);
  };
  return f;
}

/** The worktree and its branch are as they were, and the file comes back with the disk. */
function expectKept(f: ReturnType<typeof started>): void {
  expect(listed(f, f.wt)).toBe(true);
  expect(branches(f)).toEqual([f.branch]);
  f.mount();
  expect(readFileSync(join(f.wt, 'wip.txt'), 'utf8')).toBe('wip');
  expect(sh(f.wt, 'status', '--porcelain')).toBe('?? wip.txt');
}

const thrown = (run: () => unknown): Error => {
  try {
    run();
  } catch (err) {
    return err as Error;
  }
  throw new Error('nothing was thrown');
};

/** A refusal that names the member's folder and the mount point. */
function expectRefused(f: ReturnType<typeof started>, run: () => unknown, folder = f.wt): void {
  const err = thrown(run);
  expect(err).toBeInstanceOf(RefusedError);
  expect(err.message).toContain(folder);
  expect(err.message).toContain(`nothing is mounted at ${f.disk}`);
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('the mount point of a run', () => {
  it('is recorded at the start: the topmost folder on the disk of the worktrees', () => {
    const f = started();
    expect(theRun(f).options.worktrees).toEqual({ base: 'main', dir: dirname(f.wt), mount: f.disk });
  });

  it('is recorded when a team gets worktrees with set', () => {
    const f = fixture();
    startTeam({ ...teamFromPersonas(['developer']), worktrees: false }, 'team', catalog, { cwd: f.repo }, f.ports);
    setTeam(theRun(f), { worktrees: true }, catalog, f.ports);
    expect(theRun(f).options.worktrees).toEqual({ base: 'main', dir: join(f.disk, theRun(f).run), mount: f.disk });
  });

  it('a start refuses a folder rein cannot look at, before the run is claimed', () => {
    const f = fixture();
    // A chosen folder is asked for its disk first: this one is about the default place.
    saveAllProjectsChoice(f.env, undefined);
    f.ports.deviceOf = () => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' });
    };
    const err = thrown(() => startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports));
    expect(err).toBeInstanceOf(RefusedError);
    expect(err.message).toContain('rein cannot look at it (EACCES)');
    expect(f.ports.runs.list()).toEqual([]);
    expect(branches(f)).toEqual([]);
  });

  it.skipIf(!PERMISSIONS)('a start refuses a folder rein cannot write to, before the run is claimed', () => {
    const f = fixture();
    chmodSync(f.disk, 0o500);
    try {
      const err = thrown(() => startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports));
      expect(err).toBeInstanceOf(RefusedError);
      expect(err.message).toContain('rein cannot write to');
      expect(f.ports.runs.list()).toEqual([]);
      expect(f.ports.host.starts).toEqual([]);
    } finally {
      chmodSync(f.disk, 0o700);
    }
  });
});

describe('sweep, stop, remove and prune with the disk not mounted', () => {
  it('stop keeps the worktree and its branch, and says why', () => {
    const f = started();
    f.unmount();
    stopRun(theRun(f), f.ports);
    expect(f.ports.warnings.join('\n')).toContain(`nothing is mounted at ${f.disk}`);
    expectKept(f);
  });

  it('a sweep says that the disk is not mounted, not that the worktree is gone', () => {
    const f = started();
    f.unmount();
    const [entry] = sweepRun(theRun(f).run, f.ports);
    expect(entry).toMatchObject({ outcome: 'kept', note: expect.stringContaining(`nothing is mounted at ${f.disk}`) });
    expect(entry!.note).not.toContain('gone;');
    expectKept(f);
  });

  it('remove keeps the worktree and its branch', () => {
    const f = started();
    f.unmount();
    removeMember(theRun(f), 'developer-01', () => undefined, {}, NOW, f.ports);
    sweepRun(theRun(f).run, f.ports, { members: ['developer-01'], leaving: true });
    expect(developer(f).worktree).toBeDefined();
    expectKept(f);
  });

  it('prune keeps the run', () => {
    const f = down();
    f.unmount();
    expect(pruneRuns([theRun(f)], f.ports)).toEqual([]);
    expect(f.ports.runs.list()).toHaveLength(1);
    expect(f.ports.warnings.join('\n')).toContain(`nothing is mounted at ${f.disk}`);
    expectKept(f);
  });

  it('--discard drops the entry and the branch, and says that the files stay on that disk', () => {
    const f = down();
    f.unmount();
    expect(pruneRuns([theRun(f)], f.ports, { discard: true })).toHaveLength(1);
    expect(f.ports.info.join('\n')).toContain('its files were not deleted: they stay on that disk');
    expect(listed(f, f.wt)).toBe(false);
    expect(branches(f)).toEqual([]);
    f.mount();
    expect(readFileSync(join(f.wt, 'wip.txt'), 'utf8')).toBe('wip');
  });

  it('a disk that goes while the sweep runs is seen again under the lock', () => {
    const f = started();
    rmSync(join(f.wt, 'wip.txt'));
    const update = f.ports.runs.update.bind(f.ports.runs);
    f.ports.runs.update = (id, change) => {
      if (existsSync(f.wt)) f.unmount();
      return update(id, change);
    };
    const [entry] = sweepRun(theRun(f).run, f.ports, { leaving: true });
    expect(entry).toMatchObject({ outcome: 'kept' });
    expect(listed(f, f.wt)).toBe(true);
    expect(branches(f)).toEqual([f.branch]);
  });

  it('status shows that the place is not available', () => {
    const f = started();
    f.unmount();
    printStatus(theRun(f), f.ports);
    expect(linesOf(f.ports.info)).toContain(`  worktrees: 0 (base main) · not available: developer-01 (nothing is mounted at ${f.disk})`);
  });
});

describe('the ways out, and what a disk that is away must not block', () => {
  it('remove --discard drops the worktree of a member that a plain remove already took out', () => {
    const f = down();
    f.unmount();
    removeCommand(theRun(f), 'developer-01', false, f.ports);
    expect(developer(f).worktree).toBeDefined();
    expect(f.ports.warnings.join('\n')).not.toContain('unmerged work');
    removeCommand(theRun(f), 'developer-01', true, f.ports);
    expect(developer(f).worktree).toBeUndefined();
    expect(listed(f, f.wt)).toBe(false);
    expect(branches(f)).toEqual([]);
    expect(() => removeCommand(theRun(f), 'developer-01', true, f.ports)).toThrow(/already removed/);
  });

  it('a stopped run that holds nothing is pruned while its disk is away', () => {
    const f = down();
    rmSync(join(f.wt, 'wip.txt'));
    stopRun(theRun(f), f.ports);
    expect(branches(f)).toEqual([]);
    f.unmount();
    expect(pruneRuns([theRun(f)], f.ports)).toHaveLength(1);
  });

  it('a run is not pruned when git cannot say what it has of the worktree', () => {
    const f = down();
    f.unmount();
    const git = f.ports.git;
    f.ports.git = (dir, args) => (args[0] === 'worktree' && args[1] === 'list' ? { ok: false, out: '', err: 'no repository' } : git(dir, args));
    expect(pruneRuns([theRun(f)], f.ports)).toEqual([]);
  });

  it('a folder left by a discarded worktree is not taken as one, once the disk is back', () => {
    const f = down();
    removeMember(theRun(f), 'developer-01', () => undefined, {}, NOW, f.ports);
    f.unmount();
    sweepRun(theRun(f).run, f.ports, { members: ['developer-01'], discard: true });
    f.mount();
    const err = thrown(() => addMember(theRun(f), 'developer-01', {}, catalog, NOW, f.ports));
    expect(err).toBeInstanceOf(RefusedError);
    expect(err.message).toContain(f.wt);
    expect(err.message).toContain('move the folder away');
    expect(f.ports.host.starts).toEqual([]);
    expect(developer(f).removedAt).toBeDefined();
    expect(readFileSync(join(f.wt, 'wip.txt'), 'utf8')).toBe('wip');
  });

  it('--discard does not say the files stay when the disk came back before it ran', () => {
    const f = down();
    f.unmount();
    const update = f.ports.runs.update.bind(f.ports.runs);
    f.ports.runs.update = (id, change) => {
      if (!existsSync(f.wt)) f.mount();
      return update(id, change);
    };
    const [entry] = sweepRun(theRun(f).run, f.ports, { leaving: true, discard: true });
    expect(entry).toMatchObject({ outcome: 'discarded' });
    expect(entry!.note ?? '').not.toContain('stay on that disk');
    expect(existsSync(f.wt)).toBe(false);
  });

  it('prune --dry-run says that the disk is not mounted', async () => {
    const f = down();
    f.unmount();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await prune({ runs: [theRun(f).run], all: false, yes: true, dryRun: true, discard: false }, { cwd: f.repo, interactive: false, ports: f.ports });
    expect([...f.ports.info, ...log.mock.calls.map((c) => String(c[0]))].join(' ').replace(/\s+/g, ' ')).toContain(`nothing is mounted at ${f.disk}`);
  });

  it('shows the mount point of the record without its control characters', () => {
    const f = down();
    f.ports.runs.update(theRun(f).run, (r) => {
      r.options.worktrees!.mount = `${f.disk}/\u001b[2J`;
    });
    f.unmount();
    printStatus(theRun(f), f.ports);
    stopRun(theRun(f), f.ports);
    const refusal = thrown(() => resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports));
    const said = [...f.ports.info, ...f.ports.warnings, refusal.message].join('\n');
    expect(said).toContain('?[2J');
    expect(said).not.toContain('\u001b[2J');
  });
});

describe('a mount in the record that is not a path', () => {
  const tamper = (f: ReturnType<typeof started>, mount: unknown) =>
    f.ports.runs.update(theRun(f).run, (r) => {
      (r.options.worktrees as { mount: unknown }).mount = mount;
    });

  it.each([7, null, { a: 1 }, '.', 'mnt/disk'])('is unavailable to every command and breaks none, with the disk away: %j', (mount) => {
    const f = down();
    tamper(f, mount);
    f.unmount();
    printStatus(theRun(f), f.ports);
    stopRun(theRun(f), f.ports);
    const [entry] = sweepRun(theRun(f).run, f.ports);
    expect(entry).toMatchObject({ away: true });
    expect(pruneRuns([theRun(f)], f.ports)).toEqual([]);
    const refusal = thrown(() => resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports));
    expect(refusal).toBeInstanceOf(RefusedError);
    expect(refusal.message).toContain('the mount point in the run record is not a path');
    expect([...f.ports.info, ...f.ports.warnings].join('\n')).toContain('the mount point in the run record is not a path');
    expectKept(f);
  });

  it('keeps a missing folder too when the disk is there: nothing says it was deleted', () => {
    const f = down();
    tamper(f, 7);
    renameSync(f.wt, `${f.wt}.moved`);
    stopRun(theRun(f), f.ports);
    expect(listed(f, f.wt)).toBe(true);
    expect(branches(f)).toEqual([f.branch]);
  });
});

describe('the commands that refuse while the disk is not mounted', () => {
  it('resume starts nobody and leaves the record as it was', () => {
    const f = down();
    const before = theRun(f);
    f.unmount();
    expectRefused(f, () => resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports));
    expect(f.ports.host.starts).toEqual([]);
    expect(theRun(f)).toEqual(before);
    expectKept(f);
  });

  it('resume with a new tier refuses for a member that is up, too', () => {
    const f = running();
    const before = theRun(f);
    f.unmount();
    expectRefused(f, () => resumeTeam(theRun(f), catalog, { interactive: false, now: NOW, change: { tier: 'high' } }, f.ports));
    expect(theRun(f)).toEqual(before);
    expect(f.ports.host.sessions.size).toBe(1);
    expectKept(f);
  });

  it('refresh leaves the member running and the record as it was', () => {
    const f = running();
    const before = theRun(f);
    f.unmount();
    expectRefused(f, () => refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports));
    expect(f.ports.host.sessions.size).toBe(1);
    expect(f.ports.host.starts).toEqual([]);
    expect(theRun(f)).toEqual(before);
    expectKept(f);
  });

  it('refresh stops no further member once the disk is gone', () => {
    const f = fixture();
    startTeam(teamFromPersonas(['developer', 'debugger']), 'team', catalog, { cwd: f.repo }, f.ports);
    const members = theRun(f).members;
    for (const m of members) {
      f.ports.claude.live.set(m.session, 'idle');
      f.ports.claude.save(m.worktree!.cwd, m.session, 'conversation', NOW);
    }
    f.ports.host.starts.length = 0;
    const stop = f.ports.host.stop.bind(f.ports.host);
    let stops = 0;
    f.ports.host.stop = (id) => {
      if (stops++ === 0) f.unmount();
      for (const m of members) if (id.endsWith(m.name)) f.ports.claude.live.delete(m.session);
      return stop(id);
    };
    const err = thrown(() => refreshMembers(theRun(f), members.map((m) => m.name), {}, catalog, f.ports));
    expect(err).toBeInstanceOf(RefusedError);
    expect(stops).toBe(1);
    expect(f.ports.host.sessions.size).toBe(1);
  });

  it('a disk that goes after the member stopped is seen again before its worktree is made', () => {
    const f = running();
    const stop = f.ports.host.stop.bind(f.ports.host);
    f.ports.host.stop = (id) => {
      f.unmount();
      return stop(id);
    };
    expectRefused(f, () => refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports));
    expect(f.ports.host.starts).toEqual([]);
    expectKept(f);
  });

  it('set --tier leaves the member running and the record as it was', () => {
    const f = running();
    const before = theRun(f);
    f.unmount();
    expectRefused(f, () => setTeam(theRun(f), { tier: 'high' }, catalog, f.ports));
    expect(f.ports.host.sessions.size).toBe(1);
    expect(theRun(f)).toEqual(before);
    expectKept(f);
  });

  it('set --worktrees leaves new members in the shared folder', () => {
    const f = started();
    setTeam(theRun(f), { worktrees: false }, catalog, f.ports);
    const before = theRun(f);
    f.unmount();
    expectRefused(f, () => setTeam(theRun(f), { worktrees: true }, catalog, f.ports), join(f.disk, before.run));
    expect(theRun(f)).toEqual(before);
  });

  it('add records nothing and starts nobody', () => {
    const f = started();
    const before = theRun(f);
    f.unmount();
    expectRefused(f, () => addMember(theRun(f), 'developer', {}, catalog, NOW, f.ports), join(dirname(f.wt), 'developer-02'));
    expect(f.ports.host.starts).toEqual([]);
    expect(theRun(f)).toEqual(before);
    expectKept(f);
  });

  it('add does not bring a removed member back', () => {
    const f = down();
    removeMember(theRun(f), 'developer-01', () => undefined, {}, NOW, f.ports);
    const before = theRun(f);
    f.unmount();
    expectRefused(f, () => addMember(theRun(f), 'developer-01', {}, catalog, NOW, f.ports));
    expect(theRun(f)).toEqual(before);
    expectKept(f);
  });

  it('add takes a member that needs no worktree', () => {
    const f = started();
    f.unmount();
    expect(addMember(theRun(f), 'reviewer', {}, catalog, NOW, f.ports).member.worktree).toBeUndefined();
  });

  it("a member's own process stops before it changes folder", () => {
    const f = started();
    f.unmount();
    expectRefused(f, () => runMemberSession(theRun(f).run, 'developer-01', catalog, undefined, f.ports));
    expect(f.ports.chdirs).toEqual([]);
    expect(f.ports.execs.filter((e) => e.args.includes('developer-01'))).toEqual([]);
  });
});

describe('a folder rein cannot look at', () => {
  it.skipIf(!PERMISSIONS)('is kept: a folder without search permission is not a deleted one', () => {
    const f = down();
    const runDir = dirname(f.wt);
    chmodSync(runDir, 0o000);
    try {
      stopRun(theRun(f), f.ports);
      expect(f.ports.warnings.join('\n')).toContain('rein cannot look at it (EACCES)');
      expect(() => resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports)).toThrow(/rein cannot look at it \(EACCES\)/);
    } finally {
      chmodSync(runDir, 0o700);
    }
    expect(listed(f, f.wt)).toBe(true);
    expect(branches(f)).toEqual([f.branch]);
  });

  it('is kept in a run without a mount point too', () => {
    const f = down();
    f.ports.runs.update(theRun(f).run, (r) => {
      delete r.options.worktrees!.mount;
    });
    f.unmount();
    f.ports.deviceOf = () => {
      throw Object.assign(new Error('input/output error'), { code: 'EIO' });
    };
    stopRun(theRun(f), f.ports);
    expect(listed(f, f.wt)).toBe(true);
    expect(branches(f)).toEqual([f.branch]);
  });
});

describe('a folder that is missing while its disk is there is gone, as before', () => {
  it('a place on /, deleted by hand, is made again', () => {
    const f = fixture();
    f.ports.deviceOf = (path) => (statSync(path), 1); // One disk: the mount point is the root.
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: f.repo }, f.ports);
    expect(theRun(f).options.worktrees!.mount).toBe(sep === '/' ? '/' : realpathSync(f.repo).slice(0, 3));
    const { root } = developer(f).worktree!;
    sh(f.repo, 'worktree', 'unlock', root);
    rmSync(root, { recursive: true });
    f.ports.host.sessions.clear();
    resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
    expect(existsSync(join(root, '.git'))).toBe(true);
  });

  it('a worktree deleted on a disk that is mounted is made again', () => {
    const f = down();
    sh(f.repo, 'worktree', 'unlock', f.wt);
    rmSync(f.wt, { recursive: true });
    resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
    expect(existsSync(join(f.wt, '.git'))).toBe(true);
  });

  it('a run without a mount point works as it did', () => {
    const f = down();
    f.ports.runs.update(theRun(f).run, (r) => {
      delete r.options.worktrees!.mount;
    });
    f.unmount();
    const [entry] = sweepRun(theRun(f).run, f.ports);
    expect(entry!.note).toContain('its worktree is gone');
  });
});
