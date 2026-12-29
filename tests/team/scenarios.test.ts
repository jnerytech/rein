import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocalizedError, UsageError } from '../../src/args.js';
import { textsFor } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { migrateRun } from '../../src/shared/run-record.js';
import { removeMember, stopRun } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, resumeTeam, startTeam } from '../../src/team/launch.js';
import { teamFolder } from '../../src/team/account.js';
import { boardPath, runDir, stateDir, type TeamRun } from '../../src/team/registry.js';
import { reinConfigDir } from '../../src/locations.js';
import { lookupProject } from '../../src/project.js';
import { leadSettings } from '../../src/team/lead-settings.js';
import { memberArgs } from '../../src/team/session-args.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { fakeMemberArgv } from '../fakes/fake-host.js';
import { tmpDir } from '../fakes/tmp.js';
import { systemPrompt } from '../fakes/prompt.js';
import { claimNewRun } from '../fakes/claim-run.js';

/** The config folder and project key the lead's settings deny the persona folders of (ADR 0017, section 5). */
const configOf = (cwd: string, env: NodeJS.ProcessEnv) => ({ dir: reinConfigDir(env), key: lookupProject(cwd, env).key });

// Whole team use cases over fakes only: no tmux, no Claude files, no registry on disk.
// A real port reached by mistake (a forgotten `realPorts()` default) fails the test instead.
vi.mock('../../src/team/tmux.js', () => {
  const reached = () => {
    throw new Error('a scenario reached tmux');
  };
  const names = ['hasTmux', 'requireTmux', 'hasSession', 'newSessionArgs', 'remainOnExitArgs', 'newDetachedSession', 'isPaneDead', 'killSession', 'attachSession'];
  // attachCommand only formats text (member.ts puts it in the team prompt).
  return { ...Object.fromEntries(names.map((n) => [n, reached])), attachCommand: (name: string) => `tmux attach -t ${name}` };
});
vi.mock('../../src/claude-store.js', async (original) => ({
  ...(await original<object>()),
  fsClaudeStore: () => {
    throw new Error("a scenario reached Claude Code's files");
  },
}));

const CWD = '/repos/imgx';
const NOW = new Date('2026-12-10T12:00:00Z');

/** What the lead's environment also says: where the hub reads (mods/rein-hub/hooks/data.ts). */
const hubFoldersOf = (env: NodeJS.ProcessEnv) => ({ REIN_HUB_MEMORY: expect.stringMatching(/progress\.json$/), REIN_HUB_NODE: process.execPath, REIN_HUB_PROFILE: '', REIN_HUB_TEAMS_DIR: stateDir(env), REIN_HUB_CLAUDE_DIR: teamFolder(env).dir });
const LATER = new Date('2026-12-10T13:00:00Z');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

/** What the code under test reads from process.env itself (persona folders) points nowhere real. */
beforeAll(() => {
  const home = tmpDir('rein-scenarios-');
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(home, 'state'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'claude'));
});
afterAll(() => vi.unstubAllEnvs());

function argAfter(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
}

/** A started static team of these personas, with the output so far cleared. */
function started(personas: string[], ports: FakePorts = fakePorts(NOW)): { ports: FakePorts; run: TeamRun } {
  startTeam(teamFromPersonas(personas), 'team', catalog, { cwd: CWD }, ports);
  const run = ports.runs.read('imgx-team-01');
  ports.info.length = 0;
  ports.execs.length = 0;
  return { ports, run };
}

describe('scenarios', () => {
  it('a new run is led by the lead persona, in session <run>-lead-01', () => {
    const ports = fakePorts(NOW);
    const run = claimNewRun(teamFromPersonas(['tester', 'lead']), 'team', CWD, { now: NOW }, ports);
    expect(run.lead).toMatchObject({ persona: 'lead', session: 'imgx-team-01-lead-01' });
    // A member that runs the lead persona is not the lead.
    expect(run.members.map((m) => m.name)).toEqual(['tester-01', 'lead-member-01']);
  });

  it('start: two members in the background, then the lead here', () => {
    const ports = fakePorts(NOW);
    startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: CWD }, ports);

    const run = ports.runs.read('imgx-team-01');
    expect(run.members.map((m) => m.name)).toEqual(['tester-01', 'reviewer-01']);
    expect(run.startedAt).toBe(NOW.toISOString());
    expect(ports.host.starts.map((s) => s.id)).toEqual(['rein-imgx-team-01-tester-01', 'rein-imgx-team-01-reviewer-01']);
    expect(ports.host.starts[0]!.spec.argv.slice(-4)).toEqual(['team', 'member', 'imgx-team-01', 'tester-01']);
    expect(ports.host.starts[0]!.spec.cwd).toBe(CWD);
    expect(linesOf(ports.info)).toEqual(expect.arrayContaining(['Team imgx-team-01 started, with 2 members in the background.', '    rein team status', '    rein team stop imgx-team-01', '  Opening the lead…']));
    // With `--run`: the team's folder is not the one these tests run in.
    expect(ports.info.some((l) => l.includes('rein team attach reviewer-01 --run imgx-team-01'))).toBe(true);

    expect(ports.records).toEqual(['imgx-team-01 imgx-team-01-lead-01']);
    expect(ports.execs).toHaveLength(1);
    const [lead] = ports.execs;
    expect(argAfter(lead!.args, '--name')).toBe('imgx-team-01-lead-01');
    // The lead's settings (ADR 0004).
    expect(lead!.hooks?.env).toEqual({ REIN_TEAM_RUN: 'imgx-team-01', REIN_LEAD_PLACE: 'pane', ...hubFoldersOf(ports.env) });
    // Joined with the address and credential rein fixes for every session (ADR 0012, section 10).
    expect(JSON.parse(argAfter(lead!.args, '--settings')!)).toMatchObject({ permissions: { deny: expect.arrayContaining((leadSettings() as { permissions: { deny: string[] } }).permissions.deny) } });
    // And the run's folder, where the pm keeps the board both the lead and the members are told of.
    expect(ports.mkdirs).toEqual([runDir('imgx-team-01', ports.env), run.options.specs]);
    expect(systemPrompt(lead!.args)).toContain(`Task board: ${boardPath(run, ports.env)} (kept by the pm).`);
    // Members get no guard.
    expect(ports.host.starts[0]!.spec.env).not.toHaveProperty('REIN_LEAD_WRITABLE');
    expect(ports.host.starts[0]!.spec.env).not.toHaveProperty('REIN_LEAD_MEMORY');
  });

  it('start: a member session taken meanwhile undoes the whole start', () => {
    const ports = fakePorts(NOW);
    const start = ports.host.start.bind(ports.host);
    // Another process takes the second member's session right after the first one starts.
    ports.host.start = (id, spec) => {
      const result = start(id, spec);
      ports.host.sessions.set('rein-imgx-team-01-reviewer-01', { spec, state: 'running' });
      return result;
    };

    expect(() => startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: CWD }, ports)).toThrow(
      /A tmux session named rein-imgx-team-01-reviewer-01 already exists, so team imgx-team-01 was not started/,
    );
    // The first member is stopped; the foreign session is left alone; no record remains.
    expect([...ports.host.sessions.keys()]).toEqual(['rein-imgx-team-01-reviewer-01']);
    expect(ports.runs.removed).toEqual(['imgx-team-01']);
    expect(ports.runs.list()).toEqual([]);
    expect(ports.execs).toEqual([]);
  });

  it.each(['en', 'pt-BR'])('a dynamic team with no tmux says before the lead opens that it cannot recruit, and opens it (%s)', (lang) => {
    const ports = fakePorts(NOW);
    ports.host.checkError = new UsageError('tmux is not installed');
    const warning = `rein: ${textsFor(lang).launch.noTmux}`;

    startTeam({ members: [], dynamic: { max: 3 }, lang }, 'dynamic', catalog, { cwd: CWD }, ports);
    expect(ports.warnings.filter((line) => line === warning)).toHaveLength(1);
    expect(ports.execs).toHaveLength(1);

    ports.warnings.length = 0;
    resumeTeam(ports.runs.read('imgx-dynamic-01'), catalog, { interactive: true }, ports);
    expect(ports.warnings.filter((line) => line === warning)).toHaveLength(1);
    expect(ports.execs).toHaveLength(2);
  });

  it('a dynamic team whose host says why it cannot recruit has that said, in the team\'s language', () => {
    const ports = fakePorts(NOW);
    ports.host.checkError = new LocalizedError('garbled', (texts) => texts.place.garbled('C:\\Users\\Ana'));

    startTeam({ members: [], dynamic: { max: 3 }, lang: 'pt-BR' }, 'dynamic', catalog, { cwd: CWD }, ports);
    expect(ports.warnings).toContain(`rein: ${textsFor('pt-BR').place.garbled('C:\\Users\\Ana')}`);
    expect(ports.execs).toHaveLength(1);
  });

  it.each(['en', 'pt-BR'])('a team that would have worktrees and cannot says why, before the lead opens (%s)', (lang) => {
    const texts = textsFor(lang);
    const started = (cwd: string, branch: boolean) => {
      const ports = fakePorts(NOW);
      ports.git = (_cwd, args) => ({ ok: branch || args[0] !== 'symbolic-ref', out: args[0] === 'rev-parse' ? 'true\n' : '', err: '' });
      startTeam({ ...teamFromPersonas(['developer']), lang }, 'team', catalog, { cwd }, ports);
      return ports.warnings.filter((line) => line.includes(texts.place.shared(cwd)));
    };
    const repo = tmpDir('rein-detached-');
    mkdirSync(join(repo, '.git'));
    expect(started(repo, false)).toEqual([`rein: ${texts.place.shared(repo)}\n\n  ${texts.change.noWorktrees.detached(repo)}`]);
    // git says nothing of a repository that is there, as for one of another user.
    const refused = fakePorts(NOW);
    refused.git = () => ({ ok: false, out: '', err: 'detected dubious ownership' });
    startTeam({ ...teamFromPersonas(['developer']), lang }, 'team', catalog, { cwd: repo }, refused);
    expect(refused.warnings).toContain(`rein: ${texts.place.shared(repo)}\n\n  ${texts.place.gitRefused(repo)}`);
    // A dry run says it too: its commands leave the worktrees out.
    const printed = fakePorts(NOW);
    printed.git = () => ({ ok: false, out: '', err: '' });
    startTeam({ ...teamFromPersonas(['developer']), lang }, 'team', catalog, { cwd: repo, printCmd: true }, printed);
    expect(printed.warnings).toContain(`rein: ${texts.place.shared(repo)}\n\n  ${texts.place.gitRefused(repo)}`);
    expect(printed.info.some((line) => line.includes('worktree add'))).toBe(false);
    // No repository, nothing to miss.
    const plainFolder = tmpDir('rein-nogit-');
    const none = fakePorts(NOW);
    none.git = () => ({ ok: false, out: '', err: '' });
    startTeam({ ...teamFromPersonas(['developer']), lang }, 'team', catalog, { cwd: plainFolder }, none);
    expect(none.warnings.filter((line) => line.includes(texts.place.shared(plainFolder)))).toEqual([]);
  });

  it('a team with tmux, or one that does not recruit, is not warned about it', () => {
    const dynamic = fakePorts(NOW);
    startTeam({ members: [], dynamic: { max: 3 } }, 'dynamic', catalog, { cwd: CWD }, dynamic);
    // A fixed team whose members are all up: nothing to bring back, and its lead recruits nobody.
    const fixed = fakePorts(NOW);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD }, fixed);
    const run = fixed.runs.read('imgx-team-01');
    fixed.claude.live.set(run.members[0]!.session, 'idle');
    fixed.host.checkError = new UsageError('tmux is not installed');
    resumeTeam(run, catalog, { interactive: true }, fixed);
    expect([...dynamic.warnings, ...fixed.warnings].filter((line) => line.includes('tmux was not found'))).toEqual([]);
  });

  it('a new team with no member whose lead never starts is not left to resume, and its id is free again', () => {
    const ports = fakePorts(NOW);
    for (let attempt = 0; attempt < 2; attempt++) {
      startTeam({ members: [], dynamic: { max: 3 } }, 'dynamic', catalog, { cwd: CWD }, ports);
      ports.execs.at(-1)!.hooks!.onNotStarted!();
      expect(ports.runs.list()).toEqual([]);
    }
    expect(ports.runs.removed).toEqual(['imgx-dynamic-01', 'imgx-dynamic-01']);

    // A failure before claude is run counts the same.
    ports.mkdir = () => {
      throw new Error('no room');
    };
    expect(() => startTeam({ members: [], dynamic: { max: 3 } }, 'dynamic', catalog, { cwd: CWD }, ports)).toThrow('no room');
    expect(ports.runs.list()).toEqual([]);
  });

  it('a lead that never starts leaves a team whose members are up, and one being resumed', () => {
    const ports = fakePorts(NOW);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD }, ports);
    ports.execs[0]!.hooks!.onNotStarted!();
    expect(ports.runs.list().map((r) => r.run)).toEqual(['imgx-team-01']);

    startTeam({ members: [], dynamic: { max: 3 } }, 'dynamic', catalog, { cwd: CWD }, ports);
    resumeTeam(ports.runs.read('imgx-dynamic-01'), catalog, { interactive: true }, ports);
    ports.execs.at(-1)!.hooks!.onNotStarted!();
    expect(ports.runs.list().map((r) => r.run).sort()).toEqual(['imgx-dynamic-01', 'imgx-team-01']);
  });

  it.each(['en', 'pt-BR'])('a lead that ends with no member says so, not that members keep running (%s)', (lang) => {
    const ports = fakePorts(NOW);
    const texts = textsFor(lang).launch;
    const run = 'imgx-dynamic-01';
    startTeam({ members: [], dynamic: { max: 3 }, lang }, 'dynamic', catalog, { cwd: CWD }, ports);

    ports.info.length = 0;
    ports.execs[0]!.hooks!.onExit!({ code: 0 });
    const rows = (notice: string) => notice.split('\n').slice(2).map((row) => row.trim().replace(/ {2,}/, ' | '));
    expect(ports.info).toHaveLength(1);
    expect(ports.info[0]!.split('\n')[1]).toBe(`rein: ${texts.teamTitle(run)}`);
    expect(rows(ports.info[0]!)).toEqual([texts.noMembers, `${texts.comeBack} | rein team resume ${run}`, `${texts.stop} | rein team stop ${run}`]);

    addMember(ports.runs.read(run), 'tester', {}, catalog, NOW, ports);
    addMember(ports.runs.read(run), 'reviewer', {}, catalog, NOW, ports);
    ports.info.length = 0;
    ports.execs[0]!.hooks!.onExit!({ code: 0 });
    expect(rows(ports.info[0]!)).toEqual([texts.stillRunning(2), `${texts.comeBack} | rein team resume ${run}`, `${texts.see} | rein team status ${run}`, `${texts.stop} | rein team stop ${run}`]);

    // One of them ended: the count is of those that run.
    ports.host.stop(ports.runs.read(run).members[0]!.host!.id);
    ports.info.length = 0;
    ports.execs[0]!.hooks!.onExit!({ code: 0 });
    expect(rows(ports.info[0]!)[0]).toBe(texts.stillRunning(1));
  });

  it.each([
    ['en', []],
    ['en', ['tester']],
    ['pt-BR', []],
    ['pt-BR', ['tester']],
  ])('a lead that ends after its team was stopped is told so, and how to come back (%s, members: %j)', (lang, members) => {
    const ports = fakePorts(NOW);
    const texts = textsFor(lang).launch;
    const run = 'imgx-dynamic-01';
    startTeam({ members: [], dynamic: { max: 3 }, lang }, 'dynamic', catalog, { cwd: CWD }, ports);
    for (const persona of members) addMember(ports.runs.read(run), persona, {}, catalog, NOW, ports);
    ports.runs.update(run, (latest) => void (latest.stoppedAt = NOW.toISOString()));
    ports.info.length = 0;
    ports.execs[0]!.hooks!.onExit!({ code: 0 });
    expect(ports.info).toEqual([`\nrein: ${texts.teamTitle(run)}\n      ${texts.stopped}\n      ${texts.comeBack}  rein team resume ${run}`]);
  });

  it('add: refused at the limit of a dynamic team, before anything starts', () => {
    const ports = fakePorts(NOW);
    const run = claimNewRun({ ...teamFromPersonas(['developer']), dynamic: { max: 1 } }, 'dynamic', CWD, {}, ports);

    expect(() => addMember(run, 'tester', {}, catalog, NOW, ports)).toThrow(
      'Team imgx-dynamic-01 already has 1 active members (its limit). Remove one with rein team remove <member> first.',
    );
    expect(ports.host.starts).toEqual([]);
    expect(ports.runs.read(run.run).members.map((m) => m.name)).toEqual(['developer-01']);
  });

  it('remove: the member is marked removed, then its session stops', () => {
    const { ports, run } = started(['tester', 'reviewer']);

    const member = removeMember(run, 'tester', undefined, {}, LATER, ports);

    expect(member.name).toBe('tester-01');
    expect(ports.runs.read(run.run).members.find((m) => m.name === 'tester-01')!.removedAt).toBe(LATER.toISOString());
    expect([...ports.host.sessions.keys()]).toEqual(['rein-imgx-team-01-reviewer-01']);
  });

  it('add: brings back a removed member with its conversation', () => {
    const { ports, run } = started(['tester']);
    removeMember(run, 'tester-01', undefined, {}, NOW, ports);
    ports.claude.save(CWD, 'imgx-team-01-tester-01', 'conv-tester', LATER);

    const result = addMember(run, 'tester', {}, catalog, LATER, ports);

    expect(result).toMatchObject({ revived: true, removedAt: NOW.toISOString(), resumes: true });
    expect(result.member.name).toBe('tester-01');
    const back = ports.runs.read(run.run).members[0]!;
    expect(back.removedAt).toBeUndefined();
    expect(back.revivedAt).toBe(LATER.toISOString());
    // The member process gets the one-off notice.
    expect(ports.host.starts.at(-1)!.spec.argv.slice(-2)).toEqual(['--revived', NOW.toISOString()]);
    expect(ports.host.probe('rein-imgx-team-01-tester-01')).toBe('running');
  });

  it('add: a new member whose session is taken is dropped from the record again', () => {
    const { ports, run } = started(['tester']);
    // Some other process owns the session the new member would get.
    ports.host.sessions.set('rein-imgx-team-01-reviewer-01', { spec: { cwd: '/', argv: ['foreign'], env: {} }, state: 'running' });

    expect(() => addMember(run, 'reviewer', {}, catalog, LATER, ports)).toThrow(
      'A tmux session named rein-imgx-team-01-reviewer-01 already exists, so reviewer-01 was not added. ' +
        'Close it (fake stop rein-imgx-team-01-reviewer-01) and run the command again.',
    );
    expect(ports.runs.read(run.run).members.map((m) => m.name)).toEqual(['tester-01']);
    expect(ports.host.sessions.get('rein-imgx-team-01-reviewer-01')!.spec.argv).toEqual(['foreign']);
  });

  it('add: a member brought back whose session is taken and not up stays removed', () => {
    const { ports, run } = started(['tester']);
    removeMember(run, 'tester-01', undefined, {}, NOW, ports);
    // Right after the leftover check, another process takes the session; its pane is not running.
    ports.host.start = (id, spec) => {
      ports.host.starts.push({ id, spec });
      ports.host.sessions.set(id, { spec: { cwd: '/', argv: ['foreign'], env: {} }, state: 'exited' });
      return 'exists';
    };

    expect(() => addMember(run, 'tester-01', {}, catalog, LATER, ports)).toThrow(
      'A tmux session named rein-imgx-team-01-tester-01 already exists, so tester-01 was not brought back. ' +
        'Close it (fake stop rein-imgx-team-01-tester-01) and run the command again.',
    );
    const back = ports.runs.read(run.run).members[0]!;
    expect(back.removedAt).toBe(NOW.toISOString());
    expect(back.revivedAt).toBeUndefined();
  });

  it('stop: marks the run stopped and stops every member session', () => {
    const { ports, run } = started(['tester', 'reviewer']);

    expect(stopRun(run, ports)).toBe(2);

    expect(ports.runs.read(run.run).stoppedAt).toBe(NOW.toISOString());
    expect(ports.host.sessions.size).toBe(0);
  });

  it('resume: keeps a live member, restarts an exited one and starts one that never ran', () => {
    const ports = fakePorts(LATER);
    const run = claimNewRun(teamFromPersonas(['tester', 'reviewer', 'developer']), 'team', CWD, { now: NOW }, ports);
    const [live, exited, never] = run.members;
    ports.host.start(live!.host.id, { cwd: CWD, argv: fakeMemberArgv(run.run, live!.name), env: {} });
    ports.claude.live.set(live!.session, 'idle');
    ports.host.start(exited!.host.id, { cwd: CWD, argv: fakeMemberArgv(run.run, exited!.name), env: {} });
    ports.host.exit(exited!.host.id);
    ports.claude.save(CWD, exited!.session, 'conv-reviewer', LATER);
    ports.host.starts.length = 0;

    resumeTeam(run, catalog, { interactive: true }, ports);

    expect(ports.host.starts.map((s) => s.id)).toEqual([exited!.host.id, never!.host.id]);
    expect(ports.host.probe(exited!.host.id)).toBe('running');
    expect(ports.host.sessions.get(live!.host.id)!.spec.argv).toEqual(fakeMemberArgv(run.run, live!.name));
    expect(linesOf(ports.info)).toEqual(expect.arrayContaining([
      'Team imgx-team-01 is running again.',
      expect.stringMatching(/^ {4}tester-01 +was already running /),
      expect.stringMatching(/^ {4}reviewer-01 +continues its conversation /),
      expect.stringMatching(/^ {4}developer-01 +starts a new conversation /),
    ]));
    expect(ports.runs.read(run.run)).toMatchObject({ stoppedAt: null, resumedAt: LATER.toISOString() });
    expect(ports.chdirs).toEqual([CWD]);
    expect(ports.execs).toHaveLength(1);
    expect(argAfter(ports.execs[0]!.args, '--name')).toBe('imgx-team-01-lead-01');
  });

  it('resume renders the system prompt anew in every resumed session, and only there', () => {
    const ports = fakePorts(LATER);
    const run = claimNewRun(teamFromPersonas(['reviewer', 'developer']), 'team', CWD, { now: NOW }, ports);
    const [resumed, fresh] = run.members;
    ports.claude.save(CWD, resumed!.session, 'conv-reviewer', LATER);
    ports.claude.save(CWD, run.lead.session, 'conv-lead', LATER);

    resumeTeam(run, catalog, { interactive: true }, ports);

    // Claude Code resends the prompt recorded on a conversation's first request unless told otherwise:
    // the resume note and the current teammates would never reach the lead.
    const lead = ports.execs[0]!.args;
    expect(argAfter(lead, '--resume')).toBe('conv-lead');
    expect(argAfter(lead, '--system-prompt-snapshot')).toBe('off');
    expect(argAfter(memberArgs(run, resumed!, catalog, undefined, undefined, ports), '--system-prompt-snapshot')).toBe('off');
    // A new conversation records its prompt as Claude Code does by default.
    expect(memberArgs(run, fresh!, catalog, undefined, undefined, ports)).not.toContain('--system-prompt-snapshot');
    // A member is told where the team's board is, as rein's own environment puts it.
    expect(systemPrompt(memberArgs(run, fresh!, catalog, undefined, undefined, ports))).toContain(
      `Task board: ${boardPath(run, ports.env)} (kept by the pm).`,
    );
    expect(ports.warnings).toEqual([]);
  });

  it('resume with a Claude Code that lacks --system-prompt-snapshot leaves it out and says so once', () => {
    const ports = fakePorts(LATER);
    ports.unsupported.add('--system-prompt-snapshot');
    const run = claimNewRun(teamFromPersonas(['reviewer']), 'team', CWD, { now: NOW }, ports);
    ports.claude.save(CWD, run.members[0]!.session, 'conv-reviewer', LATER);
    ports.claude.save(CWD, run.lead.session, 'conv-lead', LATER);

    resumeTeam(run, catalog, { interactive: true }, ports);

    expect(ports.execs[0]!.args).toContain('--resume');
    expect(ports.execs[0]!.args).not.toContain('--system-prompt-snapshot');
    expect(memberArgs(run, run.members[0]!, catalog, undefined, undefined, ports)).not.toContain('--system-prompt-snapshot');
    expect(ports.warnings).toEqual(['rein: this Claude Code cannot refresh the system prompt on resume; update it']);
  });

  it('resume with a claude that does not run neither passes the flag nor blames its version', () => {
    const ports = fakePorts(LATER);
    ports.isUnrunnable = true;
    const run = claimNewRun(teamFromPersonas(['reviewer']), 'team', CWD, { now: NOW }, ports);
    ports.claude.save(CWD, run.lead.session, 'conv-lead', LATER);

    resumeTeam(run, catalog, { interactive: true }, ports);

    expect(ports.execs[0]!.args).not.toContain('--system-prompt-snapshot');
    expect(ports.warnings).toEqual([]);
  });

  it('add that brings back a member with its conversation warns about an older claude, once', () => {
    const { ports, run } = started(['tester']);
    const tester = run.members[0]!;
    removeMember(run, tester.name, undefined, {}, NOW, ports);
    ports.claude.save(CWD, tester.session, 'conv-tester', LATER);
    ports.unsupported.add('--system-prompt-snapshot');

    addMember(run, 'tester', {}, catalog, LATER, ports);

    expect(ports.warnings).toEqual(['rein: this Claude Code cannot refresh the system prompt on resume; update it']);
  });

  it('resume --print-cmd shows the flag on the resumed lead', () => {
    const ports = fakePorts(LATER);
    const run = claimNewRun(teamFromPersonas(['reviewer']), 'team', CWD, { now: NOW }, ports);
    ports.claude.save(CWD, run.lead.session, 'conv-lead', LATER);

    resumeTeam(run, catalog, { printCmd: true }, ports);

    expect(ports.info.some((l) => l.includes('--resume conv-lead') && l.includes('--system-prompt-snapshot off'))).toBe(true);
  });

  it('says in the team\'s language what it started, and how to find and stop it', () => {
    const ports = fakePorts(NOW);
    const def = { ...teamFromPersonas(['reviewer']), lang: 'pt-BR' };

    startTeam(def, 'team', catalog, { cwd: CWD }, ports);

    const said = ports.info.join('\n');
    expect(said).toMatch(/A equipe \S+ começou, com 1 membro em segundo plano\./);
    expect(said).toMatch(/reviewer-01 +\S+-reviewer-01 +rein team attach reviewer-01/);
    expect(said).toContain('Todos os membros trabalham em ');
    expect(said).toMatch(/Para parar a equipe:\n {4}rein team stop \S+/);
    expect(said).toContain('Abrindo a líder…');
    expect(said).not.toMatch(/started|Starting|Stop:/);

    ports.execs[0]!.hooks!.onExit!({ code: 0 });
    expect(ports.info.at(-1)).toMatch(/^\nrein: Equipe \S+\n +1 membro continua rodando em segundo plano\.\n +Voltar +rein team resume \S+\n +Ver +rein team status \S+\n +Parar +rein team stop \S+$/);
  });

  it('resume of a run with the members of rein 0.13 brings back the same conversations, by session name (I2)', () => {
    // The 0.13 record at the current version: only the leader's field and session changed (ADR 0004).
    const { coordinator: _coordinator, ...v0 } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'runs', 'v0-0.13-dynamic.json'), 'utf8'));
    const members = (v0.members as { tmux: string }[]).map(({ tmux, ...m }) => ({ ...m, host: { kind: 'tmux', id: tmux } }));
    const fixture = { ...v0, members, lead: { persona: 'lead', session: 'app-dynamic-01-lead-01', autocompact: '256000' }, schemaVersion: 7 };
    const ports = fakePorts(LATER);
    const options = { ...fixture.options, workDir: runDir('app-dynamic-01', ports.env), profile: teamFolder(ports.env), network: {} };
    ports.runs.put(migrateRun({ ...fixture, options }));
    const run = ports.runs.read('app-dynamic-01');
    const cwd = '/home/user/projects/app';
    const after = new Date('2026-12-10T23:00:00Z');
    ports.claude.save(cwd, 'app-dynamic-01-lead-01', 'conv-lead', after);
    ports.claude.save(cwd, 'app-dynamic-01-architect-01', 'conv-architect', after);
    // Same name, but from before the run started: another run's conversation, never resumed.
    ports.claude.save(cwd, 'app-dynamic-01-developer-01', 'conv-older', new Date('2026-12-01T00:00:00Z'));

    resumeTeam(run, catalog, { interactive: true }, ports);

    expect(ports.host.starts.map((s) => s.id)).toEqual(members.map((m) => m.host.id));
    const said = linesOf(ports.info);
    expect(said).toContain('A equipe app-dynamic-01 está rodando de novo.');
    expect(said.filter((line) => line.includes('continua a conversa')).map((line) => line.trim().split(' ')[0])).toEqual(['architect-01']);
    expect(said.filter((line) => line.includes('começa uma conversa nova'))).toHaveLength(6);
    const [lead] = ports.execs;
    expect(argAfter(lead!.args, '--resume')).toBe('conv-lead');
    expect(lead!.hooks?.env).toEqual({ REIN_TEAM_RUN: 'app-dynamic-01', REIN_LEAD_PLACE: 'pane', ...hubFoldersOf(ports.env) });
    expect(JSON.parse(argAfter(lead!.args, '--settings')!)).toMatchObject({ permissions: { deny: expect.arrayContaining((leadSettings() as { permissions: { deny: string[] } }).permissions.deny) } });
    expect(ports.mkdirs).toEqual([runDir('app-dynamic-01', ports.env)]);
    expect(ports.chdirs).toEqual([cwd]);
    // The record keeps its members as they were; only the resume is recorded.
    const record = ports.runs.read('app-dynamic-01');
    expect(record.members).toEqual(migrateRun(fixture).members);
    expect(record.resumedAt).toBe(LATER.toISOString());
  });
});
