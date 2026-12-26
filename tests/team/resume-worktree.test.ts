import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { resumeTeam, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { realGit } from '../../src/git-port.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { GIT_ENV, sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';
import { FolderError } from '../../src/args.js';
import { errorOf } from '../../src/say.js';

// A resume in which one member cannot be started: its worktree or its folder. Temporary record, fake host.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("rein team resume, a member's worktree that cannot be made again", () => {
  // Skipped on native Windows: the hook is a shell script.
  it.skipIf(process.platform === 'win32')('leaves that member out, saying why, and starts the others', () => {
    const base = realpathSync(tmpDir('rein-resume-worktree-'));
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const fake: FakePorts = fakePorts(new Date('2026-12-11T12:00:00Z'), env);
    const { runs, sessions } = realPorts(env);
    const ports: TeamPorts = { ...fake, runs, sessions, git: realGit(env) };
    sh(cwd, 'init', '-q', '-b', 'main');
    writeFileSync(join(cwd, 'a.txt'), 'a');
    sh(cwd, 'add', '.');
    sh(cwd, 'commit', '-q', '-m', 'a');
    startTeam({ ...teamFromPersonas(['developer', 'tester']), worktrees: true }, 'team', catalog, { cwd }, ports);
    const [first, second] = ports.runs.read(RUN).members;
    for (const m of [first!, second!]) fake.host.stop(m.host!.id);
    // Its folder is gone, and a hook of the project fails when git makes it again. The user's hooks run there.
    sh(cwd, 'worktree', 'unlock', first!.worktree!.root);
    sh(cwd, 'worktree', 'remove', first!.worktree!.root);
    writeFileSync(join(cwd, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\ncase "$PWD" in */developer-01) echo not today >&2; exit 1;; esac\n', { mode: 0o755 });
    fake.execs.length = 0;
    fake.warnings.length = 0;
    const started: string[] = [];
    const start = fake.host.start.bind(fake.host);
    fake.host.start = (id, spec) => (started.push(id), start(id, spec));

    resumeTeam(ports.runs.read(RUN), catalog, { interactive: true }, ports);

    expect(started).toEqual([second!.host!.id]);
    expect(fake.warnings.join('\n')).toContain(`rein: ${first!.name}: its worktree could not be created again (`);
    expect(existsSync(second!.worktree!.root)).toBe(true);
    expect(fake.execs).toHaveLength(1);
  });
});

describe("rein team resume, a member's folder that cannot be opened", () => {
  it("says why in the team's language", () => {
    const base = realpathSync(tmpDir('rein-resume-folder-'));
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const fake = fakePorts(new Date('2026-12-11T12:00:00Z'), env);
    startTeam({ ...teamFromPersonas(['developer']), lang: 'pt-BR' }, 'team', catalog, { cwd }, fake);
    const [member] = fake.runs.read(RUN).members;
    fake.host.stop(member!.host.id);
    fake.host.failNextStart(errorOf(FolderError, (t) => t.commandErrors.folderClosed('/gone')));
    fake.warnings.length = 0;
    resumeTeam(fake.runs.read(RUN), catalog, { interactive: true }, fake);
    expect(fake.warnings).toContain(`rein: ${member!.name}: não foi possível abrir a pasta /gone`);
  });
});
