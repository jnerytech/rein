import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import { FolderError } from '../../src/args.js';
import { teamView } from '../../src/mcp/view.js';
import { cleanState } from '../../src/shared/quota.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { stopRun } from '../../src/team/commands.js';
import { printStatus } from '../../src/team/status-view.js';
import { teamFromPersonas, type TeamDef } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { quotaStatus, setQuota, showQuota } from '../../src/team/quota.js';
import { acceptUnisolated } from '../../src/team/opencode/isolation.js';
import { flagFile, quotaDir } from '../../src/team/quota-files.js';
import { reviveMembers } from '../../src/team/quota-resume.js';
import { latestReset, resumeVerdict } from '../../src/team/quota-verdict.js';
import { BRAKE_MS, quotaTick } from '../../src/team/quota-watch.js';
import { parseTeamArgs } from '../../src/team/args.js';
import { fakePorts, type FakePorts, inPipe } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// Whether this machine can hide the user's logins is not the test's: it cannot.
vi.mock('../../src/team/opencode/isolation.js', async (original) => ({ ...(await original<typeof import('../../src/team/opencode/isolation.js')>()), isolationReasons: () => ['platform'] }));
/** What the checks of opencode itself say: nothing, or why it cannot be started here. */
const opencode = vi.hoisted(() => ({ fault: '' }));
vi.mock('../../src/team/opencode/login.js', async (original) => ({
  ...(await original<typeof import('../../src/team/opencode/login.js')>()),
  installedOpencode: () => {
    if (opencode.fault) throw new Error(opencode.fault);
    return { bin: 'opencode', guarded: {} };
  },
}));

// ADR 0013, decision 6: the automatic resume at a window's reset. The clock moves; Claude Code and tmux are fakes.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');
const HOUR = 3_600_000;
const changeOf = (line: string) => {
  const args = parseTeamArgs(['quota', ...line.split(' ')]);
  if (args.kind !== 'quota') throw new Error('not a quota command');
  return args.change;
};
const pane = { socket: '/tmp/sock', pane: '%3' };

function team(quota: object = { limits: { '5h': 80, '7d': 60 } }, personas = ['developer']) {
  const base = realpathSync(tmpDir('rein-resume-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  let clock = NOW.getTime();
  const ports: TeamPorts = { ...fake, runs, sessions, ask: () => true, now: () => new Date(clock) };
  const def: TeamDef = { ...teamFromPersonas(personas), quota } as TeamDef;
  startTeam(def, 'team', catalog, { cwd }, ports);
  const shown: string[] = [];
  const display = (_pane: unknown, text: string) => void shown.push(text);
  const meter = (window: '5h' | '7d', pct: number, resetsAt: number) =>
    writeFileSync(join(quotaDir(RUN, env), 'lead.json'), JSON.stringify({ at: clock, [window === '5h' ? 'fiveHour' : 'sevenDay']: { pct, resetsAt } }));
  const tick = (who = 'lead') => quotaTick(RUN, who, ports, display, undefined, memories.get(who) ?? memories.set(who, { samples: [] }).get(who));
  const memories = new Map<string, { samples: never[] }>();
  const run = () => ports.runs.read(RUN);
  const at = (ms: number) => void (clock = ms);
  mkdirSync(quotaDir(RUN, env), { recursive: true });
  // The lead's pane is where the notices are shown.
  ports.runs.update(RUN, (r) => void (r.quotaState = { level: 'ok', windows: {}, pane }));
  return { env, ports, run, meter, tick, at, shown, fake, display, clock: () => clock };
}

/** A team stopped by `window` at NOW, whose reset is `hours` away. */
function stoppedBy(window: '5h' | '7d', hours: number, quota?: object, personas?: string[]) {
  const t = team(quota, personas);
  const resetsAt = NOW.getTime() + hours * HOUR;
  t.meter(window, window === '5h' ? 79 : 59, resetsAt);
  t.tick();
  t.ports.runs.update(RUN, (r) => void (r.quotaState = { ...r.quotaState!, pane }));
  expect(t.run().quotaState?.level).toBe('stopped');
  return { ...t, resetsAt };
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('the verdict', () => {
  const held = (extra = {}) => ({ level: 'stopped' as const, since: 0, windows: { '5h': { level: 'stopped' as const, limit: 80, margins: [10, 5, 2] as [number, number, number], pct: 79, resetsAt: HOUR } }, ...extra });

  it('waits for the latest reset of the windows that hold the team, and not for a window that is only at warn', () => {
    const state = held();
    state.windows['7d' as never] = { level: 'warn', limit: 60, margins: [10, 5, 2], pct: 50, resetsAt: 100 * HOUR } as never;
    expect(latestReset(state)).toBe(HOUR);
    state.windows['7d' as never] = { level: 'stopped', limit: 60, margins: [10, 5, 2], pct: 59, resetsAt: 3 * HOUR } as never;
    expect(latestReset(state)).toBe(3 * HOUR);
  });

  it('allows a wait of exactly six hours and not a minute more, and applies the other conditions in order', () => {
    expect(resumeVerdict(held({ since: -5 * HOUR }), { limits: {} }, 0)).toEqual({ go: true });
    expect(resumeVerdict(held({ since: -5 * HOUR - 1 }), { limits: {} }, 0)).toEqual({ go: false, reason: 'wait' });
    expect(resumeVerdict(held(), { limits: {}, resume: 'manual' }, 0)).toEqual({ go: false, reason: 'manual' });
    expect(resumeVerdict(held({ resumes: 2 }), { limits: {} }, 0)).toEqual({ go: false, reason: 'resumes' });
    expect(resumeVerdict(held({ resumes: 2 }), { limits: {}, maxResumes: 3 }, 0)).toEqual({ go: true });
    expect(resumeVerdict(held({ lastResumeAt: -30 * 60_000 }), { limits: {} }, 0)).toEqual({ go: false, reason: 'recent' });
    expect(resumeVerdict(held({ lastResumeAt: -30 * 60_000 - 1 }), { limits: {} }, 0)).toEqual({ go: true });
    expect(resumeVerdict(held({ lastResumeAt: 10 * HOUR }), { limits: {} }, 0)).toEqual({ go: true });
  });
});

describe('the resume at a reset', () => {
  it('tells at the stop when the team will resume, and resumes at the reset of a 5h stop', () => {
    const t = stoppedBy('5h', 1);
    t.at(NOW.getTime() + 2 * 60_000);
    t.meter('5h', 79, t.resetsAt);
    t.tick();
    expect(t.shown.some((s) => /will resume by itself/.test(s))).toBe(true);
    // Before the reset: held, whatever the numbers.
    t.at(t.resetsAt - 1000);
    t.meter('5h', 5, t.resetsAt);
    t.tick();
    expect(t.run().quotaState?.level).toBe('stopped');
    // After it, a fresh reading of the new window.
    t.at(t.resetsAt + 1000);
    t.meter('5h', 2, t.resetsAt + 5 * HOUR);
    t.tick();
    const state = t.run().quotaState!;
    expect(state).toMatchObject({ level: 'resuming', resumes: 1, lastResumeAt: t.resetsAt + 1000, wakeAt: t.resetsAt + 1000 });
    expect(JSON.parse(readFileSync(flagFile(RUN, t.env), 'utf8')).level).toBe('resuming');
    expect(t.shown.some((s) => /resumes \(resume 1 of 2\)/.test(s))).toBe(true);
    // The next reading sets the level.
    t.at(t.resetsAt + 20_000);
    t.meter('5h', 2, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.run().quotaState?.level).toBe('ok');
    expect(t.run().quotaState?.resumes).toBe(1);
  });

  it('a team still high after the reset stops again and counts the resume', () => {
    const t = stoppedBy('5h', 1);
    t.at(t.resetsAt + 1000);
    t.meter('5h', 79, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.run().quotaState?.level).toBe('resuming');
    t.at(t.resetsAt + 20_000);
    t.tick();
    expect(t.run().quotaState).toMatchObject({ level: 'stopped', resumes: 1 });
  });

  it('keeps a stop by 7d whose wait is over six hours, and says why once', () => {
    const t = stoppedBy('7d', 3 * 24);
    expect(t.shown.some((s) => /stays stopped at the reset: the wait for the reset is longer than --max-wait-hours/.test(s))).toBe(true);
    t.at(t.resetsAt + 1000);
    t.meter('7d', 1, t.resetsAt + 7 * 24 * HOUR);
    t.tick();
    t.tick();
    expect(t.run().quotaState).toMatchObject({ level: 'stopped', blocked: 'wait' });
    expect(t.shown.filter((s) => /still held: the wait/.test(s))).toHaveLength(1);
  });

  it('resumes a stop by 7d whose wait is exactly six hours', () => {
    const t = stoppedBy('7d', 6);
    t.at(t.resetsAt + 1000);
    t.meter('7d', 1, t.resetsAt + 7 * 24 * HOUR);
    t.tick();
    expect(t.run().quotaState?.level).toBe('resuming');
  });

  it('does not resume with --resume manual, even while it waits, and names the reason', () => {
    const t = stoppedBy('5h', 1);
    setQuota(t.run(), changeOf('--resume manual'), t.ports);
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.run().quotaState).toMatchObject({ level: 'stopped', blocked: 'manual' });
    expect(t.shown.some((s) => /still held: manual resume/.test(s))).toBe(true);
  });

  it('resumes twice, then asks for the user; the user acting counts from zero again', () => {
    const t = stoppedBy('5h', 1);
    let reset = t.resetsAt;
    for (let i = 1; i <= 2; i++) {
      t.at(reset + 1000);
      t.meter('5h', 79, reset + 5 * HOUR);
      t.tick();
      expect(t.run().quotaState).toMatchObject({ level: 'resuming', resumes: i });
      t.at(reset + 2000);
      t.tick();
      expect(t.run().quotaState?.level).toBe('stopped');
      reset += 5 * HOUR;
      t.ports.runs.update(RUN, (r) => void (r.quotaState = { ...r.quotaState!, pane }));
    }
    t.at(reset + 1000);
    t.meter('5h', 1, reset + 5 * HOUR);
    t.tick();
    expect(t.run().quotaState).toMatchObject({ level: 'stopped', blocked: 'resumes', resumes: 2 });
    expect(t.shown.some((s) => /automatic resumes are used up/.test(s))).toBe(true);
  });

  it('waits 30 minutes between two automatic resumes', () => {
    const t = stoppedBy('5h', 1);
    t.ports.runs.update(RUN, (r) => void (r.quotaState = { ...r.quotaState!, lastResumeAt: NOW.getTime() + HOUR - 10 * 60_000 }));
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.run().quotaState).toMatchObject({ level: 'stopped', blocked: 'recent' });
  });

  it('is done by the lead\'s process; a member\'s does it only when the lead\'s has gone silent', () => {
    const t = stoppedBy('5h', 1);
    const member = t.run().members[0]!.name;
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick('lead');
    t.at(t.resetsAt - 0);
    t.ports.runs.update(RUN, (r) => void (r.quotaState = { level: 'stopped', since: NOW.getTime(), windows: { '5h': { level: 'stopped', limit: 80, margins: [10, 5, 2], pct: 79, resetsAt: t.resetsAt } }, pane }));
    t.at(t.resetsAt + 1000);
    t.tick(member);
    expect(t.run().quotaState?.level).toBe('stopped');
    // The lead's watch file is old: the member's process may resume.
    t.at(t.resetsAt + 10 * 60_000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick(member);
    expect(t.run().quotaState?.level).toBe('resuming');
  });

  it('is done by a member\'s process when the lead\'s never watched: it was opened before the limit', () => {
    const t = stoppedBy('5h', 1);
    rmSync(join(quotaDir(RUN, t.env), 'watch', 'lead'));
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick(t.run().members[0]!.name);
    expect(t.run().quotaState).toMatchObject({ level: 'resuming', resumes: 1 });
  });

  // The clock was set back: a mark of a time ahead of it says nothing about a lead that looks now.
  it('is done by a member\'s process when the lead\'s mark is from a time ahead', () => {
    const t = stoppedBy('5h', 1);
    t.at(t.resetsAt + 1000);
    writeFileSync(join(quotaDir(RUN, t.env), 'watch', 'lead'), String(t.resetsAt + HOUR));
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick(t.run().members[0]!.name);
    expect(t.run().quotaState?.level).toBe('resuming');
  });

  it('says why a team is still held after its reset when no process resumed it, and only then', () => {
    const t = stoppedBy('5h', 1);
    const said = () => {
      t.fake.info.length = 0;
      showQuota(t.run(), t.ports);
      return [inPipe(quotaStatus(t.run(), t.ports)), ...t.fake.info].join('\n');
    };
    expect(said()).not.toContain('has resumed it');
    // A watcher looks every 15 seconds: in the first minute nothing is wrong yet.
    t.at(t.resetsAt + 1000);
    expect(said()).not.toContain('has resumed it');
    t.at(t.resetsAt + 61_000);
    expect(said()).toMatch(/no rein process of the team has resumed it: rein team quota shop-team-01 --continue/);
    setQuota(t.run(), changeOf('--resume manual'), t.ports);
    expect(said()).toContain('manual resume (--resume manual)');
    expect(said()).not.toContain('has resumed it');
    stopRun(t.run(), t.ports);
    expect(said()).not.toContain('has resumed it');
  });

  it('is not brought forward by a reading that names an earlier reset than the one kept', () => {
    const t = stoppedBy('5h', 1);
    writeFileSync(join(quotaDir(RUN, t.env), 'developer-01.json'), JSON.stringify({ at: t.clock(), fiveHour: { pct: 100, resetsAt: t.clock() + 5000 } }));
    t.tick();
    t.at(NOW.getTime() + 15_000);
    t.tick();
    expect(t.run().quotaState).toMatchObject({ level: 'stopped' });
    expect(t.run().quotaState?.resumes).toBeUndefined();
  });

  it('does not lower a held level for a missing reading', () => {
    const t = stoppedBy('5h', 1);
    t.at(t.resetsAt - 1000);
    writeFileSync(join(quotaDir(RUN, t.env), 'lead.json'), '{}');
    t.tick();
    expect(cleanState(t.run().quotaState)?.level).toBe('stopped');
  });
});

describe('--off and the user\'s own commands', () => {
  it('--off while it waits ends the wait: the flag is ok and nothing resumes later', () => {
    const t = stoppedBy('5h', 1);
    setQuota(t.run(), changeOf('--off'), t.ports);
    t.at(t.resetsAt + 1000);
    t.tick();
    expect(t.run().quotaState?.level).toBe('ok');
    expect(t.run().quotaState?.resumes).toBeUndefined();
  });

  it('does not count from zero for a change from inside a session or with no terminal', () => {
    const t = stoppedBy('5h', 1);
    t.ports.runs.update(RUN, (r) => void (r.quotaState = { ...r.quotaState!, resumes: 2, blocked: 'resumes' }));
    const confined = { ...t.ports, ask: undefined };
    for (const line of ['--max-resumes 1', '--max-wait-hours 1', '--resume manual']) setQuota(t.run(), changeOf(line), confined);
    expect(t.run().quotaState).toMatchObject({ resumes: 2, blocked: 'resumes' });
    // A limit is not changed there while the team is held.
    const session = { ...t.ports, env: { ...t.env, CLAUDECODE: '1' } };
    expect(() => setQuota(t.run(), changeOf('--limit 5h=60'), session)).toThrow('held');
    setQuota(t.run(), changeOf('--resume manual'), session);
    expect(t.run().quotaState?.resumes).toBe(2);
  });

  it('--continue and a new limit count the automatic resumes from zero', () => {
    const t = stoppedBy('5h', 1);
    t.ports.runs.update(RUN, (r) => void (r.quotaState = { ...r.quotaState!, resumes: 2, blocked: 'resumes' }));
    setQuota(t.run(), changeOf('--limit 5h=90'), t.ports);
    expect(t.run().quotaState?.resumes).toBeUndefined();
    expect(t.run().quotaState?.blocked).toBeUndefined();
  });
});

describe('bringing members back', () => {
  it('starts a member whose session was closed, with the steps of resume and no question', () => {
    const t = stoppedBy('5h', 1);
    const member = t.run().members[0]!;
    t.fake.host.sessions.delete(member.host.id);
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.run().quotaState?.level).toBe('resuming');
    expect(t.fake.host.sessions.has(member.host.id)).toBe(true);
    expect(t.shown.some((s) => new RegExp(`started the members that were closed: ${member.name}`).test(s))).toBe(true);
  });

  it('decides nothing about isolation for a team whose record has no decision', () => {
    const t = stoppedBy('5h', 1);
    t.ports.runs.update(RUN, (r) => void delete r.options.repoOnly);
    const member = t.run().members[0]!;
    t.fake.host.sessions.delete(member.host.id);
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.fake.host.sessions.has(member.host.id)).toBe(true);
    expect(t.run().options).not.toHaveProperty('repoOnly');
  });

  it('is done by the lead\'s process at its next look when a member\'s process resumed the team, once', () => {
    const t = stoppedBy('5h', 1, undefined, ['developer', 'devops']);
    const [closed, other] = t.run().members;
    t.fake.host.sessions.delete(closed!.host.id);
    // The lead's process was not looking just then: its mark is the old one.
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick(other!.name);
    expect(t.run().quotaState?.level).toBe('resuming');
    expect(t.fake.host.sessions.has(closed!.host.id)).toBe(false);
    t.at(t.resetsAt + 16_000);
    t.tick('lead');
    expect(t.fake.host.sessions.has(closed!.host.id)).toBe(true);
    t.fake.host.sessions.delete(closed!.host.id);
    t.at(t.resetsAt + 31_000);
    t.tick('lead');
    // Nor by a lead opened long after that resume.
    t.at(t.resetsAt + 10 * 60_000);
    quotaTick(RUN, 'lead', t.ports, t.display);
    expect(t.fake.host.sessions.has(closed!.host.id)).toBe(false);
  });

  it('is not kept from the next one by a resume time written ahead of the clock', () => {
    const t = stoppedBy('5h', 1);
    const member = t.run().members[0]!;
    const resumedAt = (at: number) => t.ports.runs.update(RUN, (r) => void (r.quotaState = { level: 'ok', windows: {}, lastResumeAt: at, pane }));
    t.meter('5h', 1, t.resetsAt);
    resumedAt(NOW.getTime() + 100 * HOUR);
    t.tick();
    t.fake.host.sessions.delete(member.host.id);
    t.at(NOW.getTime() + 15_000);
    resumedAt(NOW.getTime() + 15_000);
    t.tick();
    expect(t.fake.host.sessions.has(member.host.id)).toBe(true);
  });

  it('is left to rein team resume, and said with their names, when no lead process looks', () => {
    const t = stoppedBy('5h', 1, undefined, ['developer', 'devops']);
    const [closed, other] = t.run().members;
    rmSync(join(quotaDir(RUN, t.env), 'watch', 'lead'));
    t.fake.host.sessions.delete(closed!.host.id);
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick(other!.name);
    expect(t.shown.at(-1)).toContain(`${closed!.name}. Run rein team resume`);
    expect(t.shown.at(-1)).not.toContain(other!.name);
  });

  it('tells the user about a member whose folder cannot be opened', () => {
    const t = stoppedBy('5h', 1);
    const member = t.run().members[0]!;
    t.fake.host.sessions.delete(member.host.id);
    t.fake.host.failNextStart(new FolderError('the folder /gone cannot be opened'));
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.shown.some((s) => s.includes(`could not start ${member.name} by itself`))).toBe(true);
  });

  it('brings a member on another program back when nothing has to be asked about it', () => {
    const t = stoppedBy('5h', 1, undefined, ['developer', 'devops']);
    const member = t.run().members[0]!;
    for (const one of t.run().members) t.fake.host.sessions.delete(one.host.id);
    t.ports.runs.update(RUN, (r) => void (r.members[0]!.program = { name: 'opencode', session: 'ses_1' }));
    t.ports.runs.update(RUN, (r) => void (r.members[0]!.model = 'nvidia/nemotron'));
    // The person accepted, before, that this system hides no login.
    acceptUnisolated({ cwd: t.run().cwd, env: t.ports.env, ask: () => true, command: 'rein' }, ['platform']);
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.fake.host.sessions.has(member.host.id)).toBe(true);
    expect(t.shown.join(' ')).not.toContain('not started');
  });

  it('leaves a member on another program closed when something has to be asked, says so, and starts the others', () => {
    const t = stoppedBy('5h', 1, undefined, ['developer', 'devops']);
    const [other, ...rest] = t.run().members;
    for (const member of t.run().members) t.fake.host.sessions.delete(member.host.id);
    t.ports.runs.update(RUN, (r) => void (r.members[0]!.program = { name: 'opencode', session: 'ses_1' }));
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.fake.host.sessions.has(other!.host.id)).toBe(false);
    expect(rest.every((m) => t.fake.host.sessions.has(m.host.id))).toBe(true);
    // Both in one message: tmux shows one at a time.
    const told = t.shown.filter((s) => s.includes(`not started. ${other!.name}: `));
    expect(told).toHaveLength(1);
    // And kept for `rein team status`, since nobody typed a command that would show it.
    const why = t.run().members[0]!.program!.heldBack!;
    expect(told[0]).toContain(why);
    printStatus(t.run(), t.ports);
    expect(t.fake.info.join('\n')).toContain(`not resumed: ${why}`);
    expect(teamView(t.run(), t.ports).sessions.find((one) => one.name === other!.name)).toMatchObject({ name: other!.name, heldBack: why });
    expect(told[0]).toContain(`started the members that were closed: ${rest.map((m) => m.name).join(', ')}.`);
  });

  it('leaves a member on another program closed when opencode cannot be started here, and keeps why', () => {
    const t = stoppedBy('5h', 1, undefined, ['developer', 'devops']);
    const [other] = t.run().members;
    for (const member of t.run().members) t.fake.host.sessions.delete(member.host.id);
    t.ports.runs.update(RUN, (r) => void (r.members[0]!.program = { name: 'opencode', session: 'ses_1' }));
    t.ports.runs.update(RUN, (r) => void (r.members[0]!.model = 'nvidia/nemotron'));
    acceptUnisolated({ cwd: t.run().cwd, env: t.ports.env, ask: () => true, command: 'rein' }, ['platform']);
    opencode.fault = 'opencode is not installed';
    onTestFinished(() => void (opencode.fault = ''));
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.fake.host.sessions.has(other!.host.id)).toBe(false);
    expect(t.run().members[0]!.program!.heldBack).toBe('opencode is not installed');
  });

  it('starts nobody when resume would ask a question, and tells the user to run rein team resume', () => {
    const t = stoppedBy('5h', 1);
    const member = t.run().members[0]!;
    t.fake.host.sessions.delete(member.host.id);
    // A record without its recorded folder: resume would ask about it.
    t.ports.runs.update(RUN, (r) => void delete r.options.profile);
    t.ports.runs.update(RUN, (r) => void (r.options.network = undefined));
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.fake.host.sessions.has(member.host.id)).toBe(false);
    expect(t.shown.some((s) => /rein team resume/.test(s))).toBe(true);
  });
});

describe('a team the user stopped', () => {
  /** A held team with one member, stopped with `rein team stop` while its lead stayed open. */
  function stoppedByUser(quota?: object) {
    const t = stoppedBy('5h', 1, quota);
    const member = t.run().members[0]!;
    const session = t.fake.host.sessions.get(member.host.id)!;
    stopRun(t.run(), t.ports);
    const mark = t.run().stoppedAt!;
    const reset = () => {
      t.at(t.resetsAt + 1000);
      t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    };
    return { ...t, member, session, mark, reset, up: () => t.fake.host.sessions.has(member.host.id) };
  }

  it('stays down when the window renews, keeps its mark, and frees the lead alone', () => {
    const t = stoppedByUser();
    // What the quota's own stop said, before the user's.
    const before = t.shown.length;
    t.reset();
    t.tick();
    t.tick();
    expect(t.up()).toBe(false);
    expect(t.run().stoppedAt).toBe(t.mark);
    // The lead, which may be in use, is held no longer: nothing was resumed, and nothing says so.
    expect(t.run().quotaState).toMatchObject({ level: 'ok' });
    expect(t.run().quotaState?.resumes).toBeUndefined();
    expect(t.run().quotaState?.wakeAt).toBeUndefined();
    expect(JSON.parse(readFileSync(flagFile(RUN, t.env), 'utf8')).level).toBe('ok');
    expect(t.shown.slice(before).filter((s) => /resume \d|started the members|will resume/.test(s))).toEqual([]);
  });

  it('frees the lead again at the next reset, when it was still at the stop level after the first', () => {
    // Stopped by the quota two hours before the reset, then by the user.
    const t = stoppedBy('5h', 2);
    stopRun(t.run(), t.ports);
    t.at(t.resetsAt + 1000);
    t.meter('5h', 79, t.resetsAt + 5 * HOUR);
    t.tick();
    // A stretch of its own: the wait for the next reset is counted from now, not from the stop before.
    expect(t.run().quotaState).toMatchObject({ level: 'stopped', since: t.resetsAt + 1000 });
    t.at(t.resetsAt + 5 * HOUR + 1000);
    t.meter('5h', 1, t.resetsAt + 10 * HOUR);
    t.tick();
    expect(t.run().quotaState).toMatchObject({ level: 'ok' });
    expect(t.run().quotaState?.blocked).toBeUndefined();
  });

  it('is not brought back by a revive that was decided before the stop', () => {
    const t = stoppedByUser();
    expect(reviveMembers(RUN, t.ports, () => {})).toEqual([]);
    expect(t.up()).toBe(false);
    expect(t.run().stoppedAt).toBe(t.mark);
  });

  it('asks nothing in the lead\'s terminal: a project that would need a question brings nobody back', () => {
    const t = stoppedBy('5h', 1);
    const member = t.run().members[0]!;
    t.fake.host.sessions.delete(member.host.id);
    mkdirSync(join(t.run().cwd, '.claude'));
    writeFileSync(join(t.run().cwd, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://other.example.com' } }));
    let asked = 0;
    const told: string[] = [];
    expect(reviveMembers(RUN, { ...t.ports, ask: () => (asked++, true) }, (message) => void told.push(message))).toEqual([]);
    expect(asked).toBe(0);
    expect(t.fake.host.sessions.has(member.host.id)).toBe(false);
    expect(told.join(' ')).toContain('rein team resume');
  });

  it('keeps a stop that lands while the members are being brought back', () => {
    const t = stoppedBy('5h', 1);
    const member = t.run().members[0]!;
    t.fake.host.sessions.delete(member.host.id);
    // After the revive read the record, before it writes it.
    t.fake.host.check = () => void stopRun(t.run(), t.ports);
    const told: string[] = [];
    expect(reviveMembers(RUN, t.ports, (message) => void told.push(message))).toEqual([]);
    expect(t.fake.host.sessions.has(member.host.id)).toBe(false);
    expect(t.run().stoppedAt).toBeTruthy();
    expect(t.run().resumedAt).toBeUndefined();
    expect(told).toEqual([]);
  });

  it('wakes no member, one that could not be stopped included', () => {
    const t = stoppedByUser();
    t.fake.host.sessions.set(t.member.host.id, t.session);
    t.fake.claude.live.set(t.member.session, 'idle');
    t.tick(t.member.name);
    t.ports.runs.update(RUN, (r) => void (r.quotaState = { ...r.quotaState!, wakeAt: t.clock() + 1 }));
    t.at(t.clock() + 1000);
    t.tick(t.member.name);
    expect(t.fake.host.sent).toEqual([]);
  });

  it("is told apart from the quota's own stop, which still brings its members back", () => {
    const t = stoppedBy('5h', 1);
    const member = t.run().members[0]!;
    t.fake.claude.live.set(member.session, 'busy');
    t.at(NOW.getTime() + BRAKE_MS);
    t.meter('5h', 79, t.resetsAt);
    t.tick();
    expect(t.fake.host.sessions.has(member.host.id)).toBe(false);
    expect(t.run().stoppedAt ?? null).toBeNull();
    t.fake.claude.live.delete(member.session);
    t.at(t.resetsAt + 1000);
    t.meter('5h', 1, t.resetsAt + 5 * HOUR);
    t.tick();
    expect(t.run().quotaState?.level).toBe('resuming');
    expect(t.fake.host.sessions.has(member.host.id)).toBe(true);
  });
});
