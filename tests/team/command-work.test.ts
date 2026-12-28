import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stopRun } from '../../src/team/commands.js';
import { printList, printStatus } from '../../src/team/status-view.js';
import { runDir, sessionNameFor, tmuxNameFor, writeRun, type TeamRun } from '../../src/team/registry.js';
import { sweepRun } from '../../src/team/sweep.js';
import type { Git } from '../../src/git-port.js';
import { create, type WorktreeSpec } from '../../src/team/worktree.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { GIT_ENV, git, sh } from '../fakes/repo.js';

// The work a team command does once, however many members the team has (P2, P4, P6 of the 0.31.1
// review): git is asked for the repository's root and for its own version once, and the live
// sessions are read once. Real git, in temporary repositories.

const roots = vi.hoisted(() => ({ asked: [] as string[] }));
vi.mock('../../src/locations.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/locations.js')>();
  return { ...real, contextRoot: (cwd: string) => (roots.asked.push(cwd), real.contextRoot(cwd)) };
});

const RUN = 'proj-dynamic-01';

/** A run of `count` members, each with a worktree whose branch was squash-merged: `state` reads the git version for it. */
function team(count: number) {
  const base = realpathSync(tmpDir('rein-work-'));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'a.txt'), 'a');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-q', '-m', 'a');
  const names = Array.from({ length: count }, (_, i) => `developer-${String(i + 1).padStart(2, '0')}`);
  const members = names.map((name) => {
    const root = join(base, 'worktrees', RUN, name);
    const spec: WorktreeSpec = { repo, path: root, branch: `rein/${RUN}/${name}`, base: 'main' };
    create(git, spec, { lockReason: `rein team ${RUN}` });
    writeFileSync(join(root, `${name}.txt`), name);
    sh(root, 'add', '.');
    sh(root, 'commit', '-q', '-m', name);
    // The base takes the same content as another commit: merged, but not an ancestor.
    sh(repo, 'merge', '--squash', spec.branch);
    sh(repo, 'commit', '-q', '-m', `squash ${name}`);
    return {
      name,
      persona: 'developer',
      session: sessionNameFor(RUN, name),
      host: { kind: 'tmux', id: tmuxNameFor(RUN, name) },
      addedAt: '2026-12-11T00:00:00Z', autocompact: 'off',
      worktree: { root, cwd: root, branch: spec.branch },
    };
  });
  const run: TeamRun = {
    schemaVersion: 7,
    run: RUN,
    team: 'dynamic',
    cwd: repo,
    startedAt: '2026-12-11T00:00:00Z',
    lead: { persona: 'lead', autocompact: 'off', session: sessionNameFor(RUN, 'lead-01') },
    members,
    options: { lang: 'en', permission: 'yolo', workDir: runDir(RUN), worktrees: { base: 'main', dir: join(base, 'worktrees', RUN) } },
    stoppedAt: null,
  };
  const ports: FakePorts = fakePorts(undefined, GIT_ENV);
  const asked: string[][] = [];
  const counting: Git = (cwd, args, input) => (asked.push([...args]), git(cwd, args, input));
  ports.git = counting;
  ports.runs.put(run);
  return { repo, run, ports, asked };
}

const versions = (asked: string[][]) => asked.filter((args) => args[0] === '--version').length;

beforeEach(() => {
  roots.asked.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe('what a command asks once', () => {
  it('git for its version, however many members the sweep looks at', () => {
    const t = team(4);
    t.asked.length = 0;
    const entries = sweepRun(RUN, t.ports, { leaving: true });
    expect(entries.map((e) => e.outcome)).toEqual(['removed', 'removed', 'removed', 'removed']);
    // The squash merge is not an ancestor, so each member's state needs `merge-tree`, which needs 2.38.
    expect(t.asked.some((args) => args[0] === 'merge-tree')).toBe(true);
    expect(versions(t.asked)).toBe(1);
  });

  it('git for the repository root, however many members the sweep looks at', () => {
    const t = team(4);
    roots.asked.length = 0;
    sweepRun(RUN, t.ports);
    expect(roots.asked).toEqual([t.repo]);
  });

  it('git for the repository root once in stop too', () => {
    const t = team(3);
    roots.asked.length = 0;
    stopRun(t.ports.runs.read(RUN), t.ports);
    expect(roots.asked).toEqual([t.repo]);
  });

  it('the live sessions, however many members the sweep looks at', () => {
    const t = team(4);
    const scans = vi.spyOn(t.ports.claude, 'liveStates');
    const single = vi.spyOn(t.ports.claude, 'liveState');
    sweepRun(RUN, t.ports);
    expect(scans).toHaveBeenCalledTimes(1);
    // Only the steps under the lock ask again, for a member they are about to remove.
    expect(single.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it('the live sessions, in status', () => {
    const t = team(4);
    const scans = vi.spyOn(t.ports.claude, 'liveStates');
    const single = vi.spyOn(t.ports.claude, 'liveState');
    printStatus(t.ports.runs.read(RUN), t.ports);
    expect(scans).toHaveBeenCalledTimes(1);
    expect(single).not.toHaveBeenCalled();
  });
});

describe('list', () => {
  it('reads the live sessions once, whatever the number of runs', () => {
    vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-work-state-'));
    const t = team(2);
    writeRun(t.run);
    writeRun({ ...t.run, run: 'proj-dynamic-02' });
    const scans = vi.spyOn(t.ports.claude, 'liveStates');
    const single = vi.spyOn(t.ports.claude, 'liveState');
    printList(undefined, t.repo, t.ports);
    expect(scans).toHaveBeenCalledTimes(1);
    expect(single).not.toHaveBeenCalled();
  });
});
