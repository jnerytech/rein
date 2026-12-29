import { execFileSync, spawnSync } from 'node:child_process';
import { lookupProject } from '../../src/project.js';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isAccountVar } from '../../src/connection.js';
import { ownPrompts, promptHash } from '../../src/memory/history-record.js';
import { saveTranslation } from '../../src/project-answers.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { recordLogin } from '../../src/team/opencode/consent.js';
import type { RunMember, TeamRun } from '../../src/team/registry.js';
import { absoluteRulePath, shWord } from '../../src/claude-settings.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { emptyForwarded, FORWARDED_ENV, forwardedEnv, leadArgs, memberArgs, teamServerName } from '../../src/team/session-args.js';
import { managedMcpFile } from '../../src/claude-settings.js';
import { TmuxHost } from '../../src/team/tmux-host.js';
import { hasTmux, tmuxEnv } from '../../src/team/tmux.js';
import { TMUX } from '../fakes/machine.js';
import { fakePorts } from '../fakes/ports.js';
import { systemPrompt } from '../fakes/prompt.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const KEY = 'sk-fake-key-1234';

// --print-cmd shows the forwarded variables with their values, so none may hold a credential, and none is an
// account variable: a member reads the folder its team recorded (ADR 0012, section 10).
describe('forwardedEnv', () => {
  it('passes the value of no credential on to a member, in any variable', () => {
    const secrets = { ANTHROPIC_API_KEY: `${KEY}1`, CLAUDE_CODE_OAUTH_TOKEN: `${KEY}2`, ANTHROPIC_AUTH_TOKEN: `${KEY}3`, ANTHROPIC_CUSTOM_HEADERS: `x: ${KEY}4`, AWS_SECRET_ACCESS_KEY: 'x', NPM_TOKEN: 'x', GITHUB_TOKEN: 'x' };
    const out = forwardedEnv(secrets);
    expect(JSON.stringify(out)).not.toContain(KEY);
    expect(Object.values(out).filter((value) => value === 'x')).toEqual([]);
    expect(FORWARDED_ENV.filter((name) => /KEY|TOKEN|SECRET|PASSWORD/i.test(name))).toEqual([]);
  });

  it('names no account variable and no Claude Code folder, whatever the terminal has', () => {
    expect(FORWARDED_ENV.filter(isAccountVar)).toEqual([]);
    expect(FORWARDED_ENV).not.toContain('CLAUDE_CONFIG_DIR');
    const out = forwardedEnv({ ANTHROPIC_BASE_URL: 'https://shell.example.com', CLAUDE_CONFIG_DIR: '/somewhere', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_MODEL: 'x' });
    expect(Object.keys(out)).toEqual([...FORWARDED_ENV]);
  });

  it('passes every listed variable, empty when it is unset or empty, and no other', () => {
    const out = forwardedEnv({ REIN_LANG: 'en', PATH: '/bin', HOME: '/home/x', XDG_CONFIG_HOME: '' });
    expect(Object.keys(out)).toEqual([...FORWARDED_ENV]);
    expect(Object.fromEntries(Object.entries(out).filter(([, value]) => value))).toEqual({ REIN_LANG: 'en', PATH: '/bin' });
  });

  it('names the empty ones for the member to remove', () => {
    expect(Object.keys(emptyForwarded({ REIN_LANG: 'en', PATH: '/bin', XDG_CONFIG_HOME: '' }))).toEqual(FORWARDED_ENV.filter((name) => name !== 'REIN_LANG' && name !== 'PATH'));
  });
});

// ADR 0026, note of 2026-12-28: a prompt given to a session carries the person's mark in its conversation.
describe('the prompts rein writes for a member', () => {
  it('are kept as rein\'s own, at the start and at a resume, and not by --print-cmd', () => {
    const base = realpathSync(tmpDir('rein-team-own-'));
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const { runs, sessions } = realPorts(env);
    const ports: TeamPorts = { ...fakePorts(new Date('2026-12-29T12:00:00Z'), env), runs, sessions };
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    startTeam({ ...teamFromPersonas(['developer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
    const run = runs.read('shop-team-01');
    const kept = () => ownPrompts(lookupProject(run.cwd, env).key, env);
    // A kickoff at a start, a notice at a resume.
    for (const [id, event] of [[undefined, undefined], ['abc-123', {}]] as const) {
      const before = kept().size;
      const shown = memberArgs(run, run.members[0]!, catalog, id, event, ports, { printCmd: true }).at(-1)!;
      expect([id, kept().size]).toEqual([id, before]);
      const prompt = memberArgs(run, run.members[0]!, catalog, id, event, ports).at(-1)!;
      expect([id, prompt, kept().has(promptHash(prompt))]).toEqual([id, shown, true]);
    }
  });
});

// ADR 0022, section 4: the lead and every Claude member get the server of the team's tools, and ask nothing to use them.
describe('the tools of the team in a session', () => {
  const args = (more: Partial<TeamPorts> = {}, before?: (run: TeamRun, env: NodeJS.ProcessEnv) => void) => {
    const base = realpathSync(tmpDir('rein-team-tools-'));
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const { runs, sessions } = realPorts(env);
    const ports: TeamPorts = { ...fakePorts(new Date('2026-12-23T12:00:00Z'), env), runs, sessions, ...more };
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    startTeam({ ...teamFromPersonas(['developer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
    const run = runs.read('shop-team-01');
    before?.(run, env);
    return { lead: leadArgs(run, catalog, undefined, undefined, ports), member: memberArgs(run, run.members[0]!, catalog, undefined, undefined, ports) };
  };

  /** The server's arguments after its file, and the tools of the team the session is allowed, in each of the two. */
  const offered = (of: { lead: string[]; member: string[] }) =>
    [of.lead, of.member].map((argv) => {
      const { mcpServers } = JSON.parse(argv[argv.indexOf('--mcp-config') + 1]!) as { mcpServers: Record<string, { args: string[] }> };
      const { permissions } = JSON.parse(argv[argv.indexOf('--settings') + 1]!) as { permissions: { allow: string[] } };
      const tools = permissions.allow.filter((rule) => rule.startsWith('mcp__')).map((rule) => rule.split('__')[2]!);
      return { server: Object.values(mcpServers)[0]!.args.slice(1), tools };
    });
  const without = { server: [], tools: ['team_status', 'read_board', 'write_note'] };
  const withIt = { server: ['--send'], tools: ['send_message', 'team_status', 'read_board', 'write_note'] };
  const onAnother = (more: object = {}) => (run: TeamRun) =>
    void run.members.push({ name: 'reviewer-01', persona: 'reviewer', session: 'shop-team-01-reviewer-01', host: { kind: 'tmux', id: 'rein-shop-team-01-reviewer-01' }, program: { name: 'opencode', session: 'ses_1' }, ...more } as RunMember);

  // ADR 0025, section 3.
  it('offers send_message to no session while no other program is set up', () => {
    expect(offered(args())).toEqual([without, without]);
  });

  it('offers it once a login finished, or the user said yes to a provider', () => {
    expect(offered(args({}, (run, env) => recordLogin(run.cwd, 'nvidia', env)))).toEqual([withIt, withIt]);
  });

  it('offers it to a run that had a member on another program, removed or not, with nothing left set up', () => {
    expect(offered(args({}, onAnother()))).toEqual([withIt, withIt]);
    expect(offered(args({}, onAnother({ removedAt: '2026-12-23T13:00:00.000Z' })))).toEqual([withIt, withIt]);
  });

  it("gives each the server beside the user's own, a flag after it, and allows its tools by name", () => {
    for (const argv of Object.values(args())) {
      expect(argv.filter((arg) => arg === '--mcp-config')).toHaveLength(1);
      const at = argv.indexOf('--mcp-config');
      const { mcpServers } = JSON.parse(argv[at + 1]!) as { mcpServers: Record<string, { command: string; args: string[] }> };
      const name = Object.keys(mcpServers)[0]!;
      expect(Object.keys(mcpServers)).toEqual([expect.stringMatching(/^rein-team-[0-9a-f]{8}$/)]);
      expect(mcpServers[name]).toEqual({ command: process.execPath, args: [expect.stringMatching(/mcp[\\/]team-server\.js$/)] });
      // `--mcp-config` takes several values: what follows its one must be a flag, or a message would be read as one.
      expect(argv[at + 2]).toBe('--settings');
      expect(argv).not.toContain('--strict-mcp-config');
      const { permissions } = JSON.parse(argv[argv.indexOf('--settings') + 1]!) as { permissions: { allow: string[]; deny?: string[] } };
      expect(permissions.allow.filter((rule) => rule.startsWith('mcp__'))).toEqual(without.tools.map((tool) => `mcp__${name}__${tool}`));
    }
  });

  // A permission goes to a server's name: a name a repository could write beforehand would take it where rein's is blocked.
  it('names the server after the run and the moment it began, the same for each of its sessions', () => {
    const run = { run: 'shop-team-01', startedAt: '2026-12-23T12:00:00.000Z' };
    expect(teamServerName(run)).toBe(teamServerName({ ...run }));
    expect(teamServerName({ ...run, startedAt: '2026-12-23T12:00:00.001Z' })).not.toBe(teamServerName(run));
    expect(teamServerName({ ...run, run: 'shop-team-02' })).not.toBe(teamServerName(run));
    const { lead, member } = args();
    const config = (argv: string[]) => argv[argv.indexOf('--mcp-config') + 1];
    expect(config(lead)).toBe(config(member));
  });

  // Claude Code exits at startup on `--mcp-config` where a company deployed its own file: no session of a team would start.
  it('gives neither the server nor its permissions where a company manages the MCP servers', () => {
    const managedMcp = join(tmpDir('rein-managed-'), 'managed-mcp.json');
    writeFileSync(managedMcp, '{"mcpServers":{}}');
    for (const argv of Object.values(args({ managedMcp }))) {
      expect(argv).not.toContain('--mcp-config');
      expect(argv.join(' ')).not.toContain('mcp__rein-team');
    }
  });

  it("looks for the company's file where Claude Code has it on each system", () => {
    expect(managedMcpFile('linux')).toBe('/etc/claude-code/managed-mcp.json');
    expect(managedMcpFile('darwin')).toBe('/Library/Application Support/ClaudeCode/managed-mcp.json');
    expect(managedMcpFile('win32')).toBe('C:\\Program Files\\ClaudeCode\\managed-mcp.json');
  });
});

// ADR 0023, section 1b: every session of a team loads the index, reads the notes unasked and, a member, edits none.
describe('what would wait for an approval', () => {
  /** The permissions of the lead and of a member of a team in `mode`, as Claude Code gets them. */
  const permissionsIn = (mode: TeamRun['options']['permission'], event?: Parameters<typeof memberArgs>[4]) => {
    const base = realpathSync(tmpDir('rein-refused-'));
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const { runs, sessions } = realPorts(env);
    const ports: TeamPorts = { ...fakePorts(new Date('2026-12-27T12:00:00Z'), env), runs, sessions };
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    startTeam({ ...teamFromPersonas(['developer']), lang: 'en', permission: mode }, 'team', catalog, { cwd }, ports);
    const run = runs.read('shop-team-01');
    const settings = (argv: string[]) => JSON.parse(argv[argv.indexOf('--settings') + 1]!) as { permissions: Record<string, unknown> };
    const of = (argv: string[]) => settings(argv).permissions;
    /** Every setting of the same member, were its team in `other`. */
    const memberIn = (other: typeof mode) => settings(memberArgs({ ...run, options: { ...run.options, permission: other } }, run.members[0]!, catalog, 'abc-123', event, ports));
    return { memberIn, lead: of(leadArgs(run, catalog, undefined, undefined, ports)), member: of(memberArgs(run, run.members[0]!, catalog, 'abc-123', event, ports)) };
  };

  it('is refused to a member in auto mode, also when it comes back, and still asked by the lead', () => {
    const { lead, member, memberIn } = permissionsIn('auto', { removedAt: '2026-12-27T11:00:00Z' });
    expect(member.denyInsteadOfPrompting).toBe(true);
    // Beside every other setting of a member, not in place of one.
    const { permissions, ...others } = memberIn('acceptEdits');
    expect(permissions.deny).not.toHaveLength(0);
    expect(memberIn('auto')).toEqual({ ...others, permissions: { ...permissions, denyInsteadOfPrompting: true } });
    expect(lead).not.toHaveProperty('denyInsteadOfPrompting');
  });

  it.each(['yolo', 'acceptEdits', 'default', 'plan'] as const)('waits for the person in %s mode, as before', (mode) => {
    const { lead, member } = permissionsIn(mode);
    expect(member).not.toHaveProperty('denyInsteadOfPrompting');
    expect(lead).not.toHaveProperty('denyInsteadOfPrompting');
  });
});

describe('what a session keeps through a compaction', () => {
  it('is asked of the summary and read from git again, in the folder of each session', () => {
    const base = realpathSync(tmpDir('rein-team-compaction-'));
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    sh(cwd, 'init', '--quiet');
    const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const { runs, sessions } = realPorts(env);
    const ports: TeamPorts = { ...fakePorts(new Date('2026-12-28T12:00:00Z'), env), runs, sessions, platform: 'linux' };
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    startTeam({ ...teamFromPersonas(['developer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
    const run = runs.read('shop-team-01');
    const [member] = run.members;
    const inWorktree = { ...member!, worktree: { root: '/w/dev', cwd: '/w/dev/web', branch: 'rein/x/dev' } };
    // A path that needs quotes, such as each one of Windows, is quoted in the command.
    const commands = (argv: string[], event: string) => {
      const { hooks } = JSON.parse(argv[argv.indexOf('--settings') + 1]!) as { hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]> };
      return hooks[event]!.flatMap(({ matcher, hooks: list }) => list.filter(({ command }) => command.includes('compaction.js')).map(({ command }) => [matcher, command.split(/compaction\.js'? /)[1]]));
    };
    const withBase = { ...run, options: { ...run.options, worktrees: { base: 'main' } } };
    const lead = leadArgs(withBase, catalog, undefined, undefined, ports);
    const inOwn = memberArgs(withBase, inWorktree, catalog, 'abc-123', undefined, ports);
    for (const argv of [lead, inOwn]) expect(commands(argv, 'PreCompact')).toEqual([[undefined, 'before']]);
    expect(commands(inOwn, 'SessionStart')).toEqual([['compact', 'after /w/dev/web main']]);
    // In the checkout of all there is no branch of its own to compare.
    expect(commands(lead, 'SessionStart')).toEqual([['compact', `after ${shWord(cwd)}`]]);
  });
});

describe("the team's notes in a session", () => {
  const sessions = (prepare: (cwd: string) => void = () => {}, more: Partial<TeamPorts> = {}) => {
    const base = realpathSync(tmpDir('rein-team-notes-args-'));
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    sh(cwd, 'init', '--quiet');
    const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const { runs, sessions } = realPorts(env);
    const ports: TeamPorts = { ...fakePorts(new Date('2026-12-23T12:00:00Z'), env), runs, sessions, ...more };
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    startTeam({ ...teamFromPersonas(['developer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
    prepare(cwd);
    const run = runs.read('shop-team-01');
    const read = (argv: string[]) => {
      const settings = JSON.parse(argv[argv.indexOf('--settings') + 1]!) as {
        hooks: { SessionStart: { hooks: unknown[] }[] };
        permissions?: { allow?: string[]; deny?: string[] };
      };
      return {
        hooks: settings.hooks.SessionStart.flatMap((entry) => entry.hooks).filter((hook) => JSON.stringify(hook).includes('notes-index')),
        allow: (settings.permissions?.allow ?? []).filter((rule) => rule.includes('/memory/**')),
        deny: (settings.permissions?.deny ?? []).filter((rule) => rule.includes('/memory/**')),
        prompt: systemPrompt(argv)!,
      };
    };
    return {
      folder: join(cwd, '.rein', 'memory'),
      lead: read(leadArgs(run, catalog, undefined, undefined, ports)),
      member: read(memberArgs(run, run.members[0]!, catalog, undefined, undefined, ports)),
    };
  };

  it('loads the index by a hook, lets all read the folder and none edit it with a file tool, and names it in the prompt', () => {
    const { folder, lead, member } = sessions();
    const rule = `${absoluteRulePath(folder)}/**`;
    for (const session of [lead, member]) {
      expect(session.hooks).toHaveLength(1);
      expect(JSON.stringify(session.hooks)).toContain(JSON.stringify(folder).slice(1, -1));
      // The project's key, by which the hook tells the accepted facts apart.
      expect(JSON.stringify(session.hooks)).toContain(lookupProject(join(folder, '..', '..')).key);
      expect(session.allow).toEqual([`Read(${rule})`]);
      expect(session.prompt).toContain('## Team notes');
      expect(session.prompt).toContain(join(folder, 'MEMORY.md'));
      expect(session.prompt).toContain('rein note');
    }
    // Twice over: every session of rein is kept off the memory, and a team off the folder its run started with.
    expect([...new Set(member.deny)]).toEqual([`Edit(${rule})`]);
    expect([...new Set(lead.deny)]).toEqual([`Edit(${rule})`]);
    expect(lead.prompt).toContain('shop-team-01_<member>');
    expect(member.prompt).not.toContain('shop-team-01_<member>');
    // With no tool, nobody writes a file for a note: it would be in a worktree, and not yet checked for keys.
    for (const session of [lead, member]) {
      expect(session.prompt).toContain("<<'NOTE'");
      expect(session.prompt).not.toContain('rein note [<subject>] < <file>');
    }
  });

  it('keeps the notes where a company manages the MCP servers, with the command to write them', () => {
    const managedMcp = join(tmpDir('rein-managed-'), 'managed-mcp.json');
    writeFileSync(managedMcp, '{"mcpServers":{}}');
    const { member } = sessions(() => {}, { managedMcp });
    expect(member.hooks).toHaveLength(1);
    expect(member.prompt).toContain('rein note');
  });

  it('gives no rule and no line of a folder rein does not read, only the hook that says why', () => {
    const { folder, lead, member } = sessions((cwd) => {
      write(join(cwd, '.rein', 'memory', 'shared.md'), 'x');
      sh(cwd, 'add', '-f', '.rein/memory/shared.md');
    });
    for (const session of [lead, member]) {
      expect(session.hooks).toHaveLength(1);
      expect(session.allow).toEqual([]);
      // Still kept off with the file tools, as every session is.
      expect(session.deny).toEqual([`Edit(${absoluteRulePath(folder)}/**)`]);
      expect(session.prompt).not.toContain('## Team notes');
    }
  });
});

/** An isolated tmux server directory; its socket path, to end it by. Never the server the tests may run in. */
function isolated(): { dir: string; socket: string } {
  const dir = tmpDir('rein-tmux-env-');
  const socket = join(dir, `tmux-${process.getuid!()}`, 'default');
  mkdirSync(join(socket, '..'), { mode: 0o700 });
  process.env.TMUX_TMPDIR = dir;
  delete process.env.TMUX;
  return { dir, socket };
}

/** The value the isolated server holds for `name`; undefined when it holds none. */
function held(name: string): string | undefined {
  const out = spawnSync('tmux', ['show-environment', '-g', name], { encoding: 'utf8' });
  return out.status === 0 ? out.stdout.trim() : undefined;
}

// ADR 0012, section 10: a server that rein starts holds no key, no address and no mark of a session, wherever the
// terminal that runs rein got them. Every key here is fake, and the server is one of the test's own.
describe.skipIf(!TMUX || !hasTmux())('the tmux server rein opens', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('holds no account variable and no mark of a session, from inside a session or not', () => {
    const { socket } = isolated();
    process.env.CLAUDECODE = '1';
    process.env.ANTHROPIC_BASE_URL = 'https://gateway.example.com';
    process.env.ANTHROPIC_API_KEY = 'sk-fake-terminal';
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'oauth-fake';
    process.env.CLAUDE_CODE_USE_BEDROCK = '1';
    process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = '/elsewhere';
    process.env.REIN_PROBE = 'kept';
    try {
      new TmuxHost().start('rein-opened', { cwd: tmpDir('rein-tmux-cwd-'), argv: ['sleep', '30'], env: {} });
      for (const name of ['CLAUDECODE', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_SECURESTORAGE_CONFIG_DIR']) {
        expect(held(name), name).toBeUndefined();
      }
      // The rest of the terminal's environment is still the server's.
      expect(held('REIN_PROBE')).toBe('REIN_PROBE=kept');
    } finally {
      spawnSync('tmux', ['-S', socket, 'kill-server']);
    }
  });

  it('is not given an account variable by a command rein runs against a server that was already open', () => {
    const { dir, socket } = isolated();
    try {
      execFileSync('tmux', ['new-session', '-d', '-s', 'opener', 'sleep', '30'], { env: { ...process.env, ANTHROPIC_API_KEY: 'sk-fake-server' } });
      process.env.ANTHROPIC_API_KEY = 'sk-fake-terminal';
      new TmuxHost().start('rein-later', { cwd: dir, argv: ['sleep', '30'], env: { REIN_LANG: 'en' } });
      // What the other server holds stays there: rein neither reads it nor adds to it.
      expect(held('ANTHROPIC_API_KEY')).toBe('ANTHROPIC_API_KEY=sk-fake-server');
    } finally {
      spawnSync('tmux', ['-S', socket, 'kill-server']);
    }
  });
});

describe('tmuxEnv', () => {
  it('leaves out the mark of a session and every account variable, in a session or not, and keeps the rest', () => {
    const account = { ANTHROPIC_BASE_URL: 'https://gateway.example.com', ANTHROPIC_API_KEY: KEY, ANTHROPIC_MODEL: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-fake', CLAUDE_CODE_USE_VERTEX: '1', CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR: '3', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/x' };
    expect(tmuxEnv({ CLAUDECODE: '1', ...account, PATH: '/bin', CLAUDE_CONFIG_DIR: '/c' })).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/c' });
    expect(tmuxEnv({ ...account, PATH: '/bin' })).toEqual({ PATH: '/bin' });
    expect(tmuxEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin' });
  });
});

// ADR 0034, section 7.
it('asks the lead and the members to write documents in English only where the person has them translated', () => {
  const base = realpathSync(tmpDir('rein-documents-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fakePorts(new Date('2026-12-29T12:00:00Z'), env), runs, sessions };
  const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
  startTeam({ ...teamFromPersonas(['pm']), lang: 'pt-BR' }, 'team', catalog, { cwd }, ports);
  const run = runs.read('shop-team-01');
  const prompts = () => [leadArgs(run, catalog, undefined, undefined, ports), memberArgs(run, run.members[0]!, catalog, undefined, undefined, ports)].map((args) => systemPrompt(args));
  for (const prompt of prompts()) expect(prompt).toContain('## Documents in English');
  expect(prompts()[1]).toContain(join('templates', 'en', 'spec.md'));
  saveTranslation(cwd, { off: true }, env);
  for (const prompt of prompts()) expect(prompt).not.toContain('## Documents in English');
  expect(prompts()[1]).toContain(join('templates', 'pt-BR', 'spec.md'));
});
