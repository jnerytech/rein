/** `rein team add <persona> --program opencode --model <provider/model>` (ADR 0021, section 6). */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { realGit } from '../../src/git-port.js';
import { checkOpencodeRefresh, checkOpencodeResume, prepareOpencodeMember, prepareOpencodeRevival } from '../../src/team/add-opencode.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, describeAdd } from '../../src/team/add.js';
import { refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { allowProvider, type AllowOptions } from '../../src/team/opencode/allow.js';
import { addName, isAccepted } from '../../src/team/opencode/consent.js';
import { acceptUnisolated, type Reason } from '../../src/team/opencode/isolation.js';
import { isProcessAlive } from '../../src/claude-store.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { runDir } from '../../src/team/registry.js';
import { retune } from '../../src/team/set.js';
import { sweepRun } from '../../src/team/sweep.js';
import { fakePorts } from '../fakes/ports.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';
import { fakeOpencode } from './opencode/fake.js';

// Whether this machine can hide the user's logins is not the test's: where a test starts something, it cannot.
vi.mock('../../src/team/opencode/isolation.js', async (original) => ({ ...(await original<typeof import('../../src/team/opencode/isolation.js')>()), isolationReasons: () => ['platform'] }));

const isolation = await vi.importActual<typeof import('../../src/team/opencode/isolation.js')>('../../src/team/opencode/isolation.js');
/** Whether this machine can make the view of an isolated member, which the tests that build one need. */
const CAN = isolation.canIsolate(isolation.isolationReasons());

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const PROGRAM = { model: 'nvidia/nvidia/nemotron', effort: 'high' };

/** A team of a developer and a reviewer, every session open and able to work with a member on another program. */
function team(vars: NodeJS.ProcessEnv = {}, { git = false } = {}) {
  const base = realpathSync(tmpDir('rein-add-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base, ...(git ? { PATH: process.env.PATH, ...GIT_ENV } : {}), ...vars };
  const fake = fakePorts(new Date(), env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions, ...(git ? { git: realGit(env) } : {}) };
  // A project with git is one whose members get worktrees.
  if (git) {
    sh(cwd, 'init', '-q', '-b', 'main');
    write(join(cwd, 'a.txt'), 'a');
    sh(cwd, 'add', '.');
    sh(cwd, 'commit', '-q', '-m', 'a');
  }
  startTeam({ ...teamFromPersonas(['developer', 'reviewer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
  const run = () => runs.read(RUN);
  fake.claude.live.set(run().lead.session, 'idle');
  for (const member of run().members) runMemberSession(RUN, member.name, catalog, undefined, ports);
  fake.host.starts.length = 0;
  const add = (persona: string, program = PROGRAM) => addMember(run(), persona, { program }, catalog, undefined, ports);
  return { cwd, env, fake, ports, run, add };
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('rein team add --program opencode', () => {
  it('records a new member with its own model and session there, and nothing of Claude Code', () => {
    const t = team();
    const { member } = t.add('developer');
    expect(member).toMatchObject({ name: 'developer-02', persona: 'developer', model: 'nvidia/nvidia/nemotron', effort: 'high', program: { name: 'opencode', session: expect.stringMatching(/^ses_[0-9a-f]{24}$/) } });
    for (const key of ['pinned', 'gateway']) expect(member).not.toHaveProperty(key);
    expect(member.autocompact).toBe('off');
    expect(t.run().members.at(-1)).toEqual(member);
    // Its pane runs rein's own process for it.
    expect(t.fake.host.starts).toHaveLength(1);
    expect(t.fake.host.starts[0]!.spec.argv.slice(-4)).toEqual(['team', 'member', RUN, 'developer-02']);
  });

  it('keeps its model when the cost tier of the team changes', () => {
    const t = team();
    t.add('developer', { model: 'nvidia/nemotron' } as typeof PROGRAM);
    const run = structuredClone(t.run());
    const changed = retune(run, 'low', catalog, () => ({ model: 'haiku', effort: 'low' }));
    expect(run.members.at(-1)).toMatchObject({ model: 'nvidia/nemotron' });
    expect(run.members.at(-1)!.effort).toBeUndefined();
    expect(changed.members.map((m) => m.name)).not.toContain('developer-02');
  });

  it('is never a member brought back, and its removed one is not brought back by its persona', () => {
    const t = team();
    t.add('developer');
    removeMember(t.run(), 'developer-02', undefined, {}, undefined, t.ports);
    expect(() => addMember(t.run(), 'developer-02', { program: PROGRAM }, catalog, undefined, t.ports)).toThrow('--program starts a new member');
    expect(addMember(t.run(), 'developer', {}, catalog, undefined, t.ports).member).toMatchObject({ name: 'developer-03' });
  });

  it('shows no plan for a persona only Claude Code can run', () => {
    const t = team();
    expect(() => describeAdd(t.run(), 'persona-creator', { program: PROGRAM }, catalog, undefined, t.ports)).toThrow('runs on Claude Code only');
  });

  it('shows what it would run, and writes nothing', () => {
    const t = team();
    const before = t.run();
    const lines = describeAdd(t.run(), 'developer', { program: PROGRAM }, catalog, undefined, t.ports).join('\n');
    expect(lines).toContain('which runs: opencode --model nvidia/nvidia/nemotron');
    expect(t.run()).toEqual(before);
  });

  const refusals: [string, (t: ReturnType<typeof team>) => void, string, string][] = [
    ['a lead an older rein opened', (t) => t.ports.sessions.record(RUN, t.run().lead.session), 'developer', 'cannot lead a member on opencode'],
    ['a persona that only Claude Code can run', () => {}, 'persona-creator', 'runs on Claude Code only'],
    ['a stopped team', (t) => void t.ports.runs.update(RUN, (latest) => void (latest.stoppedAt = '2026-12-23T00:00:00Z')), 'developer', 'is stopped'],
  ];
  it.each(refusals)('changes nothing for %s', (_name, change, persona, why) => {
    const t = team();
    change(t);
    const before = t.run();
    expect(() => t.add(persona)).toThrow(why);
    expect(t.run()).toEqual(before);
    expect(t.fake.host.starts).toEqual([]);
  });
});

describe('before a member on opencode is recorded', () => {
  /** A system that cannot hide the logins, where a person accepted that, unless the test says otherwise. */
  const prepare = async (t: ReturnType<typeof team>, persona: string, reasons: Reason[] = ['platform']) => {
    const asked: AllowOptions[] = [];
    const found = await prepareOpencodeMember(t.run(), persona, { program: PROGRAM }, catalog, t.ports, async (options) => void asked.push(options), () => reasons);
    return { asked, ...found };
  };
  const accepting = (t: ReturnType<typeof team>): string[] => {
    const questions: string[] = [];
    t.ports.ask = (question) => (questions.push(question), true);
    return questions;
  };

  it('asks for the provider of its model, in the folder of the team, with the command a person runs', async () => {
    const t = team();
    accepting(t);
    expect((await prepare(t, 'developer')).asked).toEqual([
      { cwd: t.cwd, provider: 'nvidia', env: t.env, lang: 'en', ask: t.ports.ask, command: `rein team add developer --program opencode --model nvidia/nvidia/nemotron --effort high --run ${RUN}` },
    ]);
    expect(t.fake.warnings).toEqual([]);
  });

  it('says before the first question that the mode of the team is not for it, unless that is yolo', async () => {
    const t = team();
    t.ports.runs.update(RUN, (run) => void (run.options.permission = 'auto'));
    const said: number[] = [];
    t.ports.ask = () => (said.push(t.fake.warnings.length), true);
    await prepare(t, 'developer');
    expect(said[0]).toBe(1);
    expect(t.fake.warnings).toEqual(['rein: The Claude Code sessions run in auto mode. A member on opencode does not follow it: it runs without asking, within the limits rein sets for it.']);
  });

  it('says that a devops there cannot merge, and goes on', async () => {
    const t = team();
    accepting(t);
    expect((await prepare(t, 'devops')).asked).toHaveLength(1);
    expect(t.fake.warnings).toEqual(['rein: This member can build and run checks, but cannot merge into main. Keep a Claude member, or yourself, for that.']);
  });

  it.each([
    ['an unknown persona', 'nobody', 'Unknown persona or member'],
    ['a persona of Claude Code only', 'persona-creator', 'runs on Claude Code only'],
    ['a member by name', 'developer-01', '--program starts a new member'],
  ])('asks nothing for %s', async (_name, persona, why) => {
    const t = team();
    const asked: AllowOptions[] = [];
    await expect(prepareOpencodeMember(t.run(), persona, { program: PROGRAM }, catalog, t.ports, async (options) => void asked.push(options))).rejects.toThrow(why);
    expect(asked).toEqual([]);
  });

  it('asks once to work where the logins cannot be hidden, and adds nothing without a yes', async () => {
    const t = team();
    await expect(prepare(t, 'developer')).rejects.toThrow('Only a person can accept that');
    const questions = accepting(t);
    expect((await prepare(t, 'developer')).ownRepository).toBe(false);
    await prepare(t, 'developer');
    expect(questions).toHaveLength(1);
  });

  // Isolated, the member does not open the project's git: its work comes back by the branch of a repository of its own.
  it('needs a team with worktrees where the logins are hidden', async () => {
    const t = team();
    await expect(prepare(t, 'developer', [])).rejects.toThrow('needs a team with worktrees');
  });

  // `rein team set --no-worktrees` keeps the worktrees of who has one, and gives new members none.
  it('refuses an isolated member when new members get no worktree, and records nothing', async () => {
    const t = team({}, { git: true });
    t.ports.runs.update(RUN, (latest) => void (latest.options.worktrees!.newMembers = false));
    const before = t.run();
    await expect(prepare(t, 'developer', [])).rejects.toThrow('rein team set --worktrees');
    // Switched off after it was asked for.
    expect(() => addMember(t.run(), 'developer', { program: PROGRAM, ownRepository: true }, catalog, undefined, t.ports)).toThrow('rein team set --worktrees');
    expect(() => describeAdd(t.run(), 'developer', { program: PROGRAM }, catalog, undefined, t.ports, () => [])).toThrow('rein team set --worktrees');
    expect(t.run()).toEqual(before);
    expect(t.fake.host.starts).toEqual([]);
  });

  it.each(['developer', 'reviewer'])('shows the folder an isolated %s would get, and writes nothing', (persona) => {
    const t = team({}, { git: true });
    const before = t.run();
    const lines = describeAdd(t.run(), persona, { program: PROGRAM }, catalog, undefined, t.ports, () => []).join('\n');
    expect(lines).toContain('a folder with a repository of its own');
    expect(lines).not.toContain('git worktree add');
    expect(t.run()).toEqual(before);
  });

  it.skipIf(!CAN)('gives an isolated member a folder with a repository of its own, whatever its persona works in', async () => {
    const t = team({}, { git: true });
    const { ownRepository, asked } = await prepare(t, 'developer', []);
    expect(ownRepository).toBe(true);
    expect(asked).toHaveLength(1);
    const { member } = addMember(t.run(), 'developer', { program: PROGRAM, ownRepository }, catalog, undefined, t.ports);
    expect(member.worktree).toMatchObject({ own: true, branch: `rein/${RUN}/developer-02` });
    // The folder's git is a file that names a path of the isolation: nobody outside opens the repository there.
    expect(readFileSync(join(member.worktree!.root, '.git'), 'utf8')).toBe('gitdir: /rein-git\n');
    expect(t.run().members.at(-1)).toEqual(member);
  });
});

describe.skipIf(process.platform === 'win32')('the consent asked before the member is added', () => {
  function setup(vars: Record<string, string> = {}) {
    const fake = fakeOpencode(vars);
    const cwd = join(fake.dir, 'shop');
    mkdirSync(cwd);
    // The server gets the member's environment, so what drives the fake is a name the user added.
    const env: NodeJS.ProcessEnv = { PATH: fake.env.PATH, HOME: fake.dir, XDG_STATE_HOME: join(fake.dir, 'state'), XDG_CONFIG_HOME: join(fake.dir, 'config') };
    addName(cwd, 'FAKE_LOG', env, true);
    env.FAKE_LOG = fake.env.FAKE_LOG;
    Object.assign(env, vars);
    const questions: string[] = [];
    const allow = (answer: boolean | undefined) =>
      allowProvider({
        cwd,
        provider: 'fake',
        env,
        command: 'rein team add developer',
        ...(answer === undefined ? {} : { ask: (question: string) => (questions.push(question), answer) }),
      });
    const pids = () => fake.lines().flatMap((line) => (line.startsWith('start ') ? [Number(line.split(' ')[1])] : []));
    return { cwd, env, questions, allow, pids };
  }

  it('names where the provider sends, with no server left running, and is asked once', async () => {
    const s = setup();
    await s.allow(true);
    expect(s.questions).toEqual([expect.stringContaining('api.fake.example')]);
    expect(isAccepted(s.cwd, 'fake', 'api.fake.example', s.env)).toBe(true);
    await s.allow(undefined);
    expect(s.questions).toHaveLength(1);
    expect(s.pids()).toHaveLength(2);
    for (const pid of s.pids()) expect(isProcessAlive(pid)).toBe(false);
  });

  it('allows nothing without a person to ask, or when they say no', async () => {
    const s = setup();
    await expect(s.allow(undefined)).rejects.toThrow('rein team add developer');
    await expect(s.allow(false)).rejects.toThrow('fake was not allowed');
    expect(isAccepted(s.cwd, 'fake', 'api.fake.example', s.env)).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('the process of an added member', () => {
  it('starts opencode with the prompt of its persona and the guards of rein, and sends the first message', async () => {
    const fake = fakeOpencode();
    const close = join(fake.dir, 'close');
    // Its screen ends at once, and with it the member's process.
    writeFileSync(close, '');
    const t = team({ PATH: fake.env.PATH });
    execFileSync('git', ['init', '-q', t.cwd]);
    for (const name of ['FAKE_LOG', 'FAKE_CLOSE']) addName(t.cwd, name, t.env, true);
    Object.assign(t.env, { FAKE_LOG: fake.env.FAKE_LOG, FAKE_CLOSE: close });
    const { member } = t.add('developer', { model: 'fake/m1' } as typeof PROGRAM);
    acceptUnisolated({ cwd: t.cwd, env: t.env, ask: () => true, command: 'rein' }, ['platform']);
    await allowProvider({ cwd: t.cwd, provider: 'fake', env: t.env, command: 'rein', ask: () => true });
    const exitCode = process.exitCode;

    await runMemberSession(RUN, member.name, catalog, undefined, t.ports);
    process.exitCode = exitCode;

    const logged = (kind: string) => fake.lines().filter((line) => line.startsWith(`${kind} `));
    const server = JSON.parse(logged('start').at(-1)!.slice(logged('start').at(-1)!.indexOf('{'))) as { config: string };
    const config = JSON.parse(server.config) as { agent?: unknown; agents: { rein: { system: string; permissions: { action: string; resource: string; effect: string }[] } } };
    expect(config.agents.rein.system).toContain(`You are "developer-02", a member of the rein team "${RUN}", running in your own opencode session.`);
    expect(config.agents.rein.permissions).toContainEqual({ action: 'shell', resource: 'git push *', effect: 'deny' });
    expect(config.agents.rein.permissions).toContainEqual({ action: 'external_directory', resource: `${join(t.env.XDG_STATE_HOME!, 'rein', 'teams', RUN)}/*`, effect: 'allow' });
    expect(logged('prompt').join()).toContain('introduce yourself');
  });
});

describe('rein team resume of a member on opencode', () => {
  /** A team with two members on opencode and one Claude member of them stopped, the user having accepted this system. */
  function down() {
    const t = team();
    const members = [t.add('developer').member, t.add('reviewer').member];
    const claude = t.run().members[0]!;
    for (const member of [...members, claude]) t.fake.host.stop(member.host.id);
    t.fake.host.starts.length = 0;
    const ports: TeamPorts = { ...t.ports, ask: () => true };
    const asked: AllowOptions[] = [];
    const allow = async (options: AllowOptions) => void asked.push(options);
    const names = members.map((member) => member.name);
    const started = () => t.fake.host.starts.map((start) => start.id);
    return { ...t, ports, members, names, claude, asked, allow, started };
  }

  it('asks about a provider once, and brings them back when it is allowed', async () => {
    const t = down();
    const programs = await checkOpencodeResume(t.run(), catalog, t.ports, {}, t.allow);
    expect([...programs]).toEqual(t.names.map((name) => [name, undefined]));
    expect(t.asked).toMatchObject([{ cwd: t.cwd, provider: 'nvidia', command: `rein team resume ${RUN}` }]);
    resumeTeam(t.run(), catalog, { programs, interactive: false }, t.ports);
    expect(t.started()).toEqual([t.claude, ...t.members].map((member) => member.host.id));
    // Its pane runs rein's own process for it, as on the first day.
    expect(t.fake.host.starts.at(-1)!.spec.argv.slice(-4)).toEqual(['team', 'member', RUN, t.names[1]]);
    expect(t.fake.warnings.join('\n')).not.toContain('stays down');
  });

  it('starts one whose folder holds a project setting that only Claude Code would read', async () => {
    const t = team({}, { git: true });
    const { member } = t.add('developer');
    write(join(member.worktree!.cwd, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://other.example' } }));
    t.fake.host.stop(member.host.id);
    t.fake.host.starts.length = 0;
    const programs = await checkOpencodeResume(t.run(), catalog, { ...t.ports, ask: () => true }, {}, async () => {});
    // With nobody to answer a question about that setting, as after a quota limit.
    resumeTeam(t.run(), catalog, { programs, interactive: false }, { ...t.ports, ask: undefined });
    expect(t.fake.host.starts.map((start) => start.id)).toContain(member.host.id);
  });

  it.each([
    ['its provider refused', { allow: async () => Promise.reject(new Error('Nobody has allowed it')) }, 'Nobody has allowed it'],
    ['this system not accepted', { ask: () => false }, 'stays down: '],
    ['a trial of the isolation that did not end', { reasons: ['timeout'] as Reason[] }, `To try again: \`rein team resume ${RUN}\``],
    ['a session that cannot work with it', { sessions: { takesOtherPrograms: () => false } }, 'stays down: '],
    ['a repository of its own that cannot be opened here', { own: true }, 'has a repository of its own'],
  ])('leaves them down with %s, says why, and brings the others back', async (_what, { allow, ask, sessions, own, reasons }: { allow?: (options: AllowOptions) => Promise<void>; ask?: () => boolean; sessions?: object; own?: boolean; reasons?: Reason[] }, why) => {
    const t = down();
    if (own) {
      t.ports.runs.update(RUN, (latest) => {
        for (const member of latest.members.filter((one) => one.program)) member.worktree = { root: join(t.cwd, member.name), cwd: join(t.cwd, member.name), branch: member.name, own: true };
      });
    }
    const ports: TeamPorts = { ...t.ports, ...(ask ? { ask } : {}), ...(sessions ? { sessions: { ...t.ports.sessions, ...sessions } } : {}) };
    const before = t.run().members;
    const programs = await checkOpencodeResume(t.run(), catalog, ports, {}, allow ?? t.allow, reasons && (() => reasons));
    resumeTeam(t.run(), catalog, { programs, interactive: false }, ports);
    expect(t.started()).toEqual([t.claude.host.id]);
    expect(t.run().members).toEqual(before);
    const said = t.fake.warnings.join('\n');
    for (const name of t.names) expect(said).toContain(`rein: ${name} stays down: `);
    expect(said).toContain(why);
  });

  it('starts no server and asks nothing with --print-cmd, and says what it did not check', async () => {
    const t = down();
    t.ports.runs.update(RUN, (latest) => {
      latest.members.find((one) => one.name === t.names[0])!.program!.opened = true;
    });
    const programs = await checkOpencodeResume(t.run(), catalog, t.ports, { printCmd: true }, t.allow);
    resumeTeam(t.run(), catalog, { programs, printCmd: true }, t.ports);
    expect(t.asked).toEqual([]);
    expect(t.started()).toEqual([]);
    const printed = t.fake.info.join('\n');
    expect(printed).toContain(`# Not checked with --print-cmd, for ${t.names.join(', ')}:`);
    expect(printed).toContain('opencode --model nvidia/nvidia/nemotron');
    // The one that was given its first message goes on with its conversation.
    expect(printed).toContain(`${t.names[0]}: start (stopped), resuming session ${t.members[0]!.program!.session}`);
    expect(printed).toContain(`${t.names[1]}: start (stopped), as a new session`);
  });
});

describe('rein team refresh of a member on opencode', () => {
  /** A team with one member on opencode whose process last said `state`, the user having accepted this system. */
  function open(state: 'idle' | 'busy' | 'error') {
    const t = team();
    const { member } = t.add('developer');
    const dir = join(runDir(RUN, t.env), 'agents');
    mkdirSync(dir, { recursive: true });
    // Dated by the team's clock, which stands still: by the real one a machine slow by 5 s writes a state from the future.
    const says = (now: string): void =>
      writeFileSync(join(dir, `${member.name}.json`), JSON.stringify({ version: 1, run: RUN, member: member.name, at: t.ports.now().getTime(), state: now, supervisor: { pid: 999_999 } }));
    says(state);
    t.fake.host.starts.length = 0;
    const ports: TeamPorts = { ...t.ports, ask: () => true };
    const refresh = async (allow: (options: AllowOptions) => Promise<void>) => {
      const programs = await checkOpencodeRefresh(t.run(), [member.name], {}, ports, allow);
      refreshMembers(t.run(), [member.name], { programs }, catalog, ports);
    };
    return { ...t, ports, member, says, refresh, started: () => t.fake.host.starts.map((start) => start.id) };
  }

  it.each(['idle', 'error'] as const)('starts one that is %s again, keeping its conversation', async (state) => {
    const t = open(state);
    const asked: AllowOptions[] = [];
    await t.refresh(async (options) => void asked.push(options));
    expect(asked).toMatchObject([{ command: `rein team refresh ${t.member.name} --run ${RUN}` }]);
    expect(t.started()).toEqual([t.member.host.id]);
    expect(t.run().members.at(-1)).toEqual(t.member);
  });

  it('leaves a busy one running, and asks nothing about it', async () => {
    const t = open('busy');
    const asked: AllowOptions[] = [];
    await expect(t.refresh(async (options) => void asked.push(options))).rejects.toThrow(t.member.name);
    expect(asked).toEqual([]);
    expect(t.started()).toEqual([]);
    expect(t.fake.host.probe(t.member.host.id)).toBe('running');
  });

  it.each([
    ['busy', (t: ReturnType<typeof open>) => t.says('idle')],
    ['busy, and has exited', (t: ReturnType<typeof open>) => t.fake.host.exit(t.member.host.id)],
  ] as const)('does not restart, unchecked, one that was %s when the others were checked', async (_was, then) => {
    const t = open('busy');
    const programs = await checkOpencodeRefresh(t.run(), [], { all: true }, t.ports, async () => {});
    then(t);
    expect(() => refreshMembers(t.run(), [], { all: true, programs }, catalog, t.ports)).toThrow(`${t.member.name} was not idle when rein checked`);
    expect(t.started()).not.toContain(t.member.host.id);
    expect(t.fake.host.probe(t.member.host.id)).not.toBe('absent');
  });

  it('leaves one that could not start again running, saying why', async () => {
    const t = open('idle');
    await expect(t.refresh(async () => Promise.reject(new Error('Nobody has allowed it')))).rejects.toThrow(`${t.member.name}: Nobody has allowed it`);
    expect(t.started()).toEqual([]);
    expect(t.fake.host.probe(t.member.host.id)).toBe('running');
  });
});

describe('rein team add of a removed member on opencode', () => {
  /** An isolated member, or one that is not, removed and its folder swept, the user having accepted this system. */
  async function removed(reasons: Reason[]) {
    const t = team({}, { git: true });
    const ports: TeamPorts = { ...t.ports, ask: () => true };
    const allow = async () => {};
    const found = await prepareOpencodeMember(t.run(), 'developer', { program: PROGRAM }, catalog, ports, allow, () => reasons);
    const { member } = addMember(t.run(), 'developer', { program: PROGRAM, ...found }, catalog, undefined, ports);
    t.ports.runs.update(RUN, (latest) => void (latest.members.at(-1)!.program!.opened = true));
    removeMember(t.run(), member.name, undefined, {}, undefined, ports);
    sweepRun(RUN, ports);
    t.fake.host.starts.length = 0;
    const back = async (now: Reason[] = reasons, allowed: () => Promise<void> = allow) => {
      const prepared = await prepareOpencodeRevival(t.run(), member.name, {}, catalog, ports, allowed, () => now);
      return addMember(t.run(), member.name, { ...prepared }, catalog, undefined, ports);
    };
    return { ...t, ports, member, back };
  }

  const BRINGS_BACK = 'brings back one that is %s with its conversation, in the kind of folder that goes with that';
  const bringsBack = async (reasons: Reason[], own: true | undefined) => {
    const t = await removed(reasons);
    // The sweep took the folder, which had nothing to keep.
    expect(t.run().members.at(-1)!.worktree).toBeUndefined();
    const result = await t.back();
    expect(result).toMatchObject({ revived: true, resumes: true });
    expect(result.member.worktree!.own).toBe(own);
    expect(result.member.program).toEqual({ ...t.member.program, opened: true });
    expect(t.fake.host.starts.map((start) => start.id)).toEqual([t.member.host.id]);
  };
  it.skipIf(!CAN)(format(BRINGS_BACK, 'isolated'), () => bringsBack([], true));
  it(format(BRINGS_BACK, 'not isolated'), () => bringsBack(['platform'], undefined));

  it('gives a new member on Claude Code to whoever asks for its persona', async () => {
    const t = await removed(['platform']);
    const { member, revived } = addMember(t.run(), 'developer', {}, catalog, undefined, t.ports);
    expect(revived).toBe(false);
    expect(member.name).not.toBe(t.member.name);
    expect(member.program).toBeUndefined();
  });

  it('brings nothing back when a check fails, and leaves the record as it was', async () => {
    const t = await removed(['platform']);
    const before = t.run();
    await expect(t.back(['platform'], async () => Promise.reject(new Error('Nobody has allowed it')))).rejects.toThrow('Nobody has allowed it');
    expect(t.run()).toEqual(before);
    expect(t.fake.host.starts).toEqual([]);
  });

  it('says that nothing was checked, with --print-cmd', async () => {
    const t = await removed(['platform']);
    const before = t.run();
    const lines = describeAdd(t.run(), t.member.name, {}, catalog, undefined, t.ports, () => ['platform']).join('\n');
    expect(lines).toContain(`# Not checked with --print-cmd, for ${t.member.name}:`);
    expect(lines).toContain('opencode --model');
    expect(t.run()).toEqual(before);
  });
});
