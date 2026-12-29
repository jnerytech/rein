import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { removeCommand, stopRun } from '../../src/team/commands.js';
import { printStatus } from '../../src/team/status-view.js';
import { prune, pruneRuns } from '../../src/team/prune.js';
import { runDir, fsRunStore, sessionNameFor, tmuxNameFor, withRunLock, writeRun, type TeamRun } from '../../src/team/registry.js';
import { worktreesDir } from '../../src/team/workspace.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { swept } from '../../src/team/sweep-view.js';
import { describeEntry, keptWork, sweepRun, type SweepEntry } from '../../src/team/sweep.js';
import { realGit, type Git } from '../../src/git-port.js';
import { create, type WorktreeSpec } from '../../src/team/worktree.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { fakeMemberArgv } from '../fakes/fake-host.js';
import { command } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// Real git, in temporary repositories (ADR 0005, step 4). No user configuration reaches it.
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'rein',
  GIT_AUTHOR_EMAIL: 'rein@example.com',
  GIT_COMMITTER_NAME: 'rein',
  GIT_COMMITTER_EMAIL: 'rein@example.com',
};
const git = realGit(ENV);

function sh(cwd: string, ...args: string[]): string {
  const result = git(cwd, args);
  if (!result.ok) throw new Error(`git ${args.join(' ')} in ${cwd}: ${result.err}`);
  return result.out.trim();
}

function commit(cwd: string, file: string, text: string): string {
  mkdirSync(join(cwd, file, '..'), { recursive: true });
  writeFileSync(join(cwd, file), text);
  sh(cwd, 'add', file);
  sh(cwd, 'commit', '-q', '-m', `${file}: ${text}`);
  return sh(cwd, 'rev-parse', 'HEAD');
}

const RUN = 'proj-dynamic-01';

interface Team {
  root: string;
  repo: string;
  run: TeamRun;
  ports: FakePorts;
  /** Worktree folder of a member. */
  wt(name: string): string;
  branch(name: string): string;
}

/** A repository on `main`, and a run with one member per name, each with its worktree (made like step 3 will make it). */
function team(names: string[] = ['developer-01', 'developer-02']): Team {
  const root = realpathSync(tmpDir('rein-sweep-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  commit(repo, 'a.txt', 'a');
  // In rein's own place, so --discard asks about nothing here.
  const env = { ...ENV, XDG_STATE_HOME: join(root, 'state') };
  const wt = (name: string) => join(worktreesDir(RUN, env), name);
  const branch = (name: string) => `rein/${RUN}/${name}`;
  const run: TeamRun = {
    schemaVersion: 7,
    run: RUN,
    team: 'dynamic',
    cwd: repo,
    startedAt: '2026-12-11T00:00:00Z',
    lead: { persona: 'lead', autocompact: 'off', session: sessionNameFor(RUN, 'lead-01') },
    members: names.map((name) => {
      const spec: WorktreeSpec = { repo, path: wt(name), branch: branch(name), base: 'main' };
      create(git, spec, { lockReason: `rein team ${RUN}` });
      return {
        name,
        persona: name.replace(/-\d+$/, ''),
        session: sessionNameFor(RUN, name),
        host: { kind: 'tmux', id: tmuxNameFor(RUN, name) },
        addedAt: '2026-12-11T00:00:00Z', autocompact: 'off',
        worktree: { root: wt(name), cwd: wt(name), branch: branch(name) },
      };
    }),
    options: { lang: 'en', permission: 'yolo', workDir: runDir(RUN), worktrees: { base: 'main', dir: worktreesDir(RUN, env) } },
    stoppedAt: null,
  };
  const ports = fakePorts(undefined, env);
  ports.git = git;
  ports.runs.put(run);
  return { root, repo, run, ports, wt, branch };
}

const tip = (cwd: string, ref = 'HEAD') => sh(cwd, 'rev-parse', ref);
const branches = (repo: string) => sh(repo, 'branch', '--format=%(refname:short)').split('\n');
const outcomes = (entries: SweepEntry[]) => Object.fromEntries(entries.map((e) => [e.member, e.outcome]));

/** The member commits `b.txt` in its worktree, and the base takes the branch in by a merge commit. */
function mergeIn(t: Team, name: string): void {
  commit(t.wt(name), `${name}.txt`, name);
  sh(t.repo, 'merge', '-q', '--no-ff', '-m', `merge ${name}`, t.branch(name));
}

describe('sweep: a folder that is not on its branch', () => {
  /** A commit on no branch, in the worktree of developer-01. */
  function detached(t: Team): string {
    sh(t.wt('developer-01'), 'switch', '-q', '--detach');
    return commit(t.wt('developer-01'), 'aside.txt', 'aside');
  }
  const headOf = (t: Team, opts: Parameters<typeof sweepRun>[2] = {}) => sweepRun(RUN, t.ports, { leaving: true, ...opts })[0]!.holds!.head!;
  const short = (t: Team, hash: string) => sh(t.repo, 'rev-parse', '--short', hash);

  it('is on no branch, or on the branch or tag that has its commit, a local branch first', () => {
    const t = team(['developer-01']);
    const hash = detached(t);
    expect(headOf(t)).toEqual({ at: 'none', commit: short(t, hash) });
    sh(t.repo, 'tag', 'kept', hash);
    expect(headOf(t)).toEqual({ at: 'tag', name: 'kept', commit: short(t, hash) });
    sh(t.repo, 'update-ref', 'refs/remotes/origin/release', hash);
    expect(headOf(t)).toEqual({ at: 'branch', name: 'origin/release', commit: short(t, hash) });
    sh(t.repo, 'branch', 'release-2', hash);
    expect(headOf(t)).toEqual({ at: 'branch', name: 'release-2', commit: short(t, hash) });
  });

  it('is in the base by ancestry or by content, and then stays without a warning', () => {
    const t = team(['developer-01']);
    const hash = detached(t);
    sh(t.repo, 'merge', '-q', '--squash', hash);
    sh(t.repo, 'commit', '-q', '-m', 'squashed');
    expect(headOf(t)).toEqual({ at: 'base', commit: short(t, hash) });
    expect(existsSync(t.wt('developer-01'))).toBe(true);
  });

  it('is said beside its changed files', () => {
    const t = team(['developer-01']);
    const hash = detached(t);
    writeFileSync(join(t.wt('developer-01'), 'draft.txt'), 'not committed');
    const [e] = sweepRun(RUN, t.ports, { leaving: true });
    expect(e!.holds).toEqual({ changed: 1, head: { at: 'none', commit: short(t, hash) } });
    expect(e!.work).toMatch(/^1 changed file, HEAD at [0-9a-f]+, not on rein\//);
  });

  it.each(['merge-base', 'merge-tree', 'for-each-ref'])('is unknown when git %s fails', (failing) => {
    const t = team(['developer-01']);
    const hash = detached(t);
    const failed: Git = (cwd, args, input, options) => {
      // Only what is asked of the commit of the folder.
      if (args.includes(failing) && args.some((arg) => arg.includes(hash))) return { ok: false, status: 128, out: '', err: 'broken' };
      return git(cwd, args, input, options);
    };
    expect(headOf(t, { git: failed })).toEqual({ at: 'unknown', commit: short(t, hash) });
  });

  it('keeps its team in prune with no word of merging, when all of it is in the base', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    sh(t.wt('developer-01'), 'switch', '-q', '--detach', 'main');
    t.run.stoppedAt = '2026-12-11T02:00:00Z';
    t.ports.runs.put(t.run);
    expect(pruneRuns([t.ports.runs.read(RUN)], t.ports)).toEqual([]);
    const said = [...t.ports.warnings, ...t.ports.info].join('\n');
    expect(said).toContain(`${RUN} kept: the folder of developer-01 is not on its branch; to delete it with the team, run rein team prune --discard ${RUN}`);
    expect(said).toContain('All the work of developer-01 is already in main.');
    expect(said).not.toContain('merge it');
  });

  it('counts a removed folder once, not again by a later sweep', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    const said = () => swept(sweepRun(RUN, t.ports, { leaving: true, quiet: true }), MENU_TEXTS.en).text;
    expect(said()).toEqual(['1 folder whose work is already in main was removed.']);
    expect(said()).toEqual([]);
  });
});

describe('sweep: a member that stays', () => {
  it('with quiet, returns what happened and prints no line', () => {
    const t = team();
    mergeIn(t, 'developer-01');
    commit(t.wt('developer-02'), 'left.txt', 'left');
    const entries = sweepRun(RUN, t.ports, { leaving: true, quiet: true });
    expect(outcomes(entries)).toEqual({ 'developer-01': 'removed', 'developer-02': 'kept' });
    expect([t.ports.info, t.ports.warnings]).toEqual([[], []]);
  });

  it('resets an idle member whose branch was merged: the branch is at the base and the worktree stays', () => {
    const t = team();
    mergeIn(t, 'developer-01');
    const entries = sweepRun(RUN, t.ports, { members: ['developer-01'] });
    expect(outcomes(entries)).toEqual({ 'developer-01': 'reset' });
    expect(tip(t.repo, t.branch('developer-01'))).toBe(tip(t.repo, 'main'));
    expect(existsSync(join(t.wt('developer-01'), 'developer-01.txt'))).toBe(true);
    expect(sh(t.wt('developer-01'), 'status', '--porcelain')).toBe('');
    expect(t.ports.info).toEqual(['developer-01: reset to main (merged); its worktree stays']);
  });

  it('resets a squash-merged branch too, moving its files to the base', () => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'b.txt', 'b');
    sh(t.repo, 'merge', '-q', '--squash', t.branch('developer-01'));
    sh(t.repo, 'commit', '-q', '-m', 'squash');
    commit(t.repo, 'c.txt', 'c');
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'reset' });
    expect(tip(t.wt('developer-01'))).toBe(tip(t.repo, 'main'));
    expect(existsSync(join(t.wt('developer-01'), 'c.txt'))).toBe(true);
  });

  it('says "already at main" for a clean worktree with nothing to reset', () => {
    const t = team(['developer-01']);
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'unchanged' });
  });

  it('only looks at the members it is asked for', () => {
    const t = team();
    mergeIn(t, 'developer-01');
    mergeIn(t, 'developer-02');
    const before = tip(t.repo, t.branch('developer-02'));
    expect(outcomes(sweepRun(RUN, t.ports, { members: ['developer-01'] }))).toEqual({ 'developer-01': 'reset' });
    expect(tip(t.repo, t.branch('developer-02'))).toBe(before);
  });

  it('leaves a busy or starting member alone, even when it is clean, and resets it once it is idle', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    const before = tip(t.repo, t.branch('developer-01'));
    t.ports.claude.live.set(sessionNameFor(RUN, 'developer-01'), 'busy');
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'busy' });
    expect(tip(t.repo, t.branch('developer-01'))).toBe(before);
    t.ports.claude.live.set(sessionNameFor(RUN, 'developer-01'), 'idle');
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'reset' });
    expect(tip(t.repo, t.branch('developer-01'))).toBe(tip(t.repo, 'main'));
  });

  it('says a stuck member is stuck, with what lets it go on', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    const before = tip(t.repo, t.branch('developer-01'));
    t.ports.claude.live.set(sessionNameFor(RUN, 'developer-01'), 'stuck');
    const said = 'developer-01: merged, but stuck (its process is stopped): kill -CONT 1000 lets it go on, and a later sweep resets it';
    for (const entries of [sweepRun(RUN, t.ports, { dryRun: true }), sweepRun(RUN, t.ports)]) {
      expect(outcomes(entries)).toEqual({ 'developer-01': 'busy' });
      expect(describeEntry(entries[0]!, 'main', MENU_TEXTS.en.sweep)).toBe(said);
    }
    expect(tip(t.repo, t.branch('developer-01'))).toBe(before);
  });

  it('says it too of a member that was stopped after the checks, before the reset', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    t.ports.claude.live.set(sessionNameFor(RUN, 'developer-01'), 'stuck');
    // The read the checks make once, before the member stopped.
    t.ports.claude.liveStates = () => new Map([[sessionNameFor(RUN, 'developer-01'), 'idle']]);
    expect(sweepRun(RUN, t.ports)).toMatchObject([{ outcome: 'busy', stuck: 1000 }]);
  });

  it('keeps a worktree with new commits that are not merged', () => {
    const t = team(['developer-01']);
    const work = commit(t.wt('developer-01'), 'wip.txt', 'wip');
    const [entry] = sweepRun(RUN, t.ports);
    expect(entry).toMatchObject({ member: 'developer-01', outcome: 'kept', work: '1 commit not in main', leaving: false });
    expect(tip(t.repo, t.branch('developer-01'))).toBe(work);
    expect(t.ports.info).toEqual([`developer-01: kept in progress (1 commit not in main) in ${t.wt('developer-01')} on ${t.branch('developer-01')}`]);
    expect(t.ports.warnings).toEqual([]);
  });

  it('keeps a worktree with local changes, merged or not, and counts them', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    writeFileSync(join(t.wt('developer-01'), 'a.txt'), 'edited');
    writeFileSync(join(t.wt('developer-01'), 'new.txt'), 'new');
    const [entry] = sweepRun(RUN, t.ports);
    expect(entry).toMatchObject({ outcome: 'kept', work: '2 changed files' });
    expect(sh(t.wt('developer-01'), 'status', '--porcelain')).toContain('a.txt');
    expect(tip(t.repo, t.branch('developer-01'))).not.toBe(tip(t.repo, 'main'));
  });

  it('keeps a worktree whose HEAD is not on its branch (a tester checked out a commit)', () => {
    const t = team(['tester-01']);
    sh(t.wt('tester-01'), 'switch', '-q', '--detach', 'HEAD');
    const [entry] = sweepRun(RUN, t.ports);
    expect(entry).toMatchObject({ outcome: 'kept' });
    expect(entry!.work).toMatch(/^HEAD at [0-9a-f]+, not on rein\//);
  });

  it('does not reset a branch that got a commit between the check and the reset, and keeps the commit', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    let late = '';
    const racing: Git = (cwd, args, input) => {
      if (!late && command(args)[0] === 'merge' && args.includes('--ff-only')) late = commit(t.wt('developer-01'), 'late.txt', 'late');
      return git(cwd, args, input);
    };
    const [entry] = sweepRun(RUN, t.ports, { git: racing });
    expect(entry!.outcome).toBe('kept');
    expect(tip(t.repo, t.branch('developer-01'))).toBe(late);
    expect(existsSync(join(t.wt('developer-01'), 'late.txt'))).toBe(true);
  });

  it('skips members in the main checkout and runs without worktrees', () => {
    const t = team(['developer-01']);
    t.run.members.push({ name: 'devops-01', persona: 'devops', session: sessionNameFor(RUN, 'devops-01'), host: { kind: 'tmux', id: 'x' }, addedAt: 'x', autocompact: 'off' });
    t.ports.runs.put(t.run);
    expect(Object.keys(outcomes(sweepRun(RUN, t.ports)))).toEqual(['developer-01']);
    const plain = { ...t.run, run: 'plain-01', options: { lang: 'en', permission: 'yolo' as const, workDir: '/nowhere' } };
    t.ports.runs.put(plain);
    expect(sweepRun('plain-01', t.ports)).toEqual([]);
  });

  it('reads and prints nothing for a record from a newer rein, and changes nothing', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    t.ports.runs.put({ ...t.run, schemaVersion: 8 } as TeamRun);
    const before = tip(t.repo, t.branch('developer-01'));
    // The fake store has no `newer` flag: the real one sets it when it reads a newer record.
    const read = t.ports.runs.read.bind(t.ports.runs);
    t.ports.runs.read = (id) => Object.assign(read(id), { newer: true as const });
    expect(sweepRun(RUN, t.ports)).toEqual([]);
    expect(t.ports.warnings).toEqual([`rein: run ${RUN} was written by a newer rein; its worktrees were not swept`]);
    expect(tip(t.repo, t.branch('developer-01'))).toBe(before);
  });

  it('decides without changing anything on a dry run', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    const before = tip(t.repo, t.branch('developer-01'));
    expect(outcomes(sweepRun(RUN, t.ports, { dryRun: true }))).toEqual({ 'developer-01': 'reset' });
    expect(tip(t.repo, t.branch('developer-01'))).toBe(before);
    expect(t.ports.info).toEqual([]);
  });

  it('keeps the worktree, saying why, when the run is locked by another rein', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    const dir = tmpDir('rein-state-');
    writeRun(t.run, dir);
    t.ports.runs = fsRunStore({ dir, timeoutMs: 50 }) as unknown as FakePorts['runs'];
    const entries = withRunLock(RUN, () => sweepRun(RUN, t.ports), { dir });
    expect(entries[0]).toMatchObject({ outcome: 'kept' });
    expect(entries[0]!.note).toMatch(/busy/);
    expect(tip(t.repo, t.branch('developer-01'))).not.toBe(tip(t.repo, 'main'));
  });
});

describe('sweep: a member that leaves', () => {
  it('removes the worktree and the branch of a removed member whose branch was merged', () => {
    const t = team();
    mergeIn(t, 'developer-01');
    t.run.members[0]!.removedAt = '2026-12-11T01:00:00Z';
    t.ports.runs.put(t.run);
    const entries = sweepRun(RUN, t.ports, { members: ['developer-01'] });
    expect(outcomes(entries)).toEqual({ 'developer-01': 'removed' });
    expect(existsSync(t.wt('developer-01'))).toBe(false);
    expect(branches(t.repo)).not.toContain(t.branch('developer-01'));
    expect(branches(t.repo)).toContain(t.branch('developer-02'));
  });

  it('keeps the work of a removed member: new commits, local changes, a checked-out commit', () => {
    const t = team(['developer-01', 'developer-02', 'tester-01']);
    const work = commit(t.wt('developer-01'), 'wip.txt', 'wip');
    writeFileSync(join(t.wt('developer-02'), 'a.txt'), 'edited');
    sh(t.wt('tester-01'), 'switch', '-q', '--detach', 'HEAD');
    for (const m of t.run.members) m.removedAt = '2026-12-11T01:00:00Z';
    t.ports.runs.put(t.run);
    const entries = sweepRun(RUN, t.ports);
    expect(outcomes(entries)).toEqual({ 'developer-01': 'kept', 'developer-02': 'kept', 'tester-01': 'kept' });
    expect(keptWork(entries)).toHaveLength(3);
    expect(tip(t.repo, t.branch('developer-01'))).toBe(work);
    for (const name of ['developer-01', 'developer-02', 'tester-01']) expect(existsSync(t.wt(name))).toBe(true);
    expect(t.ports.warnings).toEqual([
      `rein: developer-01: kept unmerged work (1 commit not in main) in ${t.wt('developer-01')} on ${t.branch('developer-01')}; to take its commits into main: git merge ${t.branch('developer-01')}`,
      `rein: developer-02: kept unmerged work (1 changed file) in ${t.wt('developer-02')} on ${t.branch('developer-02')}`,
      expect.stringMatching(/^rein: tester-01: kept unmerged work \(HEAD at [0-9a-f]+, not on /),
    ]);
  });

  it('names the git merge that takes the commits of kept work, and only where the branch adds some', () => {
    const t = team(['developer-01', 'developer-02']);
    commit(t.wt('developer-01'), 'done.txt', 'done');
    writeFileSync(join(t.wt('developer-01'), 'draft.txt'), 'not committed');
    // Squashed into main already: the branch has a commit, and nothing main lacks.
    commit(t.wt('developer-02'), 'squashed.txt', 'squashed');
    sh(t.repo, 'merge', '-q', '--squash', t.branch('developer-02'));
    sh(t.repo, 'commit', '-q', '-m', 'squashed');
    writeFileSync(join(t.wt('developer-02'), 'draft.txt'), 'not committed');
    for (const m of t.run.members) m.removedAt = '2026-12-11T01:00:00Z';
    t.run.options.lang = 'pt-BR';
    t.ports.runs.put(t.run);
    sweepRun(RUN, t.ports);
    const [first, second] = t.ports.warnings;
    const line = `; para levar os commits dele para main: git merge ${t.branch('developer-01')}`;
    expect(first).toContain(line);
    expect(second).not.toContain('git merge');
    sh(t.repo, ...line.slice(line.indexOf('git merge') + 4).split(' '), '--no-edit');
    expect(existsSync(join(t.repo, 'done.txt'))).toBe(true);
    expect(existsSync(join(t.repo, 'draft.txt'))).toBe(false);
  });

  it('keeps the branch, and so the commit, when one landed after the checks', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    let late = '';
    const racing: Git = (cwd, args, input) => {
      if (!late && command(args)[0] === 'worktree' && command(args)[1] === 'unlock') late = commit(t.wt('developer-01'), 'late.txt', 'late');
      return git(cwd, args, input);
    };
    const [entry] = sweepRun(RUN, t.ports, { leaving: true, git: racing });
    expect(entry).toMatchObject({ outcome: 'kept', work: 'a commit made while the sweep ran' });
    expect(tip(t.repo, t.branch('developer-01'))).toBe(late);
  });

  it('keeps the worktree of a member whose session is still open, for remove and for --discard', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    t.ports.claude.live.set(sessionNameFor(RUN, 'developer-01'), 'idle');
    expect(outcomes(sweepRun(RUN, t.ports, { leaving: true }))).toEqual({ 'developer-01': 'kept' });
    // It waited a little, as a session that was just stopped may still be exiting.
    expect(t.ports.sleeps).toHaveLength(10);
    expect(t.ports.warnings.at(-1)).toContain('its session is still open');
    commit(t.wt('developer-01'), 'wip.txt', 'wip');
    expect(outcomes(sweepRun(RUN, t.ports, { discard: true }))).toEqual({ 'developer-01': 'kept' });
    expect(existsSync(t.wt('developer-01'))).toBe(true);
    expect(branches(t.repo)).toContain(t.branch('developer-01'));
    t.ports.claude.live.delete(sessionNameFor(RUN, 'developer-01'));
    expect(outcomes(sweepRun(RUN, t.ports, { discard: true }))).toEqual({ 'developer-01': 'discarded' });
  });

  it('keeps a worktree whose state git could not read when its session is open, and discards it once closed', () => {
    const t = team(['developer-01']);
    // Unreadable: the base branch does not exist.
    t.run.options.worktrees = { ...t.run.options.worktrees!, base: 'nowhere' };
    t.ports.runs.put(t.run);
    t.ports.claude.live.set(sessionNameFor(RUN, 'developer-01'), 'idle');
    expect(outcomes(sweepRun(RUN, t.ports, { discard: true }))).toEqual({ 'developer-01': 'kept' });
    expect(t.ports.warnings.at(-1)).toContain('its session is still open');
    expect(existsSync(t.wt('developer-01'))).toBe(true);
    t.ports.claude.live.clear();
    expect(outcomes(sweepRun(RUN, t.ports, { discard: true }))).toEqual({ 'developer-01': 'discarded' });
    expect(existsSync(t.wt('developer-01'))).toBe(false);
  });

  it('checks the session again inside the lock: one that opened after the checks keeps its folder', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    // Closed when the sweep read the sessions, open by the time it holds the lock.
    t.ports.claude.liveStates = () => new Map();
    t.ports.claude.liveState = () => 'idle';
    expect(outcomes(sweepRun(RUN, t.ports, { leaving: true }))).toEqual({ 'developer-01': 'kept' });
    expect(existsSync(t.wt('developer-01'))).toBe(true);
  });

  it('cleans up a worktree whose folder was deleted by hand', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    t.run.members[0]!.removedAt = 'x';
    t.ports.runs.put(t.run);
    rmSync(t.wt('developer-01'), { recursive: true });
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'removed' });
    expect(sh(t.repo, 'worktree', 'list', '--porcelain')).not.toContain('developer-01');
    expect(branches(t.repo)).not.toContain(t.branch('developer-01'));
  });
});

describe('sweep: a member that was removed', () => {
  /** A team of removed members whose branches were merged; `git` counts what the sweeps ask of it. */
  function removed(names = ['developer-01', 'developer-02']) {
    const t = team(names);
    for (const name of names) mergeIn(t, name);
    for (const member of t.run.members) member.removedAt = '2026-12-11T01:00:00Z';
    t.ports.runs.put(t.run);
    const calls: string[] = [];
    t.ports.git = (cwd, args, input) => {
      calls.push(args.join(' '));
      return git(cwd, args, input);
    };
    const output = () => [...t.ports.info, ...t.ports.warnings];
    return { t, calls, output };
  }

  it('is swept once: the second sweep does nothing, prints nothing and asks git nothing', () => {
    const { t, calls, output } = removed();
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'removed', 'developer-02': 'removed' });
    expect(output().filter((line) => /removed its worktree and branch/.test(line))).toHaveLength(2);
    t.ports.info.length = 0;
    calls.length = 0;
    expect(sweepRun(RUN, t.ports)).toEqual([]);
    expect(sweepRun(RUN, t.ports, { leaving: true })).toEqual([]);
    expect(output()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('drops the worktree from the record, once it is removed', () => {
    const { t } = removed();
    sweepRun(RUN, t.ports);
    expect(t.ports.runs.read(RUN).members.map((m) => m.worktree)).toEqual([undefined, undefined]);
  });

  it('keeps the folder a removed member worked in, where its conversations are saved', () => {
    const { t } = removed();
    sweepRun(RUN, t.ports);
    expect(t.ports.runs.read(RUN).members.map((m) => m.workedIn)).toEqual([t.wt('developer-01'), t.wt('developer-02')]);
  });

  it('keeps the worktree in the record while the branch or the worktree still holds work', () => {
    const { t } = removed();
    commit(t.wt('developer-02'), 'wip.txt', 'wip');
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'removed', 'developer-02': 'kept' });
    const [first, second] = t.ports.runs.read(RUN).members;
    expect(first!.worktree).toBeUndefined();
    expect(second!.worktree).toEqual({ root: t.wt('developer-02'), cwd: t.wt('developer-02'), branch: t.branch('developer-02') });
  });

  it('keeps the worktree in the record of a member that only stops: resume makes it again', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    expect(outcomes(sweepRun(RUN, t.ports, { leaving: true }))).toEqual({ 'developer-01': 'removed' });
    expect(t.ports.runs.read(RUN).members[0]!.worktree).toBeDefined();
  });

  it('skips, silently, a member that an older rein removed and left its worktree in the record', () => {
    const { t, output } = removed(['developer-01']);
    // Its worktree and branch are gone already; the record still names them.
    sh(t.repo, 'worktree', 'unlock', t.wt('developer-01'));
    sh(t.repo, 'worktree', 'remove', '--force', t.wt('developer-01'));
    sh(t.repo, 'branch', '-D', t.branch('developer-01'));
    expect(sweepRun(RUN, t.ports)).toEqual([]);
    expect(sweepRun(RUN, t.ports, { dryRun: true })).toEqual([]);
    expect(output()).toEqual([]);
  });

  it('still says a member that stays has lost its worktree and branch', () => {
    const t = team(['developer-01']);
    sh(t.repo, 'worktree', 'unlock', t.wt('developer-01'));
    sh(t.repo, 'worktree', 'remove', '--force', t.wt('developer-01'));
    sh(t.repo, 'branch', '-D', t.branch('developer-01'));
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'kept' });
  });
});

describe('sweep: the lines of a team in another language', () => {
  it('are said in it, with what the worktree holds', () => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'wip.txt', 'wip');
    t.ports.runs.update(RUN, (run) => void (run.options.lang = 'pt-BR'));
    t.ports.info.length = 0;
    sweepRun(RUN, t.ports);
    expect(t.ports.info).toEqual([`developer-01: mantida com trabalho em andamento (1 commit fora de main) em ${t.wt('developer-01')}, branch ${t.branch('developer-01')}`]);
  });
});

describe('sweep: a member brought back while it is removed', () => {
  /** What `rein team add` writes first for a member it brings back. */
  const bringBack = (t: Team) =>
    t.ports.runs.update(RUN, (latest) => {
      const member = latest.members[0]!;
      delete member.removedAt;
      member.revivedAt = '2026-12-11T03:00:00Z';
    });

  it.each([
    ['before the sweep reads the record', 'host'],
    ['while the sweep looks at the worktree', 'claude'],
  ] as const)('keeps its worktree and branch when it comes back %s', (_when, during) => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'wip.txt', 'wip');
    if (during === 'host') {
      const stop = t.ports.host.stopMine!.bind(t.ports.host);
      t.ports.host.stopMine = (id, mine) => {
        const closed = stop(id, mine);
        bringBack(t);
        return closed;
      };
    } else {
      const liveStates = t.ports.claude.liveStates.bind(t.ports.claude);
      t.ports.claude.liveStates = () => {
        bringBack(t);
        return liveStates();
      };
    }
    removeCommand(t.run, 'developer-01', true, t.ports);
    expect(existsSync(t.wt('developer-01'))).toBe(true);
    expect(branches(t.repo)).toContain(t.branch('developer-01'));
    expect(t.ports.warnings.at(-1)).toContain('its member was removed or brought back while the sweep ran');
  });
});

describe('sweep: --discard', () => {
  it('drops the worktree from the record of a removed member it discards', () => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'wip.txt', 'wip');
    t.run.members[0]!.removedAt = 'x';
    t.ports.runs.put(t.run);
    expect(outcomes(sweepRun(RUN, t.ports, { discard: true }))).toEqual({ 'developer-01': 'discarded' });
    expect(t.ports.runs.read(RUN).members[0]!.worktree).toBeUndefined();
    expect(t.ports.runs.read(RUN).members[0]!.workedIn).toBe(t.wt('developer-01'));
  });

  it('--discard removes the worktree and the branch with the work in them, and prints what it deletes', () => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'wip.txt', 'wip');
    writeFileSync(join(t.wt('developer-01'), 'new.txt'), 'new');
    const entries = sweepRun(RUN, t.ports, { discard: true });
    expect(outcomes(entries)).toEqual({ 'developer-01': 'discarded' });
    expect(existsSync(t.wt('developer-01'))).toBe(false);
    expect(branches(t.repo)).not.toContain(t.branch('developer-01'));
    expect(t.ports.info).toEqual([
      `developer-01: discarded its worktree and branch with 1 commit not in main, 1 changed file (${t.wt('developer-01')} on ${t.branch('developer-01')})`,
    ]);
  });
});

describe('stop, prune and status', () => {
  it('stop ends the sessions, then removes every merged worktree and keeps the unmerged one', () => {
    const t = team();
    mergeIn(t, 'developer-01');
    const work = commit(t.wt('developer-02'), 'wip.txt', 'wip');
    const events: string[] = [];
    const stop = t.ports.host.stop.bind(t.ports.host);
    t.ports.host.stop = (id) => {
      events.push(`stop ${id}: worktree ${existsSync(t.wt('developer-01')) ? 'there' : 'gone'}`);
      return stop(id);
    };
    stopRun(t.ports.runs.read(RUN), t.ports);
    expect(events.every((e) => e.endsWith('there'))).toBe(true);
    expect(existsSync(t.wt('developer-01'))).toBe(false);
    expect(branches(t.repo)).not.toContain(t.branch('developer-01'));
    expect(tip(t.repo, t.branch('developer-02'))).toBe(work);
    expect(t.ports.warnings).toEqual([expect.stringContaining(`    developer-02  1 commit not in main  ${t.branch('developer-02')}  ${t.wt('developer-02')}\n`)]);
  });

  it('prune keeps a run whose worktrees hold work, and deletes one whose work is merged', () => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'wip.txt', 'wip');
    t.run.stoppedAt = '2026-12-11T02:00:00Z';
    t.ports.runs.put(t.run);
    expect(pruneRuns([t.ports.runs.read(RUN)], t.ports)).toEqual([]);
    expect(t.ports.runs.records.has(RUN)).toBe(true);
    expect(t.ports.warnings[0]).toBe(`rein: ${RUN} kept: its worktrees hold work (developer-01); merge it, or run rein team prune --discard ${RUN}`);
    expect(t.ports.warnings[1]).toContain(`    developer-01  1 commit not in main  ${t.branch('developer-01')}  `);
    expect(existsSync(t.wt('developer-01'))).toBe(true);

    sh(t.repo, 'merge', '-q', '--no-ff', '-m', 'merge', t.branch('developer-01'));
    expect(pruneRuns([t.ports.runs.read(RUN)], t.ports)).toEqual([RUN]);
    expect(existsSync(t.wt('developer-01'))).toBe(false);
    expect(branches(t.repo)).not.toContain(t.branch('developer-01'));
  });

  it('prune leaves a run alone that came up while it waited, even with --discard', () => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'wip.txt', 'wip');
    t.ports.claude.live.set(t.run.lead.session, 'idle');
    expect(pruneRuns([t.run], t.ports, { discard: true })).toEqual([]);
    expect(existsSync(t.wt('developer-01'))).toBe(true);
    expect(t.ports.runs.records.has(RUN)).toBe(true);
    expect(t.ports.warnings.at(-1)).toContain('kept');
  });

  /** What `rein team resume` writes first: the run is resumed, and no session of it is up yet. */
  const resume = (t: Team) =>
    t.ports.runs.update(RUN, (latest) => {
      latest.resumedAt = '2026-12-11T03:00:00Z';
      latest.stoppedAt = null;
    });

  it.each([false, true])('prune keeps a run resumed after it was listed, its worktrees too (discard: %s)', (discard) => {
    const t = team(['developer-01']);
    t.run.stoppedAt = '2026-12-11T02:00:00Z';
    t.ports.runs.put(t.run);
    const listed = t.ports.runs.read(RUN);
    resume(t);
    expect(pruneRuns([listed], t.ports, { discard })).toEqual([]);
    expect(t.ports.runs.records.has(RUN)).toBe(true);
    expect(existsSync(t.wt('developer-01'))).toBe(true);
    expect(t.ports.warnings.at(-1)).toBe(`rein: ${RUN} was resumed meanwhile; kept`);
  });

  it('prune deletes a run that was only stopped after it was listed', () => {
    const t = team(['developer-01']);
    const listed = t.ports.runs.read(RUN);
    stopRun(listed, t.ports);
    expect(pruneRuns([listed], t.ports)).toEqual([RUN]);
  });

  it('prune keeps the record of a run resumed after its worktrees were looked at', () => {
    const t = team(['developer-01']);
    t.run.stoppedAt = '2026-12-11T02:00:00Z';
    t.ports.runs.put(t.run);
    const remove = t.ports.runs.remove.bind(t.ports.runs);
    t.ports.runs.remove = (id, opts) => {
      resume(t);
      return remove(id, opts);
    };
    expect(pruneRuns([t.ports.runs.read(RUN)], t.ports)).toEqual([]);
    expect(t.ports.runs.records.has(RUN)).toBe(true);
    // The merged folder went before the resume: that is said too.
    expect(t.ports.warnings.at(-1)).toBe(`rein: ${RUN} was resumed meanwhile; kept\n\n  1 folder whose work is already in main was removed.`);
  });

  it('prune --discard deletes the work too, and --dry-run says what would be skipped without touching it', async () => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'wip.txt', 'wip');
    t.run.stoppedAt = '2026-12-11T02:00:00Z';
    t.ports.runs.put(t.run);
    const args = { runs: [RUN], all: false, yes: true, dryRun: true };
    await prune(args, { cwd: t.repo, interactive: false, ports: t.ports });
    expect(t.ports.info.join('\n')).toContain(`${RUN} holds work in worktrees: skipped (developer-01); rein team prune --discard drops it`);
    expect(existsSync(t.wt('developer-01'))).toBe(true);

    await prune({ ...args, dryRun: false, discard: true }, { cwd: t.repo, interactive: false, ports: t.ports });
    expect(t.ports.runs.records.has(RUN)).toBe(false);
    expect(existsSync(t.wt('developer-01'))).toBe(false);
    expect(branches(t.repo)).not.toContain(t.branch('developer-01'));
  });

  it('status shows how many worktrees exist', () => {
    const t = team();
    printStatus(t.ports.runs.read(RUN), t.ports);
    expect(linesOf(t.ports.info)).toContain('  worktrees: 2 (base main)');
    const plain = { ...t.run, options: { lang: 'en', permission: 'yolo' as const, workDir: '/nowhere' } };
    t.ports.info.length = 0;
    printStatus(plain, t.ports);
    expect(t.ports.info.join('\n')).not.toContain('worktrees: ');
    expect(t.ports.info.join('\n')).toContain(`All members work in ${plain.cwd}.`);
    expect(t.ports.info.join('\n')).toContain('rein team set --worktrees --run ');
  });
});

describe('sweep and prune: what the review of worktrees found (SP-10)', () => {
  it('reads a member branch that another branch of the user has as merged when the base was renamed', () => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'b.txt', 'b');
    sh(t.repo, 'merge', '-q', '--ff-only', t.branch('developer-01'));
    sh(t.repo, 'branch', '-m', 'main', 'trunk');
    t.run.stoppedAt = '2026-12-11T02:00:00Z';
    t.ports.runs.put(t.run);
    expect(pruneRuns([t.ports.runs.read(RUN)], t.ports)).toEqual([RUN]);
    expect(existsSync(t.wt('developer-01'))).toBe(false);
    expect(branches(t.repo)).not.toContain(t.branch('developer-01'));
  });

  it('keeps work it cannot read because the base is gone, and does not point to --discard', () => {
    const t = team(['developer-01']);
    commit(t.wt('developer-01'), 'wip.txt', 'wip');
    sh(t.repo, 'branch', '-m', 'main', 'trunk');
    sh(t.repo, 'branch', '-m', 'trunk', 'other');
    t.run.options.worktrees = { ...t.run.options.worktrees!, base: 'main' };
    t.run.stoppedAt = '2026-12-11T02:00:00Z';
    t.ports.runs.put(t.run);
    expect(pruneRuns([t.ports.runs.read(RUN)], t.ports)).toEqual([]);
    const said = t.ports.warnings.at(-1)!;
    expect(said).toContain('the base branch main does not exist');
    expect(said).not.toContain('--discard');
    expect(existsSync(t.wt('developer-01'))).toBe(true);
  });

  it('does not warn about a merged member whose folder was deleted by hand: resume makes it again', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    rmSync(t.wt('developer-01'), { recursive: true });
    const done = sweepRun(RUN, t.ports);
    expect(outcomes(done)).toEqual({ 'developer-01': 'kept' });
    expect(done[0]!.note).toBe('its worktree is gone; rein team resume or add creates it again');
    expect(t.ports.warnings.join('\n')).not.toMatch(/cannot change to/);
    expect(branches(t.repo)).toContain(t.branch('developer-01'));
  });

  it('leaves a worktree alone when the run was resumed after the sweep read it', () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    // Down when the sweep read the record and the sessions; resumed by the time it holds the lock.
    t.ports.claude.liveStates = () => {
      t.ports.runs.update(RUN, (r) => {
        r.resumedAt = '2026-12-11T03:00:00Z';
      });
      return new Map();
    };
    expect(outcomes(sweepRun(RUN, t.ports, { leaving: true }))).toEqual({ 'developer-01': 'kept' });
    expect(existsSync(t.wt('developer-01'))).toBe(true);
    expect(branches(t.repo)).toContain(t.branch('developer-01'));
  });

  it('prune leaves no empty worktrees folder for the run, and keeps one that still holds something', () => {
    const prunedRunFolder = (inIt?: string): string => {
      const t = team(['developer-01']);
      const dir = t.run.options.worktrees!.dir!;
      t.run.stoppedAt = '2026-12-11T02:00:00Z';
      t.ports.runs.put(t.run);
      mergeIn(t, 'developer-01');
      if (inIt) mkdirSync(join(dir, inIt));
      expect(pruneRuns([t.ports.runs.read(RUN)], t.ports)).toEqual([RUN]);
      return dir;
    };
    expect(existsSync(prunedRunFolder())).toBe(false);
    expect(existsSync(join(prunedRunFolder('something'), 'something'))).toBe(true);
  });

  it("prune deletes the run's board folder before its record, in the same lock", () => {
    const t = team(['developer-01']);
    mergeIn(t, 'developer-01');
    const workDir = join(t.root, 'project', '.rein', 'runs', RUN);
    mkdirSync(workDir, { recursive: true });
    writeFileSync(join(t.root, 'project', '.rein', 'runs', '.gitignore'), '*\n');
    t.run.stoppedAt = '2026-12-11T02:00:00Z';
    t.run.options.workDir = workDir;
    t.ports.runs.put(t.run);
    const remove = t.ports.runs.remove.bind(t.ports.runs);
    let folderWhenRecordWent: boolean | undefined;
    t.ports.runs.remove = (id, opts = {}) =>
      remove(id, {
        ...opts,
        keepIf: (now) => {
          const kept = opts.keepIf!(now);
          folderWhenRecordWent = existsSync(workDir);
          return kept;
        },
      });
    expect(pruneRuns([t.ports.runs.read(RUN)], t.ports)).toEqual([RUN]);
    expect(folderWhenRecordWent).toBe(false);
  });
});

describe('sweep: a member on another program, of which Claude knows nothing', () => {
  /** developer-01 runs on opencode, its worktree merged and clean. Its host is up unless stopped. */
  function onOpencode(): Team {
    const t = team(['developer-01']);
    t.ports.runs.update(RUN, (latest) => {
      latest.members[0]!.program = { name: 'opencode', session: 'ses_1' };
    });
    mergeIn(t, 'developer-01');
    t.ports.host.start(tmuxNameFor(RUN, 'developer-01'), { cwd: t.wt('developer-01'), argv: fakeMemberArgv(RUN, 'developer-01'), env: {} });
    return t;
  }

  it('is not reset while its host runs and nothing says it is idle', () => {
    const t = onOpencode();
    const before = tip(t.repo, t.branch('developer-01'));
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'busy' });
    expect(tip(t.repo, t.branch('developer-01'))).toBe(before);
  });

  it('keeps its worktree while its host runs, also when it is removed or discarded', () => {
    const t = onOpencode();
    t.ports.runs.update(RUN, (latest) => {
      latest.members[0]!.removedAt = '2026-12-11T01:00:00Z';
    });
    expect(sweepRun(RUN, t.ports)).toMatchObject([{ outcome: 'kept', note: 'its session is still open' }]);
    expect(sweepRun(RUN, t.ports, { discard: true })).toMatchObject([{ outcome: 'kept', note: 'its session is still open' }]);
    expect(existsSync(t.wt('developer-01'))).toBe(true);
  });

  it('is swept as any member once its host is gone', () => {
    const t = onOpencode();
    t.ports.host.stop(tmuxNameFor(RUN, 'developer-01'));
    expect(outcomes(sweepRun(RUN, t.ports))).toEqual({ 'developer-01': 'reset' });
  });
});
