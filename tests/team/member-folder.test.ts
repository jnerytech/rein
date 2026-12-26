import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UsageError } from '../../src/args.js';
import { fsClaudeStore } from '../../src/claude-store.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { addMember } from '../../src/team/add.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { runMemberSession } from '../../src/team/launch.js';
import type { HostSpec, SessionHost } from '../../src/team/host.js';
import { refreshMembers } from '../../src/team/refresh.js';
import { type TeamRun } from '../../src/team/registry.js';
import { resumeTeam } from '../../src/team/resume.js';
import { planStart, startTeam } from '../../src/team/start.js';
import { requireTrusted } from '../../src/team/start-checks.js';
import { describePlan, runPlan } from '../../src/team/plan.js';
import { TmuxHost } from '../../src/team/tmux-host.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { fakeMemberArgv } from '../fakes/fake-host.js';
import { claudeKey } from '../fakes/claude-key.js';
import { tmpDir } from '../fakes/tmp.js';
import { claimNewRun } from '../fakes/claim-run.js';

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
    const lines = describePlan(planStart(run, catalog, ports), { ...ports, host: new TmuxHost() });
    expect(lines.filter((l) => l.startsWith(`(cd ${WORKTREE.cwd} && tmux new-session `))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith(`(cd ${CWD} && tmux new-session `))).toHaveLength(1);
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
      ports.host.start(m.host.id, { cwd: '/', argv: fakeMemberArgv(run.run, m.name), env: {} });
      ports.host.exit(m.host.id);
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
    const base = realpathSync.native(tmpDir('rein-trust-wt-'));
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
      writeFileSync(config, JSON.stringify({ projects: Object.fromEntries(folders.map((f) => [claudeKey(f), { hasTrustDialogAccepted: true }])) }));
      ports.claude.isTrusted = (cwd) => fsClaudeStore(process.env, { configPath: config }).isTrusted(cwd);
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

describe("a member's folder that is gone", () => {
  /** A run whose reviewer works in `pkg` of a worktree, all in real folders; the folder is deleted by the caller. */
  function real() {
    const base = realpathSync(tmpDir('rein-gone-'));
    const cwd = join(base, 'project');
    const root = join(base, "a b'c", 'reviewer-01');
    const worktree = { root, cwd: join(root, 'pkg'), branch: WORKTREE.branch };
    mkdirSync(cwd, { recursive: true });
    mkdirSync(worktree.cwd, { recursive: true });
    const ports = fakePorts(NOW, ENV);
    const claimed = claimNewRun(teamFromPersonas(['reviewer', 'tester']), 'team', cwd, { now: NOW }, ports);
    const run = ports.runs.update(claimed.run, (r) => {
      r.members.find((m) => m.name === 'reviewer-01')!.worktree = worktree;
    }).run;
    return { base, cwd, ports, run, worktree };
  }

  // A shell runs what is printed; tmux is a script that writes down the folder it was started in.
  it.skipIf(process.platform === 'win32')('--print-cmd pasted starts each member in its folder and leaves the shell in yours', () => {
    const { base, cwd, ports, run, worktree } = real();
    const bin = join(base, 'bin');
    const log = join(base, 'started');
    mkdirSync(bin);
    writeFileSync(join(bin, 'tmux'), '#!/bin/sh\nif [ "$1" = new-session ]; then pwd >> "$LOG"; fi\n', { mode: 0o755 });
    const lines = describePlan(planStart(run, catalog, ports), { ...ports, host: new TmuxHost() });
    const pasted = [...lines.filter((l) => l.startsWith('(cd ') || l.startsWith('tmux ')), 'pwd'].join('\n');
    const paste = () => execFileSync('sh', ['-c', pasted], { cwd, env: { PATH: `${bin}:/usr/bin:/bin`, LOG: log }, encoding: 'utf8', stdio: 'pipe' });
    const startedInFolders = () => readFileSync(log, 'utf8').trim().split('\n').sort();

    expect(paste().trim()).toBe(cwd); // Where the lead's line, the last one, runs.
    expect(startedInFolders()).toEqual([worktree.cwd, cwd].sort());

    rmSync(worktree.cwd, { recursive: true });
    rmSync(log);
    expect(paste().trim()).toBe(cwd);
    expect(startedInFolders()).toEqual([cwd]); // Nothing starts for the folder that is gone.
  });

  it('resume: starts the others, names that member and opens the lead', () => {
    const { ports, run, worktree } = real();
    rmSync(worktree.cwd, { recursive: true });
    const start = ports.host.start.bind(ports.host);
    ports.host.start = (id, spec) => {
      new TmuxHost().requireFolder(spec.cwd);
      return start(id, spec);
    };
    resumeTeam(run, catalog, { interactive: true }, ports);
    expect([...ports.host.sessions.keys()]).toEqual([run.members.find((m) => m.name === 'tester-01')!.host.id]);
    expect(ports.warnings).toContain(`rein: reviewer-01: the folder ${worktree.cwd} cannot be opened`);
    expect(ports.execs).toHaveLength(1);
  });

  it('refresh: does not stop a member that could not start again', () => {
    const { ports, run, worktree } = real();
    const member = run.members.find((m) => m.name === 'reviewer-01')!;
    ports.host.start(member.host.id, { cwd: worktree.cwd, argv: fakeMemberArgv(run.run, member.name), env: {} });
    ports.claude.live.set(member.session, 'idle');
    (ports.host as SessionHost).requireFolder = (cwd) => new TmuxHost().requireFolder(cwd);
    rmSync(worktree.cwd, { recursive: true });
    expect(() => refreshMembers(run, [member.name], {}, catalog, ports)).toThrow(`reviewer-01 was not stopped: the folder ${worktree.cwd} cannot be opened.`);
    expect(ports.host.probe(member.host.id)).toBe('running');
  });
});
