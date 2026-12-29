import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UsageError } from '../../src/errors.js';
import { teamView } from '../../src/mcp/view.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { alreadyStopped, attachMember, isAlreadyStopped, removeMember, resumeHint, runningHere, stopRun } from '../../src/team/commands.js';
import { printList, printStatus } from '../../src/team/status-view.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { resumeTeam, startTeam } from '../../src/team/launch.js';
import { launchLead } from '../../src/team/start.js';
import { leadSessionId } from '../../src/team/lead-place.js';
import { leadSpec } from '../../src/team/lead-session.js';
import { pruneEntry, pruneRuns } from '../../src/team/prune.js';
import { sessionNameFor, tmuxNameFor, writeRun } from '../../src/team/registry.js';
import { createRun } from '../../src/team/run-factory.js';
import { isResumable, isRunActive } from '../../src/team/run-state.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0027, section 4: the commands on a lead that runs in tmux. The caller reads another account folder, so Claude
// Code says nothing of the lead: only the host does.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-25T12:00:00Z');

/** A started team whose lead runs in the fake host, as `rein team lead-session` would have it, and nothing live in Claude. */
function fixture({ hosted = true } = {}) {
  const cwd = tmpDir('rein-lead-cmds-');
  const ports: FakePorts = fakePorts(NOW, { REIN_LANG: 'en' });
  ports.ask = () => true;
  startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(ports.runs.list()[0]!.run);
  const { run: id, members } = run();
  const lead = leadSessionId(id);
  const member = members[0]!.host.id;
  if (hosted) ports.host.start(lead, leadSpec(run(), ports.env));
  ports.info.length = 0;
  return { cwd, ports, run, id, lead, member };
}

const said = (ports: FakePorts): string => [...ports.info, ...ports.warnings].join('\n');

describe('attach lead', () => {
  it('opens the lead, by either name', () => {
    const f = fixture();
    expect(attachMember(f.run(), 'lead', f.ports)).toBe(0);
    expect(attachMember(f.run(), sessionNameFor(f.id, 'lead-01'), f.ports)).toBe(0);
    expect(f.ports.host.attached).toEqual([f.lead, f.lead]);
  });

  it('says afterwards that the lead goes on, or how it ended', () => {
    const f = fixture();
    expect(attachMember(f.run(), 'lead', f.ports)).toBe(0);
    expect(said(f.ports)).toContain('The lead goes on in tmux.');
    f.ports.info.length = 0;
    f.ports.host.screens.set(f.lead, ['Error: no such model']);
    f.ports.host.attach = () => (f.ports.host.exit(f.lead), 0);
    expect(attachMember(f.run(), 'lead', f.ports)).toBe(1);
    expect(said(f.ports)).toContain('Error: no such model');
    expect(said(f.ports)).toContain(`rein team resume ${f.id}`);
  });

  it('says where a lead without a tmux session is, or how to start it again', () => {
    const f = fixture({ hosted: false });
    expect(() => attachMember(f.run(), 'lead', f.ports)).toThrow(`rein team resume ${f.id}`);
    f.ports.claude.live.set(f.run().lead.session, 'idle');
    expect(() => attachMember(f.run(), 'lead', f.ports)).toThrow("open outside rein's tmux sessions");
    expect(f.ports.host.attached).toEqual([]);
  });

  it('attaches to no session of the name that runs something else, nor to one that ended', () => {
    const other = fixture({ hosted: false });
    other.ports.host.start(other.lead, { cwd: other.cwd, argv: ['bash'], env: {} });
    expect(() => attachMember(other.run(), 'lead', other.ports)).toThrow('does not run the lead of this team');
    const ended = fixture();
    ended.ports.host.exit(ended.lead);
    expect(() => attachMember(ended.run(), 'lead', ended.ports)).toThrow(UsageError);
    expect([...other.ports.host.attached, ...ended.ports.host.attached]).toEqual([]);
  });
});

describe('the way back to the lead that rein prints', () => {
  it('names no lead or run in the team folder, and both from elsewhere or with two teams', () => {
    const f = fixture();
    f.ports.typedIn = f.cwd;
    attachMember(f.run(), 'lead', f.ports);
    expect(said(f.ports)).toMatch(/rein team attach$/m);
    expect(said(f.ports)).not.toContain('attach lead');
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: f.cwd }, f.ports);
    f.ports.info.length = 0;
    attachMember(f.run(), 'lead', f.ports);
    expect(said(f.ports)).toContain(`rein team attach lead --run ${f.id}`);
  });

  it('says how to open a running lead where there is no terminal, and asks and attaches nothing', () => {
    const f = fixture();
    f.ports.waits = () => true;
    expect(attachMember(f.run(), 'lead', f.ports, false)).toBe(1);
    expect(said(f.ports)).toContain(`rein team attach lead --run ${f.id}`);
    expect(f.ports.host.attached).toEqual([]);
    expect(f.ports.restarts).toEqual([]);
  });

  it('draws a closed lead with the resume on a line of its own, whether its session is gone or ended', () => {
    for (const hosted of [true, false]) {
      const f = fixture({ hosted });
      if (hosted) f.ports.host.exit(f.lead);
      const error = (() => {
        try {
          attachMember(f.run(), 'lead', f.ports);
        } catch (err) {
          return err as UsageError;
        }
        return undefined;
      })();
      expect(error?.drawn?.(MENU_TEXTS.en)).toEqual({
        mark: 'failed',
        title: `The lead of team ${f.id} is not running.`,
        next: [{ say: 'To start it again:', commands: [`rein team resume ${f.id}`] }],
      });
    }
  });
});

describe('stop from a terminal that does not find a session that runs', () => {
  /** The team as a terminal on another tmux server sees it: its host has none of the sessions, and Claude Code has the member open. */
  const elsewhere = () => {
    const f = fixture();
    f.ports.host.sessions.clear();
    f.ports.claude.live.set(f.run().members[0]!.session, 'idle');
    return f;
  };

  it('leaves the team running, says who goes on and where to stop it, and touches no worktree', () => {
    const f = elsewhere();
    expect(isRunActive(f.run(), f.ports)).toBe(true);
    expect(stopRun(f.run(), f.ports)).toBe(0);
    expect(f.run().stoppedAt).toBeNull();
    expect(said(f.ports)).toContain(`Team ${f.id} is NOT stopped: still running: tester-01.`);
    expect(said(f.ports)).toContain(`rein team stop ${f.id}`);
    expect(said(f.ports)).not.toContain('is stopped');
    expect(runningHere(f.cwd, f.ports).map((run) => run.run)).toEqual([f.id]);
  });

  it('names a lead that is open too, and what it did stop', () => {
    const f = fixture();
    f.ports.host.sessions.delete(f.lead);
    f.ports.host.sessions.delete(f.member);
    const { lead, members } = f.run();
    f.ports.claude.live.set(lead.session, 'busy');
    f.ports.claude.live.set(members[0]!.session, 'busy');
    stopRun(f.run(), f.ports);
    expect(said(f.ports)).toContain('still running: lead, tester-01.');
  });

  it('puts right a team that an earlier rein marked as stopped', () => {
    const f = elsewhere();
    f.ports.runs.update(f.id, (run) => void (run.stoppedAt = NOW.toISOString()));
    expect(isAlreadyStopped(f.run(), f.ports)).toBe(false);
    stopRun(f.run(), f.ports);
    expect(f.run().stoppedAt).toBeNull();
  });

  it('is not deleted by prune', () => {
    const f = elsewhere();
    stopRun(f.run(), f.ports);
    expect(pruneEntry(f.run(), f.ports).state).toBe('running');
    pruneRuns([f.run()], f.ports);
    expect(f.run().run).toBe(f.id);
    expect(f.run().stoppedAt).toBeNull();
  });

  it("is seen in the team's own Claude Code folder, when the terminal uses another", () => {
    const f = elsewhere();
    f.ports.claude.live.clear();
    const dir = tmpDir('rein-lead-cmds-claude-');
    const opens = (name: string) => {
      mkdirSync(join(dir, 'sessions'), { recursive: true });
      writeFileSync(join(dir, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: '7b1c2f0e-1111-4222-8333-444455556666', cwd: f.cwd, name, status: 'idle', startedAt: Date.now() }));
    };
    f.ports.runs.update(f.id, (run) => void (run.options.profile = { dir }));
    const run = f.run();
    expect(isRunActive(run, f.ports)).toBe(false);
    for (const name of [run.members[0]!.session, run.lead.session]) {
      opens(name);
      expect(isRunActive(run, f.ports), name).toBe(true);
      expect(pruneEntry(run, f.ports).state, name).toBe('running');
    }
  });

  it('counts a session that ends a moment later as ended', () => {
    const f = elsewhere();
    f.ports.sleep = () => f.ports.claude.live.clear();
    stopRun(f.run(), f.ports);
    expect(f.run().stoppedAt).not.toBeNull();
    expect(said(f.ports)).toContain(`Team ${f.id} is stopped`);
  });

  it('is not silent about a removed member that goes on', () => {
    const f = elsewhere();
    removeMember(f.run(), 'tester-01', undefined, undefined, undefined, f.ports);
    expect(said(f.ports)).toContain('The session of tester-01 is still running');
  });
});

describe('the teams the menus offer to go back to', () => {
  it('are those of the folder that run, and none that was stopped', () => {
    const f = fixture();
    expect(runningHere(f.cwd, f.ports).map((run) => run.run)).toEqual([f.id]);
    stopRun(f.run(), f.ports);
    expect(runningHere(f.cwd, f.ports)).toEqual([]);
  });
});

describe('status of a stopped team', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    { lang: 'en', head: '(stopped 12/26/2026, 8:08:22 PM)' },
    { lang: 'pt-BR', head: '(parada em 26/12/2026, 20:08:22)' },
  ])("says when in this machine's time zone and the form of $lang", ({ lang, head }) => {
    vi.stubEnv('TZ', 'America/Sao_Paulo');
    const f = fixture();
    const run = f.run();
    printStatus({ ...run, options: { ...run.options, lang }, stoppedAt: '2026-12-26T23:08:22.287Z' }, f.ports);
    expect(said(f.ports)).toContain(head);
  });
});

describe('stop', () => {
  it('ends the members, then the lead, from outside the team', () => {
    const f = fixture();
    const order: string[] = [];
    const stop = f.ports.host.stop.bind(f.ports.host);
    f.ports.host.stop = (id) => (order.push(id), stop(id));
    expect(stopRun(f.run(), f.ports)).toBe(1);
    expect(order).toEqual([f.member, f.lead]);
    expect(said(f.ports)).toContain(`Team ${f.id} is stopped: the lead and 1 member.`);
  });

  it('leaves the lead up from inside the team, and says how to end it', () => {
    const f = fixture();
    f.ports.env.REIN_TEAM_RUN = f.id;
    expect(stopRun(f.run(), f.ports)).toBe(1);
    expect(f.ports.host.probe(f.lead)).toBe('running');
    expect(said(f.ports)).toContain(`Stopped 1 member session of team ${f.id}.`);
    expect(said(f.ports)).toContain(`The lead is still running in tmux. End it from your own terminal:\n    rein team stop ${f.id}\n`);
  });

  it('says nothing of a lead that is closed', () => {
    const f = fixture({ hosted: false });
    stopRun(f.run(), f.ports);
    expect(said(f.ports)).toContain(`Team ${f.id} is stopped: 1 member.`);
    expect(said(f.ports)).not.toContain('the lead');
  });

  it.each([
    { lang: 'en', title: (run: string) => `Team ${run} is stopped, except for its lead: 1 member stopped.`, open: 'The lead is still open.' },
    { lang: 'pt-BR', title: (run: string) => `A equipe ${run} foi encerrada, menos a líder: 1 membro encerrado.`, open: 'A líder continua aberta.' },
  ])('says that a lead outside its tmux sessions is still open, and how to close it, in $lang', ({ lang, title, open }) => {
    const f = fixture({ hosted: false });
    f.ports.claude.live.set(f.run().lead.session, 'idle');
    stopRun({ ...f.run(), options: { ...f.run().options, lang } }, f.ports);
    expect(said(f.ports)).toContain(title(f.id));
    expect(said(f.ports)).toContain(open);
    expect(said(f.ports)).toContain('\n    /exit');
    expect(said(f.ports)).toContain(`\n    rein team resume ${f.id}`);
  });

  it('does not call the team stopped but for its lead when a member was left running too', () => {
    const f = fixture({ hosted: false });
    f.ports.claude.live.set(f.run().lead.session, 'idle');
    f.ports.runs.update(f.id, (r) => {
      r.members[0]!.host = { kind: 'other' } as unknown as (typeof r.members)[number]['host'];
    });
    stopRun(f.run(), f.ports);
    expect(f.ports.warnings.join('\n')).toContain('was not stopped');
    expect(said(f.ports)).not.toContain('except for its lead');
    expect(said(f.ports)).toContain(`Stopped 0 member sessions of team ${f.id}.`);
    expect(said(f.ports)).toContain('The lead is still open.');
    expect(said(f.ports)).toContain('\n    /exit');
  });

  it.each([
    { lang: 'en', title: (run: string) => `Team ${run} is stopped: the lead and 1 member.`, say: 'To resume this team, with its conversations:' },
    { lang: 'pt-BR', title: (run: string) => `A equipe ${run} foi encerrada: a líder e 1 membro.`, say: 'Para retomar esta equipe, com as conversas:' },
  ])('ends with the command that brings the team back, in $lang', ({ lang, title, say }) => {
    const f = fixture();
    stopRun({ ...f.run(), options: { ...f.run().options, lang } }, f.ports);
    expect(f.ports.info).toEqual([`${title(f.id)}\n\n  ${say}\n    rein team resume ${f.id}`]);
    expect(f.ports.warnings).toEqual([]);
  });

  it('offers no resume of a team of a newer rein, which this one cannot open', () => {
    const f = fixture();
    stopRun({ ...f.run(), newer: true } as ReturnType<typeof f.run>, f.ports);
    expect(f.ports.info).toEqual([`Team ${f.id} is stopped: the lead and 1 member.`]);
    expect(said(f.ports)).toContain('was written by a newer rein');
  });

  it('has nothing to do for a team already stopped, unless a session of it still runs', () => {
    const f = fixture();
    expect(isAlreadyStopped(f.run(), f.ports)).toBe(false);
    stopRun(f.run(), f.ports);
    expect(isAlreadyStopped(f.run(), f.ports)).toBe(true);
    expect(alreadyStopped(f.run())).toEqual({ mark: 'done', title: `Team ${f.id} is already stopped.`, next: [{ say: 'To resume this team, with its conversations:', commands: [`rein team resume ${f.id}`] }] });
    f.ports.host.start(f.member, { cwd: f.cwd, argv: ['claude'], env: {} });
    expect(isAlreadyStopped(f.run(), f.ports)).toBe(false);
  });

  it('leaves the team in the list with that command, the newest first and the older ones counted', () => {
    vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-stopped-state-'));
    const f = fixture({ hosted: false });
    f.ports.host.stop(f.member);
    for (let i = 1; i <= 7; i++) writeRun({ ...f.run(), run: `shop-team-0${i}`, startedAt: `2026-12-2${i}T10:00:00.000Z`, stoppedAt: NOW.toISOString() });
    f.ports.info.length = 0;
    printList(undefined, f.cwd, f.ports);
    const list = f.ports.info.find((text) => text.startsWith('Teams of this folder that were stopped'))!;
    expect([...list.matchAll(/^    shop-team-.*rein team resume (\S+)/gm)].map((m) => m[1])).toEqual(['shop-team-07', 'shop-team-06', 'shop-team-05', 'shop-team-04', 'shop-team-03']);
    expect(list).toContain('+2 older\n\n  To resume one, for example:\n    rein team resume shop-team-07');
    f.ports.info.length = 0;
    printList(undefined, f.cwd, f.ports, MENU_TEXTS['pt-BR']);
    expect(said(f.ports)).toMatch(/Equipes desta pasta que foram paradas\n\n    shop-team-07  iniciada .*\(equipe: /);
    expect(said(f.ports)).toContain('+2 mais antigas');
    vi.unstubAllEnvs();
  });
});

describe("a session of the lead's name that runs something else", () => {
  it('is not the lead: status, the menu and the agent tools say so, and the team can be resumed and pruned', () => {
    const f = fixture({ hosted: false });
    f.ports.host.start(f.lead, { cwd: f.cwd, argv: ['bash'], env: {} });
    printStatus(f.run(), f.ports);
    expect(said(f.ports)).toMatch(/lead .* not running/);
    expect(said(f.ports)).not.toContain('rein team attach lead');
    expect(resumeHint(f.run(), NOW, f.ports)).toContain('lead not running');
    expect(teamView(f.run(), f.ports).sessions[0]!.state).toBe('not running');
    expect(isResumable(f.run(), f.ports)).toBe(true);
    f.ports.host.stop(f.member);
    expect(isRunActive(f.run(), f.ports)).toBe(false);
    expect(pruneEntry(f.run(), f.ports).state).not.toBe('running');
    // It is somebody else's: rein leaves it running.
    expect(f.ports.host.probe(f.lead)).toBe('running');
  });
});

describe("a session of the lead's name that is not the lead is never closed", () => {
  it.each(['running', 'exited'] as const)('by stop or prune, while its program is %s', (state) => {
    const f = fixture({ hosted: false });
    f.ports.host.start(f.lead, { cwd: f.cwd, argv: ['bash'], env: {} });
    if (state === 'exited') f.ports.host.exit(f.lead);
    stopRun(f.run(), f.ports);
    expect(f.ports.host.probe(f.lead)).toBe(state);
    expect(said(f.ports)).toContain(`The tmux session ${f.lead} does not run the lead of this team, so rein left it as it is.`);
    expect(pruneEntry(f.run(), f.ports).dead).not.toContain(f.lead);
    pruneRuns([f.run()], f.ports);
    expect(f.ports.host.probe(f.lead)).toBe(state);
  });

  it('and resume --print-cmd says so, not a start that would fail', () => {
    const f = fixture({ hosted: false });
    // As from the user's own terminal, where a lead goes to tmux.
    f.ports.host.inThisPane = false;
    f.ports.host.start(f.lead, { cwd: f.cwd, argv: ['bash'], env: {} });
    f.ports.host.stop(f.member);
    resumeTeam(f.run(), catalog, { printCmd: true, now: NOW }, f.ports);
    expect(said(f.ports)).toContain(`# The tmux session ${f.lead} does not run the lead of this team`);
    expect(said(f.ports)).not.toContain(`fake attach ${f.lead}`);
  });

  it('by a resume in the terminal', () => {
    const f = fixture({ hosted: false });
    f.ports.host.start(f.lead, { cwd: f.cwd, argv: ['bash'], env: {} });
    f.ports.host.exit(f.lead);
    launchLead(f.run(), catalog, undefined, undefined, f.ports);
    expect(f.ports.host.probe(f.lead)).toBe('exited');
  });
});

describe('a lead whose tmux session runs counts as up', () => {
  it('in status, with how to open it, and in list, the menu and the agent tools', () => {
    const f = fixture();
    printStatus(f.run(), f.ports);
    expect(said(f.ports)).toMatch(new RegExp(`lead +running .*rein team attach lead --run ${f.id}`));
    expect(said(f.ports)).not.toContain('rein team resume');
    expect(isResumable(f.run(), f.ports)).toBe(false);
    expect(resumeHint(f.run(), NOW, f.ports)).not.toContain('lead not running');
    f.ports.info.length = 0;
    printList(undefined, f.cwd, f.ports);
    expect(said(f.ports)).not.toContain('lead not running');
    expect(teamView(f.run(), f.ports).sessions[0]!.state).toBe('running');
  });

  it('keeps a team with no member up active', () => {
    const f = fixture();
    f.ports.host.stop(f.member);
    expect(isRunActive(f.run(), f.ports)).toBe(true);
    f.ports.host.exit(f.lead);
    expect(isRunActive(f.run(), f.ports)).toBe(false);
    expect(isResumable(f.run(), f.ports)).toBe(true);
  });

  it('so prune refuses the run, and closes the session once it ended', () => {
    const f = fixture();
    f.ports.host.stop(f.member);
    expect(pruneEntry(f.run(), f.ports).state).toBe('running');
    f.ports.host.exit(f.lead);
    const entry = pruneEntry(f.run(), f.ports);
    expect(entry.state).not.toBe('running');
    expect(entry.dead).toEqual([f.lead]);
  });

  it('and a new team does not take a run id whose lead session is left', () => {
    const cwd = tmpDir('rein-lead-id-');
    const ports = fakePorts(NOW, { REIN_LANG: 'en' });
    const id = createRun(teamFromPersonas(['tester']), 'team', cwd, {}, ports).run;
    ports.host.start(leadSessionId(id), { cwd, argv: ['bash'], env: {} });
    const next = createRun(teamFromPersonas(['tester']), 'team', cwd, {}, ports);
    expect(next.run).not.toBe(id);
    expect(next.members[0]!.host.id).toBe(tmuxNameFor(next.run, 'tester-01'));
  });
});
