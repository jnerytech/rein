import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatCommand, shellQuote } from '../../src/command.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import type { HostSpec } from '../../src/team/host.js';
import { addMember, describeAdd } from '../../src/team/add.js';
import { claudeMemoryDir } from '../../src/claude-store.js';
import { teamFolder } from '../../src/team/account.js';
import { describePlan, runPlan, type Plan } from '../../src/team/plan.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fsRunStore, stateDir, type TeamRun } from '../../src/team/registry.js';
import { resumeTeam } from '../../src/team/resume.js';
import { claimNewRun } from '../../src/team/run-factory.js';
import { planStart, startTeam } from '../../src/team/start.js';
import { TmuxHost } from '../../src/team/tmux-host.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { TMUX } from '../fakes/machine.js';

const CWD = '/repos/imgx';
const NOW = new Date('2026-12-10T12:00:00Z');
const LATER = new Date('2026-12-10T13:00:00Z');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const ENV = { REIN_LANG: 'en', PATH: '/usr/bin:/bin' };

/** The lines --print-cmd shows for the sessions the host was asked to start, one per host command. */
function startLines(ports: FakePorts): string[] {
  return ports.host.starts.flatMap(({ id, spec }) => ports.host.describeStart(id, spec).map(({ argv: [bin, ...args] }) => formatCommand(bin!, args)));
}

/** The lines of a description that a host start would run (the fake host's commands begin with `fake start`). */
function describedStarts(lines: string[]): string[] {
  return lines.filter((line) => line.startsWith('fake start '));
}

describe('a plan run and described', () => {
  it('start: each session started is the one --print-cmd shows', () => {
    const shown = fakePorts(NOW, ENV);
    startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: CWD, printCmd: true }, shown);
    const ran = fakePorts(NOW, ENV);
    startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: CWD }, ran);

    expect(ran.host.starts).toHaveLength(2);
    expect(describedStarts(shown.info)).toEqual(startLines(ran));
    // The lead is run as shown, with the run id in its environment.
    const lead = shown.info[shown.info.indexOf('# lead, in this terminal:') + 1]!;
    expect(lead.startsWith('REIN_TEAM_RUN=imgx-team-01 ')).toBe(true);
    expect(ran.execs[0]!.hooks?.env).toEqual({
      REIN_TEAM_RUN: 'imgx-team-01',
      REIN_LEAD_MEMORY: claudeMemoryDir(CWD, ENV),
      // The folders the hub reads, as rein resolved them: it cannot on Windows, which sets no HOME.
      REIN_HUB_TEAMS_DIR: stateDir(ENV),
      REIN_HUB_CLAUDE_DIR: teamFolder(ENV).dir,
    });
    // Shown with its guard: the folder it may write in, and the settings by name.
    expect(lead).toContain(` REIN_LEAD_MEMORY=${shellQuote(claudeMemoryDir(CWD, ENV))} `);
    expect(lead).toContain(' --settings <lead guard>');
    // The folders it needs are made first, and shown.
    expect(shown.info.join('\n')).not.toContain('REIN_LEAD_WRITABLE');
  });

  it('start: the same plan object, described then run', () => {
    const ports = fakePorts(NOW, ENV);
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, fakePorts(NOW, ENV));
    const plan: Plan = planStart(run, catalog, ports);
    const lines = describePlan(plan, ports);
    expect(ports.host.starts).toEqual([]);
    runPlan(plan, ports);
    expect(describedStarts(lines)).toEqual(startLines(ports));
  });

  it('--print-cmd quotes the base branch and the branch for the shell, like the other values', () => {
    const ports = fakePorts(NOW, ENV);
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', CWD, {}, ports);
    const member = run.members[0]!;
    const base = "feature/it's a $base";
    member.worktree = { root: '/state/worktrees/x/developer-01', cwd: '/state/worktrees/x/developer-01', branch: 'rein/x/developer-01' };
    run.options.worktrees = { base };
    const lines = describePlan({ steps: [{ kind: 'create-worktree', run, member, mode: 'new' }] }, ports);
    expect(lines[0]).toBe(`# developer-01: its own git worktree on branch rein/x/developer-01 from ${formatCommand(base, [])}`);
    expect(lines[1]).toContain(` worktree add -b rein/x/developer-01 /state/worktrees/x/developer-01 ${formatCommand(base, [])}`);
    expect(lines[0]).not.toContain(` from ${base}`);
  });

  function withRemovedTester(): { ports: FakePorts; run: TeamRun } {
    const ports = fakePorts(NOW, ENV);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD }, ports);
    const run = ports.runs.read('imgx-team-01');
    removeMember(run, 'tester-01', undefined, {}, NOW, ports);
    ports.host.starts.length = 0;
    return { ports, run };
  }

  it('add: a new member and one brought back start as --print-cmd shows', () => {
    for (const target of ['reviewer', 'tester-01']) {
      const shown = withRemovedTester();
      const lines = describeAdd(shown.run, target, {}, catalog, LATER, shown.ports);
      const ran = withRemovedTester();
      addMember(ran.run, target, {}, catalog, LATER, ran.ports);

      expect(ran.ports.host.starts, target).toHaveLength(1);
      expect(describedStarts(lines), target).toEqual(startLines(ran.ports));
      // Described only: the record and the host are as they were.
      expect(shown.ports.runs.read(shown.run.run)).toEqual(withRemovedTester().ports.runs.read(shown.run.run));
      expect(shown.ports.host.starts).toEqual([]);
    }
    const back = describeAdd(withRemovedTester().run, 'tester-01', {}, catalog, LATER, withRemovedTester().ports);
    expect(back.some((l) => l.includes(' --revived '))).toBe(true);
  });

  it('add: a leftover session of a member brought back is stopped first, as shown', () => {
    const { ports, run } = withRemovedTester();
    ports.host.sessions.set('rein-imgx-team-01-tester-01', { spec: { cwd: '/', argv: ['old'], env: {} }, state: 'exited' });
    const lines = describeAdd(run, 'tester-01', {}, catalog, LATER, ports);
    expect(lines).toContain('fake stop rein-imgx-team-01-tester-01');
    expect(lines.indexOf('fake stop rein-imgx-team-01-tester-01')).toBeLessThan(lines.findIndex((l) => l.startsWith('fake start ')));
  });

  function downTeam(): { ports: FakePorts; run: TeamRun } {
    const ports = fakePorts(LATER, ENV);
    const run = claimNewRun(teamFromPersonas(['tester', 'reviewer', 'developer']), 'team', CWD, { now: NOW }, ports);
    const [live, exited] = run.members;
    ports.host.start(live!.tmux, { cwd: CWD, argv: ['old'], env: {} });
    ports.claude.live.set(live!.session, 'idle');
    ports.host.start(exited!.tmux, { cwd: CWD, argv: ['old'], env: {} });
    ports.host.exit(exited!.tmux);
    ports.host.starts.length = 0;
    return { ports, run };
  }

  it('resume: the members brought back start as --print-cmd shows', () => {
    const shown = downTeam();
    resumeTeam(shown.run, catalog, { printCmd: true }, shown.ports);
    const ran = downTeam();
    resumeTeam(ran.run, catalog, { interactive: true }, ran.ports);

    expect(ran.ports.host.starts).toHaveLength(2);
    expect(describedStarts(shown.ports.info)).toEqual(startLines(ran.ports));
    expect(shown.ports.info).toContain('# tester-01: keep (idle)');
    expect(shown.ports.info).toContain('fake stop rein-imgx-team-01-reviewer-01');
    expect(shown.ports.host.starts).toEqual([]);
    expect(shown.ports.runs.read(shown.run.run).resumedAt).toBeUndefined();
  });

  it('resume: a member restarted by another rein meanwhile is kept, not killed', () => {
    const { ports, run } = downTeam();
    const stop = ports.host.stop.bind(ports.host);
    let stops = 0;
    ports.host.stop = (id) => {
      stops++;
      return stop(id);
    };
    // Between the decision and the restart, another rein brings the exited member back up.
    const update = ports.runs.update.bind(ports.runs);
    ports.runs.update = (id, change) => {
      ports.host.sessions.get('rein-imgx-team-01-reviewer-01')!.state = 'running';
      return update(id, change);
    };
    resumeTeam(run, catalog, { interactive: true }, ports);
    expect(stops).toBe(0);
    expect(ports.host.starts.map((s) => s.id)).toEqual(['rein-imgx-team-01-developer-01']);
    expect(ports.info[0]).toBe('\n◇  Team imgx-team-01: kept tester-01, reviewer-01 · started fresh developer-01\n');
  });
});

describe('--print-cmd on native Windows', () => {
  it('prints lines for PowerShell', () => {
    const ports = { ...fakePorts(NOW, ENV), platform: 'win32' as const };
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD, printCmd: true }, ports);
    const lead = ports.info.at(-1)!;
    expect(lead.startsWith("$reinWas0 = $env:REIN_TEAM_RUN; $reinWas1 = $env:REIN_LEAD_MEMORY; $reinWas2 = $env:REIN_HUB_TEAMS_DIR; $reinWas3 = $env:REIN_HUB_CLAUDE_DIR; $env:REIN_TEAM_RUN = 'imgx-team-01'; $env:REIN_LEAD_MEMORY = '")).toBe(true);
    expect(lead.endsWith(' } finally { $env:REIN_TEAM_RUN = $reinWas0; $env:REIN_LEAD_MEMORY = $reinWas1; $env:REIN_HUB_TEAMS_DIR = $reinWas2; $env:REIN_HUB_CLAUDE_DIR = $reinWas3 }')).toBe(true);
    expect(lead).toContain("--append-system-prompt-file '<lead persona + team>'");
  });
});

describe('--print-cmd with tmux', () => {
  /** A tmux host that never reaches tmux: what it would run is recorded instead. */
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

  // The tmux host asks for tmux before it describes a start.
  it.skipIf(!TMUX)('shows the forwarded environment and remain-on-exit, as TmuxHost runs them', () => {
    const shown = { ...fakePorts(NOW, ENV), host: new RecordingTmux() };
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD, printCmd: true }, shown);
    const ran = { ...fakePorts(NOW, ENV), host: new RecordingTmux() };
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD }, ran);

    const [{ id, spec }] = ran.host.started as [{ id: string; spec: HostSpec }];
    const [start, keep] = new TmuxHost().describeStart(id, spec).map(({ argv: [bin, ...args] }) => formatCommand(bin!, args));
    expect(shown.info).toContain(`(cd ${spec.cwd} && ${start})`);
    expect(shown.info).toContain(keep);
    // Unset variables go empty: tmux would give a session the server's own value for them. No account variable is in it:
    // the member reads the folder its team recorded (ADR 0012).
    expect(start).toContain(' -e XDG_STATE_HOME= -e XDG_CONFIG_HOME= -e REIN_CLAUDE_BIN= -e REIN_LANG=en -e REIN_AUTOCOMPACT= -e CLAUDE_CODE_AUTO_COMPACT_WINDOW= -e PATH=/usr/bin:/bin -- ');
    expect(start).not.toMatch(/ANTHROPIC|CLAUDE_CODE_OAUTH|REIN_CONNECTION|CLAUDE_CONFIG_DIR/);
    expect(keep).toBe('tmux set-option -t =rein-imgx-team-01-tester-01: remain-on-exit on');
  });
});

describe('--print-cmd writes nothing', () => {
  /** Every file under `dir`, with its content and mtime. */
  function tree(dir: string): Record<string, string> {
    const out: Record<string, string> = {};
    const walk = (at: string) => {
      for (const entry of readdirSync(at, { withFileTypes: true })) {
        const path = join(at, entry.name);
        if (entry.isDirectory()) walk(path);
        else out[path] = `${statSync(path).mtimeMs} ${readFileSync(path, 'utf8')}`;
      }
    };
    walk(dir);
    return out;
  }

  function realIn(): { ports: TeamPorts; state: string } {
    const home = tmpDir('rein-plan-');
    const env = { ...ENV, XDG_STATE_HOME: join(home, 'state'), CLAUDE_CONFIG_DIR: join(home, 'claude') };
    const ports = { ...realPorts(env), host: new (class extends TmuxHost {
      override probe(): 'absent' {
        return 'absent';
      }
    })() };
    return { ports, state: join(home, 'state') };
  }

  it('in start: no claim, no lock, no registry', () => {
    const { ports, state } = realIn();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD, printCmd: true }, { ...ports, out: { info: () => {}, warn: () => {}, notice: () => {} } });
    expect(() => readdirSync(state)).toThrow();
  });

  it('in add and resume: the registry stays as it was', () => {
    const { ports, state } = realIn();
    const quiet = { ...ports, out: { info: () => {}, warn: () => {}, notice: () => {} } };
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, { now: NOW }, quiet);
    expect(fsRunStore({ dir: join(state, 'rein', 'teams') }).read(run.run).run).toBe(run.run);
    const before = tree(state);

    describeAdd(run, 'reviewer', {}, catalog, LATER, quiet);
    resumeTeam(run, catalog, { printCmd: true }, quiet);

    expect(tree(state)).toEqual(before);
  });
});
