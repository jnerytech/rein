import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UsageError } from '../../src/args.js';
import { formatCommand } from '../../src/command.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { addMember } from '../../src/team/add.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { runMemberSession } from '../../src/team/launch.js';
import type { HostSpec } from '../../src/team/host.js';
import { type TeamRun } from '../../src/team/registry.js';
import { resumeTeam } from '../../src/team/resume.js';
import { claimNewRun } from '../../src/team/run-factory.js';
import { planStart, requireTrusted, startTeam } from '../../src/team/start.js';
import { runPlan } from '../../src/team/plan.js';
import { TmuxHost } from '../../src/team/tmux-host.js';
import { isFolderTrusted } from '../../src/team/trust.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// Where a member works is `memberCwd(run, member)`: its worktree's folder when the record has one
// (ADR 0005), else the run's. Nothing makes a worktree yet, so each test writes one into the record.

const CWD = '/repos/imgx';
const NOW = new Date('2026-12-10T12:00:00Z');
const LATER = new Date('2026-12-10T13:00:00Z');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const ENV = { REIN_LANG: 'en', PATH: '/usr/bin:/bin' };
const WORKTREE = { root: '/state/worktrees/imgx-team-01/reviewer-01', cwd: '/state/worktrees/imgx-team-01/reviewer-01/pkg', branch: 'rein/imgx-team-01/reviewer-01' };

/** A claimed run whose reviewer works in a worktree and whose tester does not. */
function withWorktree(ports: FakePorts, now = NOW): TeamRun {
  const run = claimNewRun(teamFromPersonas(['tester', 'reviewer']), 'team', CWD, { now }, ports);
  return ports.runs.update(run.run, (r) => {
    r.members.find((m) => m.name === 'reviewer-01')!.worktree = WORKTREE;
  }).run;
}

/** A tmux host that never reaches tmux: what it would start is recorded instead. */
class RecordingTmux extends TmuxHost {
  readonly started: { id: string; spec: HostSpec }[] = [];
  override probe(): 'absent' {
    return 'absent';
  }
  override start(id: string, spec: HostSpec): 'started' {
    this.started.push({ id, spec });
    return 'started';
  }
}

const startedIn = (ports: FakePorts) => Object.fromEntries(ports.host.starts.map((s) => [s.id.split('-').slice(-2).join('-'), s.spec.cwd]));

describe("a member's folder", () => {
  it('start: each member starts in its own folder, the others in the run\'s', () => {
    const ports = fakePorts(NOW, ENV);
    const run = withWorktree(fakePorts(NOW, ENV));
    runPlan(planStart(run, catalog, ports), ports);
    expect(startedIn(ports)).toEqual({ 'tester-01': CWD, 'reviewer-01': WORKTREE.cwd });
  });

  it('start: --print-cmd shows the member\'s folder', () => {
    const ports = fakePorts(NOW, ENV);
    const run = withWorktree(fakePorts(NOW, ENV));
    const shown = { ...ports, host: new RecordingTmux() };
    runPlan(planStart(run, catalog, shown), shown);
    const lines = shown.host.started.flatMap(({ id, spec }) => new TmuxHost().describeStart(id, spec).map(([bin, ...args]) => formatCommand(bin!, args)));
    expect(lines.filter((l) => l.includes(` -c ${WORKTREE.cwd} `))).toHaveLength(1);
    expect(lines.filter((l) => l.includes(` -c ${CWD} `))).toHaveLength(1);
  });

  it('the member\'s own process chdirs into it, and resumes the conversation saved there', () => {
    const ports = fakePorts(NOW, ENV);
    const run = withWorktree(ports);
    // The same session saved under the run's folder is another conversation: never resumed.
    ports.claude.save(CWD, 'imgx-team-01-reviewer-01', 'conv-in-run-folder', LATER);
    ports.claude.save(WORKTREE.cwd, 'imgx-team-01-reviewer-01', 'conv-in-worktree', LATER);

    runMemberSession(run.run, 'reviewer-01', catalog, undefined, ports);

    expect(ports.chdirs).toEqual([WORKTREE.cwd]);
    const { args } = ports.execs[0]!;
    expect(args[args.indexOf('--resume') + 1]).toBe('conv-in-worktree');
  });

  it('resume: members brought back start in their own folders', () => {
    const ports = fakePorts(LATER, ENV);
    const run = withWorktree(ports, NOW);
    for (const m of run.members) {
      ports.host.start(m.tmux, { cwd: '/', argv: ['old'], env: {} });
      ports.host.exit(m.tmux);
    }
    ports.host.starts.length = 0;
    resumeTeam(run, catalog, { interactive: true }, ports);
    expect(startedIn(ports)).toEqual({ 'tester-01': CWD, 'reviewer-01': WORKTREE.cwd });
  });

  it('add: a member brought back starts in its own folder', () => {
    const ports = fakePorts(NOW, ENV);
    const run = withWorktree(ports);
    startTeam(teamFromPersonas(['tester']), 'other', catalog, { cwd: CWD }, ports);
    removeMember(run, 'reviewer-01', undefined, {}, NOW, ports);
    ports.host.starts.length = 0;
    addMember(ports.runs.read(run.run), 'reviewer-01', {}, catalog, LATER, ports);
    expect(startedIn(ports)).toEqual({ 'reviewer-01': WORKTREE.cwd });
  });
});

describe('trust of a member\'s folder (ADR 0005, S3)', () => {
  /** A real repository with a worktree of it elsewhere, and the store answering from a config that trusts what it is given. */
  function repo() {
    const base = realpathSync(tmpDir('rein-trust-wt-'));
    const root = join(base, 'shop');
    mkdirSync(join(root, 'pkg'), { recursive: true });
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' });
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'init');
    const worktree = join(base, 'worktrees', 'dev');
    git(root, 'worktree', 'add', '-q', '-b', 'rein/dev', worktree);
    mkdirSync(join(worktree, 'pkg'), { recursive: true });
    const ports = fakePorts(NOW, ENV);
    const trust = (...folders: string[]) => {
      const config = join(base, '.claude.json');
      writeFileSync(config, JSON.stringify({ projects: Object.fromEntries(folders.map((f) => [f, { hasTrustDialogAccepted: true }])) }));
      ports.claude.isTrusted = (cwd) => isFolderTrusted(cwd, config);
    };
    trust(root);
    return { base, root, worktree, ports, trust };
  }

  it('accepts a worktree of a trusted repository, though the worktree itself is not trusted', () => {
    const { worktree, ports } = repo();
    expect(() => requireTrusted(worktree, ports)).not.toThrow();
    expect(() => requireTrusted(join(worktree, 'pkg'), ports)).not.toThrow();
  });

  it('accepts the trusted repository root and its subfolders', () => {
    const { root, ports } = repo();
    expect(() => requireTrusted(root, ports)).not.toThrow();
    expect(() => requireTrusted(join(root, 'pkg'), ports)).not.toThrow();
  });

  it('refuses a folder outside git that nothing trusts', () => {
    const { base, ports } = repo();
    const elsewhere = join(base, 'elsewhere');
    mkdirSync(elsewhere);
    expect(() => requireTrusted(elsewhere, ports)).toThrow(UsageError);
    expect(() => requireTrusted(elsewhere, ports)).toThrow(`Run "claude" in ${elsewhere} once`);
  });

  it('refuses a repository trusted only through a subfolder or a parent, and says to trust its root', () => {
    const { base, root, worktree, ports, trust } = repo();
    for (const entry of [join(root, 'pkg'), base]) {
      trust(entry);
      for (const cwd of [root, join(root, 'pkg'), worktree]) {
        expect(() => requireTrusted(cwd, ports)).toThrow(UsageError);
        expect(() => requireTrusted(cwd, ports)).toThrow(`has not trusted the repository ${root}`);
        expect(() => requireTrusted(cwd, ports)).toThrow(`Run "claude" in ${root} once, accept`);
      }
    }
  });
});
