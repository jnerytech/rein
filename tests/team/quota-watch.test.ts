import { writeCounter } from '../../src/hooks/model-calls-guard.js';
import { turnsDir } from '../../src/team/model-calls.js';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { printStatus } from '../../src/team/status-view.js';
import { TICK_MS } from '../../src/launch.js';
import { teamFromPersonas, type TeamDef } from '../../src/team/definition.js';
import { resumeTeam, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { quotaStatus, setQuota, showQuota } from '../../src/team/quota.js';
import { flagFile, quotaDir } from '../../src/team/quota-files.js';
import { writeState } from '../../src/team/opencode/member-state.js';
import { agentStatePath } from '../../src/shared/agent-state.js';
import { stateDir } from '../../src/team/registry.js';
import { addClaudeReading, addProgramReading } from '../../src/shared/quota.js';
import { updateSpend } from '../../src/spend-file.js';
import { BRAKE_MS, climbOf, forTmux, paneOf, paneUsable, quotaTick, quotaWatcher, silentWatchers, startQuotaWatch } from '../../src/team/quota-watch.js';
import { fakePorts, type FakePorts, inPipe, linesOf } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS, NAMED_PIPES, WINDOWS } from '../fakes/machine.js';
import { noteAmount, noteBatch, noteUnread } from '../../src/quota-marks.js';

// What the brake leaves of a member on another program is ended by `leftovers.ts`, which has its own tests.
const left = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
vi.mock('../../src/team/leftovers.js', () => ({ endLeftoverServers: left }));

// ADR 0013, decision 3: the tick that every rein process of the team runs. The host and Claude Code are fakes.

beforeEach(() => left.mockClear());

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');
const RESET = NOW.getTime() + 3_600_000;

function team(def: TeamDef, extraEnv: NodeJS.ProcessEnv = {}, now = NOW) {
  const base = realpathSync(tmpDir('rein-watch-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base, ...extraEnv };
  const fake: FakePorts = fakePorts(now, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  startTeam(def, 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  const meter = (member: string, reading: object) => {
    const dir = quotaDir(RUN, env);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${member}.json`), JSON.stringify(reading));
  };
  const pct = (five: number, at = NOW.getTime()) => meter('lead', { at, fiveHour: { pct: five, resetsAt: RESET } });
  return { base, cwd, env, fake, ports, run, meter, pct };
}

const limited = (): TeamDef => ({ ...teamFromPersonas(['developer']), quota: { limits: { '5h': 80, '7d': 60 } } });
const pane = { socket: '/tmp/sock', pane: '%3' };

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('the tick', () => {
  it('is installed only while the team has a limit', () => {
    const t = team(limited());
    expect(quotaWatcher(RUN, 'lead', t.ports)).toBeTypeOf('function');
    expect(t.fake.execs[0]?.hooks?.tick).toBeTypeOf('function');
    const none = team(teamFromPersonas(['developer']));
    expect(quotaWatcher(RUN, 'lead', none.ports)).toBeUndefined();
    quotaTick(RUN, 'lead', none.ports);
    expect(none.run().quotaState).toBeUndefined();
    expect(silentWatchers(RUN, none.env, NOW.getTime())).toEqual([]);
    expect(none.fake.execs).toHaveLength(1);
    // The tick that exists is the tool-call watcher's, not the quota's.
    expect(none.fake.execs[0]?.hooks?.tick).toBeTypeOf('function');
    expect(none.run().quotaState).toBeUndefined();
  });

  it('moves the level up with the readings, records it and tells the user once per level', () => {
    const t = team(limited(), { TMUX: `${pane.socket},1,0`, TMUX_PANE: pane.pane });
    const shown: string[] = [];
    const display = (_: unknown, text: string) => void shown.push(text);
    const tick = () => quotaTick(RUN, 'lead', t.ports, display);

    t.pct(60);
    tick();
    expect(t.run().quotaState).toMatchObject({ level: 'ok', pane });
    expect(shown).toEqual([]);

    t.pct(71);
    tick();
    tick();
    expect(t.run().quotaState).toMatchObject({ level: 'warn', notified: 'warn', since: NOW.getTime() });
    expect(shown).toEqual(['rein quota: 5h at 71% of its 80% limit: warning.']);

    t.pct(76);
    tick();
    t.pct(79);
    tick();
    tick();
    expect(shown).toEqual([
      'rein quota: 5h at 71% of its 80% limit: warning.',
      'rein quota: 5h at 76% of its 80% limit: checkpoint level, the sessions are saving their work.',
      expect.stringMatching(/^rein quota: 5h at 79% of its 80% limit: stop level, resets /),
      expect.stringMatching(/^rein quota: the team will resume by itself at /),
    ]);
    expect(t.run().quotaState?.level).toBe('stopped');
  });

  it('holds the stop level when a reading goes missing or old, and at the reset when the team will not resume by itself', () => {
    const t = team({ ...limited(), quota: { limits: { '5h': 80, '7d': 60 }, resume: 'manual' } });
    t.pct(79);
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('stopped');
    t.pct(5, NOW.getTime() - 60 * 60_000);
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('stopped');
    const later = { ...t.ports, now: () => new Date(RESET + 1000) };
    quotaTick(RUN, 'lead', later);
    expect(t.run().quotaState?.level).toBe('stopped');
    expect(t.run().quotaState?.notified).toBe('stopped');
  });

  it('does not touch the record when nothing changes, and two processes reach the same state', () => {
    const t = team(limited());
    t.pct(71);
    quotaTick(RUN, 'lead', t.ports);
    const file = join(t.env.XDG_STATE_HOME!, 'rein', 'teams', `${RUN}.json`);
    const before = statSync(file);
    const first = JSON.stringify(t.run().quotaState);
    const update = vi.spyOn(t.ports.runs, 'update');
    quotaTick(RUN, 'developer-01', t.ports);
    t.pct(72);
    quotaTick(RUN, 'lead', t.ports);
    expect(update).not.toHaveBeenCalled();
    const after = statSync(file);
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
    expect(JSON.stringify(t.run().quotaState)).toBe(first);
  });

  it('tells once that no reading came for ten minutes, and clears it at the next reading', () => {
    const t = team(limited(), { TMUX: `${pane.socket},1,0`, TMUX_PANE: pane.pane }, new Date(NOW.getTime() + 11 * 60_000));
    const started = JSON.stringify(t.run().startedAt);
    expect(started).toBeTruthy();
    const shown: string[] = [];
    const display = (_: unknown, text: string) => void shown.push(text);
    // The run began in the fake clock of this test, so move the record back by hand.
    t.ports.runs.update(RUN, (r) => {
      r.startedAt = new Date(NOW.getTime()).toISOString();
    });
    quotaTick(RUN, 'lead', t.ports, display);
    quotaTick(RUN, 'lead', t.ports, display);
    expect(shown).toEqual(['rein quota: no reading for 10 minutes, so the limit is not being measured.']);
    expect(t.run().quotaState?.silent).toBe(true);
    t.pct(10, NOW.getTime() + 11 * 60_000);
    quotaTick(RUN, 'lead', t.ports, display);
    expect(t.run().quotaState?.silent).toBeUndefined();
  });

  it('a failure is a warning, not an exception', () => {
    const t = team(limited());
    vi.spyOn(t.ports.runs, 'update').mockImplementation(() => {
      throw new Error('disk full');
    });
    t.pct(71);
    expect(() => quotaTick(RUN, 'lead', t.ports)).not.toThrow();
    expect(t.fake.warnings).toContain('rein: quota watcher: disk full');
  });

  it('tells a failure once, again only when it changes or after ten minutes, and stops when the record is gone', () => {
    const t = team(limited());
    let clock = NOW.getTime();
    const ports = { ...t.ports, now: () => new Date(clock) };
    const tick = quotaWatcher(RUN, 'lead', ports)!;
    let reason = 'disk full';
    vi.spyOn(t.ports.runs, 'update').mockImplementation(() => {
      throw new Error(reason);
    });
    t.pct(71);
    t.fake.warnings.length = 0;
    tick();
    tick();
    clock += 5 * 60_000;
    tick();
    expect(t.fake.warnings).toEqual(['rein: quota watcher: disk full']);
    reason = 'newer record';
    tick();
    clock += 10 * 60_000;
    reason = 'newer record';
    tick();
    expect(t.fake.warnings).toEqual(['rein: quota watcher: disk full', 'rein: quota watcher: newer record', 'rein: quota watcher: newer record']);
    rmSync(join(t.env.XDG_STATE_HOME!, 'rein', 'teams', `${RUN}.json`));
    const read = vi.spyOn(t.ports.runs, 'read');
    tick();
    tick();
    expect(read).toHaveBeenCalledTimes(1);
    expect(t.fake.warnings).toHaveLength(3);
  });

  it('ignores a quotaState in the record that is not what rein writes', () => {
    const t = team(limited());
    t.ports.runs.update(RUN, (r) => {
      (r as { quotaState?: unknown }).quotaState = { level: 'stopped', windows: 'x' };
    });
    t.pct(10);
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('ok');
  });
});

describe('the watchers', () => {
  it('marks that each process looks, and shows one that has been silent for a minute', () => {
    const t = team(limited());
    quotaTick(RUN, 'lead', t.ports);
    quotaTick(RUN, 'developer-01', t.ports);
    expect(silentWatchers(RUN, t.env, NOW.getTime())).toEqual([]);
    expect(silentWatchers(RUN, t.env, NOW.getTime() + 61_000)).toEqual([
      { who: 'developer-01', seconds: 61 },
      { who: 'lead', seconds: 61 },
    ]);
    t.fake.info.length = 0;
    const later = { ...t.ports, now: () => new Date(NOW.getTime() + 125_000) };
    printStatus(t.run(), later);
    expect(linesOf(t.fake.info)).toContain('  no watcher for 125 s: lead');
  });

  it.skipIf(!FILE_LINKS)('ignores a file that is not a time, a link, a folder and a named pipe', () => {
    const t = team(limited());
    quotaTick(RUN, 'lead', t.ports);
    const dir = join(quotaDir(RUN, t.env), 'watch');
    writeFileSync(join(dir, 'junk'), 'not a time');
    writeFileSync(join(t.base, 'target'), '1000000000');
    symlinkSync(join(t.base, 'target'), join(dir, 'link'));
    mkdirSync(join(dir, 'folder'));
    if (NAMED_PIPES) execFileSync('mkfifo', [join(dir, 'pipe')]);
    expect(silentWatchers(RUN, t.env, NOW.getTime() + 61_000).map((w) => w.who)).toEqual(['lead']);
  });

  it('does not write where the quota folder is a link either', () => {
    const t = team(limited());
    const elsewhere = join(t.base, 'outside');
    mkdirSync(elsewhere);
    rmSync(quotaDir(RUN, t.env), { recursive: true, force: true });
    symlinkSync(elsewhere, quotaDir(RUN, t.env), 'junction');
    quotaTick(RUN, 'lead', t.ports);
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('shows no control character of a broken record in the warning', () => {
    const t = team(limited());
    const file = join(t.env.XDG_STATE_HOME!, 'rein', 'teams', `${RUN}.json`);
    writeFileSync(file, 'xx\u001b]0;PWN\u0007 bad');
    t.fake.warnings.length = 0;
    quotaTick(RUN, 'lead', t.ports);
    expect(t.fake.warnings).toHaveLength(1);
    expect(t.fake.warnings[0]).not.toMatch(/[\u0000-\u001f]/);
  });

  it('does not write where the watch folder is a link', () => {
    const t = team(limited());
    const elsewhere = join(t.base, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(quotaDir(RUN, t.env), { recursive: true });
    symlinkSync(elsewhere, join(quotaDir(RUN, t.env), 'watch'), 'junction');
    quotaTick(RUN, 'lead', t.ports);
    expect(readdirSync(elsewhere)).toEqual([]);
  });
});

describe('the message in the pane', () => {
  // Windows listens on a named pipe, not on a path, and has no tmux.
  it.skipIf(WINDOWS || !FILE_LINKS)('reads the socket and pane from tmux variables and checks them', async () => {
    expect(paneOf({ TMUX: '/tmp/tmux-1000/default,123,0', TMUX_PANE: '%12' })).toEqual({ socket: '/tmp/tmux-1000/default', pane: '%12' });
    for (const env of [{}, { TMUX: 'rel/sock,1,0', TMUX_PANE: '%1' }, { TMUX: '/s,1,0', TMUX_PANE: '%1;touch x' }, { TMUX: '/s,1,0', TMUX_PANE: 'main:0' }]) {
      expect(paneOf(env)).toBeUndefined();
    }
    const base = realpathSync(tmpDir('rein-sock-'));
    const socket = join(base, 's');
    const server = createServer();
    await new Promise<void>((done) => server.listen(socket, done));
    try {
      expect(paneUsable({ socket, pane: '%3' })).toBe(true);
      expect(paneUsable({ socket, pane: '%3; x' })).toBe(false);
      writeFileSync(join(base, 'file'), '');
      expect(paneUsable({ socket: join(base, 'file'), pane: '%3' })).toBe(false);
      symlinkSync(socket, join(base, 'link'));
      expect(paneUsable({ socket: join(base, 'link'), pane: '%3' })).toBe(false);
      expect(paneUsable({ socket: 'relative', pane: '%3' })).toBe(false);
    } finally {
      server.close();
    }
  });

  it('doubles every # so tmux expands nothing, and only numbers of the meter files reach the text', () => {
    expect(forTmux('a #(touch x) #{pane_id} ##')).toBe('a ##(touch x) ##{pane_id} ####');
    const t = team(limited(), { TMUX: `${pane.socket},1,0`, TMUX_PANE: pane.pane });
    t.meter('lead', { at: NOW.getTime(), session: 'a-b', fiveHour: { pct: 76, resetsAt: RESET }, note: '#(touch /tmp/pwned)' });
    const shown: string[] = [];
    quotaTick(RUN, 'lead', t.ports, (_, text) => void shown.push(text));
    expect(shown).toHaveLength(1);
    expect(shown[0]).not.toMatch(/#|pwned/);
  });

  it('shows nothing where the lead has no tmux pane, and no pane of a member is used', () => {
    const t = team(limited());
    const shown: string[] = [];
    t.pct(79);
    quotaTick(RUN, 'lead', t.ports, (_, text) => void shown.push(text));
    expect(shown).toEqual([]);
    const withTmux = team(limited(), { TMUX: `${pane.socket},1,0`, TMUX_PANE: pane.pane });
    withTmux.pct(79);
    quotaTick(RUN, 'developer-01', withTmux.ports, (_, text) => void shown.push(text));
    expect(withTmux.run().quotaState?.pane).toBeUndefined();
    expect(shown).toEqual([]);
  });

  it('does not use a pane the record has that fails the checks', () => {
    const t = team(limited());
    t.ports.runs.update(RUN, (r) => {
      r.quotaState = { level: 'ok', windows: {}, pane: { socket: '/nonexistent/sock', pane: '%1' } };
    });
    t.pct(79);
    const display = vi.fn();
    quotaTick(RUN, 'lead', t.ports, display);
    // The display function is the one that checks: the real one does not run a command for this socket.
    expect(() => quotaTick(RUN, 'lead', t.ports)).not.toThrow();
    expect(paneUsable({ socket: '/nonexistent/sock', pane: '%1' })).toBe(false);
  });
});

describe('what the user sees', () => {
  it('tells the level at a resume, and nothing while the team is within its limit', () => {
    const t = team(limited());
    for (const m of t.run().members) t.fake.host.stop(m.host!.id);
    t.ports.ask = () => true;
    const resume = () => resumeTeam(t.run(), catalog, { interactive: true, printCmd: false }, t.ports);
    t.pct(10);
    quotaTick(RUN, 'lead', t.ports);
    t.fake.info.length = 0;
    resume();
    expect(t.fake.info.join('\n')).not.toMatch(/within the limit|quota/i);
    t.pct(76);
    quotaTick(RUN, 'lead', t.ports);
    for (const m of t.run().members) t.fake.host.stop(m.host!.id);
    t.fake.info.length = 0;
    resume();
    expect(t.fake.info.join('\n')).toMatch(/checkpoint/);
  });

  it('shows the level the tick kept in rein team status and rein team quota', () => {
    const t = team(limited());
    t.pct(76);
    quotaTick(RUN, 'lead', t.ports);
    t.fake.info.length = 0;
    printStatus(t.run(), t.ports);
    expect(linesOf(t.fake.info)).toContain('  quota: 5h 76/80 · 7d –/60 (checkpoint)');
  });
});

describe('checkpoint, flag file, brake and wake', () => {
  const memberOf = (t: ReturnType<typeof team>) => t.run().members[0]!;
  const flag = (t: ReturnType<typeof team>) => JSON.parse(readFileSync(flagFile(RUN, t.env), 'utf8')) as { level: string; since: number };

  it('moves to checkpointed once every member is idle with a checkpoint newer than the level, and the flag follows', () => {
    const t = team(limited());
    const member = memberOf(t);
    t.fake.claude.live.set(member.session, 'busy');
    t.pct(76);
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('checkpoint');
    expect(flag(t).level).toBe('checkpoint');
    // Idle without a checkpoint: not yet.
    t.fake.claude.live.set(member.session, 'idle');
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('checkpoint');
    const dir = join(quotaDir(RUN, t.env), 'checkpoints');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${member.name}.md`), 'saved: step 3 of 5\n');
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('checkpointed');
    expect(flag(t).level).toBe('checkpointed');
    // It stays there when the reading drops.
    t.pct(1);
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('checkpointed');
  });

  // A percent limit measures the Claude account: a member on another program goes on (ADR 0021), so nobody waits for it to save.
  it.each([{ others: ['developer-01'] }, { others: ['developer-01', 'reviewer-01'] }])('does not wait for the members on opencode to save: $others', ({ others }) => {
    const t = team({ ...teamFromPersonas(['developer', 'reviewer']), quota: { limits: { '5h': 80 } } });
    t.ports.runs.update(RUN, (latest) => {
      for (const member of latest.members) if (others.includes(member.name)) member.program = { name: 'opencode', session: 'ses_1' };
    });
    const claude = t.run().members.filter((m) => !m.program);
    for (const member of claude) t.fake.claude.live.set(member.session, 'busy');
    t.pct(76);
    quotaTick(RUN, 'lead', t.ports);
    // With no Claude Code session open there is nothing to wait for.
    expect(t.run().quotaState?.level).toBe(claude.length ? 'checkpoint' : 'checkpointed');
    for (const member of claude) t.fake.claude.live.set(member.session, 'idle');
    const dir = join(quotaDir(RUN, t.env), 'checkpoints');
    mkdirSync(dir, { recursive: true });
    for (const member of claude) writeFileSync(join(dir, `${member.name}.md`), 'saved\n');
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('checkpointed');
  });

  // The note to save reaches the lead only while the level is `checkpoint`: it is waited for like a member.
  it.each([
    { team: 'all on Claude Code, idle', others: [] },
    { team: 'mixed', others: ['developer-01'] },
    { team: 'all members on opencode', others: ['developer-01', 'reviewer-01'] },
  ])('waits for a lead that works to save: $team', ({ others }) => {
    const t = team({ ...teamFromPersonas(['developer', 'reviewer']), quota: { limits: { '5h': 80 } } });
    t.ports.runs.update(RUN, (latest) => {
      for (const member of latest.members) if (others.includes(member.name)) member.program = { name: 'opencode', session: 'ses_1' };
    });
    for (const member of t.run().members) if (!member.program) t.fake.claude.live.set(member.session, 'idle');
    const lead = t.run().lead.session;
    t.fake.claude.live.set(lead, 'busy');
    t.pct(76);
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('checkpoint');
    // Idle without a checkpoint: not yet.
    t.fake.claude.live.set(lead, 'idle');
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('checkpoint');
    const dir = join(quotaDir(RUN, t.env), 'checkpoints');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'lead.md'), 'saved\n');
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('checkpointed');
  });

  it.each([
    { others: [], says: 'the team is idle until' },
    { others: ['developer-01'], says: 'the Claude Code sessions are idle until' },
  ])('says who is idle once the work is saved: $says', ({ others, says }) => {
    const t = team(limited(), { TMUX: '/tmp/sock,1,0', TMUX_PANE: '%3' });
    t.ports.runs.update(RUN, (latest) => {
      for (const member of latest.members) if (others.includes(member.name)) member.program = { name: 'opencode', session: 'ses_1' };
    });
    const shown: string[] = [];
    for (const member of t.run().members) if (!member.program) t.fake.claude.live.set(member.session, 'idle');
    t.pct(76);
    quotaTick(RUN, 'lead', t.ports, (_, text) => shown.push(text));
    expect(shown.join()).toContain(says);
  });

  it.skipIf(!FILE_LINKS)('counts a member that was idle when the checkpoint level began, and ignores an old or linked checkpoint', () => {
    const t = team(limited());
    const member = memberOf(t);
    const dir = join(quotaDir(RUN, t.env), 'checkpoints');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(t.base, 'target.md'), 'x');
    symlinkSync(join(t.base, 'target.md'), join(dir, `${member.name}.md`));
    t.fake.claude.live.set(member.session, 'busy');
    t.pct(76);
    quotaTick(RUN, 'lead', t.ports);
    t.fake.claude.live.set(member.session, 'idle');
    quotaTick(RUN, 'lead', t.ports);
    expect(t.run().quotaState?.level).toBe('checkpoint');
    const idle = team(limited());
    idle.fake.claude.live.set(memberOf(idle).session, 'idle');
    idle.pct(76);
    quotaTick(RUN, 'lead', idle.ports);
    expect(idle.run().quotaState?.level).toBe('checkpointed');
  });

  it('writes the flag again when it is deleted, edited or replaced by a folder or a link, and marks it tampered', () => {
    const t = team(limited());
    t.pct(79);
    quotaTick(RUN, 'lead', t.ports);
    expect(flag(t).level).toBe('stopped');
    expect(t.run().quotaState?.tampered).toBeUndefined();
    rmSync(flagFile(RUN, t.env));
    quotaTick(RUN, 'lead', t.ports);
    expect(flag(t).level).toBe('stopped');
    expect(t.run().quotaState?.tampered).toBe(true);

    const e = team(limited());
    e.pct(79);
    quotaTick(RUN, 'lead', e.ports);
    writeFileSync(flagFile(RUN, e.env), '{"level":"ok"}');
    quotaTick(RUN, 'lead', e.ports);
    expect(flag(e).level).toBe('stopped');
    expect(e.run().quotaState?.tampered).toBe(true);

    const f = team(limited());
    f.pct(79);
    quotaTick(RUN, 'lead', f.ports);
    rmSync(flagFile(RUN, f.env));
    const outside = join(f.base, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep.txt'), 'kept');
    symlinkSync(outside, flagFile(RUN, f.env), 'junction');
    quotaTick(RUN, 'lead', f.ports);
    expect(flag(f).level).toBe('stopped');
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('kept');

    const d = team(limited());
    d.pct(79);
    quotaTick(RUN, 'lead', d.ports);
    rmSync(flagFile(RUN, d.env));
    mkdirSync(flagFile(RUN, d.env));
    writeFileSync(join(flagFile(RUN, d.env), 'a'), 'x');
    quotaTick(RUN, 'lead', d.ports);
    expect(flag(d).level).toBe('stopped');
  });

  it.each(['busy', 'stuck'])('closes the members still %s two minutes after the stop level, from the lead only', (status) => {
    const t = team(limited());
    const member = memberOf(t);
    t.fake.claude.live.set(member.session, status);
    t.pct(79);
    let clock = NOW.getTime();
    const ports = { ...t.ports, now: () => new Date(clock) };
    quotaTick(RUN, 'lead', ports);
    clock += BRAKE_MS - 1000;
    t.pct(79, clock);
    quotaTick(RUN, 'lead', ports);
    expect(t.fake.host.sessions.has(member.host.id)).toBe(true);
    clock += 2000;
    t.pct(79, clock);
    quotaTick(RUN, member.name, ports);
    expect(t.fake.host.sessions.has(member.host.id)).toBe(true);
    quotaTick(RUN, 'lead', ports);
    expect(t.fake.host.sessions.has(member.host.id)).toBe(false);
  });

  it('wakes a member once, from its own process, when --continue sets wakeAt', () => {
    const t = team(limited());
    const member = memberOf(t);
    t.fake.claude.live.set(member.session, 'idle');
    t.pct(10);
    const memory = { samples: [] };
    quotaTick(RUN, member.name, t.ports, undefined, undefined, memory);
    t.ports.runs.update(RUN, (r) => {
      r.quotaState = { ...r.quotaState!, wakeAt: NOW.getTime() + 1 };
    });
    quotaTick(RUN, 'lead', t.ports);
    expect(t.fake.host.sent).toEqual([]);
    quotaTick(RUN, member.name, t.ports, undefined, undefined, memory);
    quotaTick(RUN, member.name, t.ports, undefined, undefined, memory);
    expect(t.fake.host.sent).toHaveLength(1);
    expect(t.fake.host.sent[0]).toMatchObject({ id: member.host.id, sent: true });
    expect(t.fake.host.sent[0]!.text).toMatch(/The team may work again/);
  });

  it.each([
    ['draft', 'its input box is not empty'],
    ['editor-mode', 'its editor is in vim mode'],
    ['dead', 'its window is closed'],
  ] as const)('says that a member was not woken (%s): in status, in quota and once in the lead\'s pane', (refusal, why) => {
    const t = team(limited());
    const member = memberOf(t);
    t.fake.claude.live.set(member.session, 'idle');
    t.pct(10);
    const memory = { samples: [] };
    quotaTick(RUN, member.name, t.ports, undefined, undefined, memory);
    t.ports.runs.update(RUN, (r) => {
      r.quotaState = { ...r.quotaState!, wakeAt: NOW.getTime() + 1, pane };
    });
    t.fake.host.refuseSend.set(member.host.id, refusal);
    const shown: string[] = [];
    const display = (_pane: unknown, text: string) => void shown.push(text);
    quotaTick(RUN, member.name, t.ports, display, undefined, memory);
    expect(t.run().quotaState?.notWoken).toEqual({ [member.name]: { reason: refusal, at: NOW.getTime(), wakeAt: NOW.getTime() + 1 } });
    // The member's process tries again each tick and writes nothing new.
    quotaTick(RUN, member.name, t.ports, display, undefined, memory);
    quotaTick(RUN, 'lead', t.ports, display);
    quotaTick(RUN, 'lead', t.ports, display);
    quotaTick(RUN, member.name, t.ports, display, undefined, memory);
    quotaTick(RUN, 'lead', t.ports, display);
    expect(shown).toEqual([`rein quota: ${member.name} was not woken: ${why}. Run rein team attach ${member.name} and type in its session, or rein team quota --continue to try again.`]);
    expect(t.run().quotaState?.notWoken?.[member.name]?.told).toBe(true);
    expect(inPipe(quotaStatus(t.run(), t.ports))).toContain(`member not woken: ${member.name}: ${why}`);
    showQuota(t.run(), t.ports);
    expect(t.fake.info.some((line) => line.includes(`member not woken: ${member.name}: ${why}`))).toBe(true);
    // Once the line goes through, the entry goes away; a later wake starts again.
    t.fake.host.refuseSend.delete(member.host.id);
    quotaTick(RUN, member.name, t.ports, display, undefined, memory);
    expect(t.run().quotaState?.notWoken).toBeUndefined();
    expect(t.fake.host.sent.at(-1)).toMatchObject({ sent: true });
  });

  /** A team whose processes tick by a clock of the test, with one memory, as one process has. */
  function ticking() {
    const t = team(limited());
    let clock = NOW.getTime();
    const ports = { ...t.ports, now: () => new Date(clock) };
    const memory = { samples: [] };
    const says = (member: string, session: string, five: number, resetsAt = RESET) => t.meter(member, { at: clock, session, fiveHour: { pct: five, resetsAt } });
    /** One tick each 15 s for `seconds`, after `before` wrote what the sessions show then. */
    const pass = (seconds: number, before: () => void) => {
      for (let s = 0; s < seconds; s += 15) {
        before();
        quotaTick(RUN, 'lead', ports, undefined, undefined, memory);
        clock += 15_000;
      }
    };
    return { says, pass, level: () => t.run().quotaState?.level };
  }

  // An idle session writes the number of its last answer again, with the time of now.
  it.each([
    ['a process that has watched for long', 600],
    ['a process just started', 75],
  ])('does not read the first number of a session as a climb, in %s', (_, before) => {
    const t = ticking();
    t.pass(before, () => t.says('developer-01', 'idle-one', 6));
    t.pass(300, () => {
      t.says('developer-01', 'idle-one', 6);
      t.says('lead', 'new-one', 65);
    });
    expect(t.level()).toBe('ok');
  });

  it('does not read the answer of a session after a long rest as a climb', () => {
    const t = ticking();
    t.pass(600, () => t.says('lead', 'one', 6));
    t.pass(300, () => t.says('lead', 'one', 65));
    expect(t.level()).toBe('ok');
  });

  it('counts the climb of one session, whatever an idle one repeats, and none across a reset', () => {
    const t = ticking();
    for (const five of [40, 45, 50, 55]) {
      t.pass(60, () => {
        t.says('developer-01', 'idle-one', 6);
        t.says('lead', 'busy-one', five);
      });
    }
    expect(t.level()).toBe('ok');
    // 60 % after 45 % three minutes before is 5 points a minute: 70 % two minutes ahead, the warning of a limit of 80.
    t.pass(15, () => t.says('lead', 'busy-one', 60));
    expect(t.level()).toBe('warn');
  });

  it('counts a climbing window two minutes ahead', () => {
    expect(climbOf([{ at: 0, pct: { '5h': 50 } }, { at: 60_000, pct: { '5h': 50 } }])).toEqual({ '5h': 0 });
    const t = team(limited());
    let clock = NOW.getTime();
    const ports = { ...t.ports, now: () => new Date(clock) };
    const memory = { samples: [] };
    for (const pct of [50, 55, 60]) {
      t.pct(pct, clock);
      quotaTick(RUN, 'lead', ports, undefined, undefined, memory);
      clock += 60_000;
    }
    t.pct(65, clock);
    quotaTick(RUN, 'lead', ports, undefined, undefined, memory);
    // 65% plus 5 points a minute for two minutes is 75%: the checkpoint line (limit 80, margin 5) is 75.
    expect(t.run().quotaState?.level).toBe('checkpoint');
    expect(t.run().quotaState?.windows['5h']?.pct).toBe(65);
  });
});

describe('the tick of a team with a ceiling in dollars', () => {
  /** A team whose record has a ceiling of 20 dollars, which no command sets yet; `spend` is what one session cost. */
  function capped(limits: Partial<Record<'5h', number>> = {}, env: NodeJS.ProcessEnv = {}) {
    const t = team(limited(), env);
    t.ports.runs.update(RUN, (run) => {
      run.options.quota = { limits, usd: 20 };
    });
    const spend = (usd: number, session = 's1') => updateSpend(quotaDir(RUN, t.env), 'developer-01', (sessions) => addProgramReading(sessions, session, usd, true));
    const tick = (who = 'lead') => quotaTick(RUN, who, t.ports, () => {});
    const state = () => t.run().quotaState!;
    const flag = () => JSON.parse(readFileSync(flagFile(RUN, t.env), 'utf8')) as Record<string, unknown>;
    /** A member on another program, with what its supervisor last wrote of it. */
    const program = (name: string, sessionsRunning: number) => {
      t.ports.runs.update(RUN, (run) => {
        if (!run.members.some((m) => m.name === name)) run.members.push({ name, persona: 'reviewer', session: `s-${name}`, host: { kind: 'tmux', id: name }, addedAt: '', autocompact: '', model: 'fake/m1', program: { name: 'opencode', session: 'ses_r1' } });
      });
      const path = agentStatePath(stateDir(t.env), RUN, name);
      mkdirSync(join(path, '..'), { recursive: true });
      writeState(path, { version: 1, run: RUN, member: name, at: t.ports.now().getTime(), state: sessionsRunning ? 'busy' : 'idle', sessionsRunning, supervisor: { pid: process.pid } });
    };
    return { ...t, spend, tick, state, flag, program };
  }

  it('takes the team through the levels by the sum, with no window to read and none missed', () => {
    const t = capped();
    const seen = [17, 18, 19, 19.6].map((usd) => {
      t.spend(usd);
      t.tick();
      return t.state().level;
    });
    expect(seen).toEqual(['ok', 'warn', 'checkpoint', 'stopped']);
    expect(t.state().windows).toEqual({ usd: expect.objectContaining({ level: 'stopped', ceiling: 20, spent: 19.6, since: NOW.getTime() }) });
    expect(t.state().silent).toBeUndefined();
    expect(t.flag()).toEqual({ level: 'stopped', since: NOW.getTime() });
  });

  it('writes that the sum is not complete for a session with no price or a file that cannot be read, not for one on an account', () => {
    const t = capped();
    const usd = () => (t.tick(), t.state().windows.usd);
    updateSpend(quotaDir(RUN, t.env), 'developer-01', (sessions) => addClaudeReading(sessions, 'on-account', 3, { window: true, priced: true }));
    t.spend(1);
    expect(usd()).not.toHaveProperty('partial');
    updateSpend(quotaDir(RUN, t.env), 'developer-01', (sessions) => addProgramReading(sessions, 'local-model', 0, true));
    expect(usd()).toMatchObject({ spent: 1, partial: true });
    rmSync(join(quotaDir(RUN, t.env), 'spend', 'developer-01.json'));
    t.spend(1);
    expect(usd()).not.toHaveProperty('partial');
    writeFileSync(join(quotaDir(RUN, t.env), 'spend', 'developer-02.json'), 'x');
    expect(usd()).toMatchObject({ partial: true });
  });

  it('waits for a member on another program before the team counts as saved, only when the ceiling holds it', () => {
    const t = capped();
    // The Claude member had nothing to save: idle when the level began.
    t.fake.claude.live.set(t.run().members[0]!.session, 'idle');
    t.program('reviewer-01', 1);
    t.spend(19);
    t.tick();
    expect(t.state().level).toBe('checkpoint');
    t.program('reviewer-01', 0);
    t.tick();
    expect(t.state().level).toBe('checkpointed');
  });

  it('closes, two minutes after the dollars stopped it, a member on another program that still runs a session', async () => {
    const t = capped();
    let clock = NOW.getTime();
    vi.spyOn(t.ports, 'now').mockImplementation(() => new Date(clock));
    const stopped: string[] = [];
    vi.spyOn(t.fake.host, 'stop').mockImplementation((id) => stopped.push(id) > 0);
    const look = () => {
      t.program('reviewer-01', 1);
      t.program('reviewer-02', 0);
      t.tick();
    };
    t.spend(19.7);
    look();
    clock += BRAKE_MS - 1000;
    look();
    expect(stopped).toEqual([]);
    expect(left).not.toHaveBeenCalled();
    clock += 2000;
    look();
    expect(stopped).toEqual(['reviewer-01']);
    // Its session closed, what it left is ended: a stuck member keeps its server.
    await vi.waitFor(() => expect(left).toHaveBeenCalled());
    expect(left.mock.calls).toEqual([[expect.anything(), [expect.objectContaining({ name: 'reviewer-01' })], expect.anything()]]);
  });

  it('looks once at a time for what a braked member left, also when its session is already gone', async () => {
    const t = capped();
    let clock = NOW.getTime();
    vi.spyOn(t.ports, 'now').mockImplementation(() => new Date(clock));
    vi.spyOn(t.fake.host, 'stop').mockReturnValue(false);
    const memory = { samples: [] };
    const look = () => {
      t.program('reviewer-01', 1);
      quotaTick(RUN, 'lead', t.ports, () => {}, undefined, memory);
    };
    let done: () => void = () => {};
    left.mockImplementationOnce(() => new Promise<void>((resolve) => (done = resolve)));
    t.spend(19.7);
    look();
    clock += BRAKE_MS + 1000;
    look();
    look();
    await vi.waitFor(() => expect(left).toHaveBeenCalled());
    expect(left).toHaveBeenCalledTimes(1);
    done();
    await new Promise((resolve) => setImmediate(resolve));
    look();
    await vi.waitFor(() => expect(left).toHaveBeenCalledTimes(2));
  });

  it('says once what could not be ended of a braked member, however often it looks', async () => {
    const t = capped();
    let clock = NOW.getTime();
    vi.spyOn(t.ports, 'now').mockImplementation(() => new Date(clock));
    vi.spyOn(t.fake.host, 'stop').mockReturnValue(false);
    const cannot = async (...args: unknown[]) => (args[2] as TeamPorts).out.warn('rein: reviewer-01: process 7 did not end');
    left.mockImplementationOnce(cannot).mockImplementationOnce(cannot);
    t.spend(19.7);
    t.program('reviewer-01', 1);
    const tick = quotaWatcher(RUN, 'lead', t.ports)!;
    tick();
    for (const look of [1, 2]) {
      clock += BRAKE_MS + 1000;
      t.program('reviewer-01', 1);
      tick();
      await vi.waitFor(() => expect(left).toHaveBeenCalledTimes(look));
    }
    expect(t.fake.warnings.filter((line) => line.includes('did not end'))).toEqual(['rein: reviewer-01: process 7 did not end']);
  });

  it('closes no member on another program for a window of the Claude account', () => {
    const t = capped({ '5h': 80 });
    let clock = NOW.getTime();
    vi.spyOn(t.ports, 'now').mockImplementation(() => new Date(clock));
    const stopped: string[] = [];
    vi.spyOn(t.fake.host, 'stop').mockImplementation((id) => stopped.push(id) > 0);
    for (const wait of [0, BRAKE_MS + 1000]) {
      clock += wait;
      t.pct(79, clock);
      t.program('reviewer-01', 1);
      t.tick();
    }
    expect(t.state().level).toBe('stopped');
    expect(stopped).toEqual([]);
  });

  it('tells of money where the ceiling holds the team, with the sum and what frees it, and no reset', () => {
    const t = capped({}, { TMUX: '/tmp/none,1,0', TMUX_PANE: '%1' });
    const shown: string[] = [];
    const tick = () => quotaTick(RUN, 'lead', t.ports, (_pane, text) => void shown.push(text));
    for (const usd of [18, 19, 19.6]) {
      t.spend(usd);
      tick();
    }
    expect(shown).toEqual([
      'rein quota: $18 of the limit of $20: warning.',
      'rein quota: $19 of the limit of $20: checkpoint level, the sessions are saving their work.',
      'rein quota: $19.60 of the limit of $20: stop level. Money has no reset: to go on, run rein team quota --limit usd=<higher> --continue in another terminal.',
    ]);
  });

  it('says once, by name, whose spending is not all in the sum', () => {
    const t = capped({}, { TMUX: '/tmp/none,1,0', TMUX_PANE: '%1' });
    const shown: string[] = [];
    const tick = () => quotaTick(RUN, 'lead', t.ports, (_pane, text) => void shown.push(text));
    updateSpend(quotaDir(RUN, t.env), 'developer-01', (sessions) => addProgramReading(sessions, 'local', 0, true));
    writeFileSync(join(quotaDir(RUN, t.env), 'spend', 'lead.json'), 'x');
    tick();
    tick();
    expect(shown).toEqual([
      'rein quota: not all of what developer-01 spends is in the sum: its model has no known price.',
      'rein quota: not all of what lead spends is in the sum: its spend file cannot be read.',
    ]);
    expect(t.state().toldPartial).toEqual(['developer-01', 'lead']);
  });

  describe('a session that shows no amount', () => {
    function watched() {
      const t = capped({}, { TMUX: '/tmp/none,1,0', TMUX_PANE: '%1' });
      let now = NOW.getTime();
      vi.spyOn(t.ports, 'now').mockImplementation(() => new Date(now));
      const shown: string[] = [];
      const memory = { samples: [] };
      const tick = () => quotaTick(RUN, 'lead', t.ports, (_pane, text) => void shown.push(text), () => {}, memory);
      const later = (ms: number) => {
        now += ms;
        tick();
      };
      const member = t.run().members[0]!;
      return { ...t, shown, later, member };
    }
    const told = 'rein quota: not all of what developer-01 spends is in the sum: no amount was seen from its session.';

    /** A member whose session `s1` showed an amount, and what its status line and its tool batches note from then on. */
    function paid() {
      const t = watched();
      const dir = quotaDir(RUN, t.env);
      const clock = () => t.ports.now().getTime();
      t.spend(3);
      noteAmount(dir, 'developer-01', 's1', clock());
      const batch = (session = 's1') => noteBatch(dir, 'developer-01', session, clock());
      return { ...t, dir, clock, batch };
    }

    it('is named when it showed one that stopped: two tool batches with no new amount, until that session shows one again', () => {
      const t = paid();
      t.later(0);
      // One batch after an amount is a long tool, however long the reply that follows takes.
      t.batch();
      t.later(20 * 60_000);
      expect(t.state().noAmount).toBeUndefined();
      t.batch();
      t.later(30_000);
      expect(t.state().noAmount).toBeUndefined();
      t.later(30_000);
      expect(t.state().noAmount).toEqual(['developer-01']);
      expect(t.state().windows.usd).toMatchObject({ spent: 3, partial: true });
      expect(t.shown).toEqual(['rein quota: not all of what developer-01 spends is in the sum: its amount stopped coming.']);
      t.fake.info.length = 0;
      showQuota(t.run(), t.ports);
      expect(linesOf(t.fake.info)).toContain('  Not in the sum: developer-01: its amount stopped coming.');
      // Another session of it, as after /clear, does not bring back what the first one did not show.
      t.spend(1, 's2');
      noteAmount(t.dir, 'developer-01', 's2', t.clock());
      t.later(15_000);
      expect(t.state().noAmount).toEqual(['developer-01']);
      noteAmount(t.dir, 'developer-01', 's1', t.clock());
      t.later(15_000);
      expect(t.state().noAmount).toBeUndefined();
      expect(t.state().windows.usd?.partial).toBeUndefined();
    });

    it('is named for a later session whose first amount was its last', () => {
      const t = paid();
      updateSpend(t.dir, 'developer-01', (sessions) => addClaudeReading(sessions, 's2', 0.5, { window: false, priced: true }));
      noteAmount(t.dir, 'developer-01', 's2', t.clock());
      t.batch('s2');
      t.batch('s2');
      t.later(60_000);
      expect(t.state().noAmount).toEqual(['developer-01']);
    });

    it('stays named when its member is removed', () => {
      const t = paid();
      t.batch();
      t.later(15_000);
      t.batch();
      t.later(60_000);
      t.ports.runs.update(RUN, (run) => void (run.members[0]!.removedAt = 'x'));
      t.later(15_000);
      expect(t.state().noAmount).toEqual(['developer-01']);
      t.fake.info.length = 0;
      printStatus(t.run(), t.ports);
      expect(t.fake.info.join('\n')).toContain('count incomplete: developer-01');
    });

    it('is not one on an account, which is not paid for', () => {
      const t = watched();
      const dir = quotaDir(RUN, t.env);
      updateSpend(dir, 'developer-01', (sessions) => addClaudeReading(sessions, 's1', 3, { window: true, priced: true }));
      noteAmount(dir, 'developer-01', 's1', NOW.getTime());
      noteBatch(dir, 'developer-01', 's1', NOW.getTime());
      noteBatch(dir, 'developer-01', 's1', NOW.getTime());
      t.later(5 * 60_000);
      expect(t.state().noAmount).toBeUndefined();
    });

    it('is one whose cost its process has not read for three minutes, until it does', () => {
      const t = paid();
      noteUnread(t.dir, 'developer-01', false, t.clock());
      t.later(2 * 60_000);
      noteUnread(t.dir, 'developer-01', false, t.clock());
      expect(t.state().noAmount).toBeUndefined();
      t.later(60_000);
      expect(t.state().noAmount).toEqual(['developer-01']);
      noteUnread(t.dir, 'developer-01', true, t.clock());
      t.later(15_000);
      expect(t.state().noAmount).toBeUndefined();
    });

    it('is named too when the time kept is ahead of the clock', () => {
      const t = paid();
      t.batch();
      noteBatch(t.dir, 'developer-01', 's1', t.clock() + 24 * 3_600_000);
      t.later(15_000);
      expect(t.state().noAmount).toEqual(['developer-01']);
    });

    it('is named soon after its first turn: the sum gets a +, the pane says so once and the flag counts it', () => {
      const t = watched();
      t.later(0);
      expect(t.state().noAmount).toBeUndefined();
      t.fake.claude.live.set(t.member.session, 'busy');
      t.later(15_000);
      t.fake.claude.live.set(t.member.session, 'idle');
      t.later(60_000);
      expect(t.state().noAmount).toBeUndefined();
      t.later(45_000);
      t.later(15_000);
      expect(t.state().noAmount).toEqual(['developer-01']);
      expect(t.state().windows.usd).toMatchObject({ spent: 0, partial: true, level: 'ok' });
      expect(t.shown).toEqual([told]);
      expect(t.flag()).toMatchObject({ uncounted: ['developer-01'], level: 'ok' });
      t.fake.info.length = 0;
      printStatus(t.run(), t.ports);
      expect(linesOf(t.fake.info)).toContain('  quota: $0+/$20 (within the limit) · count incomplete: developer-01');
      t.fake.info.length = 0;
      showQuota(t.run(), t.ports);
      expect(linesOf(t.fake.info)).toContain('  Count incomplete: developer-01.');
      expect(linesOf(t.fake.info)).toContain('  Not in the sum: developer-01: no amount was seen from its session.');
      expect(linesOf(t.fake.info).filter((line) => line.includes('Not in the sum: developer-01'))).toHaveLength(1);
    });

    it('is seen by the calls its hook counted, when its turn fell between two looks', () => {
      const t = watched();
      writeCounter(turnsDir(RUN, t.env), 'developer-01', { turn: 'a', calls: 1, streak: 0 } as never);
      t.later(0);
      t.later(90_000);
      expect(t.state().noAmount).toEqual(['developer-01']);
    });

    it('is named no more once an amount of it comes, and is never one that had no turn', () => {
      const t = watched();
      t.later(0);
      t.later(10 * 60_000);
      expect(t.state().noAmount).toBeUndefined();
      t.fake.claude.live.set(t.member.session, 'busy');
      t.later(15_000);
      t.later(90_000);
      expect(t.state().noAmount).toEqual(['developer-01']);
      t.spend(2);
      t.later(15_000);
      expect(t.state().noAmount).toBeUndefined();
      expect(t.state().windows.usd).toMatchObject({ spent: 2 });
      expect(t.state().windows.usd).not.toHaveProperty('partial');
      expect(t.flag()).not.toHaveProperty('uncounted');
    });

    it('does not stop the team', () => {
      const t = watched();
      t.fake.claude.live.set(t.member.session, 'busy');
      t.later(0);
      t.later(60 * 60_000);
      expect(t.state().level).toBe('ok');
    });
  });

  it('says nothing more of a spend file that is of no member of the team', () => {
    const t = capped({}, { TMUX: '/tmp/none,1,0', TMUX_PANE: '%1' });
    const shown: string[] = [];
    const tick = () => quotaTick(RUN, 'lead', t.ports, (_pane, text) => void shown.push(text));
    t.spend(1);
    writeFileSync(join(quotaDir(RUN, t.env), 'spend', 'developer-01 (copy).json'), 'x');
    tick();
    tick();
    expect(shown).toEqual([]);
  });

  it('is never resumed by itself, also beside a window that reset', () => {
    const t = capped({ '5h': 80 });
    t.pct(79);
    t.spend(19.7);
    t.tick();
    vi.spyOn(t.ports, 'now').mockReturnValue(new Date(RESET + 60_000));
    t.tick();
    expect(t.state()).toMatchObject({ level: 'stopped', blocked: 'spent' });
  });

  it('is freed by a person who raised the ceiling and continues, and keeps the ceiling', () => {
    const t = capped();
    t.spend(19.7);
    t.tick();
    const ports: TeamPorts = { ...t.ports, ask: (() => undefined) as unknown as TeamPorts['ask'] };
    expect(() => setQuota(t.run(), { continue: true }, ports)).toThrow('spent $19.70 of the limit of $20, not below its checkpoint line ($19)');
    t.ports.runs.update(RUN, (run) => {
      run.options.quota = { limits: {}, usd: 40 };
    });
    setQuota(t.run(), { continue: true }, ports);
    expect(t.run().options.quota).toEqual({ limits: {}, usd: 40 });
    expect(t.state()).toMatchObject({ level: 'ok', wakeAt: NOW.getTime() });
  });

  it('counts a sum that climbs ahead of itself', () => {
    const t = capped();
    let now = NOW.getTime();
    vi.spyOn(t.ports, 'now').mockImplementation(() => new Date(now));
    const tick = quotaWatcher(RUN, 'lead', t.ports)!;
    // What a session has when first seen is no climb.
    t.spend(14);
    tick();
    expect(t.state().level).toBe('ok');
    for (const usd of [15, 16, 17]) {
      now += 40_000;
      t.spend(usd);
      tick();
    }
    // 17 of 20 is under the warning; at this rate it is past the stop in two minutes.
    expect(t.state().level).toBe('stopped');
  });
});

describe('the tick of a member on another program', () => {
  afterEach(() => vi.useRealTimers());

  it('runs as often as the others, warns through what it is given and stops when asked', () => {
    const t = team(limited());
    vi.useFakeTimers();
    const said: string[] = [];
    const stop = startQuotaWatch(RUN, 'developer-01', t.ports, (line) => void said.push(line));
    t.pct(60);
    vi.advanceTimersByTime(TICK_MS);
    expect(t.run().quotaState?.level).toBe('ok');
    stop();
    t.pct(79);
    vi.advanceTimersByTime(TICK_MS * 3);
    expect(t.run().quotaState?.level).toBe('ok');
    const again = startQuotaWatch(RUN, 'developer-01', { ...t.ports, runs: { ...t.ports.runs, update: () => { throw new Error('disk full'); } } }, (line) => void said.push(line));
    vi.advanceTimersByTime(TICK_MS);
    again();
    expect(said).toEqual(['rein: quota watcher: disk full']);
  });

  it('is not started for a team with no limit', () => {
    const t = team(teamFromPersonas(['developer']));
    vi.useFakeTimers();
    startQuotaWatch(RUN, 'developer-01', t.ports, () => {})();
    expect(vi.getTimerCount()).toBe(0);
  });
});
