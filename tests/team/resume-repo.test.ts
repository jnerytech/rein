import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { ignoreReinDir } from '../../src/project.js';
import { writeStorage } from '../../src/storage.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { resumeTeam, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { realGit } from '../../src/team/worktree.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { GIT_ENV, sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// A run from before its project kept its files in `.rein/`: `rein team resume` offers it the paths a
// new run gets, copies what exists, and writes the record after the "yes". Temporary repository and
// record, fake host.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');

/** A team that began while the project kept its files outside, with a board and a spec at the old places. */
function team(after: 'repo' | 'external' | 'tracked' = 'repo', up = false) {
  const base = realpathSync(tmpDir('rein-resume-repo-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions, git: realGit(env) };
  sh(cwd, 'init', '-q', '-b', 'main');
  writeFileSync(join(cwd, 'a.txt'), 'a');
  sh(cwd, 'add', '.');
  sh(cwd, 'commit', '-q', '-m', 'a');
  writeStorage(cwd, 'external');
  startTeam({ ...teamFromPersonas(['developer']), worktrees: false }, 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  const old = { board: run().options.board!, specs: run().options.specs! };
  mkdirSync(old.specs, { recursive: true });
  writeFileSync(old.board, 'OLD BOARD');
  writeFileSync(join(old.specs, 'spec.md'), 'OLD SPEC');
  if (!up) for (const m of run().members) fake.host.stop(m.host!.id);
  if (after === 'repo') {
    writeStorage(cwd, 'repo');
    ignoreReinDir(cwd, env);
  } else if (after === 'tracked') {
    // The repository versions `.rein/` on its own, and this machine did not choose that.
    writeStorage(cwd, 'repo');
    mkdirSync(join(cwd, '.rein', 'personas', 'en'), { recursive: true });
    writeFileSync(join(cwd, '.rein', 'personas', 'en', 'all.md'), 'theirs');
    sh(cwd, 'add', '-f', '.rein');
    sh(cwd, 'commit', '-q', '-m', 'rein files');
  }
  fake.info.length = 0;
  fake.execs.length = 0;
  fake.host.starts.length = 0;
  const asked: string[] = [];
  const answer = (yes: boolean) => {
    ports.ask = (question) => (asked.push(question), yes);
  };
  const resume = (printCmd = false) => resumeTeam(run(), catalog, { interactive: true, printCmd }, ports);
  const inRein = (...parts: string[]) => join(cwd, '.rein', ...parts);
  return { cwd, fake, ports, run, old, asked, answer, resume, inRein };
}

/** The record as a string, without `resumedAt`, which every resume writes. */
const record = (run: object): string => JSON.stringify({ ...run, resumedAt: undefined });

/** As rein's messages write them: with the system's separator. */
const boardInRein = () => join('.rein', 'runs', RUN, 'board.md');
const SPECS_IN_REIN = join('.rein', 'specs');

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('rein team resume, a run from before the project kept its files in .rein/', () => {
  it('asks once, copies the board and the specs, records the new paths and leaves the old files', () => {
    const t = team();
    t.answer(true);
    t.resume();

    expect(t.asked.filter((q) => /board and specs/.test(q))).toHaveLength(1);
    // The board is listed once: as the file that moves, not again as a line of its own.
    expect(t.asked[0]!.split(`${t.old.board} -> ${boardInRein()}`)).toHaveLength(2);
    expect(t.asked[0]).toContain(`specs: ${t.old.specs} -> ${SPECS_IN_REIN}`);
    const { options } = t.run();
    expect(options.workDir).toBe(t.inRein('runs', RUN));
    expect(options.board).toBe(t.inRein('runs', RUN, 'board.md'));
    expect(options.specs).toBe(t.inRein('specs'));
    expect(readFileSync(t.inRein('runs', RUN, 'board.md'), 'utf8')).toBe('OLD BOARD');
    expect(readFileSync(t.inRein('specs', 'spec.md'), 'utf8')).toBe('OLD SPEC');
    expect(readFileSync(t.old.board, 'utf8')).toBe('OLD BOARD');
    expect(readFileSync(join(t.old.specs, 'spec.md'), 'utf8')).toBe('OLD SPEC');
    // The new folders keep themselves out of git.
    expect(existsSync(t.inRein('runs', '.gitignore'))).toBe(true);
    // The lead opens with the new board in its text.
    expect(t.fake.execs.at(-1)!.args.join(' ')).toContain(t.inRein('runs', RUN, 'board.md'));
    // Asked once: the next resume finds nothing to move.
    t.asked.length = 0;
    t.resume();
    expect(t.asked.filter((q) => /board and specs/.test(q))).toEqual([]);
  });

  it('a no keeps the record as it was, copies nothing, and the team opens with the old paths', () => {
    const t = team();
    const before = record(t.run());
    t.answer(false);
    t.resume();

    expect(t.asked.some((q) => /board and specs/.test(q))).toBe(true);
    expect(record(t.run())).toBe(before);
    expect(existsSync(t.inRein('runs'))).toBe(false);
    expect(existsSync(t.inRein('specs', 'spec.md'))).toBe(false);
    expect(t.fake.execs.at(-1)!.args.join(' ')).toContain(t.old.board);
  });

  it('keeps a file that is already at the new place, says so, and still records the new paths', () => {
    const t = team();
    mkdirSync(t.inRein('runs', RUN), { recursive: true });
    writeFileSync(t.inRein('runs', RUN, 'board.md'), 'NEW BOARD');
    t.answer(true);
    t.resume();

    expect(t.asked[0]).toContain(`already there, kept as it is: ${boardInRein()}`);
    expect(readFileSync(t.inRein('runs', RUN, 'board.md'), 'utf8')).toBe('NEW BOARD');
    expect(readFileSync(t.inRein('specs', 'spec.md'), 'utf8')).toBe('OLD SPEC');
    expect(t.run().options.board).toBe(t.inRein('runs', RUN, 'board.md'));
  });

  it('with no terminal to ask in, changes nothing and says how to move them', () => {
    const t = team();
    const before = record(t.run());
    t.ports.ask = undefined;
    const warned: string[] = [];
    t.ports.out.warn = (line) => warned.push(line);
    t.resume();

    expect(warned.join('\n')).toMatch(new RegExp(`no terminal to ask in.*rein team resume ${RUN} in a terminal`));
    expect(record(t.run())).toBe(before);
    expect(existsSync(t.inRein('runs'))).toBe(false);
  });

  it('--print-cmd shows from where to where, and writes nothing', () => {
    const t = team();
    const before = record(t.run());
    t.answer(true);
    t.resume(true);

    expect(t.asked).toEqual([]);
    const printed = t.fake.info.join('\n');
    expect(printed).toContain(`#   ${t.old.board} -> ${boardInRein()}`);
    expect(record(t.run())).toBe(before);
    expect(existsSync(t.inRein('runs'))).toBe(false);
  });

  it('changes nothing for a project that keeps its files outside', () => {
    const t = team('external');
    const before = record(t.run());
    t.answer(true);
    t.resume();
    expect(t.asked.some((q) => /board and specs/.test(q))).toBe(false);
    expect(record(t.run())).toBe(before);
  });

  it('changes nothing for a repository that versions .rein/ on its own', () => {
    const t = team('tracked');
    const before = record(t.run());
    t.answer(true);
    t.resume();
    expect(t.asked.some((q) => /board and specs/.test(q))).toBe(false);
    expect(record(t.run())).toBe(before);
    expect(existsSync(t.inRein('runs'))).toBe(false);
  });

  it('a no on a later question leaves the record as it was and copies nothing', () => {
    const t = team();
    // The project sets a proxy of its own: a second question, after the one about the files.
    mkdirSync(join(t.cwd, '.claude'), { recursive: true });
    writeFileSync(join(t.cwd, '.claude', 'settings.json'), JSON.stringify({ env: { HTTPS_PROXY: 'http://project.example:1' } }));
    const before = record(t.run());
    t.ports.ask = (question) => (t.asked.push(question), /board and specs/.test(question));
    expect(() => t.resume()).toThrow(/Stopped/);
    expect(record(t.run())).toBe(before);
    expect(existsSync(t.inRein('specs', 'spec.md'))).toBe(false);
  });

  it('with a member still up, moves nothing and says to stop the team first', () => {
    const t = team('repo', true);
    const before = record(t.run());
    t.answer(true);
    const warned: string[] = [];
    t.ports.out.warn = (line) => warned.push(line);
    t.resume();

    expect(warned.join('\n')).toContain(`rein team stop ${RUN}`);
    expect(t.asked.some((q) => /board and specs/.test(q))).toBe(false);
    expect(record(t.run())).toBe(before);
    expect(existsSync(t.inRein('runs'))).toBe(false);
  });
});
