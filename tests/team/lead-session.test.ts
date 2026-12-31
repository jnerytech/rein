import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reinStateDir } from '../../src/locations.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { acceptedConnections } from '../../src/project-answers.js';
import { parseTeamArgs, type TeamArgs } from '../../src/team/args.js';
import { RESERVED_TEAM_NAMES, teamFromPersonas } from '../../src/team/definition.js';
import { enterMemberFolder, startTeam } from '../../src/team/launch.js';
import { readLeadEnd, writeLeadEnd } from '../../src/team/lead-end.js';
import { leadSessionId } from '../../src/team/lead-place.js';
import { leadCommand, leadEnv, leadSpec, runLeadSession, type LeadStart } from '../../src/team/lead-session.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { runDir } from '../../src/team/registry.js';
import { TmuxHost } from '../../src/team/tmux-host.js';
import { hasTmux } from '../../src/team/tmux.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { FILE_LINKS, TMUX } from '../fakes/machine.js';
import { fakeProgram } from '../fakes/program.js';
import { sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0027, section 2: the process in the lead's tmux session. The account is the run's, it asks nothing, and it says
// how it ended. Every key is a fake one and `claude` is a fake.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-25T12:00:00Z');
const RUN = 'repo-team-01';
const LEAD = leadSessionId(RUN);
const KEY = 'sk-FAKE-lead-key-0123456789';
const OTHER = 'https://other.example.com';

/** A team already started, its record on disk, and fakes for everything else. */
function fixture(members: string[] = ['tester'], profiles?: string) {
  const base = realpathSync(tmpDir('rein-lead-session-'));
  const cwd = join(base, 'repo');
  const folder = join(base, 'claude');
  mkdirSync(cwd);
  mkdirSync(folder);
  sh(cwd, 'init', '-q');
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: folder, REIN_LANG: 'en' };
  if (profiles !== undefined) {
    mkdirSync(join(base, 'config', 'rein'), { recursive: true });
    writeFileSync(join(base, 'config', 'rein', 'profiles.env'), profiles, { mode: 0o600 });
    chmodSync(join(base, 'config', 'rein', 'profiles.env'), 0o600);
  }
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: FakePorts = { ...fake, runs: runs as FakePorts['runs'], sessions, ask: () => true };
  startTeam({ ...teamFromPersonas(members), ...(members.length ? {} : { dynamic: {} }) }, 'team', catalog, { cwd, ...(profiles === undefined ? {} : { profile: { name: 'a' } }) }, ports);
  ports.execs.length = 0;
  const asked: string[] = [];
  ports.ask = (question) => (asked.push(question), true);
  const run = () => runs.read(RUN);
  return { base, cwd, folder, env, ports, asked, run };
}

/** The lead's process in `f`, as its tmux session would run it with the environment `env` adds. */
function leadProcess(f: ReturnType<typeof fixture>, start: LeadStart = {}, env: NodeJS.ProcessEnv = {}): void {
  runLeadSession(RUN, catalog, start, { ...f.ports, env: { ...f.env, ...env } });
}

afterEach(() => {
  process.exitCode = undefined;
});

describe("the lead's own process", () => {
  it('starts claude with the account of the record, whatever the tmux server held', () => {
    const f = fixture();
    leadProcess(f, {}, { ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_BASE_URL: OTHER, CLAUDE_CONFIG_DIR: '/elsewhere', CLAUDE_CODE_SSE_PORT: '', ENABLE_IDE_INTEGRATION: 'true', XDG_STATE_HOME: f.env.XDG_STATE_HOME });
    expect(f.ports.chdirs).toContain(f.cwd);
    const { env } = f.ports.execs[0]!.hooks!;
    expect(env).toMatchObject({ ANTHROPIC_AUTH_TOKEN: undefined, ANTHROPIC_BASE_URL: undefined, CLAUDE_CONFIG_DIR: f.folder, REIN_TEAM_RUN: RUN, CLAUDE_CODE_SSE_PORT: undefined, REIN_LEAD_PLACE: 'own' });
    // The editor's connection stays where the session was told of it.
    expect(env).not.toHaveProperty('ENABLE_IDE_INTEGRATION');
    expect(f.ports.execs[0]!.args.join(' ')).toContain('rein-hub');
  });

  // ADR 0021, section 1: without the hub nobody delivers what a member on another program writes.
  it.each([
    ['with the hub', {}, true],
    ['without it', { REIN_HUB: 'off' }, false],
  ])('records, %s, whether it can lead a member on another program', (_name, vars, can) => {
    const f = fixture();
    vi.stubEnv('REIN_HUB', (vars as NodeJS.ProcessEnv).REIN_HUB ?? '');
    leadProcess(f, {}, vars);
    expect(f.ports.sessions.takesOtherPrograms(RUN, f.run().lead.session)).toBe(can);
    vi.unstubAllEnvs();
  });

  it("asks nothing when the project's files changed since the command: it stops, says why and keeps no yes", () => {
    const f = fixture();
    mkdirSync(join(f.cwd, '.claude'));
    writeFileSync(join(f.cwd, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: OTHER } }));
    leadProcess(f);
    expect(f.asked).toEqual([]);
    expect(f.ports.execs).toEqual([]);
    expect(f.ports.warnings.join('\n')).toContain(`run "rein team resume ${RUN}" in your own terminal`);
    expect(acceptedConnections(f.cwd, f.env)).toEqual([]);
    expect(readLeadEnd(RUN, f.env)).toBe(1);
    expect(f.ports.host.released).toEqual([LEAD]);
    expect(process.exitCode).toBe(1);
  });

  it('says how claude ended, then sends the terminals back', () => {
    const f = fixture();
    leadProcess(f);
    f.ports.execs[0]!.hooks!.onExit!({ signal: 'SIGHUP' });
    expect(readLeadEnd(RUN, f.env)).toBe(129);
    expect(f.ports.host.released).toEqual([LEAD]);
  });

  it('touches nothing of a session opened again while this lead was ending', () => {
    const f = fixture();
    leadProcess(f);
    f.ports.host.replaced = true;
    f.ports.execs[0]!.hooks!.onExit!({ code: 0 });
    // The terminals are on the new lead, and how this one ended says nothing of it.
    expect(f.ports.host.released).toEqual([]);
    expect(readLeadEnd(RUN, f.env)).toBeUndefined();
  });

  it("keeps a team with no member whose first start the project's question stops", () => {
    const f = fixture([]);
    mkdirSync(join(f.cwd, '.claude'));
    writeFileSync(join(f.cwd, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: OTHER } }));
    leadProcess(f, { first: true });
    expect(f.ports.warnings.join('\n')).toContain(`rein team resume ${RUN}`);
    expect(f.run().run).toBe(RUN);
  });

  it('forgets a team with no member whose first claude never ran, and no other', () => {
    const alone = fixture([]);
    leadProcess(alone);
    alone.ports.execs[0]!.hooks!.onNotStarted!();
    expect(alone.run().run).toBe(RUN);
    alone.ports.execs.length = 0;
    leadProcess(alone, { first: true });
    alone.ports.execs[0]!.hooks!.onNotStarted!();
    expect(() => alone.run()).toThrow();
    expect(alone.ports.host.released).toEqual([LEAD, LEAD]);

    const manned = fixture();
    leadProcess(manned, { first: true });
    manned.ports.execs[0]!.hooks!.onNotStarted!();
    expect(manned.run().run).toBe(RUN);
    expect(readLeadEnd(RUN, manned.env)).toBe(127);
  });
});

describe('lead-end.json, which a member can write', () => {
  const env = () => ({ XDG_STATE_HOME: realpathSync(tmpDir('rein-lead-end-')) });

  it('gives the code, or 128 and the number of a signal', () => {
    const e = env();
    mkdirSync(runDir(RUN, e), { recursive: true });
    expect(readLeadEnd(RUN, e)).toBeUndefined();
    for (const [end, code] of [[{ code: 0 }, 0], [{ code: 255 }, 255], [{ signal: 'SIGTERM' }, 143]] as const) {
      writeLeadEnd(RUN, end, NOW, e);
      expect(readLeadEnd(RUN, e), JSON.stringify(end)).toBe(code);
    }
  });

  it('takes nothing else: a signal outside the list, a code that is none, or something other than a file', () => {
    const e = env();
    const file = join(runDir(RUN, e), 'lead-end.json');
    mkdirSync(runDir(RUN, e), { recursive: true });
    for (const forged of ['{"signal":"SIGSTOP"}', '{"code":999}', '{"code":-1}', '{"code":1.5}', '{"code":"0"}', '{}', 'null', '0', 'not json', `{"code":0,"pad":"${'x'.repeat(5000)}"}`]) {
      writeFileSync(file, forged);
      expect(readLeadEnd(RUN, e), forged.slice(0, 40)).toBeUndefined();
    }
    rmSync(file);
    mkdirSync(file);
    expect(readLeadEnd(RUN, e)).toBeUndefined();
  });

  it.skipIf(!FILE_LINKS)('reads no link, and writes over one instead of through it', () => {
    const e = env();
    const file = join(runDir(RUN, e), 'lead-end.json');
    mkdirSync(runDir(RUN, e), { recursive: true });
    const elsewhere = join(e.XDG_STATE_HOME, 'elsewhere.json');
    writeFileSync(elsewhere, '{"code":0}');
    symlinkSync(elsewhere, file);
    expect(readLeadEnd(RUN, e)).toBeUndefined();
    writeLeadEnd(RUN, { code: 3 }, NOW, e);
    expect(readFileSync(elsewhere, 'utf8')).toBe('{"code":0}');
    expect(readLeadEnd(RUN, e)).toBe(3);
  });

  it('makes no folder for a run that is gone', () => {
    const e = env();
    writeLeadEnd(RUN, { code: 0 }, NOW, e);
    expect(existsSync(runDir(RUN, e))).toBe(false);
  });
});

describe("what starts the lead's session", () => {
  it('is a command that reads back as it was meant, with the files of a profile and no key', () => {
    const f = fixture(['tester'], `REIN_A_GATEWAY_URL=https://a.example.com\nREIN_A_GATEWAY_KEY=${KEY}\n`);
    const note = { at: NOW, restarted: ['tester-01', 'reviewer-01'], fresh: [] };
    const argv = leadCommand(f.run(), f.env, { first: true, note });
    expect(argv.join(' ')).not.toContain(KEY);
    const read = parseTeamArgs(argv.slice(3), {}) as Extract<TeamArgs, { kind: 'lead-session' }>;
    expect(read).toEqual({ kind: 'lead-session', run: RUN, first: true, note, files: { root: f.cwd, userFile: join(f.base, 'config', 'rein', 'profiles.env') } });
    expect(parseTeamArgs(leadCommand(f.run(), f.env).slice(3), {})).not.toHaveProperty('note');
    expect(RESERVED_TEAM_NAMES.has('lead-session')).toBe(true);
    expect(() => parseTeamArgs(['lead-session', RUN, '--resumed', 'soon'], {})).toThrow('Usage');
  });

  it('tells tmux the forwarded variables, the editor in its own shapes only, and 24-bit colours', () => {
    const env = { PATH: '/bin', CLAUDE_CODE_SSE_PORT: '4321', ENABLE_IDE_INTEGRATION: 'true', COLORTERM: 'truecolor', AWS_PROFILE: 'x', ANTHROPIC_API_KEY: KEY };
    expect(leadEnv(env)).toMatchObject({ PATH: '/bin', REIN_LANG: '', CLAUDE_CODE_SSE_PORT: '4321', ENABLE_IDE_INTEGRATION: 'true', COLORTERM: 'truecolor', CLAUDE_CODE_TMUX_TRUECOLOR: '1' });
    expect(Object.keys(leadEnv(env))).not.toContain('AWS_PROFILE');
    expect(Object.values(leadEnv(env))).not.toContain(KEY);
    const odd = leadEnv({ CLAUDE_CODE_SSE_PORT: '1; rm', ENABLE_IDE_INTEGRATION: 'yes', COLORTERM: 'yes' });
    expect(odd).toMatchObject({ CLAUDE_CODE_SSE_PORT: '', ENABLE_IDE_INTEGRATION: '' });
    expect(odd).not.toHaveProperty('COLORTERM');
  });

  it('enters the folder of the run where tmux could not open it', () => {
    const platform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const cwd = join(tmpDir('rein-garbled-'), 'a\u00e7\u00e3o');
      mkdirSync(cwd);
      const went: string[] = [];
      enterMemberFolder(['team', 'lead-session', RUN], { runs: { read: () => ({ cwd, lead: {}, members: [] }) } as never, chdir: (to) => went.push(to) });
      expect(went).toEqual([cwd]);
    } finally {
      Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    }
  });
});

// The built rein in a real tmux server, as the session runs it. Skipped until `npm run build` has made dist/.
const cli = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));

describe.skipIf(!TMUX || !hasTmux() || !existsSync(cli))("the lead's session in a tmux server of another account", () => {
  const saved = { ...process.env };
  let base: string;
  let socket: string;

  afterEach(() => {
    // By socket path: never the server the tests run in.
    spawnSync('tmux', ['-S', socket, 'kill-server']);
    process.env = { ...saved };
    vi.restoreAllMocks();
  });

  const tmux = (...args: string[]): string => spawnSync('tmux', ['-S', socket, ...args], { encoding: 'utf8' }).stdout;
  const until = (check: () => boolean): void => {
    const end = Date.now() + 20_000;
    while (!check() && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    expect(check(), tmux('capture-pane', '-p', '-S', '-100', '-t', `=${LEAD}:`)).toBe(true);
  };

  let f: ReturnType<typeof fixture>;
  let got: string;
  let ports: TeamPorts;

  /** A team with the profile `a`, a fake claude running `body`, and a server that holds another account. */
  function started(api: '' | 'openai', body: string) {
    f = fixture(['tester'], `REIN_A_GATEWAY_URL=http://127.0.0.1:9/v1\nREIN_A_GATEWAY_KEY=${KEY}\nREIN_A_GATEWAY_AUTH=token\n${api ? 'REIN_A_GATEWAY_API=openai\nREIN_A_MODEL_SONNET=nemo\nREIN_A_MODEL_DEFAULT=sonnet\n' : ''}`);
    base = f.base;
    got = join(base, 'got.json');
    const claude = fakeProgram(join(base, 'fake-claude'), `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(got)}, JSON.stringify({ args: process.argv.slice(2), env: process.env }));\n${body}\n`);
    ports = { ...f.ports, env: { ...f.env, REIN_CLAUDE_BIN: claude } };
    process.env.TMUX_TMPDIR = base;
    delete process.env.TMUX;
    delete process.env.TMUX_PANE;
    process.env.HOME = base;
    socket = join(base, `tmux-${process.getuid!()}`, 'default');
    mkdirSync(join(base, `tmux-${process.getuid!()}`), { mode: 0o700 });
    const other = { ...process.env, ANTHROPIC_AUTH_TOKEN: 'sk-FAKE-server', ANTHROPIC_BASE_URL: OTHER, CLAUDE_CONFIG_DIR: join(base, 'other'), CLAUDE_CODE_USE_VERTEX: '1' };
    expect(spawnSync('tmux', ['-S', socket, 'new-session', '-d', '-s', 'holder', 'sleep', '60'], { env: other }).status).toBe(0);
    const spec = leadSpec(f.run(), ports.env);
    spec.argv[1] = cli;
    expect(new TmuxHost().start(LEAD, spec)).toBe('started');
  }

  const sessionFiles = (): string[] => ['settings', 'prompts'].flatMap((dir) => (existsSync(join(reinStateDir(f.env), dir)) ? readdirSync(join(reinStateDir(f.env), dir)) : []));
  const seen = () => JSON.parse(readFileSync(got, 'utf8')) as { args: string[]; env: Record<string, string> };
  /** Nothing tmux holds or shows of the session has a key of the user's. */
  const expectNoKeyInTmux = (): void => {
    const held = tmux('show-environment', '-t', `=${LEAD}`) + tmux('show-environment', '-g') + tmux('list-panes', '-a', '-F', '#{pane_start_command}');
    expect(held).not.toContain(KEY);
  };

  it.each(['', 'openai'] as const)('gets the account of the record, and keeps the key out of tmux (api %s)', (api) => {
    started(api, 'setTimeout(() => process.exit(3), 1500);');
    until(() => existsSync(got));
    const { args, env } = seen();
    expect(env.CLAUDE_CONFIG_DIR).toBe(f.folder);
    expect(env).not.toHaveProperty('CLAUDE_CODE_USE_VERTEX');
    expect(env.ANTHROPIC_AUTH_TOKEN).not.toBe('sk-FAKE-server');
    expect(env.REIN_TEAM_RUN).toBe(RUN);
    expect(args.join(' ')).not.toContain(KEY);
    expect(args.join(' ')).not.toContain(OTHER);
    expect(sessionFiles().length).toBeGreaterThan(0);
    expectNoKeyInTmux();
    // `claude` ends by itself, as on /exit.
    until(() => new TmuxHost().probe(LEAD) === 'exited');
    expect(readLeadEnd(RUN, f.env)).toBe(3);
    expect(sessionFiles()).toEqual([]);
  });

  it('deletes its session files when the session is killed', () => {
    started('', 'setTimeout(() => {}, 60000);');
    until(() => existsSync(got));
    expect(sessionFiles().length).toBeGreaterThan(0);
    new TmuxHost().stop(LEAD);
    until(() => sessionFiles().length === 0 && readLeadEnd(RUN, f.env) === 129);
  });

  it('leaves no session file, and says so, when claude cannot start', () => {
    started('', '');
    until(() => new TmuxHost().probe(LEAD) === 'exited');
    new TmuxHost().stop(LEAD);
    rmSync(join(base, 'fake-claude'));
    const spec = leadSpec(f.run(), ports.env);
    spec.argv[1] = cli;
    new TmuxHost().start(LEAD, spec);
    until(() => new TmuxHost().probe(LEAD) === 'exited');
    expect(readLeadEnd(RUN, f.env)).toBe(127);
    expect(sessionFiles()).toEqual([]);
    expectNoKeyInTmux();
  });
});
