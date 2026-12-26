/** A run's name is not used again while work of an older run of that name is left in the project. */
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { lookupProject, projectKeyDir } from '../../src/project.js';
import { copiedRuns, copyFolder, deleteCopies } from '../../src/team/copy.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { createRun } from '../../src/team/launch.js';
import { realGit } from '../../src/git-port.js';
import { stubHome } from '../fakes/machine.js';
import { fakePorts } from '../fakes/ports.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const NOW = new Date('2026-12-23T17:00:00.000Z');

/** A project `shop` with a folder of rein's own, and the name a new team gets in it. */
function project(git: boolean) {
  const base = realpathSync(tmpDir('rein-name-'));
  const root = join(base, 'shop');
  const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config') };
  stubHome(join(base, 'home'));
  mkdirSync(join(root, '.rein'), { recursive: true });
  if (git) {
    sh(root, 'init', '-q', '-b', 'main');
    write(join(root, 'a.txt'), 'a\n');
    sh(root, 'add', 'a.txt');
    sh(root, 'commit', '-q', '-m', 'a');
  }
  const ports = fakePorts(NOW, env);
  if (git) ports.git = realGit(env);
  const name = (worktrees = false, cwd = root): string =>
    createRun({ ...teamFromPersonas(['developer']), ...(worktrees ? {} : { worktrees: false }) }, 'team', cwd, {}, ports).run;
  const kept = () => projectKeyDir(lookupProject(root, env).key, env);
  return { base, root, env, ports, name, kept };
}

describe('the name of a new run', () => {
  it.each([
    ['its notes, in the repository', (p: ReturnType<typeof project>) => write(join(p.root, '.rein', 'memory', 'shop-team-01_handoff.md'), 'x')],
    ['its notes, in the private folder', (p: ReturnType<typeof project>) => write(join(p.kept(), 'memory', 'shop-team-01_developer-01.md'), 'x')],
    ['the folder of its board', (p: ReturnType<typeof project>) => write(join(p.root, '.rein', 'runs', 'shop-team-01', 'board.md'), 'x')],
    ['its archived board', (p: ReturnType<typeof project>) => write(join(p.root, '.rein', 'boards', 'shop-team-01.md'), 'x')],
    ['a second archived board, kept in private', (p: ReturnType<typeof project>) => write(join(p.kept(), 'boards', 'shop-team-01.2.md'), 'x')],
    ['a note under other capitals', (p: ReturnType<typeof project>) => write(join(p.root, '.rein', 'memory', 'Shop-Team-01_lead-01.md'), 'x')],
  ])('passes over a run that left %s, without git', (_, leave) => {
    const p = project(false);
    expect(p.name()).toBe('shop-team-01');
    leave(p);
    expect(p.name()).toBe('shop-team-02');
  });

  it('takes no account of what another run or another team left', () => {
    const p = project(false);
    for (const file of ['shop-team-02_handoff.md', 'shop-other-01_handoff.md', 'shop-team-010_x.md', 'handoff.md']) write(join(p.root, '.rein', 'memory', file), 'x');
    expect(p.name()).toBe('shop-team-01');
  });

  it.each([false, true])('passes over a run with a safe copy, with worktrees %s', (worktrees) => {
    const p = project(true);
    sh(p.root, 'update-ref', 'refs/rein/paused/shop-team-01/20261223T170000Z', 'HEAD');
    sh(p.root, 'update-ref', 'refs/rein/paused/Shop-Team-02/20261223T170000Z', 'HEAD');
    expect(p.name(worktrees)).toBe('shop-team-03');
  });

  it('passes over a run whose only safe copy is in a submodule', () => {
    const p = project(true);
    const inner = project(true);
    sh(p.root, 'submodule', 'add', '-q', inner.root, 'lib');
    sh(p.root, 'commit', '-q', '-m', 'lib');
    sh(join(p.root, 'lib'), 'update-ref', 'refs/rein/paused/shop-team-01/20261223T170000Z', 'HEAD');
    stubHome(join(p.base, 'home'));
    expect(p.name()).toBe('shop-team-02');
  });

  it('keeps the only copy of a file out of reach of the next team', () => {
    const p = project(true);
    const first = p.name();
    write(join(p.root, 'only-here.txt'), 'work\n');
    copyFolder(p.root, first, NOW);
    // The run is pruned: no record is left. The next team must not answer for its copy.
    const next = p.name();
    expect(next).not.toBe(first);
    expect(deleteCopies(p.root, next, { all: true }).deleted).toEqual([]);
    expect(copiedRuns(p.root)).toEqual(new Set([first]));
  });

  it('finds no copy outside git', () => {
    expect(copiedRuns(project(false).root)).toEqual(new Set());
    vi.restoreAllMocks();
  });
});
