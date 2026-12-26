/** A team of one developer in a real repository, and the commands tried on its worktree (ADR 0005, section 9.5). */
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeCommand, stopRun } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, startTeam } from '../../src/team/launch.js';
import { prune } from '../../src/team/prune.js';
import { fsRunStore, stateDir, type TeamRun } from '../../src/team/registry.js';
import { sweepRun } from '../../src/team/sweep.js';
import { realGit } from '../../src/git-port.js';
import { fakePorts, type FakePorts } from './ports.js';
import { stubHome } from './machine.js';
import { GIT_ENV, sh, write } from './repo.js';
import { tmpDir } from './tmp.js';

export const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
export const NOW = new Date('2026-12-23T12:00:00Z');
export const MEMBER = 'developer-01';

export interface Fixture {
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
export function fixture(before: (repo: string) => void = () => {}): Fixture {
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

export const theRun = (f: Fixture): TeamRun => f.ports.runs.list()[0]!;
/** A git setting whose command would make the marker. */
export const command = (f: Fixture): string => `touch '${f.marker}';false`;
export const config = (file: string, key: string, value: string): void => void sh(dirname(file), 'config', '--file', file, key, value);

/** Writes over one of git's own files; on Windows the `.git` of a worktree is hidden and cannot be opened for writing. */
export function rewrite(file: string, text: string): void {
  rmSync(file);
  writeFileSync(file, text);
}

/** The `.git` of the worktree names another folder than git's own for it. */
export function otherGitDir(f: Fixture): void {
  const other = join(f.wt, '.other');
  sh(f.base, 'init', '-q', '--bare', other);
  config(join(other, 'config'), 'core.bare', 'false');
  config(join(other, 'config'), 'core.worktree', f.wt);
  config(join(other, 'config'), 'core.fsmonitor', command(f));
  rewrite(join(f.wt, '.git'), `gitdir: ${other}\n`);
}

/** git's folder for the worktree names another repository than the user's. */
export function otherCommonDir(f: Fixture): void {
  const other = join(f.wt, '.other');
  cpSync(join(f.repo, '.git'), other, { recursive: true });
  config(join(other, 'config'), 'core.fsmonitor', command(f));
  writeFileSync(join(f.admin, 'commondir'), `${other}\n`);
}

/** A repository inside the worktree, committed there as git records one. */
export function inner(f: Fixture): string {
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

export function innerMonitor(f: Fixture): void {
  config(join(inner(f), '.git', 'config'), 'core.fsmonitor', command(f));
}

export function innerFilter(f: Fixture): void {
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

export const COMMANDS: [string, (f: Fixture) => unknown][] = [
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
export function tried(run: () => unknown): void {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(Error);
  }
}

/** Keeps what rein prints out of the output of the test file that calls this, and undoes what its tests stubbed. */
export function quietConsole(): void {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
}
