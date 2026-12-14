import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { projectPaths } from '../../src/project.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { createRun, resumeTeam, startTeam } from '../../src/team/launch.js';
import { runPlan } from '../../src/team/plan.js';
import { BoardTakenError } from '../../src/team/project-board.js';
import { planStart } from '../../src/team/start.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const DEF = teamFromPersonas(['tester']);

/** A project that shares one board (`board: "project"`), its files outside git unless `git`. */
function project(git = false) {
  const root = realpathSync(tmpDir('rein-board-'));
  if (git) execFileSync('git', ['-C', root, 'init', '-q']);
  mkdirSync(join(root, '.rein'));
  writeFileSync(join(root, '.rein', 'config.json'), '{"board":"project"}');
  const env = { XDG_CONFIG_HOME: tmpDir('rein-config-'), XDG_STATE_HOME: tmpDir('rein-state-') };
  const ports = fakePorts(new Date('2026-12-10T12:00:00Z'), env);
  const shared = projectPaths(root, env).projectBoard;
  const start = () => startTeam(DEF, 'team', catalog, { cwd: root }, ports);
  const record = (n: number) => ports.runs.list().find((run) => run.run.endsWith(`-0${n}`))!;
  /** Ends the team's sessions and marks it stopped, as `rein team stop` does. */
  const stop = (n: number) => {
    const run = record(n);
    ports.host.sessions.clear();
    ports.runs.update(run.run, (latest) => (latest.stoppedAt = '2026-12-10T13:00:00Z'));
  };
  return { root, env, ports, shared, start, record, stop };
}

describe("the project's board (ADR 0011, section 4)", () => {
  it('goes to one running team; the next gets a board of its own and is told', () => {
    const { ports, shared, start, record } = project();
    start();
    expect(record(1).options.board).toBe(shared);
    expect(ports.info.join('\n')).not.toContain('project board');
    expect(ports.writes.map((w) => w.file)).toContain(shared);

    start();
    const own = record(2).options.board!;
    expect(own).toBe(join(record(2).options.workDir!, 'board.md'));
    expect(record(2).options.boardHolder).toBeUndefined();
    expect(ports.info.join('\n')).toContain(`The project board is in use by team ${record(1).run}: this team uses ${own}.`);
  });

  it('is free again when its team stops, or its rein died before any session was up', () => {
    const { ports, shared, start, record, stop } = project();
    start();
    stop(1);
    start();
    expect(record(2).options.board).toBe(shared);

    ports.host.sessions.clear();
    ports.runs.update(record(2).run, (run) => (run.options.boardHolder = { pid: 2 ** 22 + 1 }));
    start();
    expect(record(3).options.board).toBe(shared);
  });

  it('goes to one of two teams that start at once', () => {
    const { root, ports, shared, start, record } = project();
    // The second start runs between the first one's choice of a board and its claim.
    const trusted = ports.claude.isTrusted.bind(ports.claude);
    let raced = false;
    ports.claude.isTrusted = (cwd) => {
      if (!raced) {
        raced = true;
        start();
      }
      return trusted(cwd);
    };
    startTeam(DEF, 'team', catalog, { cwd: root }, ports);
    const boards = ports.runs.list().map((run) => run.options.board);
    expect(boards).toHaveLength(2);
    expect(boards.filter((board) => board === shared)).toHaveLength(1);
    expect(record(1).options.board).toBe(shared);
  });

  it('is checked again as the run is claimed', () => {
    const { root, ports } = project();
    const first = createRun(DEF, 'team', root, {}, ports);
    const second = createRun(DEF, 'team', root, { taken: [first.run] }, ports);
    runPlan(planStart(first, catalog, ports), ports);
    expect(() => runPlan(planStart(second, catalog, ports), ports)).toThrow(BoardTakenError);
    expect(ports.runs.list().map((run) => run.run)).toEqual([first.run]);
  });

  it('refuses to resume a team while another is on it, and changes nothing', () => {
    const { ports, shared, start, record, stop } = project();
    start();
    stop(1);
    start();
    const [a, b] = [record(1), record(2)];
    expect(() => resumeTeam(a, catalog, { interactive: false }, ports)).toThrow(
      `The project board is in use by team ${b.run}: stop it first, then resume ${a.run}.`,
    );
    expect(record(1)).toEqual(a);

    stop(2);
    resumeTeam(record(1), catalog, { interactive: false }, ports);
    expect(record(1)).toMatchObject({ stoppedAt: null, options: { board: shared, boardHolder: { pid: process.pid } } });
    // And it holds the board again.
    start();
    expect(record(3).options.board).not.toBe(shared);
  });

  it('is followed by a resumed team to where a storage switch moved it', () => {
    const { root, ports, shared, start, record, stop, env } = project();
    start();
    stop(1);
    const old = join(tmpDir('rein-old-'), 'board', 'board.md');
    mkdirSync(dirname(shared), { recursive: true });
    writeFileSync(shared, 'moved here\n');
    ports.runs.update(record(1).run, (run) => (run.options.board = old));
    resumeTeam(record(1), catalog, { interactive: false }, ports);
    expect(record(1).options.board).toBe(projectPaths(root, env).projectBoard);
  });

  it("is made in the repository's .rein/board/, which git ignores by itself", () => {
    const { root, ports, shared, start } = project(true);
    expect(shared).toBe(join(root, '.rein', 'board', 'board.md'));
    start();
    expect(existsSync(join(root, '.rein', 'board', '.gitignore'))).toBe(true);
    expect(ports.writes.map((w) => w.file)).toContain(shared);
  });
});
