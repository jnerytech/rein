import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefusedError, UsageError } from '../../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas, validateTeam, type TeamDef } from '../../src/team/definition.js';
import { removeMember } from '../../src/team/commands.js';
import { addMember, refreshMembers, resumeTeam, startTeam } from '../../src/team/launch.js';
import { viewOfMember } from '../../src/team/lead-place.js';
import { sweepRun } from '../../src/team/sweep.js';
import { leadArgs } from '../../src/team/session-args.js';
import { teamDescription } from '../../src/team/member.js';
import { createRun } from '../../src/team/run-factory.js';
import { absoluteRulePath } from '../../src/claude-settings.js';
import { stateDir, withRunLock } from '../../src/team/registry.js';
import { realPorts } from '../../src/team/ports.js';
import { worktreesDir } from '../../src/team/workspace.js';
import { realGit } from '../../src/git-port.js';
import type { HostSpec } from '../../src/team/host.js';
import { stubHome } from '../fakes/machine.js';
import { saveAllProjectsChoice } from '../../src/worktrees-choice.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { GIT_ENV, git, sh, worktrees, write } from '../fakes/repo.js';
import { installMemory } from '../../src/memory/install.js';
import { withoutSecretGuard } from '../fakes/secret-hooks.js';

// ADR 0005, step 3: worktrees switched on in start, add, resume and refresh. Real git, in temporary
// repositories; the host, Claude Code and the run records are fakes.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-11T12:00:00Z');

function commit(cwd: string, file: string, text: string): void {
  mkdirSync(join(cwd, file, '..'), { recursive: true });
  writeFileSync(join(cwd, file), text);
  sh(cwd, 'add', file);
  sh(cwd, 'commit', '-q', '-m', `${file}: ${text}`);
}

interface Fixture {
  base: string;
  /** The repository's root, on `main` with `a.txt`, `pkg/p.txt`, and `.env` ignored but listed in `.worktreeinclude`. */
  repo: string;
  env: NodeJS.ProcessEnv;
  ports: FakePorts;
}

function fixture(): Fixture {
  const base = realpathSync(tmpDir('rein-wtsteps-'));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  stubHome(base);
  mkdirSync(join(base, '.claude'));
  sh(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, '.gitignore'), '.env\n');
  writeFileSync(join(repo, '.worktreeinclude'), '.env\n');
  writeFileSync(join(repo, '.env'), 'SECRET=1\n');
  commit(repo, 'a.txt', 'a');
  commit(repo, 'pkg/p.txt', 'p');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-q', '-m', 'ignore files');
  const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), HOME: base };
  // These cases are about a place outside the project, which the user chose here; inside it is the default (ADR 0005, section 10).
  saveAllProjectsChoice(env, { dir: join(base, 'rein'), mount: '/' });
  const ports = fakePorts(NOW, env);
  ports.git = realGit(env);
  return { base, repo, env, ports };
}

const start = (f: Fixture, def: TeamDef, cwd = f.repo) => startTeam(def, 'team', catalog, { cwd }, f.ports);
const theRun = (f: Fixture) => f.ports.runs.list()[0]!;
/** Where the worktrees of a run go with the fixture's choice: `~/rein/repo/worktrees/<run>`. */
const runFolder = (f: Fixture, run: string) => join(f.base, 'rein', 'repo', 'worktrees', run);
const memberOf = (f: Fixture, name: string) => theRun(f).members.find((m) => m.name === name)!;
const startedIn = (f: Fixture) => Object.fromEntries(f.ports.host.starts.map((s) => [s.id.replace(/^rein-.*-(?=[a-z]+-\d+$)/, ''), s.spec.cwd]));
const reinBranches = (f: Fixture) => sh(f.repo, 'branch', '--list', 'rein/*', '--format=%(refname:short)').split('\n').filter(Boolean);
/** The runs that have a worktrees folder. */
const worktreeRuns = (f: Fixture) => {
  const dir = join(f.base, 'rein', 'repo', 'worktrees');
  return existsSync(dir) ? readdirSync(dir) : [];
};

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('start', () => {
  it('gives each member that writes code a worktree on its own branch, and leaves the reviewer in the main checkout', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer', 'reviewer']));
    const run = theRun(f);
    const dev = memberOf(f, 'developer-01');
    expect(run.options.worktrees).toEqual({ base: 'main', dir: expect.any(String), mount: expect.any(String) });
    expect(dev.worktree).toEqual({
      root: join(runFolder(f, run.run), 'developer-01'),
      cwd: join(runFolder(f, run.run), 'developer-01'),
      branch: `rein/${run.run}/developer-01`,
    });
    expect(existsSync(join(dev.worktree!.root, '.git'))).toBe(true);
    expect(sh(f.repo, 'branch', '--list', dev.worktree!.branch)).toContain(dev.worktree!.branch);
    expect(readFileSync(join(dev.worktree!.root, '.env'), 'utf8')).toBe('SECRET=1\n');
    expect(memberOf(f, 'reviewer-01').worktree).toBeUndefined();
    expect(reinBranches(f)).toEqual([dev.worktree!.branch]);
    expect(f.ports.host.starts.map((s) => s.spec.cwd).sort()).toEqual([dev.worktree!.cwd, f.repo].sort());
    // Whoever attaches reads how to leave, as in the lead's session.
    expect(f.ports.host.starts.map((s) => s.spec.view)).toEqual([viewOfMember('en'), viewOfMember('en')]);
    // The lock keeps `git worktree prune` from taking it.
    expect(sh(f.repo, 'worktree', 'list', '--porcelain')).toContain('locked');
  });

  it('--print-cmd shows git worktree add and lock for the writer only, and makes nothing', () => {
    const f = fixture();
    startTeam(teamFromPersonas(['developer', 'reviewer', 'pm']), 'team', catalog, { cwd: f.repo, printCmd: true }, f.ports);
    const lines = f.ports.info;
    expect(lines.filter((l) => / worktree add -b rein\/[\w-]+\/developer-01 /.test(l))).toHaveLength(1);
    expect(lines.filter((l) => / worktree lock --reason /.test(l))).toHaveLength(1);
    expect(lines.filter((l) => /worktree add/.test(l))).toHaveLength(1);
    expect(reinBranches(f)).toEqual([]);
    expect(f.ports.runs.list()).toEqual([]);
    expect(worktreeRuns(f)).toEqual([]);
  });

  it('runs in the shared folder with worktrees: false, outside git, in a bare repository and on a detached HEAD', () => {
    const cases: [string, (f: Fixture) => { def: TeamDef; cwd: string }][] = [
      ['worktrees: false', (f) => ({ def: { ...teamFromPersonas(['developer']), worktrees: false }, cwd: f.repo })],
      [
        'outside git',
        (f) => {
          const plain = join(f.base, 'plain');
          mkdirSync(plain);
          return { def: teamFromPersonas(['developer']), cwd: plain };
        },
      ],
      [
        'a bare repository',
        (f) => {
          const bare = join(f.base, 'bare.git');
          sh(f.base, 'clone', '-q', '--bare', f.repo, bare);
          return { def: teamFromPersonas(['developer']), cwd: bare };
        },
      ],
      [
        'a detached HEAD',
        (f) => {
          sh(f.repo, 'checkout', '-q', '--detach');
          return { def: teamFromPersonas(['developer']), cwd: f.repo };
        },
      ],
    ];
    for (const [name, build] of cases) {
      const f = fixture();
      const { def, cwd } = build(f);
      start(f, def, cwd);
      const run = theRun(f);
      expect(run.options.worktrees, name).toBeUndefined();
      expect(memberOf(f, 'developer-01').worktree, name).toBeUndefined();
      expect(f.ports.host.starts.map((s) => s.spec.cwd), name).toEqual([cwd]);
      expect(reinBranches(f), name).toEqual([]);
      // The lead is told, in one line of its team description.
      expect(teamDescription(run, catalog, '/board.md'), name).toMatch(/no git worktrees/);
    }
  });

  it("runs in the shared folder when started from a worktree the user made, at its root or in a subfolder", () => {
    const f = fixture();
    const linked = join(f.base, 'wt');
    sh(f.repo, 'worktree', 'add', '-q', '-b', 'feat', linked);
    for (const cwd of [linked, join(linked, 'pkg')]) {
      const g = { ...f, ports: Object.assign(fakePorts(NOW, f.env), { git: realGit(f.env) }) };
      start(g, teamFromPersonas(['developer']), cwd);
      expect(theRun(g).options.worktrees).toBeUndefined();
      expect(memberOf(g, 'developer-01').worktree).toBeUndefined();
      expect(g.ports.host.starts.map((s) => s.spec.cwd)).toEqual([cwd]);
    }
    expect(reinBranches(f)).toEqual([]);
  });

  it('runs a team started in a subfolder in the same subfolder of each worktree', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']), join(f.repo, 'pkg'));
    const dev = memberOf(f, 'developer-01');
    expect(dev.worktree!.cwd).toBe(join(dev.worktree!.root, 'pkg'));
    expect(f.ports.host.starts[0]!.spec.cwd).toBe(dev.worktree!.cwd);
    expect(readFileSync(join(dev.worktree!.cwd, 'p.txt'), 'utf8')).toBe('p');
  });

  it('says in the team\'s language that uncommitted changes are not in the worktrees', () => {
    const f = fixture();
    writeFileSync(join(f.repo, 'a.txt'), 'changed');
    start(f, { ...teamFromPersonas(['developer']), lang: 'pt-BR' });
    expect(f.ports.warnings).toContain(`rein: As suas mudanças sem commit em ${f.repo} não estão nas pastas dos membros.`);
  });

  it("warns once that uncommitted changes are not in the worktrees, and not when there are none", () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    expect(f.ports.warnings.filter((w) => w.includes('uncommitted'))).toEqual([]);
    const g = fixture();
    writeFileSync(join(g.repo, 'a.txt'), 'changed');
    start(g, teamFromPersonas(['developer', 'developer']));
    expect(g.ports.warnings.filter((w) => w.includes('uncommitted'))).toEqual([`rein: Your uncommitted changes in ${g.repo} are not in the members' folders.`]);
  });

  it("does not warn about rein's own files in a project that shows .rein/ to git", () => {
    const f = fixture();
    write(join(f.repo, '.rein', '.gitignore'), '# mine\n');
    sh(f.repo, 'add', '.rein');
    sh(f.repo, 'commit', '-q', '-m', 'show');
    installMemory(f.repo, { env: f.env, asked: true });
    expect(sh(f.repo, 'status', '--porcelain')).toContain('.claude/');
    start(f, teamFromPersonas(['developer']));
    expect(f.ports.warnings.filter((w) => w.includes('uncommitted'))).toEqual([]);
  });

  it('a start that fails at its second session leaves no worktree, no branch and no record', () => {
    const f = fixture();
    const first = f.ports.host.start.bind(f.ports.host);
    let calls = 0;
    f.ports.host.start = (id, spec) => {
      if (++calls === 2) throw new Error('tmux went away');
      return first(id, spec);
    };
    expect(() => start(f, teamFromPersonas(['developer', 'developer']))).toThrow(/tmux went away/);
    expect(reinBranches(f)).toEqual([]);
    expect(sh(f.repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree '))).toHaveLength(1);
    expect(worktreeRuns(f)).toEqual([]);
    expect(f.ports.runs.list()).toEqual([]);
    expect(f.ports.host.sessions.size).toBe(0);
  });

  it('keeps a worktree that holds work when its start fails, and says so', () => {
    const f = fixture();
    f.ports.host.start = (_id: string, spec: HostSpec) => {
      writeFileSync(join(spec.cwd, 'work.txt'), 'in progress');
      throw new Error('tmux went away');
    };
    expect(() => start(f, teamFromPersonas(['developer']))).toThrow(/tmux went away/);
    expect(reinBranches(f)).toHaveLength(1);
    expect(f.ports.warnings.some((w) => /kept .*developer-01/.test(w) && /holds work/.test(w))).toBe(true);
    expect(f.ports.runs.list()).toEqual([]);
  });

  it('moves on to the next run id when a branch or a worktrees folder of that id is left', () => {
    const f = fixture();
    const first = createRun(teamFromPersonas(['developer']), 'team', f.repo, {}, f.ports).run;
    sh(f.repo, 'branch', `rein/${first}/old`);
    const second = createRun(teamFromPersonas(['developer']), 'team', f.repo, {}, f.ports).run;
    expect(second).not.toBe(first);
    mkdirSync(join(runFolder(f, second), 'old'), { recursive: true });
    const third = createRun(teamFromPersonas(['developer']), 'team', f.repo, {}, f.ports).run;
    expect(third).not.toBe(second);
    // A folder left by a team from before the place could be chosen, under the state folder, takes its id too.
    mkdirSync(join(worktreesDir(third, f.env), 'old'), { recursive: true });
    expect(createRun(teamFromPersonas(['developer']), 'team', f.repo, {}, f.ports).run).not.toBe(third);
  });

  it("refuses to start in a folder Claude Code would ask about, and says which one to trust", () => {
    const f = fixture();
    const pkg = join(f.repo, 'pkg');
    (f.ports.claude as unknown as { untrusted: Set<string> }).untrusted.add(pkg);
    // Writers in worktrees and members that stay in the checkout alike: the store tells what trust means.
    for (const persona of ['developer', 'reviewer']) {
      expect(() => start(f, teamFromPersonas([persona]), pkg)).toThrow(`has not trusted the repository ${f.repo}`);
      expect(() => start(f, teamFromPersonas([persona]), pkg)).toThrow(`Run "claude" in ${f.repo} once`);
    }
    expect(reinBranches(f)).toEqual([]);
  });
});

describe("the lead's deny rules", () => {
  // It writes plans and notes in the project, and reads and writes what its members' folders hold (ADR 0004).
  it('cover no worktree and not the project, only its persona files', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    const args = leadArgs(theRun(f), catalog, undefined, undefined, f.ports);
    const settings = JSON.parse(args[args.indexOf('--settings') + 1]!) as { hooks: { PreToolUse?: unknown }; permissions: { deny: string[] } };
    expect(withoutSecretGuard(settings.hooks.PreToolUse)).toEqual([]);
    const edits = settings.permissions.deny.filter((rule) => rule.startsWith('Edit('));
    const covering = (path: string) => edits.filter((rule) => rule === `Edit(${absoluteRulePath(path)}/**)`);
    expect(covering(theRun(f).cwd)).toEqual([]);
    expect(covering(runFolder(f, theRun(f).run))).toEqual([]);
    expect(edits).toContain(`Edit(${absoluteRulePath(join(theRun(f).cwd, '.rein', 'personas'))}/**)`);
  });
});

describe('add', () => {
  it('gives a new writer a worktree under the lock, and a reviewer none', () => {
    const f = fixture();
    start(f, { members: [], dynamic: {} });
    const run = theRun(f);
    const dev = addMember(run, 'developer', {}, catalog, NOW, f.ports).member;
    const reviewer = addMember(run, 'reviewer', {}, catalog, NOW, f.ports).member;
    expect(existsSync(join(dev.worktree!.root, '.git'))).toBe(true);
    expect(dev.worktree!.branch).toBe(`rein/${run.run}/developer-01`);
    expect(f.ports.runs.read(run.run).members.find((m) => m.name === dev.name)!.worktree).toEqual(dev.worktree);
    expect(reviewer.worktree).toBeUndefined();
    expect(f.ports.host.starts.map((s) => s.spec.cwd)).toEqual([dev.worktree!.cwd, f.repo]);
  });

  it('fails, and records nothing, when the branch of the new member exists', () => {
    const f = fixture();
    start(f, { members: [], dynamic: {} });
    const run = theRun(f);
    sh(f.repo, 'branch', `rein/${run.run}/developer-01`);
    expect(() => addMember(run, 'developer', {}, catalog, NOW, f.ports)).toThrow(/developer-01: its worktree could not be created \(/);
    expect(f.ports.runs.read(run.run).members).toEqual([]);
    expect(f.ports.host.starts).toEqual([]);
  });

  it('brings a removed member back in a worktree made again from its own branch', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    const run = theRun(f);
    const dev = memberOf(f, 'developer-01');
    commit(dev.worktree!.root, 'work.txt', 'kept');
    sh(f.repo, 'worktree', 'unlock', dev.worktree!.root);
    rmSync(dev.worktree!.root, { recursive: true });
    f.ports.runs.update(run.run, (r) => {
      r.members[0]!.removedAt = NOW.toISOString();
    });
    f.ports.host.sessions.clear();
    const back = addMember(f.ports.runs.read(run.run), 'developer-01', {}, catalog, NOW, f.ports);
    expect(back.revived).toBe(true);
    expect(readFileSync(join(dev.worktree!.root, 'work.txt'), 'utf8')).toBe('kept');
  });

  it('brings back a member whose worktree and branch the sweep removed, in a new worktree off the base', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    const run = theRun(f);
    const dev = memberOf(f, 'developer-01');
    // Merged and clean: removed with the member, and the record forgets the worktree.
    removeMember(run, 'developer-01', () => undefined, {}, NOW, f.ports);
    sweepRun(run.run, f.ports, { members: ['developer-01'], leaving: true });
    expect(memberOf(f, 'developer-01').worktree).toBeUndefined();
    expect(existsSync(dev.worktree!.root)).toBe(false);
    f.ports.host.sessions.clear();
    const back = addMember(f.ports.runs.read(run.run), 'developer-01', {}, catalog, NOW, f.ports);
    expect(back.revived).toBe(true);
    expect(memberOf(f, 'developer-01').worktree).toEqual(dev.worktree);
    expect(existsSync(join(dev.worktree!.root, '.git'))).toBe(true);
    expect(f.ports.host.starts.at(-1)!.spec.cwd).toBe(dev.worktree!.cwd);
    expect(f.ports.host.starts.at(-1)!.spec.view).toEqual(viewOfMember('en'));
  });
});

describe('resume', () => {
  it('makes a worktree that is gone again from the member\'s branch, before its session starts', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    const run = theRun(f);
    const dev = memberOf(f, 'developer-01');
    commit(dev.worktree!.root, 'work.txt', 'kept');
    sh(f.repo, 'worktree', 'unlock', dev.worktree!.root);
    rmSync(dev.worktree!.root, { recursive: true });
    f.ports.host.sessions.clear();
    f.ports.host.starts.length = 0;
    resumeTeam(f.ports.runs.read(run.run), catalog, { interactive: false, now: NOW }, f.ports);
    expect(readFileSync(join(dev.worktree!.root, 'work.txt'), 'utf8')).toBe('kept');
    expect(f.ports.host.starts.map((s) => s.spec.cwd)).toEqual([dev.worktree!.cwd]);
    expect(f.ports.host.starts[0]!.spec.view).toEqual(viewOfMember('en'));
  });

  it('does not say that a worktree is gone when it makes it again with the member', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    const run = theRun(f);
    const dev = memberOf(f, 'developer-01');
    // As `stop` does with a merged worktree: folder and branch go.
    sweepRun(run.run, f.ports, { leaving: true });
    expect(existsSync(dev.worktree!.root)).toBe(false);
    f.ports.host.sessions.clear();
    f.ports.warnings.length = 0;
    resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
    expect(existsSync(join(dev.worktree!.root, '.git'))).toBe(true);
    expect(f.ports.warnings.join('\n')).not.toContain('worktree is gone');
  });

  it('says that a worktree is gone when its member is left running, so nothing makes it again', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    const dev = memberOf(f, 'developer-01');
    f.ports.claude.live.set(dev.session, 'idle');
    sh(f.repo, 'worktree', 'unlock', dev.worktree!.root);
    rmSync(dev.worktree!.root, { recursive: true });
    f.ports.warnings.length = 0;
    resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
    expect(existsSync(dev.worktree!.root)).toBe(false);
    expect(f.ports.warnings.filter((w) => w.includes('its worktree is gone'))).toHaveLength(1);
  });

  it('leaves a worktree that is there as it is, with the work in it', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    const dev = memberOf(f, 'developer-01');
    writeFileSync(join(dev.worktree!.root, 'wip.txt'), 'wip');
    f.ports.host.sessions.clear();
    resumeTeam(theRun(f), catalog, { interactive: false, now: NOW }, f.ports);
    expect(readFileSync(join(dev.worktree!.root, 'wip.txt'), 'utf8')).toBe('wip');
  });
});

describe('refresh', () => {
  function running(prepare: (f: Fixture) => void = () => {}): Fixture {
    const f = fixture();
    prepare(f);
    start(f, teamFromPersonas(['developer']));
    const dev = memberOf(f, 'developer-01');
    f.ports.claude.live.set(dev.session, 'idle');
    f.ports.claude.save(dev.worktree!.cwd, dev.session, 'conversation', NOW);
    const stop = f.ports.host.stop.bind(f.ports.host);
    f.ports.host.stop = (id) => {
      f.ports.claude.live.delete(dev.session);
      return stop(id);
    };
    f.ports.host.starts.length = 0;
    return f;
  }

  it('brings back the worktree of a member whose folder was deleted, and starts it there', () => {
    const f = running();
    const dev = memberOf(f, 'developer-01');
    commit(dev.worktree!.root, 'work.txt', 'kept');
    sh(f.repo, 'worktree', 'unlock', dev.worktree!.root);
    rmSync(dev.worktree!.root, { recursive: true });
    refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports);
    expect(readFileSync(join(dev.worktree!.root, 'work.txt'), 'utf8')).toBe('kept');
    expect(f.ports.host.starts.map((s) => s.spec.cwd)).toEqual([dev.worktree!.cwd]);
  });

  /**
   * A member whose worktree was deleted and whose branch sets a gateway, which rein asks about before a session
   * reads it. `answer` is given whether another command would find the run's lock taken at that moment.
   */
  function asked(answer: (f: Fixture, locked: boolean) => boolean): Fixture {
    // The records on disk: theirs is the lock another command waits for.
    const f = running((fixed) => void Object.assign(fixed.ports, { runs: realPorts(fixed.env).runs }));
    const dev = memberOf(f, 'developer-01');
    commit(dev.worktree!.root, '.claude/settings.json', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://gw.example' }, apiKeyHelper: 'cat /k' }));
    sh(f.repo, 'worktree', 'unlock', dev.worktree!.root);
    rmSync(dev.worktree!.root, { recursive: true });
    f.ports.ask = () => {
      let locked = false;
      try {
        withRunLock(theRun(f).run, () => undefined, { dir: stateDir(f.env), timeoutMs: 20 });
      } catch {
        locked = true;
      }
      return answer(f, locked);
    };
    return f;
  }
  const refreshDev = (f: Fixture) => refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports);

  it('asks about the files of a worktree made again with the run lock free, and then starts the member', () => {
    const seen: boolean[] = [];
    const f = asked((_, locked) => {
      seen.push(locked);
      return true;
    });
    refreshDev(f);
    expect(seen).toEqual([false]);
    expect(f.ports.host.starts.map((s) => s.spec.cwd)).toEqual([memberOf(f, 'developer-01').worktree!.cwd]);
  });

  it('does not start the member on a no', () => {
    const f = asked(() => false);
    expect(() => refreshDev(f)).toThrow(/Stopped, as you answered no\..*Run rein team resume after fixing it\./);
    expect(f.ports.host.starts).toEqual([]);
  });

  it('reads the record again after the answer: a team stopped meanwhile starts nobody', () => {
    const f = asked((now) => {
      now.ports.runs.update(theRun(now).run, (run) => void (run.stoppedAt = NOW.toISOString()));
      return true;
    });
    expect(() => refreshDev(f)).toThrow(/is stopped/);
    expect(f.ports.host.starts).toEqual([]);
  });

  it('reads the record again after the answer: a member removed meanwhile is not started', () => {
    const f = asked((now) => {
      now.ports.runs.update(theRun(now).run, (run) => void (run.members[0]!.removedAt = NOW.toISOString()));
      return true;
    });
    expect(() => refreshDev(f)).toThrow(/was removed/);
    expect(f.ports.host.starts).toEqual([]);
  });

  it('says what to do when the worktree cannot be made again, and does not start the member', () => {
    const f = running();
    const dev = memberOf(f, 'developer-01');
    sh(f.repo, 'worktree', 'unlock', dev.worktree!.root);
    rmSync(dev.worktree!.root, { recursive: true });
    // A hook that fails makes git report a failure after it made the worktree.
    mkdirSync(join(f.repo, '.git', 'hooks'), { recursive: true });
    writeFileSync(join(f.repo, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(f.repo, '.git', 'hooks', 'post-checkout'), 0o755);
    expect(() => refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports)).toThrow(
      /^developer-01: its worktree could not be created again \([\s\S]+\); run rein team resume after fixing it$/,
    );
    expect(f.ports.host.starts).toEqual([]);
  });

  it('does not stop the member when something else took the place of its worktree', () => {
    const f = running();
    const dev = memberOf(f, 'developer-01');
    sh(f.repo, 'worktree', 'unlock', dev.worktree!.root);
    rmSync(dev.worktree!.root, { recursive: true });
    mkdirSync(dev.worktree!.root, { recursive: true });
    writeFileSync(join(dev.worktree!.root, 'in-the-way.txt'), 'x');
    const stop = vi.spyOn(f.ports.host, 'stop');
    expect(() => refreshMembers(theRun(f), ['developer-01'], {}, catalog, f.ports)).toThrow('developer-01: git does not confirm');
    expect(stop).not.toHaveBeenCalled();
    expect(f.ports.host.starts).toEqual([]);
  });
});

describe('a team definition', () => {
  it('takes worktrees as a boolean', () => {
    const personas = new Set(['developer', 'lead']);
    expect(validateTeam({ ...teamFromPersonas(['developer']), worktrees: false }, personas)).toEqual([]);
    expect(() => validateTeam({ ...teamFromPersonas(['developer']), worktrees: 'no' as unknown as boolean }, personas)).toThrow(UsageError);
  });
});

describe('worktree safety (SP-10)', () => {
  const failingHook = (f: Fixture, code: number) => {
    const file = join(f.repo, '.git', 'hooks', 'post-checkout');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, `#!/bin/sh\nexit ${code}\n`);
    chmodSync(file, 0o755);
  };

  it('runs in the shared folder in a repository without a commit, like a detached HEAD', () => {
    const f = fixture();
    const fresh = join(f.base, 'fresh');
    mkdirSync(fresh);
    sh(fresh, 'init', '-q', '-b', 'main');
    start(f, teamFromPersonas(['developer']), fresh);
    expect(theRun(f).options.worktrees).toBeUndefined();
    expect(memberOf(f, 'developer-01').worktree).toBeUndefined();
    expect(f.ports.host.starts.map((s) => s.spec.cwd)).toEqual([fresh]);
  });

  it('takes the branch as the base even when a tag has the same name', () => {
    const f = fixture();
    sh(f.repo, 'tag', 'main', 'HEAD');
    start(f, teamFromPersonas(['developer']));
    expect(theRun(f).options.worktrees).toEqual({ base: 'main', dir: expect.any(String), mount: expect.any(String) });
  });

  it('removes what a failed add made, so the same member can be added again', () => {
    const f = fixture();
    start(f, { members: [], dynamic: {} });
    const run = theRun(f);
    failingHook(f, 1);
    expect(() => addMember(run, 'developer', {}, catalog, NOW, f.ports)).toThrow(/developer-01: its worktree could not be created/);
    expect(reinBranches(f)).toEqual([]);
    expect(sh(f.repo, 'worktree', 'list', '--porcelain')).not.toContain('developer-01');
    expect(existsSync(join(runFolder(f, run.run), 'developer-01'))).toBe(false);
    failingHook(f, 0);
    const dev = addMember(f.ports.runs.read(run.run), 'developer', {}, catalog, NOW, f.ports).member;
    expect(dev.name).toBe('developer-01');
    expect(existsSync(join(dev.worktree!.root, '.git'))).toBe(true);
  });

  it("makes a worktree gone again without touching the user's own worktree that is missing", () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    const run = theRun(f);
    const dev = memberOf(f, 'developer-01');
    const mine = join(f.base, 'usb', 'mine');
    sh(f.repo, 'worktree', 'add', '-q', '-b', 'mine', mine);
    rmSync(join(f.base, 'usb'), { recursive: true });
    sh(f.repo, 'worktree', 'unlock', dev.worktree!.root);
    rmSync(dev.worktree!.root, { recursive: true });
    f.ports.host.sessions.clear();
    resumeTeam(f.ports.runs.read(run.run), catalog, { interactive: false, now: NOW }, f.ports);
    expect(existsSync(join(dev.worktree!.root, '.git'))).toBe(true);
    expect(worktrees(f.repo)).toContain(mine);
  });

  it('records the physical folder of a worktree when the home folder is reached through a link', () => {
    const f = fixture();
    const real = join(f.base, 'real-home');
    mkdirSync(join(real, '.claude'), { recursive: true });
    symlinkSync(real, join(f.base, 'link-home'), 'junction');
    stubHome(join(f.base, 'link-home'));
    saveAllProjectsChoice(f.env, { dir: join(f.base, 'link-home', 'rein'), mount: '/' });
    start(f, teamFromPersonas(['developer']));
    const dev = memberOf(f, 'developer-01');
    expect(dev.worktree!.root.startsWith(realpathSync(real))).toBe(true);
    expect(dev.worktree!.cwd.startsWith(realpathSync(real))).toBe(true);
    expect(existsSync(join(dev.worktree!.root, '.git'))).toBe(true);
  });
});

describe('a member brought back goes back to where it worked (ADR 0010)', () => {
  const remove = (f: Fixture, name: string) => {
    removeMember(theRun(f), name, undefined, {}, undefined, f.ports);
    sweepRun(theRun(f).run, f.ports, { members: [name], leaving: true });
  };
  const add = (f: Fixture, name: string) => {
    f.ports.host.starts.length = 0;
    addMember(theRun(f), name, {}, catalog, undefined, f.ports);
  };

  it('to the same worktree path after the sweep took the worktree away', () => {
    const f = fixture();
    start(f, teamFromPersonas(['developer']));
    const path = memberOf(f, 'developer-01').worktree!.cwd;
    remove(f, 'developer-01');
    expect(memberOf(f, 'developer-01')).toMatchObject({ workedIn: path });
    expect(memberOf(f, 'developer-01').worktree).toBeUndefined();
    add(f, 'developer-01');
    expect(memberOf(f, 'developer-01').worktree!.cwd).toBe(path);
    expect(Object.values(startedIn(f))).toEqual([path]);
  });

  it('to the shared folder when it never had a worktree, even once the run has a base', () => {
    const f = fixture();
    start(f, { ...teamFromPersonas(['developer']), worktrees: false });
    remove(f, 'developer-01');
    f.ports.runs.update(theRun(f).run, (run) => {
      run.options.worktrees = { base: 'main' };
    });
    add(f, 'developer-01');
    expect(memberOf(f, 'developer-01').worktree).toBeUndefined();
    expect(Object.values(startedIn(f))).toEqual([f.repo]);
  });
});
