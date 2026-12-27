import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isProcessAlive } from '../../../src/claude-store.js';
import { agentStatePath, parseAgentState, type AgentState } from '../../../src/shared/agent-state.js';
import { cleanState } from '../../../src/shared/quota.js';
import { memberConfig, opencodeProgram, type SupervisorPorts } from '../../../src/team/opencode/supervisor.js';
import { systemProcesses } from '../../../src/team/opencode/process.js';
import type { LeadNotice } from '../../../src/team/opencode/watch.js';
import { mailState, newMailId, waitingMail, writeMail } from '../../../src/team/mail.js';
import { StartRefused } from '../../../src/errors.js';
import type { MemberGuards, MemberLaunch } from '../../../src/team/program.js';
import { quotaDir, readSpend } from '../../../src/team/quota-files.js';
import type { Isolation } from '../../../src/team/opencode/member-view.js';
import { realPorts, type TeamPorts } from '../../../src/team/ports.js';
import { setQuota } from '../../../src/team/quota.js';
import { readRun, stateDir, writeRun, type RunMember, type TeamRun } from '../../../src/team/registry.js';
import { WINDOWS } from '../../fakes/machine.js';
import { fakeOpencode } from './fake.js';

const WAIT = { timeout: 15_000, interval: 20 };
const RULES = [{ action: '*', resource: '*', effect: 'allow' }] as const;
const PROMPT = { system: 'You are the reviewer.', kickoff: 'Introduce yourself to the lead.' };

const children: ChildProcess[] = [];
const ending: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const end of ending.splice(0)) await end();
  for (const child of children.splice(0)) child.kill('SIGKILL');
});

function setup(vars: Record<string, string> = {}) {
  const fake = fakeOpencode(vars);
  const close = join(fake.dir, 'close');
  fake.env.FAKE_CLOSE = close;
  mkdirSync(join(fake.dir, 'screen'));
  const env: NodeJS.ProcessEnv = { XDG_STATE_HOME: join(fake.dir, 'state'), HOME: fake.dir };
  const member = { name: 'reviewer-01', persona: 'reviewer', session: 's', host: { kind: 'tmux', id: 't' }, addedAt: '', model: 'fake/m1', program: { name: 'opencode', session: 'ses_r1' } } as RunMember;
  const run = { run: 'shop-01', members: [member], cwd: fake.dir, lead: { session: 'shop-lead' }, options: { lang: 'en' }, startedAt: '' } as unknown as TeamRun;
  /** The record on disk, which delivery reads to know who writes. */
  const record = (members: RunMember[] = [member]) => {
    mkdirSync(stateDir(env), { recursive: true });
    writeRun({ ...run, members }, stateDir(env));
  };
  const guards: MemberGuards = { prepare: () => ({ env: fake.env, screenCwd: join(fake.dir, 'screen'), config: { share: 'disabled' }, permissions: [...RULES] }), ready: async () => {}, check: () => undefined };
  const launch: MemberLaunch = { run, member, cwd: fake.dir, env, guards, prompt: PROMPT };
  const path = agentStatePath(stateDir(env), run.run, member.name);
  const said: string[] = [];
  const told: LeadNotice[] = [];
  const ports: SupervisorPorts = { say: (line) => said.push(line), notify: (notice) => told.push(notice), beatMs: 100, mailMs: 30 };

  const state = (): AgentState | undefined => (existsSync(path) ? parseAgentState(JSON.parse(readFileSync(path, 'utf8'))) : undefined);
  const logged = (kind: string): Record<string, unknown>[] =>
    fake.lines().flatMap((line) => (line.startsWith(`${kind} `) ? [{ pid: Number(line.split(' ')[1]), ...(line.includes('{') ? (JSON.parse(line.slice(line.indexOf('{'))) as object) : {}) }] : []));

  /** Starts the member; `closeScreen` is the person closing opencode. */
  function start(extra: Partial<MemberLaunch> = {}) {
    const done = opencodeProgram(ports).run({ ...launch, ...extra });
    done.catch(() => {});
    const closeScreen = async () => {
      writeFileSync(close, '');
      return done;
    };
    ending.push(async () => {
      writeFileSync(close, '');
      await done.catch(() => {});
    });
    return { done, closeScreen };
  }

  /** What the fake server says from now, and the events it sends. */
  async function server(body: { state?: Record<string, unknown>; events?: unknown[]; drop?: boolean }) {
    const screen = logged('screen').at(-1) as { args: string[]; password: string };
    const authorization = `Basic ${Buffer.from(`opencode:${screen.password}`).toString('base64')}`;
    await fetch(`${screen.args[1]}/test/do`, { method: 'POST', headers: { authorization }, body: JSON.stringify(body) });
  }

  const ready = () => vi.waitFor(() => expect(logged('prompt').length + logged('screen').length).toBeGreaterThan(1), WAIT);

  return { fake, env, member, run, launch, path, said, told, ports, state, logged, start, server, ready, record, guards };
}

const sessionNow = (change: Record<string, unknown> = {}) => ({
  id: 'ses_r1',
  model: { providerID: 'fake', id: 'm1' },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1 },
  ...change,
});

describe("the settings of a member's opencode", () => {
  it('puts the permissions over every agent, and nothing the guards put in the settings replaces them', () => {
    const own = [{ action: '*', resource: '*', effect: 'allow' }];
    const config = { permissions: own, default_agent: 'build', agents: { other: { mode: 'subagent' }, rein: { permissions: own } } };
    const rules = [{ action: 'shell', resource: 'git push*', effect: 'deny' as const }];
    const made = JSON.parse(memberConfig({ env: {}, screenCwd: '/s', config, permissions: rules }, 'S', 'fake/m1'));
    expect(made.permissions).toEqual(rules);
    expect(made.default_agent).toBe('rein');
    expect(made.agents).toMatchObject({ other: { mode: 'subagent' }, rein: { permissions: rules, system: 'S' } });
  });
});

describe.skipIf(WINDOWS)('the process that keeps an opencode member', () => {
  it.each([
    ['guards', { guards: undefined }],
    ['prompt', { prompt: undefined }],
  ])('starts nothing with no %s', async (what, change) => {
    const s = setup();
    await expect(opencodeProgram(s.ports).run({ ...s.launch, ...change })).rejects.toThrow(`reviewer-01 is not started: rein has no ${what} for an opencode member yet.`);
    expect(s.fake.lines()).toEqual([]);
    expect(s.state()).toBeUndefined();
  });

  it('refuses, before any process, a system text too long for one variable', async () => {
    const s = setup();
    // Quotes and new lines take two bytes each as JSON.
    const release = vi.fn();
    const guards: MemberGuards = { ...s.guards, release };
    await expect(opencodeProgram(s.ports).run({ ...s.launch, guards, prompt: { ...PROMPT, system: '"\n'.repeat(40_000) } })).rejects.toThrow('its system text is too long for opencode');
    expect(release).toHaveBeenCalledOnce();
    expect(s.logged('start')).toEqual([]);
    expect(process.listenerCount('SIGHUP')).toBe(0);
  });

  it("gives the server of a member with a worktree the limit on where git looks", async () => {
    const s = setup();
    const root = join(s.fake.dir, 'shop-01', 'reviewer-01');
    const { closeScreen } = s.start({ member: { ...s.member, worktree: { root, cwd: root, branch: 'rein/shop-01/reviewer-01' } } });
    await s.ready();
    expect(s.logged('start')).toMatchObject([{ ceiling: join(s.fake.dir, 'shop-01') }]);
    expect(await closeScreen()).toBe(0);
  });

  it('brings out what a killed process left before a server starts', async () => {
    const s = setup();
    s.record();
    const synced: { what: unknown; servers: number }[] = [];
    const sync = (what: { out: boolean; closed?: boolean }) => void synced.push({ what, servers: s.logged('start').length });
    const { closeScreen } = s.start({ guards: { ...s.guards, sync } });
    await s.ready();
    expect(synced[0]).toEqual({ what: { out: true, closed: true }, servers: 0 });
    expect(await closeScreen()).toBe(0);
  });

  it.each([
    ['a turn with no end', { busy: 5, idle: 3 }, {}, true],
    ['a first turn with no end', { busy: 5 }, {}, true],
    ['a prompt accepted and not read', { busy: 3, idle: 5 }, { FAKE_INBOX: JSON.stringify({ ses_r1: [{ id: 'msg_1', type: 'user' }] }) }, true],
    ['a turn that ended', { busy: 3, idle: 5 }, {}, false],
  ])('tells the lead of %s only when work was left undone', async (_what, time, vars, told) => {
    const s = setup({ FAKE_SESSION: JSON.stringify(sessionNow({ time: { created: 1, ...time } })), ...vars });
    s.record();
    const { closeScreen } = s.start();
    await vi.waitFor(() => expect(s.logged('screen')).toHaveLength(1), WAIT);
    expect(await closeScreen()).toBe(0);
    expect(s.told).toEqual(told ? [{ notice: 'turn-cut', reason: 'not-rerun' }] : []);
  });

  it('shows busy, sends no first message and still tells of the cut turn when moving the session wakes a prompt', async () => {
    const waiting = JSON.stringify({ ses_r1: [{ id: 'msg_1', type: 'user' }] });
    const s = setup({ FAKE_INBOX: waiting });
    s.fake.env.FAKE_SESSION = JSON.stringify(sessionNow({ agent: 'rein', location: { directory: '/' }, time: { created: 1, busy: 5, idle: 3 } }));
    s.record();
    s.start();
    await vi.waitFor(() => expect(s.logged('screen')).toHaveLength(1), WAIT);
    await vi.waitFor(() => expect(s.state()).toMatchObject({ state: 'busy' }), WAIT);
    expect(s.told).toEqual([{ notice: 'turn-cut', reason: 'not-rerun' }]);
    expect(s.logged('prompt')).toEqual([]);
  });

  it('keeps that the first message was given, and tells the lead when the conversation is not there later', async () => {
    const s = setup();
    s.record();
    const first = s.start();
    await s.ready();
    const opened = () => readRun('shop-01', stateDir(s.env)).members[0]!.program!.opened;
    await vi.waitFor(() => expect(opened()).toBe(true), WAIT);
    expect(await first.closeScreen()).toBe(0);
    expect(s.told).toEqual([]);
  });

  it.each([
    ['a conversation that was opened before', true, [{ notice: 'conversation-lost', reason: 'started-anew' }]],
    ['one never opened', undefined, []],
  ])('gives the first message to %s with no session there', async (_what, opened, told) => {
    const s = setup();
    s.record();
    const { closeScreen } = s.start({ member: { ...s.member, program: { name: 'opencode', session: 'ses_r1', ...(opened ? { opened } : {}) } } });
    await s.ready();
    expect(s.logged('prompt')).toMatchObject([{ text: PROMPT.kickoff }]);
    expect(await closeScreen()).toBe(0);
    expect(s.told).toEqual(told);
  });

  it.each([
    ['a missing login', () => new StartRefused('no login', 'no-login'), 'no-login'],
    ['an address not allowed', () => new StartRefused('not allowed', 'not-allowed'), 'not-allowed'],
    ['anything else', () => new Error('broken'), 'other'],
  ])('tells the lead that the member did not start, for %s, by its code alone', async (_what, fault, reason) => {
    const s = setup();
    s.record();
    const guards = { ...s.guards, ready: async () => Promise.reject(fault()) };
    await expect(opencodeProgram(s.ports).run({ ...s.launch, guards })).rejects.toThrow(fault().message);
    expect(s.told).toEqual([{ notice: 'not-started', reason }]);
  });

  it('sends nothing when the guards find, with the server up, that it may not go on', async () => {
    const s = setup();
    s.record();
    const guards = { ...s.guards, ready: async () => Promise.reject(new Error('nobody allowed it')) };
    await expect(opencodeProgram(s.ports).run({ ...s.launch, guards })).rejects.toThrow('nobody allowed it');
    expect(s.logged('start')).toHaveLength(1);
    expect(s.logged('screen')).toEqual([]);
    expect(s.logged('prompt')).toEqual([]);
    expect(isProcessAlive(s.logged('start')[0]!.pid as number)).toBe(false);
  });

  it('holds a message the guards stop, tells the lead once, and delivers it when they let go', async () => {
    const s = setup();
    s.record();
    let held: string | undefined = 'a push would not be blocked';
    s.start({ guards: { ...s.guards, check: () => held } });
    await s.ready();
    const id = newMailId(Date.now());
    writeMail(s.run.run, s.member.name, { id, at: Date.now(), from: { member: 'lead' }, text: 'x' }, s.env);
    await vi.waitFor(() => expect(s.told).toEqual([{ notice: 'messages-held', reason: 'push-not-blocked' }]), WAIT);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(s.told).toHaveLength(1);
    expect(s.said.filter((line) => line.includes('are held'))).toHaveLength(1);
    expect(mailState(s.run.run, s.member.name, id, s.env)).toBe('waiting');
    expect(s.logged('prompt')).toHaveLength(1);
    held = undefined;
    await vi.waitFor(() => expect(mailState(s.run.run, s.member.name, id, s.env)).toEqual({ status: 'delivered' }), WAIT);
  });

  it.each([
    ['no model', { model: undefined }, 'has no model'],
    ['a model with no provider', { model: 'm1' }, 'rein does not take the model "m1": it names no provider'],
    ['a model that would be read as a flag', { model: 'openai/--x' }, 'rein does not take the model "openai/--x": a part of it starts with a dash'],
    ['no session', { program: { name: 'opencode', session: '' } }, 'no usable opencode session'],
    ['a session that is a path', { program: { name: 'opencode', session: 'ses_1/../../x' } }, 'no usable opencode session'],
  ])('refuses a record with %s', async (_name, change, why) => {
    const s = setup();
    await expect(opencodeProgram(s.ports).run({ ...s.launch, member: { ...s.member, ...change } as RunMember })).rejects.toThrow(why);
    expect(s.fake.lines()).toEqual([]);
  });

  it('opens the session, shows the screen, sends the first message, and ends the server with the screen', async () => {
    const s = setup();
    const { closeScreen } = s.start();
    await s.ready();
    const [server] = s.logged('start') as { pid: number; config: string }[];
    expect(JSON.parse(server!.config)).toEqual({
      share: 'disabled',
      permissions: RULES,
      model: 'fake/m1',
      default_agent: 'rein',
      agents: { rein: { description: 'A member of a rein team', mode: 'primary', system: PROMPT.system, permissions: RULES } },
    });
    expect(s.logged('prompt')).toMatchObject([{ session: 'ses_r1', text: PROMPT.kickoff }]);
    // What `rein team tell` reads inside the member to know who speaks.
    expect(s.logged('start')).toMatchObject([{ run: 'shop-01', member: 'reviewer-01' }]);
    const screen = s.logged('screen')[0] as { args: string[]; password: string };
    expect(screen.args.slice(2)).toEqual(['-s', 'ses_r1']);
    await vi.waitFor(() => expect(s.state()).toMatchObject({ state: 'idle', model: 'fake/m1', contextLimit: 128_000, server: { pid: server!.pid } }), WAIT);
    expect(s.state()!.supervisor.pid).toBe(process.pid);
    if (process.platform === 'linux') {
      const lines = readdirSync('/proc')
        .filter((pid) => /^\d+$/.test(pid))
        .map((pid) => {
          try {
            return readFileSync(`/proc/${pid}/cmdline`, 'utf8');
          } catch {
            return '';
          }
        });
      expect(lines.filter((line) => line.includes(screen.password))).toEqual([]);
    }
    expect(await closeScreen()).toBe(0);
    expect(isProcessAlive(server!.pid)).toBe(false);
    expect(s.state()).toBeUndefined();
    expect(process.listenerCount('SIGHUP')).toBe(0);
  });

  it('runs the server and the screen through the isolation the guards give, and says in the system text what it lacks', async () => {
    const s = setup();
    const wrapped: { cwd: string; detached: boolean; what: string }[] = [];
    let kept = 0;
    const isolation: Isolation = {
      env: s.fake.env,
      keep: () => {
        kept++;
        return () => kept--;
      },
      // What the real one does with its view, this one does with nothing: it runs the command from a shell.
      wrap: (bin, args, { cwd, detached }) => {
        wrapped.push({ cwd, detached, what: args[0]! });
        return { file: '/bin/sh', args: ['-c', 'exec "$0" "$@"', bin, ...args] };
      },
    };
    const guards: MemberGuards = { ...s.guards, prepare: () => ({ ...s.guards.prepare(), isolation, note: 'No Docker here.' }) };
    const { closeScreen } = s.start({ guards });
    await s.ready();
    expect(wrapped).toEqual([
      { cwd: s.fake.dir, detached: true, what: 'serve' },
      { cwd: join(s.fake.dir, 'screen'), detached: false, what: '--server' },
    ]);
    const [server] = s.logged('start') as { pid: number; config: string }[];
    expect(JSON.parse(server!.config).agents.rein.system).toBe(`${PROMPT.system}\n\nNo Docker here.`);
    expect(kept).toBe(1);
    expect(await closeScreen()).toBe(0);
    expect(isProcessAlive(server!.pid)).toBe(false);
    expect(kept).toBe(0);
  });

  it('has what the member did brought out when a turn ends, and once more when nothing of it runs', async () => {
    const s = setup();
    s.record();
    const asked: { out: boolean; closed?: boolean }[] = [];
    const sync = (what: { out: boolean; closed?: boolean }) => {
      asked.push(what);
      return what.out ? 'your commits could not be brought over' : undefined;
    };
    const { closeScreen, done } = s.start({ guards: { ...s.guards, sync } });
    await s.ready();
    await vi.waitFor(() => expect(asked).toContainEqual({ out: false }), WAIT);
    const event = (type: string) => ({ type, created: Date.now(), data: { sessionID: 'ses_r1' } });
    await s.server({ state: { active: { ses_r1: { type: 'running' } } }, events: [event('session.execution.started')] });
    await vi.waitFor(() => expect(s.state()).toMatchObject({ state: 'busy' }), WAIT);
    const before = asked.filter((one) => one.out).length;
    await s.server({ state: { active: {} }, events: [event('session.execution.succeeded')] });
    await vi.waitFor(() => expect(asked.filter((one) => one.out).length).toBeGreaterThan(before), WAIT);
    closeScreen();
    await done;
    expect(asked.at(-1)).toEqual({ out: true, closed: true });
    // Said before the server starts, once while it runs, and once more at its end.
    expect(s.said.filter((line) => line === 'rein: your commits could not be brought over')).toHaveLength(3);
  });

  it('writes what the session does: busy, waiting for the provider, asking a person, failed', async () => {
    const s = setup();
    s.start();
    await s.ready();
    const event = (type: string, data: Record<string, unknown> = {}) => ({ type, created: Date.now(), data: { sessionID: 'ses_r1', ...data } });
    const becomes = (expected: Partial<AgentState>) => vi.waitFor(() => expect(s.state()).toMatchObject(expected), WAIT);

    await s.server({ state: { active: { ses_r1: { type: 'running' } } }, events: [event('session.execution.started')] });
    await becomes({ state: 'busy', turns: 1 });
    const at = Date.now() + 40_000;
    await s.server({ events: [event('session.retry.scheduled', { at, error: { type: 'provider.rate-limit', status: 429 } })] });
    await becomes({ state: 'waiting', waitingFor: 'rate-limit', retryAt: at });
    await s.server({ events: [event('session.step.first-token'), event('session.tool.input.started', { name: 'shell' })] });
    await becomes({ state: 'busy', tools: 1, lastTool: 'shell' });
    await s.server({ state: { permissions: [{ id: 'p1' }] } });
    await becomes({ state: 'waiting', waitingFor: 'person' });
    expect(s.told).toEqual([]);

    await s.server({
      state: {
        permissions: [],
        active: {},
        sessions: { ses_r1: sessionNow({ outcome: 'failed', time: { created: 1, idle: 2 } }) },
        messages: { ses_r1: [{ id: 'msg_1', type: 'idle', outcome: 'failed', error: { type: 'provider.auth', message: 'sk-secret' } }] },
      },
      events: [event('session.execution.failed')],
    });
    await becomes({ state: 'error' });
    await vi.waitFor(() => expect(s.told).toEqual([{ notice: 'turn-failed', reason: 'refused-key' }]), WAIT);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(s.told).toHaveLength(1);
  });

  it('counts in the cost of a member what its helpers spent, and theirs', async () => {
    const s = setup();
    s.start();
    await s.ready();
    const used = { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } };
    const spent = (id: string, cost: number, parentID?: string) => sessionNow({ id, cost, tokens: used, ...(parentID ? { parentID } : {}) });
    await s.server({
      state: {
        sessions: {
          ses_r1: spent('ses_r1', 4.2),
          ses_h1: spent('ses_h1', 0.75, 'ses_r1'),
          ses_h2: spent('ses_h2', 0.3, 'ses_h1'),
          // Another member's, on the same database.
          ses_other: spent('ses_other', 9),
          ses_other_helper: spent('ses_other_helper', 9, 'ses_other'),
        },
      },
    });
    await vi.waitFor(() => expect(s.state()?.costUsd).toBeCloseTo(5.25), WAIT);
  });

  describe('in a team with a ceiling in dollars', () => {
    const used = { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } };
    const spent = (id: string, cost: number, parentID?: string) => sessionNow({ id, cost, tokens: used, ...(parentID ? { parentID } : {}) });
    const ran = (sessionID: string) => ({ type: 'session.step.ended', data: { sessionID } });
    /** The record's own quota: no command sets the ceiling yet. */
    const capped = (s: ReturnType<typeof setup>) => ({ run: { ...s.launch.run, options: { lang: 'en', quota: { usd: 20 } } as unknown as TeamRun['options'] } });
    const quota = (s: ReturnType<typeof setup>) => quotaDir(s.launch.run.run, s.launch.env);

    it('keeps what its session, its helpers and a session of /new cost, and nothing of another member', async () => {
      const s = setup();
      const { closeScreen } = s.start(capped(s));
      await s.ready();
      await s.server({
        state: {
          sessions: {
            ses_r1: spent('ses_r1', 4),
            ses_h1: spent('ses_h1', 0.5, 'ses_r1'),
            // What `/new` makes on the member's screen: no parent, told only by the server that runs it.
            ses_new: spent('ses_new', 2),
            ses_new_helper: spent('ses_new_helper', 0.25, 'ses_new'),
            // Another member's, on the same database: this server never ran it.
            ses_other: spent('ses_other', 9),
          },
        },
        events: [ran('ses_new')],
      });
      await vi.waitFor(() => expect(readSpend(quota(s))).toEqual({ usd: 6.75, left: [], problems: [] }), WAIT);
      // Read once more as it ends, after the last look.
      await s.server({ state: { sessions: { ses_r1: spent('ses_r1', 5), ses_h1: spent('ses_h1', 0.5, 'ses_r1'), ses_new: spent('ses_new', 2) } } });
      expect(await closeScreen()).toBe(0);
      expect(readSpend(quota(s)).usd).toBe(7.75);
    });

    it('marks a session with tokens used and nothing spent as one with no price', async () => {
      const s = setup();
      s.start(capped(s));
      await s.ready();
      await s.server({ state: { sessions: { ses_r1: spent('ses_r1', 0) } } });
      await vi.waitFor(() => expect(readSpend(quota(s)).left).toEqual([{ member: 'reviewer-01', why: 'unpriced' }]), WAIT);
    });

    it('says once that it could not be written, and goes on', async () => {
      const s = setup();
      mkdirSync(quota(s), { recursive: true });
      // A file where the folder goes.
      writeFileSync(join(quota(s), 'spend'), '');
      const { closeScreen } = s.start(capped(s));
      await s.ready();
      await s.server({ state: { sessions: { ses_r1: spent('ses_r1', 4) } } });
      await vi.waitFor(() => expect(s.state()?.costUsd).toBe(4), WAIT);
      expect(await closeScreen()).toBe(0);
      expect(s.said.filter((line) => line.includes('sessions cost'))).toEqual(["rein: not all of what the member's sessions cost could be read and written"]);
    });

    it('keeps nothing in a team without one', async () => {
      const s = setup();
      const { closeScreen } = s.start();
      await s.ready();
      await s.server({ state: { sessions: { ses_r1: spent('ses_r1', 4) } }, events: [ran('ses_r1')] });
      await vi.waitFor(() => expect(s.state()?.costUsd).toBe(4), WAIT);
      expect(await closeScreen()).toBe(0);
      expect(existsSync(quota(s))).toBe(false);
    });
  });

  const kept = (s: ReturnType<typeof setup>, change: Record<string, unknown> = {}) =>
    JSON.stringify(sessionNow({ agent: 'rein', location: { directory: s.fake.dir }, ...change }));

  it('brings a session that is there back to what the record says, and removes permissions of its own', async () => {
    const s = setup();
    s.fake.env.FAKE_SESSION = kept(s, {
      agent: 'build',
      model: { providerID: 'fake', id: 'm2' },
      location: { directory: '/' },
      permissions: [{ action: 'shell', resource: '*', effect: 'allow' }],
    });
    s.start();
    await s.ready();
    expect(s.logged('change').map(({ pid: _pid, ...one }) => one)).toEqual([
      { session: 'ses_r1', what: 'patch', permissions: [] },
      { session: 'ses_r1', what: 'agent', agent: 'rein' },
      { session: 'ses_r1', what: 'model', model: { providerID: 'fake', id: 'm1' } },
      { session: 'ses_r1', what: 'move', directory: s.fake.dir },
    ]);
  });

  it('takes the permissions off every session of the database before it touches its own', async () => {
    const s = setup();
    const allow = [{ action: '*', resource: '*', effect: 'allow' }];
    s.fake.env.FAKE_SESSION = kept(s, { permissions: allow });
    s.fake.env.FAKE_OTHERS = JSON.stringify([
      sessionNow({ id: 'ses_child', parentID: 'ses_r1', permissions: allow }),
      sessionNow({ id: 'ses_other', permissions: allow }),
      sessionNow({ id: 'ses_plain' }),
      sessionNow({ id: 'ses_empty', permissions: [] }),
    ]);
    s.start();
    await s.ready();
    const cleared = s.logged('change').filter((one) => one.what === 'patch');
    expect(cleared.map((one) => one.session).sort()).toEqual(['ses_child', 'ses_other', 'ses_r1']);
    expect(cleared.map((one) => one.permissions)).toEqual([[], [], []]);
  });

  it('changes nothing in a session that is as the record says', async () => {
    const s = setup();
    s.fake.env.FAKE_SESSION = kept(s, { model: { providerID: 'fake', id: 'm1', variant: 'default' } });
    s.start();
    await s.ready();
    expect(s.logged('change')).toEqual([]);
  });

  it('goes on after the events are cut, and counts again from the messages', async () => {
    const s = setup();
    s.start();
    await s.ready();
    await s.server({ state: { messages: { ses_r1: [{ type: 'idle' }, { type: 'idle' }, { type: 'idle' }] } }, drop: true });
    await vi.waitFor(() => expect(s.state()).toMatchObject({ turns: 3 }), WAIT);
  });

  it('sends no first message to a session that has one, and ends on a signal', async () => {
    const s = setup();
    const first = s.start();
    await s.ready();
    process.emit('SIGHUP', 'SIGHUP');
    expect(await first.done).toBe(0);
    expect(s.state()).toBeUndefined();
    // The fake keeps nothing across a restart, so the second server is given a session that already has messages.
    expect(s.logged('start').map((one) => isProcessAlive(one.pid as number))).toEqual([false]);
  });

  it('stops, saying why, when the server ends under it', async () => {
    const s = setup();
    const { done } = s.start();
    await s.ready();
    process.kill(s.logged('start')[0]!.pid as number, 'SIGKILL');
    expect(await done).toBe(1);
    expect(s.said.join('\n')).toContain("opencode's server ended, so reviewer-01 stops.");
    expect(isProcessAlive(s.logged('screen')[0]!.pid as number)).toBe(false);
    expect(s.state()).toBeUndefined();
  });

  it('stops the same way when the server ends while the member is starting', async () => {
    const s = setup({ FAKE_DIE_AT_PROMPT: '1' });
    expect(await opencodeProgram(s.ports).run(s.launch)).toBe(1);
    expect(s.said.join('\n')).toContain("opencode's server ended, so reviewer-01 stops.");
    expect(s.logged('screen').map((one) => isProcessAlive(one.pid as number))).not.toContain(true);
    expect(s.state()).toBeUndefined();
  });

  it('ends nothing but the server it started when the start fails', async () => {
    const s = setup({ FAKE_NO_ROUTE: '/api/event' });
    await expect(opencodeProgram(s.ports).run(s.launch)).rejects.toThrow('GET /api/event');
    expect(s.logged('start').map((one) => isProcessAlive(one.pid as number))).toEqual([false]);
    expect(s.state()).toBeUndefined();
  });

  it.skipIf(process.platform !== 'linux')('ends the server that a killed supervisor left, before it starts its own', async () => {
    const s = setup();
    const left = spawn(s.fake.bin, ['serve', '--hostname', '127.0.0.1', '--port', '0'], { env: { ...s.fake.env, OPENCODE_PASSWORD: 'x' }, stdio: ['ignore', 'pipe', 'ignore'] });
    children.push(left);
    const port = await new Promise<number>((resolve) => left.stdout.on('data', (chunk) => resolve(Number(/:(\d+)/.exec(String(chunk))![1]))));
    const file: AgentState = { version: 1, run: 'shop-01', member: 'reviewer-01', at: 1, state: 'busy', supervisor: { pid: 999_999 }, server: { pid: left.pid!, start: systemProcesses().startOf(left.pid!)!, port } };
    mkdirSync(dirname(s.path), { recursive: true });
    writeFileSync(s.path, JSON.stringify(file));
    s.record();
    s.start();
    await vi.waitFor(() => expect(isProcessAlive(left.pid!)).toBe(false), WAIT);
    await s.ready();
    expect(s.said).toEqual([]);
  });

  it.skipIf(process.platform !== 'linux')('starts nothing beside a server it cannot end that may be the one recorded', async () => {
    const s = setup();
    const left = spawn(s.fake.bin, ['serve', '--hostname', '127.0.0.1', '--port', '0'], { env: { ...s.fake.env, OPENCODE_PASSWORD: 'x' }, stdio: ['ignore', 'pipe', 'ignore'] });
    children.push(left);
    const port = await new Promise<number>((resolve) => left.stdout.on('data', (chunk) => resolve(Number(/:(\d+)/.exec(String(chunk))![1]))));
    const file = { version: 1, run: 'shop-01', member: 'reviewer-01', at: 1, state: 'busy', supervisor: { pid: 999_999 }, server: { pid: left.pid!, start: systemProcesses().startOf(left.pid!), port: port === 1 ? 2 : 1 } };
    mkdirSync(dirname(s.path), { recursive: true });
    writeFileSync(s.path, JSON.stringify(file));
    await expect(opencodeProgram(s.ports).run(s.launch)).rejects.toThrow(`reviewer-01 is not started: process ${left.pid} was not ended`);
    expect(isProcessAlive(left.pid!)).toBe(true);
    expect(JSON.parse(readFileSync(s.path, 'utf8'))).toEqual(file);
  });

  it('starts one process when two are asked for the same member at once', async () => {
    const s = setup();
    s.start();
    await expect(opencodeProgram(s.ports).run(s.launch)).rejects.toThrow('reviewer-01 is not started: another process is starting it.');
    await s.ready();
    expect(s.logged('start')).toHaveLength(1);
    expect(s.logged('prompt')).toHaveLength(1);
  });

  it('keeps the state of the session when only the models cannot be read', async () => {
    const s = setup();
    s.start();
    await s.ready();
    await s.server({ state: { noModels: true, active: { ses_r1: { type: 'running' } } } });
    await vi.waitFor(() => expect(s.state()?.state).toBe('busy'), WAIT);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(s.state()).toMatchObject({ state: 'busy', contextLimit: 128_000 });
  });

  it('ends no process that a state file names and that is not its server, and says so', async () => {
    const s = setup();
    const other = spawn('sleep', ['30']);
    children.push(other);
    await new Promise((resolve) => other.once('spawn', resolve));
    const file = { version: 1, run: 'shop-01', member: 'reviewer-01', at: 1, state: 'idle', supervisor: { pid: 999_999 }, server: { pid: other.pid!, start: systemProcesses().startOf(other.pid!), port: 4000 } };
    mkdirSync(dirname(s.path), { recursive: true });
    writeFileSync(s.path, JSON.stringify(file));
    const done = await opencodeProgram(s.ports).endLeftover(s.run, s.member, s.env);
    expect(done).toMatchObject({ ended: false });
    expect(done.kept).toContain(`process ${other.pid} was not ended`);
    expect(isProcessAlive(other.pid!)).toBe(true);
    // It is not the member's server, so there is nothing to remember and nothing in the way of a start.
    expect(done.running).toBeFalsy();
    expect(existsSync(s.path)).toBe(false);
  });

  it.skipIf(process.platform !== 'linux')('starts no second process for a member that one keeps, and leaves its server alone', async () => {
    const s = setup();
    const keeper = spawn('sleep', ['30']);
    children.push(keeper);
    await new Promise((resolve) => keeper.once('spawn', resolve));
    const file = { version: 1, run: 'shop-01', member: 'reviewer-01', at: 1, state: 'idle', supervisor: { pid: keeper.pid!, start: systemProcesses().startOf(keeper.pid!) }, server: { pid: 999_998, port: 4000 } };
    mkdirSync(dirname(s.path), { recursive: true });
    writeFileSync(s.path, JSON.stringify(file));
    // No time passes while it is waited for.
    let waits = 0;
    const ports = { ...s.ports, processes: { ...systemProcesses(), wait: async () => void waits++ } };
    await expect(opencodeProgram(ports).run(s.launch)).rejects.toThrow(`reviewer-01 is not started: process ${keeper.pid} already keeps it. If that process is not rein's, delete`);
    expect(await opencodeProgram(ports).endLeftover(s.run, s.member, s.env)).toEqual({ ended: false, kept: `process ${keeper.pid} already keeps it`, running: true });
    expect(s.fake.lines()).toEqual([]);
    expect(existsSync(s.path)).toBe(true);
    // With its session running it is not on its way out, so it is not given time to leave: a stop of a healthy team.
    waits = 0;
    expect(await opencodeProgram(ports).endLeftover(s.run, s.member, s.env, { open: true })).toMatchObject({ running: true });
    expect(waits).toBe(0);
  });

  it('does not write its state through a link in the place of the folder', async () => {
    const s = setup();
    const elsewhere = join(s.fake.dir, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(dirname(dirname(s.path)), { recursive: true });
    symlinkSync(elsewhere, dirname(s.path));
    writeFileSync(join(elsewhere, 'reviewer-01.json'), 'not mine to remove');
    await expect(opencodeProgram(s.ports).run(s.launch)).rejects.toThrow('is not a folder');
    expect(readFileSync(join(elsewhere, 'reviewer-01.json'), 'utf8')).toBe('not mine to remove');
    expect(readdirSync(elsewhere)).toEqual(['reviewer-01.json']);
    expect(s.fake.lines()).toEqual([]);
  });
});

describe.skipIf(WINDOWS)('an opencode member while the ceiling in dollars holds the team', () => {
  const SINCE = 1_000;
  const RUNS = { type: 'running' };

  /** A member whose record has a ceiling in dollars at `level`, which no command sets yet. */
  function held(level: string | undefined, vars: Record<string, string> = {}) {
    const s = setup(vars);
    const at = (next: string | undefined, since = SINCE, more: Record<string, unknown> = {}) => {
      const window = { level: next, limit: 100, margins: [10, 5, 2], ceiling: 20, since };
      const quotaState = next === undefined ? undefined : { level: next, windows: { usd: window }, since, ...more };
      mkdirSync(stateDir(s.env), { recursive: true });
      const found = readRecord();
      writeRun({ ...(found ?? s.run), options: { lang: 'en', quota: { limits: {}, usd: 20 } }, quotaState } as unknown as TeamRun, stateDir(s.env));
    };
    const readRecord = (): TeamRun | undefined => {
      try {
        return readRun(s.run.run, stateDir(s.env)) as TeamRun;
      } catch {
        return undefined;
      }
    };
    at(level);
    const program = () => readRecord()!.members[0]!.program!;
    const up = () => vi.waitFor(() => expect(s.logged('screen')).toHaveLength(1), WAIT);
    /** Sessions the server runs from now, with their records. */
    const running = async (ids: string[], more: Record<string, unknown> = {}) => {
      await s.server({ state: { sessions: Object.fromEntries(['ses_r1', ...ids].map((id) => [id, sessionNow({ id })])), active: Object.fromEntries(ids.map((id) => [id, RUNS])), ...more } });
    };
    const texts = () => s.logged('prompt').map((one) => String(one.text));
    const interrupted = () => s.logged('interrupt').map((one) => one.session);
    const write = (text: string) => {
      const id = newMailId(Date.now());
      writeMail(s.run.run, s.member.name, { id, at: Date.now(), from: { member: 'lead' }, text }, s.env);
      return id;
    };
    const waiting = () => waitingMail(s.run.run, s.member.name, s.env);
    /** Long enough for many looks. */
    const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));
    return { ...s, at, program, up, running, texts, interrupted, write, waiting, aWhile, readRecord };
  }

  it('gets no first message and no message while the team is stopped, and both, in that order, when it continues', async () => {
    const t = held('stopped');
    t.start();
    await t.up();
    const id = t.write('review the branch');
    await t.aWhile();
    expect(t.texts()).toEqual([]);
    expect(t.waiting()).toEqual([id]);
    t.at('ok');
    await vi.waitFor(() => expect(t.texts()).toHaveLength(2), WAIT);
    expect(t.texts()[0]).toBe(PROMPT.kickoff);
    expect(t.texts()[1]).toContain('review the branch');
    expect(t.interrupted()).toEqual([]);
  });

  it('interrupts every session its server runs until none runs, then tells it once to go on', async () => {
    const t = held('ok');
    t.start();
    await t.ready();
    await t.running(['ses_r1', 'ses_h1'], { wakesAgain: true });
    t.at('stopped', 2_000);
    await vi.waitFor(() => expect(t.interrupted().filter((id) => id === 'ses_h1').length).toBeGreaterThan(1), WAIT);
    expect(t.interrupted()).toContain('ses_r1');
    await t.server({ state: { wakesAgain: false } });
    await vi.waitFor(() => expect(t.program().cut).toBe(2_000), WAIT);
    await vi.waitFor(() => expect(t.state()?.sessionsRunning).toBe(0), WAIT);
    await t.aWhile();
    const before = t.interrupted().length;
    await t.aWhile();
    expect(t.interrupted()).toHaveLength(before);
    expect(t.texts()).toHaveLength(1);
    t.at('ok', 3_000);
    await vi.waitFor(() => expect(t.texts()).toHaveLength(2), WAIT);
    expect(t.texts()[1]).toBe('The team may work again. If you wrote where you stopped, read it. Then continue.');
    await t.aWhile();
    expect(t.texts()).toHaveLength(2);
    // The record is written once the server has answered, after it logged the text.
    await vi.waitFor(() => expect(t.program()).not.toHaveProperty('cut'), WAIT);
  });

  it('asks a member with a session running to save, once for each time the level is reached', async () => {
    const t = held('ok');
    t.start();
    await t.ready();
    // Idle when the level is reached: it makes no request for the whole of it.
    t.at('checkpoint', 2_000);
    await t.aWhile();
    expect(t.texts()).toHaveLength(1);
    // A helper alone is a member that works.
    await t.running(['ses_h1']);
    await vi.waitFor(() => expect(t.texts()).toHaveLength(2), WAIT);
    await t.aWhile();
    expect(t.texts()).toEqual([PROMPT.kickoff, 'The team is close to its limit. Save your work now, write where you stopped, and end your turn. Do not start new work.']);
    // The record is written once the server has answered, after it logged the text.
    await vi.waitFor(() => expect(t.program().asked).toBe(2_000), WAIT);
    // Saved, and the team continues: it is told to go on.
    await t.server({ state: { active: {} } });
    t.at('ok', 3_000);
    await vi.waitFor(() => expect(t.texts()).toHaveLength(3), WAIT);
    await vi.waitFor(() => expect(t.program()).not.toHaveProperty('asked'), WAIT);
    // The level again, later.
    await t.running(['ses_r1']);
    t.at('checkpoint', 4_000);
    await vi.waitFor(() => expect(t.texts()).toHaveLength(4), WAIT);
    expect(t.interrupted()).toEqual([]);
  });

  it('tells one that saved to go on when a person continues at the checkpoint, which keeps the window, and does not ask it again', async () => {
    const t = held('ok');
    t.start();
    await t.ready();
    await t.running(['ses_r1']);
    t.at('checkpoint', 2_000);
    await vi.waitFor(() => expect(t.texts()).toHaveLength(2), WAIT);
    await t.server({ state: { active: {} } });
    // As the command does it: the team stays `checkpointed` and the window at its checkpoint.
    setQuota(t.readRecord()!, { continue: true }, { ...realPorts(t.env), ask: (() => undefined) as unknown as TeamPorts['ask'] });
    expect(cleanState(t.readRecord()!.quotaState)?.windows.usd?.level).toBe('checkpoint');
    await vi.waitFor(() => expect(t.texts()).toHaveLength(3), WAIT);
    expect(t.texts()[2]).toContain('The team may work again.');
    await t.running(['ses_r1']);
    await t.aWhile();
    expect(t.texts()).toHaveLength(3);
    await vi.waitFor(() => expect(t.program()).not.toHaveProperty('asked'), WAIT);
  });

  it('tells a cut one to go on when a changed limit takes the stop down to the checkpoint, and then asks it to save', async () => {
    const t = held('ok');
    t.start();
    await t.ready();
    await t.running(['ses_r1']);
    t.at('stopped', 2_000);
    await vi.waitFor(() => expect(t.program().cut).toBe(2_000), WAIT);
    // What the tick writes then: a new stretch, and the team let go at the same moment.
    t.at('checkpoint', 3_000, { wakeAt: 3_000 });
    await vi.waitFor(() => expect(t.texts()).toHaveLength(2), WAIT);
    expect(t.texts()[1]).toContain('The team may work again.');
    await t.aWhile();
    expect(t.texts()).toHaveLength(2);
    await t.running(['ses_r1']);
    await vi.waitFor(() => expect(t.texts()).toHaveLength(3), WAIT);
    expect(t.texts()[2]).toContain('The team is close to its limit.');
  });

  it('interrupts the sessions after one that fails, and keeps that a turn was cut', async () => {
    const t = held('ok');
    t.start();
    await t.ready();
    // The first is gone by the time it is interrupted: the server says that it has no such session.
    await t.server({ state: { sessions: { ses_r1: sessionNow(), ses_h1: sessionNow({ id: 'ses_h1' }) }, active: { ses_gone: RUNS, ses_r1: RUNS, ses_h1: RUNS } } });
    t.at('stopped', 2_000);
    await vi.waitFor(() => expect(t.interrupted()).toEqual(expect.arrayContaining(['ses_r1', 'ses_h1'])), WAIT);
    await vi.waitFor(() => expect(t.program().cut).toBe(2_000), WAIT);
    // The mark is kept inside the loop, and the line is said only once the loop has thrown.
    await vi.waitFor(() => expect(t.said.filter((line) => line.includes('could not be held'))).toHaveLength(1), WAIT);
  });

  it('does not ask again after its process started again, and tells it to go on', async () => {
    const t = held('checkpoint');
    t.member.program = { name: 'opencode', session: 'ses_r1', asked: SINCE };
    writeRun({ ...t.readRecord()!, members: [t.member] }, stateDir(t.env));
    t.start();
    await t.ready();
    await t.running(['ses_r1']);
    await t.aWhile();
    expect(t.texts()).toEqual([PROMPT.kickoff]);
    t.at('ok');
    await vi.waitFor(() => expect(t.texts()).toHaveLength(2), WAIT);
  });

  it('keeps in the record that it could not be told to go on', async () => {
    const t = held('ok');
    t.start();
    await t.ready();
    await t.running(['ses_r1']);
    t.at('stopped', 2_000);
    await vi.waitFor(() => expect(t.program().cut).toBe(2_000), WAIT);
    await t.server({ state: { promptReply: { status: 500 } } });
    t.at('ok', 3_000, { wakeAt: 2_500 });
    await vi.waitFor(() => expect(cleanState(t.readRecord()!.quotaState)?.notWoken?.['reviewer-01']).toMatchObject({ reason: 'failed', wakeAt: 2_500 }), WAIT);
    expect(t.said.filter((line) => line.startsWith('rein: reviewer-01 was not told to go on: '))).toHaveLength(1);
    expect(t.program()).not.toHaveProperty('cut');
  });

  it('holds nobody for a window of the Claude account', async () => {
    const t = held(undefined);
    writeRun(
      { ...t.readRecord()!, options: { lang: 'en', quota: { limits: { '5h': 80 }, usd: 20 } }, quotaState: { level: 'stopped', windows: { '5h': { level: 'stopped', limit: 80, margins: [10, 5, 2] } } } } as unknown as TeamRun,
      stateDir(t.env),
    );
    t.start();
    await t.ready();
    await t.running(['ses_r1']);
    t.write('go on');
    await vi.waitFor(() => expect(t.texts()).toHaveLength(2), WAIT);
    expect(t.interrupted()).toEqual([]);
  });

  it('keeps the last level while the record has a ceiling and no window that can be read', async () => {
    const t = held('stopped');
    t.start();
    await t.up();
    await t.aWhile();
    const record = t.readRecord()!;
    const windows = record.quotaState!.windows;
    for (const quotaState of [undefined, { level: 'stopped', windows: { ...windows, '5h': { level: 'high' } } }, { level: 'ok', windows: { usd: { ...windows.usd, ceiling: 'x' } } }]) {
      writeRun({ ...record, quotaState } as unknown as TeamRun, stateDir(t.env));
      t.write('now');
      await t.aWhile();
      expect(t.texts()).toEqual([]);
    }
    // Without the ceiling there is nothing to hold it for.
    writeRun({ ...record, options: { lang: 'en' } } as unknown as TeamRun, stateDir(t.env));
    await vi.waitFor(() => expect(t.texts().length).toBeGreaterThan(0), WAIT);
  });

  it('keeps the last level while the record cannot be read', async () => {
    const t = held('stopped');
    t.start();
    await t.up();
    await t.aWhile();
    writeFileSync(join(stateDir(t.env), `${t.run.run}.json`), '{');
    t.write('now');
    await t.aWhile();
    expect(t.texts()).toEqual([]);
  });
});

describe.skipIf(WINDOWS)('messages to an opencode member', () => {
  /** A started member with its record on disk, and a way to write to it. */
  async function started() {
    const s = setup();
    s.record();
    const member = s.start();
    await s.ready();
    const write = (text: string, from = 'lead') => {
      const id = newMailId(Date.now());
      writeMail(s.run.run, s.member.name, { id, at: Date.now(), from: { member: from }, text }, s.env);
      return id;
    };
    const waiting = () => waitingMail(s.run.run, s.member.name, s.env);
    const outcome = async (id: string) => {
      let result: ReturnType<typeof mailState> = 'waiting';
      await vi.waitFor(() => {
        // A result is read once, so it is kept.
        if (typeof result !== 'object') result = mailState(s.run.run, s.member.name, id, s.env);
        expect(result).toBeTypeOf('object');
      }, WAIT);
      return result;
    };
    const given = () => s.logged('prompt').slice(1) as { text: string; delivery: string }[];
    return { ...s, ...member, write, waiting, outcome, given };
  }

  it('gives a message framed, between two steps of its work, and tells the sender', async () => {
    const t = await started();
    expect(await t.outcome(t.write('review the branch'))).toEqual({ status: 'delivered' });
    expect(t.given()).toHaveLength(1);
    expect(t.given()[0]).toMatchObject({ session: 'ses_r1', delivery: 'steer' });
    expect(t.given()[0]!.text).toMatch(/^Message from `lead`, the lead of this team, carried by rein\. Answer with `rein team tell lead < <file>`, with your text in that file\.\n<team-message-[0-9a-f]+>\nreview the branch\n/);
  });

  it('takes a message of a member added after it started', async () => {
    const t = await started();
    t.record([t.member, { name: 'developer-01', persona: 'developer', session: 'shop-developer-01', host: { kind: 'tmux', id: 'x' }, addedAt: '' } as RunMember]);
    expect(await t.outcome(t.write('hello', 'developer-01'))).toEqual({ status: 'delivered' });
    expect(t.given()[0]!.text).toContain('`developer-01`, developer, a member of this team');
  });

  it('holds a message while the guards say so, saying why once, and takes it after', async () => {
    const s = setup();
    s.record();
    let why: string | undefined = 'your opencode settings changed';
    s.start({ guards: { ...s.guards, check: () => why } });
    await s.ready();
    const id = newMailId(Date.now());
    writeMail(s.run.run, s.member.name, { id, at: Date.now(), from: { member: 'lead' }, text: 'x' }, s.env);
    await vi.waitFor(() => expect(s.said).toHaveLength(1), WAIT);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(waitingMail(s.run.run, s.member.name, s.env)).toEqual([id]);
    expect(s.said).toEqual(['rein: messages for reviewer-01 are held: your opencode settings changed']);
    why = undefined;
    await vi.waitFor(() => expect(s.logged('prompt')).toHaveLength(2), WAIT);
  });

  it('holds messages while a turn runs after a person interrupted, until it is idle', async () => {
    const t = await started();
    await t.server({ state: { sessions: { ses_r1: sessionNow({ outcome: 'interrupted' }) }, active: { ses_r1: { type: 'running' } } } });
    await vi.waitFor(() => expect(t.state()?.state).toBe('busy'), WAIT);
    const id = t.write('later');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(t.waiting()).toEqual([id]);
    await t.server({ state: { active: {} } });
    expect(await t.outcome(id)).toEqual({ status: 'delivered' });
  });

  it('tells the sender when opencode refuses the message, without its words', async () => {
    const t = await started();
    await t.server({ state: { promptReply: { status: 400 } } });
    expect(await t.outcome(t.write('x'))).toEqual({ status: 'not-delivered', reason: 'opencode refused it (HTTP 400)' });
  });

  it.each([
    ['an empty body', { status: 200 }],
    ['a body that is cut', { status: 200, body: '{"data":' }],
    ['a gateway error', { status: 502 }],
  ])('leaves a message unknown, not refused, on %s', async (_name, promptReply) => {
    const t = await started();
    await t.server({ state: { promptReply } });
    const id = t.write('x');
    await vi.waitFor(() => expect(t.said.join()).toContain('may not have reached reviewer-01'), WAIT);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mailState(t.run.run, t.member.name, id, t.env)).toBe('taken');
    expect(t.given()).toHaveLength(1);
  });

  it('never sends twice a message whose sending got no answer', async () => {
    const t = await started();
    await t.server({ state: { dropPrompt: true } });
    const id = t.write('x');
    await vi.waitFor(() => expect(t.said.join()).toContain('may not have reached reviewer-01: POST /api/session/ses_r1/prompt'), WAIT);
    await t.server({ state: { dropPrompt: false } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(t.given()).toHaveLength(1);
    expect(mailState(t.run.run, t.member.name, id, t.env)).toBe('taken');
  });

  it("writes rein's notice to the lead as a code in the mail folder", async () => {
    const s = setup();
    delete s.ports.notify;
    s.start();
    await s.ready();
    await s.server({
      state: {
        sessions: { ses_r1: sessionNow({ outcome: 'failed', time: { created: 1, idle: 2 } }) },
        messages: { ses_r1: [{ id: 'msg_1', type: 'idle', outcome: 'failed', error: { type: 'provider.quota', message: 'account of jane' } }] },
      },
      events: [{ type: 'session.execution.failed', data: { sessionID: 'ses_r1' } }],
    });
    await vi.waitFor(() => expect(waitingMail(s.run.run, 'lead', s.env)).toHaveLength(1), WAIT);
    const [id] = waitingMail(s.run.run, 'lead', s.env);
    const file = readFileSync(join(stateDir(s.env), s.run.run, 'mail', 'lead', `${id}.json`), 'utf8');
    expect(JSON.parse(file)).toMatchObject({ notice: 'turn-failed', reason: 'no-credit', member: 'reviewer-01' });
    expect(file).not.toContain('jane');
  });
});

describe.skipIf(process.platform !== 'linux')('a member that is stuck, its session closed', () => {
  const up = (child: ChildProcess) => new Promise<string>((resolve) => child.stdout!.once('data', (chunk) => resolve(String(chunk))));
  const gone = (child: ChildProcess) => vi.waitFor(() => expect(child.exitCode ?? child.signalCode).not.toBeNull(), WAIT);
  const stays = (child: ChildProcess) => expect(child.exitCode ?? child.signalCode).toBeNull();

  /** A server, and a process that keeps it and neither ends nor ends it, as the state file names them. */
  async function stuck({ args = ['team', 'member', 'shop-01', 'reviewer-01'], served = true } = {}) {
    const s = setup();
    const server = spawn(s.fake.bin, ['serve', '--hostname', '127.0.0.1', '--port', '0'], { env: { ...s.fake.env, OPENCODE_PASSWORD: 'x' }, stdio: ['ignore', 'pipe', 'ignore'] });
    // Named as rein's script, which is what tells the process that keeps a member.
    const script = join(s.fake.dir, 'cli.js');
    writeFileSync(script, "process.on('SIGTERM', () => {}); process.on('SIGHUP', () => {}); setInterval(() => {}, 1000); console.log('up')");
    const keeper = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
    children.push(server, keeper);
    const [listening] = await Promise.all([up(server), up(keeper)]);
    const processes = systemProcesses();
    const named = (child: ChildProcess) => ({ pid: child.pid!, start: processes.startOf(child.pid!)! });
    const file = { version: 1, run: 'shop-01', member: 'reviewer-01', at: 1, state: 'busy', supervisor: named(keeper), ...(served ? { server: { ...named(server), port: Number(/:(\d+)/.exec(listening)![1]) } } : {}) };
    mkdirSync(dirname(s.path), { recursive: true });
    writeFileSync(s.path, JSON.stringify(file));
    // The waits are short ones: what is waited for does not come, or comes at once.
    const program = opencodeProgram({ ...s.ports, processes: { ...processes, wait: () => new Promise((resolve) => setTimeout(resolve, 10)) } });
    return { ...s, server, keeper, look: (closed: boolean) => program.endLeftover(s.run, s.member, s.env, { closed }) };
  }

  it('has its server ended and then the process that keeps it', async () => {
    const s = await stuck();
    expect(await s.look(true)).toEqual({ ended: true });
    await gone(s.server);
    await gone(s.keeper);
    expect(existsSync(s.path)).toBe(false);
  });

  it('is left alone while its session is not closed', async () => {
    const s = await stuck();
    expect(await s.look(false)).toEqual({ ended: false, kept: `process ${s.keeper.pid} already keeps it`, running: true });
    stays(s.server);
    stays(s.keeper);
  });

  it('is left alone with no server: it may be bringing the commits over', async () => {
    const s = await stuck({ served: false });
    expect(await s.look(true)).toEqual({ ended: false, kept: `process ${s.keeper.pid} already keeps it`, running: true });
    stays(s.keeper);
    expect(existsSync(s.path)).toBe(true);
  });

  it('has its server ended, and keeps a process that the file names and that keeps another member', async () => {
    const s = await stuck({ args: ['team', 'member', 'shop-01', 'developer-01'] });
    expect(await s.look(true)).toEqual({ ended: true, running: true, kept: `process ${s.keeper.pid} was not ended: it does not keep this member` });
    await gone(s.server);
    stays(s.keeper);
    expect(existsSync(s.path)).toBe(true);
  });
});
