import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatCommand } from '../../src/command.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import type { HostSpec } from '../../src/team/host.js';
import { addMember, describeAdd } from '../../src/team/add.js';
import { teamFolder } from '../../src/team/account.js';
import { describePlan, leadOpen, runPlan, type Plan } from '../../src/team/plan.js';
import { readLeadEnd, writeLeadEnd } from '../../src/team/lead-end.js';
import { leadSessionId } from '../../src/team/lead-place.js';
import { createRun } from '../../src/team/run-factory.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fsRunStore, runDir, stateDir, type TeamRun } from '../../src/team/registry.js';
import { resumeTeam } from '../../src/team/resume.js';
import { planStart, startTeam } from '../../src/team/start.js';
import { TmuxHost } from '../../src/team/tmux-host.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { fakeMemberArgv } from '../fakes/fake-host.js';
import { tmpDir } from '../fakes/tmp.js';
import { TMUX } from '../fakes/machine.js';
import { claimNewRun } from '../fakes/claim-run.js';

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
      REIN_LEAD_PLACE: 'pane',
      // The folders the hub reads, as rein resolved them: it cannot on Windows, which sets no HOME.
      REIN_HUB_TEAMS_DIR: stateDir(ENV),
      REIN_HUB_CLAUDE_DIR: teamFolder(ENV).dir,
      REIN_HUB_MEMORY: expect.stringMatching(/progress\.json$/),
      REIN_HUB_NODE: process.execPath,
      REIN_HUB_PROFILE: '',
    });
    // Shown with its guard: the folder it may write in, and the settings by name.
    expect(lead).toContain(' --settings <lead settings>');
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
    ports.host.sessions.set('rein-imgx-team-01-tester-01', { spec: { cwd: '/', argv: fakeMemberArgv('imgx-team-01', 'tester-01'), env: {} }, state: 'exited' });
    const lines = describeAdd(run, 'tester-01', {}, catalog, LATER, ports);
    expect(lines).toContain('fake stop rein-imgx-team-01-tester-01');
    expect(lines.indexOf('fake stop rein-imgx-team-01-tester-01')).toBeLessThan(lines.findIndex((l) => l.startsWith('fake start ')));
  });

  function downTeam(): { ports: FakePorts; run: TeamRun } {
    const ports = fakePorts(LATER, ENV);
    const run = claimNewRun(teamFromPersonas(['tester', 'reviewer', 'developer']), 'team', CWD, { now: NOW }, ports);
    const [live, exited] = run.members;
    ports.host.start(live!.host.id, { cwd: CWD, argv: fakeMemberArgv(run.run, live!.name), env: {} });
    ports.claude.live.set(live!.session, 'idle');
    ports.host.start(exited!.host.id, { cwd: CWD, argv: fakeMemberArgv(run.run, exited!.name), env: {} });
    ports.host.exit(exited!.host.id);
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

  it('resume --print-cmd says idle of a session with a command of its own running, the lead included', () => {
    const { ports, run } = downTeam();
    ports.claude.live.set(run.members[0]!.session, 'shell');
    ports.claude.live.set(run.lead.session, 'shell');
    resumeTeam(run, catalog, { printCmd: true }, ports);
    expect(ports.info).toContain('# tester-01: keep (idle)');
    expect(ports.info).toContain('# lead: already open (idle); not opened again');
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
    expect(linesOf(ports.info)).toEqual(expect.arrayContaining([
      'Team imgx-team-01 is running again.',
      expect.stringMatching(/^ {4}tester-01 +was already running +imgx-team-01-tester-01 /),
      expect.stringMatching(/^ {4}reviewer-01 +was already running /),
      expect.stringMatching(/^ {4}developer-01 +starts a new conversation /),
    ]));
  });
});

describe('--print-cmd on native Windows', () => {
  it('prints lines for PowerShell', () => {
    const ports = { ...fakePorts(NOW, ENV), platform: 'win32' as const };
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD, printCmd: true }, ports);
    const lead = ports.info.at(-1)!;
    expect(lead.startsWith("$reinWas0 = $env:REIN_TEAM_RUN; $reinWas1 = $env:REIN_HUB_TEAMS_DIR; $reinWas2 = $env:REIN_HUB_CLAUDE_DIR; $reinWas3 = $env:REIN_HUB_MEMORY; $reinWas4 = $env:REIN_HUB_NODE; $reinWas5 = $env:REIN_HUB_PROFILE; $reinWas6 = $env:REIN_LEAD_PLACE; $env:REIN_TEAM_RUN = 'imgx-team-01'; $env:REIN_HUB_TEAMS_DIR = '")).toBe(true);
    expect(lead.endsWith(' } finally { $env:REIN_TEAM_RUN = $reinWas0; $env:REIN_HUB_TEAMS_DIR = $reinWas1; $env:REIN_HUB_CLAUDE_DIR = $reinWas2; $env:REIN_HUB_MEMORY = $reinWas3; $env:REIN_HUB_NODE = $reinWas4; $env:REIN_HUB_PROFILE = $reinWas5; $env:REIN_LEAD_PLACE = $reinWas6 }')).toBe(true);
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
    // One command: a member's session has the status bar, which tmux takes with the session (ADR 0027).
    const [start, ...more] = new TmuxHost().describeStart(id, spec).map(({ argv: [bin, ...args] }) => formatCommand(bin!, args));
    expect(more).toEqual([]);
    expect(shown.info).toContain(`(cd ${spec.cwd} && ${start})`);
    // Unset variables go empty: tmux would give a session the server's own value for them. No account variable is in it:
    // the member reads the folder its team recorded (ADR 0012).
    expect(start).toContain(' -e XDG_STATE_HOME= -e XDG_CONFIG_HOME= -e REIN_CLAUDE_BIN= -e REIN_LANG=en -e REIN_AUTOCOMPACT= -e CLAUDE_CODE_AUTO_COMPACT_WINDOW= -e PATH=/usr/bin:/bin -- ');
    expect(start).not.toMatch(/ANTHROPIC|CLAUDE_CODE_OAUTH|REIN_CONNECTION|CLAUDE_CONFIG_DIR/);
    expect(start).toContain('set-option -t =rein-imgx-team-01-tester-01: remain-on-exit on');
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
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD, printCmd: true }, { ...ports, out: { info: () => {}, warn: () => {}, notice: () => {}, show: () => {} } });
    expect(() => readdirSync(state)).toThrow();
  });

  it('in add and resume: the registry stays as it was', () => {
    const { ports, state } = realIn();
    const quiet = { ...ports, out: { info: () => {}, warn: () => {}, notice: () => {}, show: () => {} } };
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, { now: NOW }, quiet);
    expect(fsRunStore({ dir: join(state, 'rein', 'teams') }).read(run.run).run).toBe(run.run);
    const before = tree(state);

    describeAdd(run, 'reviewer', {}, catalog, LATER, quiet);
    resumeTeam(run, catalog, { printCmd: true }, quiet);

    expect(tree(state)).toEqual(before);
  });
});

describe('the lead in tmux, as a step of the plan (ADR 0027, section 3)', () => {
  /** A run on record with one member, its lead's step, and a host whose attach does what `onAttach` says. */
  function opened(onAttach: (t: { ports: FakePorts; id: string; run: string }) => number = () => 0, { claim = false } = {}) {
    const state = tmpDir('rein-open-lead-');
    const ports = fakePorts(NOW, { ...ENV, XDG_STATE_HOME: state });
    const def = teamFromPersonas(['tester']);
    const run = claim ? createRun(def, 'team', CWD, {}, ports) : claimNewRun(def, 'team', CWD, {}, ports);
    mkdirSync(runDir(run.run, ports.env), { recursive: true });
    const id = leadSessionId(run.run);
    const attach = ports.host.attach.bind(ports.host);
    ports.host.attach = (session) => (attach(session), onAttach({ ports, id, run: run.run }));
    const plan: Plan = { steps: [...(claim ? [{ kind: 'claim' as const, run }] : []), leadOpen(run, ports.env, { first: claim })] };
    const said = () => [...ports.info, ...ports.warnings].join('\n');
    return { ports, run, id, plan, said, open: () => runPlan(plan, ports) };
  }
  /** The lead ends as its own process ends it: it says how, and its pane stays. */
  const ends = (code: number) => (t: { ports: FakePorts; id: string; run: string }) => {
    writeLeadEnd(t.run, { code }, NOW, t.ports.env);
    t.ports.host.exit(t.id);
    return 0;
  };

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('detached: says the lead goes on, and how to come back and to stop', () => {
    const t = opened();
    t.open();
    expect(t.ports.host.attached).toEqual([t.id]);
    expect(t.ports.host.probe(t.id)).toBe('running');
    expect(t.said()).toContain('The lead goes on in tmux.');
    expect(t.said()).toContain(`rein team attach lead --run ${t.run.run}`);
    expect(t.said()).toContain(`rein team stop ${t.run.run}`);
    expect(t.ports.execs).toEqual([]);
    expect(process.exitCode).toBeUndefined();
  });

  it('ended with 0: the closing notice of today, and the session closed', () => {
    const t = opened(ends(0));
    t.open();
    expect(t.said()).toContain(`rein team resume ${t.run.run}`);
    expect(t.said()).not.toContain('goes on in tmux');
    expect(t.ports.warnings).toEqual([]);
    expect(t.ports.host.probe(t.id)).toBe('absent');
    expect(process.exitCode).toBeUndefined();
  });

  it('ended with an error: its last lines first, and rein ends with its code', () => {
    const t = opened((lead) => (lead.ports.host.screens.set(lead.id, ['Error: no such model']), ends(2)(lead)));
    t.open();
    expect(t.ports.warnings).toEqual(['rein: The lead ended with code 2. Its last lines:', '  Error: no such model']);
    expect(t.said()).toContain(`rein team resume ${t.run.run}`);
    expect(process.exitCode).toBe(2);
  });

  it('ended without saying how: said so, as a failure', () => {
    const t = opened((lead) => (lead.ports.host.exit(lead.id), 0));
    t.open();
    expect(t.ports.warnings[0]).toContain('how is not known');
    expect(process.exitCode).toBe(1);
  });

  it('ended before it was attached to: not attached, as nothing would send the terminal back', () => {
    const t = opened();
    const start = t.ports.host.start.bind(t.ports.host);
    t.ports.host.start = (id, spec) => {
      const made = start(id, spec);
      ends(1)({ ports: t.ports, id, run: t.run.run });
      return made;
    };
    t.open();
    expect(t.ports.host.attached).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('a lead that has said it ended is waited for, though its pane still runs', () => {
    const t = opened((lead) => (writeLeadEnd(lead.run, { code: 0 }, NOW, lead.ports.env), 0));
    t.ports.sleep = () => t.ports.host.exit(t.id);
    t.open();
    expect(t.said()).not.toContain('goes on in tmux');
    expect(t.ports.host.probe(t.id)).toBe('absent');
  });

  it('a file beside a lead that keeps running says nothing: it is opened, and said to go on', () => {
    const t = opened();
    const start = t.ports.host.start.bind(t.ports.host);
    t.ports.host.start = (id, spec) => {
      const made = start(id, spec);
      writeLeadEnd(t.run.run, { code: 9 }, NOW, t.ports.env);
      return made;
    };
    t.open();
    expect(t.ports.host.attached).toEqual([t.id]);
    expect(t.said()).toContain('goes on in tmux');
    expect(t.ports.warnings).toEqual([]);
    expect(t.ports.host.probe(t.id)).toBe('running');
    expect(process.exitCode).toBeUndefined();
  });

  it('stopped meanwhile: says the team stopped, and nothing failed', () => {
    const t = opened((lead) => {
      lead.ports.runs.update(lead.run, (r) => void (r.stoppedAt = NOW.toISOString()));
      lead.ports.host.stop(lead.id);
      return 0;
    });
    t.open();
    expect(t.ports.warnings).toEqual([]);
    expect(t.said()).toContain('stopped');
    expect(process.exitCode).toBeUndefined();
  });

  it('attach refused: says the lead runs and how to reach it', () => {
    const t = opened(() => 1);
    t.open();
    expect(t.said()).toContain('could not open the lead');
    expect(t.said()).toContain(`rein team attach lead --run ${t.run.run}`);
    expect(process.exitCode).toBe(1);
  });

  it('a lead that cannot start: the start is undone', () => {
    const t = opened(undefined, { claim: true });
    t.ports.host.failNextStart(new Error('tmux refused'));
    expect(() => t.open()).toThrow('tmux refused');
    expect(() => t.ports.runs.read(t.run.run)).toThrow();
  });

  it('a session of the name: a resume opens its own lead, never another command, and a start refuses both', () => {
    const t = opened();
    t.open();
    t.open();
    expect(t.ports.host.attached).toEqual([t.id, t.id]);

    const other = opened();
    other.ports.host.start(other.id, { cwd: CWD, argv: ['bash'], env: {} });
    expect(() => other.open()).toThrow('does not run the lead of this team');
    expect(other.ports.host.attached).toEqual([]);

    const fresh = opened(undefined, { claim: true });
    fresh.ports.host.start(fresh.id, { cwd: CWD, argv: ['bash'], env: {} });
    expect(() => fresh.open()).toThrow('already exists');
    expect(fresh.ports.host.probe(fresh.id)).toBe('running');
    expect(() => fresh.ports.runs.read(fresh.run.run)).toThrow();
  });

  it('closes what is left of a lead that ended, and takes nothing it said for the new one', () => {
    const t = opened();
    const step = t.plan.steps.at(-1) as Extract<Plan['steps'][number], { kind: 'open-lead' }>;
    t.ports.host.start(t.id, step.spec);
    t.ports.host.exit(t.id);
    writeLeadEnd(t.run.run, { code: 3 }, NOW, t.ports.env);
    t.open();
    expect(readLeadEnd(t.run.run, t.ports.env)).toBeUndefined();
    expect(t.said()).toContain('goes on in tmux');
  });

  it('leaves an ended session of the name that ran something else, and says so', () => {
    const t = opened();
    t.ports.host.start(t.id, { cwd: CWD, argv: ['bash'], env: {} });
    t.ports.host.exit(t.id);
    expect(() => t.open()).toThrow('does not run the lead of this team');
    expect(t.ports.host.probe(t.id)).toBe('exited');
  });

  it('--print-cmd shows the session as it is started, what runs in it, then the attach', () => {
    const t = opened();
    const step = t.plan.steps.at(-1) as Extract<Plan['steps'][number], { kind: 'open-lead' }>;
    step.shows = () => ({ bin: 'claude', args: ['--name', t.run.lead.session] });
    const lines = describePlan(t.plan, t.ports);
    expect(t.ports.host.starts).toEqual([]);
    t.open();
    const at = lines.indexOf(startLines(t.ports)[0]!);
    expect(at).toBeGreaterThan(-1);
    expect(lines.slice(at + 1)).toEqual([`#   which runs: claude --name ${t.run.lead.session}`, '# then, in this terminal:', `fake attach ${t.id}`]);
  });
});
