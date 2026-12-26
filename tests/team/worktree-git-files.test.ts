import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeCommand, stopRun } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { prune } from '../../src/team/prune.js';
import { fsRunStore, stateDir, type TeamRun } from '../../src/team/registry.js';
import { describeEntry, sweepRun } from '../../src/team/sweep.js';
import { realGit } from '../../src/git-port.js';
import { inWorktree } from '../../src/team/worktree.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { FILE_LINKS, stubHome } from '../fakes/machine.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0005, section 9.5: rein runs git in a member's worktree only when it is the one rein made, with
// the commands that git's settings can name switched off, and it does not look into a repository inside it.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-23T12:00:00Z');
const MEMBER = 'developer-01';

interface Fixture {
  base: string;
  repo: string;
  ports: FakePorts;
  warnings: string[];
  run: string;
  /** The member's worktree. */
  wt: string;
  /** git's folder for it, in the repository. */
  admin: string;
  /** The file a command named in git's settings would make. */
  marker: string;
}

/** A team of one developer in a real repository; `before` changes the repository before the team starts. */
function fixture(before: (repo: string) => void = () => {}): Fixture {
  const base = realpathSync(tmpDir('rein-gitfiles-'));
  const repo = join(base, 'shop');
  mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  write(join(repo, 'a.txt'), 'a');
  before(repo);
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-q', '-m', 'a');
  const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config') };
  stubHome(join(base, 'home'));
  mkdirSync(join(base, 'home'));
  const ports = fakePorts(NOW, env);
  ports.git = realGit(env);
  Object.assign(ports, { runs: fsRunStore({ dir: stateDir(env) }) });
  const warnings: string[] = [];
  ports.out.warn = (line: string) => warnings.push(line);
  startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: repo }, ports);
  ports.host.starts.length = 0;
  const run = ports.runs.list()[0]!;
  const wt = run.members.find((m) => m.name === MEMBER)!.worktree!.root;
  const admin = readFileSync(join(wt, '.git'), 'utf8').trim().slice('gitdir: '.length);
  return { base, repo, ports, warnings, run: run.run, wt, admin, marker: join(base, 'ran') };
}

const theRun = (f: Fixture): TeamRun => f.ports.runs.list()[0]!;
/** A git setting whose command would make the marker. */
const command = (f: Fixture): string => `touch '${f.marker}';false`;
const config = (file: string, key: string, value: string): void => void sh(dirname(file), 'config', '--file', file, key, value);

/** Writes over one of git's own files; on Windows the `.git` of a worktree is hidden and cannot be opened for writing. */
function rewrite(file: string, text: string): void {
  rmSync(file);
  writeFileSync(file, text);
}

/** The `.git` of the worktree names another folder than git's own for it. */
function otherGitDir(f: Fixture): void {
  const other = join(f.wt, '.other');
  sh(f.base, 'init', '-q', '--bare', other);
  config(join(other, 'config'), 'core.bare', 'false');
  config(join(other, 'config'), 'core.worktree', f.wt);
  config(join(other, 'config'), 'core.fsmonitor', command(f));
  rewrite(join(f.wt, '.git'), `gitdir: ${other}\n`);
}

/** git's folder for the worktree names another repository than the user's. */
function otherCommonDir(f: Fixture): void {
  const other = join(f.wt, '.other');
  cpSync(join(f.repo, '.git'), other, { recursive: true });
  config(join(other, 'config'), 'core.fsmonitor', command(f));
  writeFileSync(join(f.admin, 'commondir'), `${other}\n`);
}

/** A repository inside the worktree, committed there as git records one. */
function inner(f: Fixture): string {
  const dir = join(f.wt, 'inner');
  sh(f.base, 'init', '-q', '-b', 'main', dir);
  write(join(dir, 'f'), 'f');
  write(join(dir, '.gitattributes'), 'f filter=z\n');
  sh(dir, 'add', '.');
  sh(dir, 'commit', '-q', '-m', 'f');
  sh(f.wt, 'add', 'inner');
  sh(f.wt, 'commit', '-q', '-m', 'inner');
  sh(f.repo, 'merge', '-q', '--ff-only', `rein/${f.run}/${MEMBER}`);
  return dir;
}

function innerMonitor(f: Fixture): void {
  config(join(inner(f), '.git', 'config'), 'core.fsmonitor', command(f));
}

function innerFilter(f: Fixture): void {
  const dir = inner(f);
  config(join(dir, '.git', 'config'), 'filter.z.clean', `touch '${f.marker}';cat`);
  // A change of the same size, so that git has to read the file.
  write(join(dir, 'f'), 'g');
}

/** Closes the team's sessions, as they are before a prune or a resume. */
const closed = (f: Fixture): true => {
  f.ports.host.sessions.clear();
  return true;
};

const COMMANDS: [string, (f: Fixture) => unknown][] = [
  ['sweep', (f) => sweepRun(f.run, f.ports)],
  ['stop', (f) => stopRun(theRun(f), f.ports)],
  ['prune --dry-run', (f) => closed(f) && prune({ runs: [f.run], all: false, yes: true, dryRun: true, discard: false }, { cwd: f.repo, interactive: false, ports: f.ports })],
  ['prune --discard', (f) => closed(f) && prune({ runs: [f.run], all: false, yes: true, dryRun: false, discard: true }, { cwd: f.repo, interactive: false, ports: f.ports })],
  ['remove', (f) => removeCommand(theRun(f), MEMBER, false, f.ports)],
  ['remove --discard', (f) => removeCommand(theRun(f), MEMBER, true, f.ports)],
  ['resume', (f) => closed(f) && resumeTeam(theRun(f), catalog, {}, f.ports)],
  ['refresh', (f) => refreshMembers(theRun(f), [MEMBER], { force: true }, catalog, f.ports)],
  ['add', (f) => {
    removeCommand(theRun(f), MEMBER, false, f.ports);
    addMember(theRun(f), MEMBER, {}, catalog, NOW, f.ports);
  }],
];

/** Runs the command; a refusal is an answer too. */
function tried(run: () => unknown): void {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(Error);
  }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('git in a worktree that is no longer the one rein made', () => {
  const changes: [string, (f: Fixture) => void][] = [
    ['its .git names another folder', otherGitDir],
    ["git's folder for it names another repository", otherCommonDir],
  ];
  for (const [what, change] of changes) {
    it.each(COMMANDS)(`does not run when ${what}: %s keeps the worktree`, (_name, run) => {
      const f = fixture();
      change(f);
      tried(() => run(f));
      expect(existsSync(f.marker)).toBe(false);
      expect(existsSync(join(f.wt, 'a.txt'))).toBe(true);
    });
  }

  it('says so, and lets the sweep and the starts go on once the folder is moved away', () => {
    const f = fixture();
    otherGitDir(f);
    const [entry] = sweepRun(f.run, f.ports);
    expect(entry).toMatchObject({ outcome: 'kept', refused: true, note: expect.stringContaining('git worktree repair') });
    sh(f.repo, 'worktree', 'repair', f.wt);
    expect(sweepRun(f.run, f.ports)[0]).toMatchObject({ outcome: 'kept', work: '1 changed file' });
  });
});

describe('a repository inside a worktree', () => {
  for (const [which, change] of [['case 1', innerMonitor], ['case 2', innerFilter]] as const) {
    it.each(COMMANDS)(`is not looked into, ${which}: %s keeps the worktree`, (_name, run) => {
      const f = fixture();
      change(f);
      tried(() => run(f));
      expect(existsSync(f.marker)).toBe(false);
    });
  }

  it.each(COMMANDS.filter(([name]) => !name.includes('discard')))('counts as work: %s keeps the worktree', (_name, run) => {
    const f = fixture();
    inner(f);
    tried(() => run(f));
    expect(existsSync(join(f.wt, 'inner', 'f'))).toBe(true);
  });

  it('says how to clean it by hand, and neither way touches the submodules of your checkout', () => {
    const f = fixture((repo) => {
      const source = join(repo, '..', 'source');
      sh(repo, 'init', '-q', '-b', 'main', source);
      write(join(source, 's'), 's');
      sh(source, 'add', 's');
      sh(source, 'commit', '-q', '-m', 's');
      sh(repo, 'submodule', 'add', '-q', source, 'sub');
    });
    const line = (): string => describeEntry(sweepRun(f.run, f.ports)[0]!, 'main');
    sh(f.repo, 'config', 'submodule.sub.update', 'rebase');
    sh(f.wt, 'submodule', 'update', '--init', '-q');
    const yours = sh(f.repo, 'config', '--local', '--get-regexp', '^submodule');
    expect(line()).toMatch(/kept in progress .*ask developer-01 to commit and push .*empty the submodule's folder.*deletes what was not pushed/);

    const folder = join(f.wt, 'sub');
    for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true, force: true });
    write(join(f.repo, 'b.txt'), 'b');
    sh(f.repo, 'add', 'b.txt');
    sh(f.repo, 'commit', '-q', '-m', 'b');
    expect(line()).toBe('developer-01: reset to main (merged); its worktree stays');

    removeCommand(theRun(f), MEMBER, false, f.ports);
    expect(existsSync(f.wt)).toBe(true);
    expect(f.warnings.join('\n')).toMatch(/git folder one left behind.*commit and push .*rein team remove developer-01 --discard \(or rein team prune --discard\)/);
    removeCommand(theRun(f), MEMBER, true, f.ports);
    expect(existsSync(f.wt)).toBe(false);
    expect(sh(f.repo, 'config', '--local', '--get-regexp', '^submodule')).toBe(yours);

    // `git submodule update` still moves the submodule in your checkout.
    const source = join(f.repo, '..', 'source');
    write(join(source, 't'), 't');
    sh(source, 'add', 't');
    sh(source, 'commit', '-q', '-m', 't');
    const next = sh(source, 'rev-parse', 'HEAD');
    sh(f.repo, 'update-index', '--cacheinfo', `160000,${next},sub`);
    sh(join(f.repo, 'sub'), 'fetch', '-q');
    sh(f.repo, 'submodule', 'update', '-q');
    expect(sh(join(f.repo, 'sub'), 'rev-parse', 'HEAD')).toBe(next);
  });

  it('is named by the sweep, and goes with --discard', () => {
    const f = fixture();
    inner(f);
    expect(sweepRun(f.run, f.ports)[0]).toMatchObject({ outcome: 'kept', work: '1 submodule checked out (inner)' });
    removeCommand(theRun(f), MEMBER, true, f.ports);
    expect(existsSync(f.wt)).toBe(false);
  });
});

describe("a worktree's own settings file", () => {
  /** The repository lets each worktree have settings of its own, which git reads for that worktree alone. */
  const withOwnSettings = (): Fixture => {
    const f = fixture((repo) => write(join(repo, 'f'), 'f'));
    sh(f.repo, 'config', 'extensions.worktreeConfig', 'true');
    config(join(f.admin, 'config.worktree'), 'filter.z.clean', `touch '${f.marker}';cat`);
    write(join(f.wt, '.gitattributes'), 'f filter=z\n');
    write(join(f.wt, 'f'), 'g');
    return f;
  };

  it.each(COMMANDS)('keeps git out when it has other keys than a sparse checkout writes: %s keeps the worktree', (_name, run) => {
    const f = withOwnSettings();
    tried(() => run(f));
    expect(existsSync(f.marker)).toBe(false);
    expect(existsSync(join(f.wt, 'a.txt'))).toBe(true);
  });

  it('names the key, not its value', () => {
    const f = withOwnSettings();
    const [entry] = sweepRun(f.run, f.ports);
    expect(entry).toMatchObject({ outcome: 'kept', refused: true, note: expect.stringContaining('filter.z.clean') });
    expect(entry!.note).not.toContain('touch');
  });
});

describe('settings that git copied from your checkout', () => {
  /** A team whose user has settings of their own in the checkout, which git copies into each new worktree. */
  const copied = (...settings: [string, string][]): Fixture => {
    const f = fixture((repo) => {
      sh(repo, 'config', 'extensions.worktreeConfig', 'true');
      for (const [key, value] of settings) sh(repo, 'config', '--worktree', '--add', key, value);
    });
    expect(readFileSync(join(f.admin, 'config.worktree'), 'utf8')).toContain('=');
    return f;
  };
  const swept = (f: Fixture) => sweepRun(f.run, f.ports)[0];
  const refused = (key: string) => ({ outcome: 'kept', refused: true, note: expect.stringContaining(key) });

  it('are accepted: the member starts, and its worktree is swept and removed', async () => {
    const f = copied(['user.email', 'work@b.invalid'], ['rein.list', 'one'], ['rein.list', 'two']);
    await runMemberSession(f.run, MEMBER, catalog, undefined, f.ports);
    expect(f.ports.execs).toHaveLength(2); // The lead's own start, then this one.
    expect(swept(f)).toMatchObject({ outcome: 'unchanged' });
    removeCommand(theRun(f), MEMBER, false, f.ports);
    expect(existsSync(f.wt)).toBe(false);
  });

  it.each([
    ['another value', (f: Fixture) => config(join(f.admin, 'config.worktree'), 'user.email', 'other@b.invalid')],
    ['one value more', (f: Fixture) => void sh(f.repo, 'config', '--file', join(f.admin, 'config.worktree'), '--add', 'user.email', 'work@b.invalid')],
    ['a value your checkout has no longer', (f: Fixture) => void sh(f.repo, 'config', '--worktree', 'user.email', 'new@b.invalid')],
  ])('are compared with your checkout as it is now: %s is refused', (_what, change) => {
    const f = copied(['user.email', 'work@b.invalid']);
    change(f);
    expect(swept(f)).toMatchObject(refused('user.email'));
  });

  it('never count for core.worktree, which git does not copy', () => {
    const f = copied(['user.email', 'work@b.invalid']);
    sh(f.repo, 'config', '--worktree', 'core.worktree', f.repo);
    config(join(f.admin, 'config.worktree'), 'core.worktree', f.repo);
    expect(swept(f)).toMatchObject(refused('core.worktree'));
  });

  it('count for an include with a full path, and not for one read from the folder of each file', () => {
    const full = tmpDir('rein-include-');
    write(join(full, 'extra'), '[user]\n\tname = w\n');
    expect(swept(copied(['include.path', join(full, 'extra')]))).toMatchObject({ outcome: 'unchanged' });
    expect(swept(copied(['include.path', 'extra']))).toMatchObject(refused('include.path'));
  });
});

describe('git in a worktree rein made', () => {
  /** A setting of the user's that names a program by a path inside the worktree. */
  const userSetting = (key: string, value: string) => (repo: string) => {
    write(join(repo, '.gitignore'), '.tools/\n');
    sh(repo, 'config', key, value);
  };
  const tool = (f: Fixture, name: string): void => {
    const file = join(f.wt, '.tools', name);
    write(file, `#!/bin/sh\ntouch '${f.marker}'\n`);
    chmodSync(file, 0o755);
  };

  it.each([
    ['core.hooksPath', '.tools', 'post-merge'],
    ['core.fsmonitor', '.tools/monitor', 'monitor'],
  ])('leaves %s out', (key, value, name) => {
    const f = fixture(userSetting(key, value));
    tool(f, name);
    write(join(f.repo, 'b.txt'), 'b');
    sh(f.repo, 'add', 'b.txt');
    sh(f.repo, 'commit', '-q', '-m', 'b');
    expect(sweepRun(f.run, f.ports)[0]).toMatchObject({ outcome: 'reset' });
    expect(existsSync(f.marker)).toBe(false);
  });
});

describe('the worktrees rein made are the ones it works in', () => {
  const removed = (f: Fixture): void => {
    removeCommand(theRun(f), MEMBER, false, f.ports);
    expect(existsSync(f.wt)).toBe(false);
  };

  it('cleans a worktree as git made it', () => {
    removed(fixture());
  });

  it('accepts relative paths between the worktree and its repository', () => {
    const f = fixture();
    rewrite(join(f.wt, '.git'), `gitdir: ${relative(f.wt, f.admin)}\n`);
    writeFileSync(join(f.admin, 'gitdir'), `${relative(f.admin, join(f.wt, '.git'))}\n`);
    expect(inWorktree(f.ports.git, { repo: f.repo, path: f.wt }, ['rev-parse', '--show-toplevel']).ok).toBe(true);
  });

  it('accepts a folder git numbered because the name was taken', () => {
    const f = fixture((repo) => write(join(repo, 'keep'), ''));
    removeCommand(theRun(f), MEMBER, false, f.ports);
    const mine = join(f.base, 'mine', MEMBER);
    sh(f.repo, 'worktree', 'add', '-q', '-b', 'mine', mine);
    addMember(theRun(f), MEMBER, {}, catalog, NOW, f.ports);
    expect(readFileSync(join(f.wt, '.git'), 'utf8').trim()).toMatch(/developer-011$/);
    expect(sweepRun(f.run, f.ports)[0]).toMatchObject({ outcome: 'unchanged' });
  });

  it.skipIf(!FILE_LINKS)("accepts a repository whose .git is a link to a folder somewhere else", () => {
    const f = fixture((repo) => {
      renameSync(join(repo, '.git'), join(repo, '..', 'shop-git'));
      symlinkSync(join(repo, '..', 'shop-git'), join(repo, '.git'), 'dir');
    });
    removed(f);
  });

  it('cleans a worktree with a sparse checkout, whose settings are in its own file', () => {
    const f = fixture((repo) => write(join(repo, 'd', 'e'), 'e'));
    sh(f.wt, 'sparse-checkout', 'set', '--cone', '--sparse-index', 'd');
    expect(existsSync(join(f.admin, 'config.worktree'))).toBe(true);
    removed(f);
  });
});
