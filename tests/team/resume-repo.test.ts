import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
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

// A team whose project changed where it keeps its files after it started: `rein team resume` keeps the board and
// specs its record names, and copies nothing. Temporary repository and record, fake host.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');

/** A team that began while the project kept its files outside, stopped, in a project that keeps them in `.rein/` now. */
function team() {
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
  // A recorded folder that holds nothing is followed to where a `rein project store` took its files.
  const specs = run().options.specs!;
  mkdirSync(specs, { recursive: true });
  writeFileSync(join(specs, 'spec.md'), 'a spec');
  writeFileSync(run().options.board!, 'a board');
  for (const m of run().members) fake.host.stop(m.host!.id);
  writeStorage(cwd, 'repo');
  ignoreReinDir(cwd, env);
  fake.execs.length = 0;
  return { cwd, fake, ports, run };
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('rein team resume, a team started before the project kept its files in .rein/', () => {
  it('asks nothing, copies nothing and keeps the paths the record names', () => {
    const t = team();
    const { options } = t.run();
    const asked: string[] = [];
    t.ports.ask = (question) => (asked.push(question), true);

    resumeTeam(t.run(), catalog, { interactive: true }, t.ports);

    expect(asked).toEqual([]);
    expect(t.run().options).toEqual(options);
    expect(t.fake.execs.at(-1)!.args.join(' ')).toContain(options.board!);
    expect(existsSync(join(t.cwd, '.rein', 'runs'))).toBe(false);
  });
});
