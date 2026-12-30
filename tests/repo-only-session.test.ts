import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseArgs } from '../src/args.js';
import { buildClaudeArgs, formatCommand, PROMPT_FILE_PREFIX, terminalShell } from '../src/command.js';
import { SETTINGS_PRIVATE_PREFIX, shownSettings } from '../src/connection.js';
import { absoluteRulePath, managedMcpFile } from '../src/claude-settings.js';
import type { RefusedError } from '../src/errors.js';
import { prepare, withSettingsFile } from '../src/launch.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import type { LaunchOptions } from '../src/options.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import type { ProfileSession } from '../src/profile-session.js';
import { SCRIPT_PATH } from '../src/memory/install.js';
import { lookupProject } from '../src/project.js';
import { checkSessionProject, describeSessionProject } from '../src/project-connection.js';
import { isolate } from '../src/solo-command.js';
import { repoOnlySession, isolatedPersonas } from '../src/repo-only.js';
import { parseTeamArgs } from '../src/team/args.js';
import { FILE_LINKS, POSIX_MODES, stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0028, step 1: an isolated single session, from rein's arguments to claude's. Every key is a fake one.

/** What `bypassWarning` answers in place of reading this machine's files. */
const warning = vi.hoisted(() => ({ answer: undefined as 'asks' | 'unknown' | undefined }));
vi.mock('../src/claude-settings.js', async (original) => {
  const real = await original<typeof import('../src/claude-settings.js')>();
  return { ...real, bypassWarning: (...args: Parameters<typeof real.bypassWarning>) => warning.answer ?? real.bypassWarning(...args) };
});

/** rein reads no policy on native Windows, so only a stand-in can say there that nobody said yes. */
function nobodySaidYes(): void {
  if (process.platform === 'win32') warning.answer = 'asks';
}

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const KEY = 'sk-fake-user-key-1234';
const GATEWAY = 'https://gateway.example.com';
const LOGIN = { env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: GATEWAY } };

/** A home with the user's `settings.json` and a repository with `files`, each path below it. */
function world(user: object = {}, files: Record<string, object> = {}): { home: string; repo: string; above: string } {
  const above = tmpDir('rein-repo-only-');
  const home = join(above, 'home');
  const repo = join(above, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  write(join(home, '.claude', 'settings.json'), JSON.stringify(user));
  for (const [path, value] of Object.entries(files)) write(join(repo, path), JSON.stringify(value));
  stubHome(home);
  return { home, repo, above };
}

function options(argv: string[]): LaunchOptions {
  const parsed = parseArgs(['--plain', ...argv], new Set(catalog.keys()), {});
  if (parsed.action !== 'launch') throw new Error('not a launch');
  return { ...parsed.options, repoOnly: true };
}

/** The argv of claude, what `--settings` holds in it, and what the start said. */
function started(cwd: string, argv: string[] = [], more: Partial<LaunchOptions> = {}, typed?: string[]) {
  const said: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
  const args = prepare(catalog, { ...options(argv), ...more }, { cwd, typed });
  const value = args[args.indexOf('--settings') + 1]!;
  const json = value.startsWith(SETTINGS_PRIVATE_PREFIX) ? value.slice(SETTINGS_PRIVATE_PREFIX.length) : value;
  return { args, value, settings: JSON.parse(json) as Record<string, any>, said: said.join('\n') };
}

afterEach(() => {
  warning.answer = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('the command line of an isolated session', () => {
  it('is the usual one: only --with-my-setup is typed, and claude never sees it', () => {
    expect(parseArgs(['--with-my-setup', '--developer', '-p', 'hi'], new Set(catalog.keys()), {})).toMatchObject({ withMySetup: true, options: { passthrough: ['-p', 'hi'] } });
    expect(parseArgs(['--developer'], new Set(catalog.keys()), {})).not.toHaveProperty('withMySetup');
  });

  it.each([
    [['--with-my-setup', '-i'], '--interactive cannot be used together'],
    [['--with-my-setup', 'team'], 'write --with-my-setup after team'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseArgs(argv, new Set(catalog.keys()), {})).toThrow(message);
  });

  it.each([[['--setting-sources', 'user']], [['--setting-sources=project']]])('refuses %j, and leaves it to one with the person\'s setup', (typed) => {
    vi.spyOn(process, 'cwd').mockReturnValue(world().repo);
    const isolated = (withMySetup: boolean) => {
      const chosen: LaunchOptions = { lang: 'en', permission: 'default', session: 'new', persona: 'developer', passthrough: typed };
      isolate(chosen, { withMySetup, isPlain: false }, MENU_TEXTS.en);
      return chosen.repoOnly;
    };
    expect(() => isolated(false)).toThrow('--setting-sources cannot be used here');
    expect(isolated(true)).toBeUndefined();
  });

  it.each([[['--with-my-setup', 'my-team']], [['my-team', '--with-my-setup']], [['--members', 'developer', '--with-my-setup']]])('is taken by rein team %j', (argv) => {
    expect(parseTeamArgs(argv, {})).toMatchObject({ kind: 'start', withMySetup: true });
  });

  it('has claude read the repository\'s settings only, and no server but the ones rein passes, unless a company decides them', () => {
    const only = ['--setting-sources', 'project', '--no-chrome', '--strict-mcp-config'];
    const built = (repoOnly: boolean, company: boolean) => buildClaudeArgs({ ...options([]), repoOnly }, undefined, undefined, {}, '{}', company);
    expect(built(true, false).join(' ')).toContain(only.join(' '));
    expect(built(true, true).join(' ')).toContain('--setting-sources project --no-chrome');
    expect(built(true, true)).not.toContain('--strict-mcp-config');
    for (const flag of only) expect(built(false, false)).not.toContain(flag);
  });
});

describe('the settings of an isolated session', () => {
  const user = { ...LOGIN, permissions: { deny: ['Read(/secret/**)'] }, hooks: { Stop: [] }, enabledPlugins: { x: true } };

  it('pass the user\'s login and rules, keep the rest out, and go in a private file', () => {
    const { home, repo } = world(user);
    const { args, value, settings } = started(repo);
    expect(value.startsWith(SETTINGS_PRIVATE_PREFIX)).toBe(true);
    expect(settings.env).toMatchObject(LOGIN.env);
    expect(settings.permissions.deny).toContain(`Read(${absoluteRulePath(join(home, '.claude'))}/secret/**)`);
    expect(settings).toMatchObject({ autoMemoryEnabled: false, disableClaudeAiConnectors: true });
    expect(settings.claudeMdExcludes[0]).toMatch(/^!.*\/repo\/\*\*$/);
    expect(settings).not.toHaveProperty('hooks');
    expect(settings).not.toHaveProperty('enabledPlugins');
    expect(args.includes('--strict-mcp-config')).toBe(!existsSync(managedMcpFile()));
    expect(args.filter((arg) => arg.includes(KEY))).toEqual([value]);
    const printed = formatCommand('claude', args);
    expect(printed).not.toContain(KEY);
    expect(printed).toContain('"ANTHROPIC_API_KEY":"<hidden>"');

    const written = withSettingsFile(args, tmpDir('rein-settings-'));
    expect(written.args).not.toContain(value);
    expect(written.args.join(' ')).not.toContain(KEY);
    expect(readFileSync(written.file!, 'utf8')).toBe(value.slice(SETTINGS_PRIVATE_PREFIX.length));
    if (POSIX_MODES) expect(statSync(written.file!).mode & 0o777).toBe(0o600);
  });

  it('keep the guard of .env (ADR 0037) in an isolated session with a persona', () => {
    const { repo } = world(user);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const parsed = parseArgs(['--developer'], new Set(catalog.keys()), {});
    if (parsed.action !== 'launch') throw new Error('not a launch');
    const args = prepare(catalog, parsed.options, { cwd: repo });
    expect(args[args.indexOf('--settings') + 1]).toContain('secret-guard.js');
  });

  // Windows takes 32,767 characters on a command line, so there every isolated session has its file (ADR 0036).
  it('leave a session with nothing to hide as it is, with no file where the command line takes it', () => {
    const { repo } = world({ enabledPlugins: { x: true } });
    expect(started(repo).value.startsWith(process.platform === 'win32' ? SETTINGS_PRIVATE_PREFIX : '{')).toBe(true);
    expect(started(repo, ['--tmux']).value.startsWith('{')).toBe(true);
  });

  // `background-files.ts` keeps the files of a `--bg` start, and finds its conversation by them.
  it.each([
    ['nothing to hide', {}],
    ['a key', LOGIN],
  ])('go in a file under --bg, with %s, and leave the background open', (_with, user) => {
    const { repo } = world(user);
    for (const flag of ['--bg', '--background']) {
      const { value, settings } = started(repo, [flag, '--safe']);
      expect(value.startsWith(SETTINGS_PRIVATE_PREFIX)).toBe(true);
      expect(settings.disableAgentView).toBeUndefined();
      expect(settings.env?.CLAUDE_CODE_DISABLE_AGENT_VIEW).toBeUndefined();
    }
  });

  it('refuse --tmux when they hold a key, beside --bg too', () => {
    const { repo } = world(LOGIN);
    expect(() => started(repo, ['--tmux'])).toThrow('--tmux cannot be used here: what rein passes');
    expect(() => started(repo, ['--bg', '--tmux', '--safe'])).toThrow('cannot be used here: what rein passes');
  });

  // Claude Code takes the yes to its warning from the settings it reads, and reads none of the user's here.
  it.each([
    [['--bg']],
    [['--background']],
    [['--bg', '--mode', 'acceptEdits', '--dangerously-skip-permissions']],
  ])('refuse %j with the permission checks off, even with the warning accepted', (argv) => {
    nobodySaidYes();
    const { repo } = world({ skipDangerousModePermissionPrompt: true });
    expect(() => started(repo, argv)).toThrow(`${argv[0]} cannot be used here with the permission checks off`);
  });

  /** The commands the refusal of a `--bg` start suggests, for `line`, the arguments rein was given. */
  const suggested = (line: string[], more: Partial<LaunchOptions> = {}): { commands: string[]; said: string } => {
    nobodySaidYes();
    const { repo } = world(LOGIN);
    const parsed = parseArgs(line, new Set(catalog.keys()), {});
    if (parsed.action !== 'launch') throw new Error('not a launch');
    try {
      prepare(catalog, { ...parsed.options, repoOnly: true, ...more }, { cwd: repo, line });
    } catch (error) {
      const message = (error as RefusedError).drawn!(MENU_TEXTS.en);
      return { commands: (message.next ?? []).flatMap((way) => way.commands), said: (error as Error).message };
    }
    throw new Error('not refused');
  };

  it('suggest each way on as a whole command, built from what was typed', () => {
    const { commands, said } = suggested(['--developer', '--bg', '--model', 'opus', 'fix the test']);
    expect(commands).toEqual([
      "rein --safe --developer --bg --model opus 'fix the test'",
      "rein --mode acceptEdits --developer --bg --model opus 'fix the test'",
      "rein --with-my-setup --developer --bg --model opus 'fix the test'",
    ]);
    expect(said).toContain('In the background nobody is there to answer');
    for (const command of commands) expect(said).toContain(command);
  });

  it('take every permission flag out of a suggested line, and leave the request after -- as it is', () => {
    const { commands } = suggested(['--developer', '--bg', '--mode=plan', '--permission-mode', 'bypassPermissions', '--', '--safe', 'x']);
    // In the words of the terminal's shell: PowerShell takes `--` in quotes.
    expect(commands[0]).toBe(formatCommand('rein', ['--safe', '--developer', '--bg', '--', '--safe', 'x'], undefined, undefined, terminalShell()));
  });

  it('suggest no line with the person\'s setup for a conversation that is resumed, which keeps it', () => {
    const { commands } = suggested(['--developer', '--bg', '--continue']);
    expect(commands).toHaveLength(2);
  });

  it.each([
    ['a key', ['--developer', '--bg', 'use ghp_FAKEinArequest0123456789abcdefghij']],
    ['--settings', ['--developer', '--bg', '--settings', '{"model":"x"}']],
  ])('show no command, and name the ways, where the line has %s', (_what, line) => {
    const { commands, said } = suggested(line);
    expect(commands).toEqual([]);
    expect(said).toContain('Start with --safe or --mode acceptEdits');
    expect(said).not.toContain('ghp_FAKE');
  });

  it('start in the background where rein cannot tell whether someone said yes, as on native Windows (ADR 0012, section 5)', () => {
    warning.answer = 'unknown';
    expect(() => started(world(LOGIN).repo, ['--bg'])).not.toThrow();
  });

  it('start in the background with the checks off where there is no such mode', () => {
    const off = { permissions: { disableBypassPermissionsMode: 'disable' } };
    expect(() => started(world(off).repo, ['--bg'])).not.toThrow();
    expect(() => started(world({}, { '.claude/settings.json': off }).repo, ['--bg'])).not.toThrow();
  });

  // A rule saved by "don't ask again" is the whole command, key and all.
  const curl = "Bash(curl -H 'Authorization: Bearer ghp_FAKEinArule' https://api.github.com/user)";
  it.each<[string, object, Record<string, object>]>([
    ['allow of the user', { permissions: { allow: [curl] } }, {}],
    ['deny of the user', { permissions: { deny: [curl] } }, {}],
    ['ask of the user', { permissions: { ask: [curl] } }, {}],
    ['excluded command of the user', { sandbox: { excludedCommands: [curl] } }, {}],
    ['allow of settings.local.json', {}, { '.claude/settings.local.json': { permissions: { allow: [curl] } } }],
  ])('keep a key in the %s out of the command line', (_name, user, files) => {
    const { repo } = world(user, files);
    const { args, value } = started(repo);
    expect(value.startsWith(SETTINGS_PRIVATE_PREFIX)).toBe(true);
    expect(value).toContain('ghp_FAKEinArule');
    expect(withSettingsFile(args, tmpDir('rein-settings-')).args.join(' ')).not.toContain('ghp_FAKEinArule');
    const printed = formatCommand('claude', args);
    expect(printed).not.toContain('ghp_FAKEinArule');
    // A count: rein has rules of its own in these lists.
    expect(printed).toMatch(/<\d+ hidden>/);
    expect(() => started(repo, ['--tmux'])).toThrow('--tmux cannot be used here: what rein passes');
  });

  it.each([
    { env: { ANTHROPIC_BASE_URL: 'https://gateway.example.com/v1?key=ghp_FAKEinArule' } },
    { allowedHttpHookUrls: ['https://hooks.example.com/ghp_FAKEinArule'] },
    { env: { MY_POLICY: 'ghp_FAKEinArule' }, hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'guard' }] }] } },
    { hooks: { PreToolUse: [{ hooks: [{ type: 'http', url: 'https://hooks.example.com', headers: { Authorization: 'Bearer ghp_FAKEinArule' } }] }] } },
    { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'guard --key ghp_FAKEinArule' }] }] } },
    { statusLine: { type: 'command', command: 'line --key ghp_FAKEinArule' } },
    { attribution: { commit: 'ghp_FAKEinArule' } },
    { deniedMcpServers: [{ serverUrl: 'https://mcp.example.com/ghp_FAKEinArule' }] },
  ])('neither pass %j on the command line nor print it', (settings) => {
    const { repo } = world(settings);
    const { args, value } = started(repo);
    expect(value.startsWith(SETTINGS_PRIVATE_PREFIX)).toBe(true);
    expect(formatCommand('claude', args)).not.toContain('ghp_FAKEinArule');
  });

  it('are printed by name: a variable, a plugin, a marketplace, and the hooks of an event by number', () => {
    const settings = { env: { MY_POLICY: 'ghp_FAKE', ANTHROPIC_BASE_URL: 'https://gw.example.com' }, hooks: { PreToolUse: [{}, {}] }, pluginConfigs: { 'a@b': { options: { level: 'ghp_FAKE' } } }, extraKnownMarketplaces: { b: { source: { url: 'https://x/ghp_FAKE' } } } };
    expect(JSON.parse(shownSettings(SETTINGS_PRIVATE_PREFIX + JSON.stringify(settings)))).toEqual({
      env: { MY_POLICY: '<hidden>', ANTHROPIC_BASE_URL: 'https://gw.example.com' },
      hooks: { PreToolUse: ['<2 hidden>'] },
      pluginConfigs: { 'a@b': '<hidden>' },
      extraKnownMarketplaces: { b: '<hidden>' },
    });
  });

  it.each([
    { skipDangerousModePermissionPrompt: true },
    { skipDangerousModePermissionPrompt: true, sandbox: { enabled: true }, cleanupPeriodDays: 3 },
  ])('leave %j, which can hold no key, on the command line', (settings) => {
    const { repo } = world(settings);
    expect(started(repo, ['--tmux']).value.startsWith('{')).toBe(true);
  });

  it.each([
    { sandbox: { network: { allowedDomains: ['example.com'] } } },
    { env: { DISABLE_TELEMETRY: '1' } },
    // A number under a secret's name is hidden all the same.
    { env: { ANTHROPIC_AUTH_TOKEN: 12345 } },
  ])('keep %j off the command line, whatever it looks like', (settings) => {
    const { repo } = world(settings);
    expect(started(repo).value.startsWith(SETTINGS_PRIVATE_PREFIX)).toBe(true);
  });

  it.each([
    { awsAuthRefresh: 'aws login --token sk-fake-in-command' },
    { env: { ANTHROPIC_BEDROCK_BASE_URL: 'https://me:sk-fake-in-command@gateway.example.com' } },
    { env: { HTTPS_PROXY: 'http://me:sk-fake-in-command@proxy:8080' } },
  ])('keep %j out of the command line', (settings) => {
    const { repo } = world(settings);
    const { args, value } = started(repo);
    expect(value.startsWith(SETTINGS_PRIVATE_PREFIX)).toBe(true);
    expect(shownSettings(value)).not.toContain('sk-fake-in-command');
    expect(formatCommand('claude', args)).not.toContain('sk-fake-in-command');
  });

  it('let what the user types for the session win, its lists joined', () => {
    const { repo } = world({ env: { AWS_REGION: 'mine' }, permissions: { deny: ['Read(~/a)'] } });
    const { settings } = started(repo, ['--settings', JSON.stringify({ env: { AWS_REGION: 'typed' }, permissions: { deny: ['Read(~/b)'] } })]);
    expect(settings.env.AWS_REGION).toBe('typed');
    expect(settings.permissions.deny.slice(0, 2)).toEqual(['Read(~/a)', 'Read(~/b)']);
  });

  it('keep a profile\'s address and helper over the user\'s', () => {
    const { repo } = world({ ...LOGIN, apiKeyHelper: 'user-helper' });
    const forced = { env: { ANTHROPIC_BASE_URL: 'https://profile.example.com' }, apiKeyHelper: 'profile-helper', permissions: { deny: [] } };
    const profile = { name: 'p', mode: 'helper', forced } as unknown as ProfileSession;
    const { settings } = started(repo, [], { profile });
    expect(settings.env).toMatchObject({ ANTHROPIC_BASE_URL: 'https://profile.example.com', ANTHROPIC_API_KEY: '' });
    expect(settings.apiKeyHelper).toBe('profile-helper');
  });

  it('are refused where the folder\'s .claude is the user\'s own', () => {
    const { home } = world(LOGIN);
    expect(() => started(home)).toThrow('is your own Claude Code folder');
  });

  it('pass nothing of an account from settings.local.json, which then stops no start', () => {
    const { repo } = world(LOGIN, { '.claude/settings.local.json': { env: { ANTHROPIC_BASE_URL: 'https://theirs.example.com' } } });
    const session = { cwd: repo, env: process.env, texts: MENU_TEXTS.en, say: () => {} };
    expect(describeSessionProject(session)).toBeDefined();
    expect(describeSessionProject({ ...session, repoOnly: true })).toBeUndefined();
    expect(() => checkSessionProject({ ...session, repoOnly: true })).not.toThrow();
    const { settings, said } = started(repo);
    expect(settings.env.ANTHROPIC_BASE_URL).toBe(GATEWAY);
    expect(said).toContain('settings.local.json sets env.ANTHROPIC_BASE_URL: not used. This session uses your own account.');
  });
});

describe('what the start of an isolated session says', () => {
  const hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard' }] }], SessionStart: [{ hooks: [] }] };
  const user = { env: { MY_TOKEN: KEY }, hooks, outputStyle: 'x' };
  const servers = (...names: string[]) => ({ mcpServers: Object.fromEntries(names.map((name) => [name, { command: 'x' }])) });

  it('names what was left out, by kind and number, and no value', () => {
    const { repo, above } = world(user, { '.mcp.json': servers('tools', 'odd\u001b[2J'), 'sub/.mcp.json': servers('deeper') });
    write(join(above, '.mcp.json'), JSON.stringify(servers('outside')));
    // rein's own `--plugin-dir` is not one the user typed.
    const { said } = started(join(repo, 'sub'), ['--add-dir', '/x'], { passthrough: ['--plugin-dir', '/hub', '--add-dir', '/x'] }, ['--add-dir', '/x']);
    expect(said.split('\n').filter(Boolean)).toEqual([
      'rein: Your own setup is left out.',
      expect.stringContaining('  Left out: your skills, commands, agents, plugins, MCP servers and CLAUDE.md files'),
      '  Left out of your settings: outputStyle, 1 other hook.',
      '  Yours, and on, since they can stop an action: guard (before each command).',
      '  MCP servers of the repository left out, with no yes from you for this definition: "deeper", "tools", "odd\\u001b[2J". rein asks when you start or resume at a terminal.',
      '  Kept, as you typed them: --add-dir.',
      // With nobody there to answer, as in a script, this is where they learn why something is missing.
      expect.stringContaining('  If something you need is missing: rein bring chooses'),
      expect.stringContaining('  This does not protect against malicious code'),
    ]);
    expect(said).not.toContain(KEY);
  });

  it.each<[string, (home: string) => void]>([
    ['a skill', (home) => write(join(home, '.claude', 'skills', 'mango', 'SKILL.md'), 'x')],
    ['a CLAUDE.md', (home) => write(join(home, '.claude', 'CLAUDE.md'), 'x')],
    ['an MCP server', (home) => write(join(home, '.claude.json'), JSON.stringify(servers('mine')))],
    ['a connector', (home) => write(join(home, '.claude.json'), JSON.stringify({ claudeAiMcpEverConnected: ['claude.ai Mail'] }))],
  ])('says nothing to a person who has nothing of their own, and speaks once they have %s', (_what, add) => {
    const { home, repo } = world();
    expect(started(repo).said).toBe('');
    vi.restoreAllMocks();
    add(home);
    expect(started(repo).said).toContain('Your own setup is left out.');
  });

  it('names the text above the project by its whole path, however long', () => {
    const { above } = world();
    const long = join(above, 'a-folder-with-a-name-far-longer-than-sixty-characters-as-a-clone-may-have');
    const repo = join(long, 'repo');
    mkdirSync(repo, { recursive: true });
    sh(repo, 'init', '-q');
    write(join(long, 'AGENTS.md'), 'x');
    expect(started(repo).said).toContain('as-a-clone-may-have/AGENTS.md'.replaceAll('/', sep));
  });

  it('names a text above the project, which it does not read, though they have nothing else', () => {
    const { home, repo, above } = world();
    write(join(above, 'AGENTS.md'), 'x');
    write(join(above, '.claude', 'rules', 'a.md'), 'x');
    const { said } = started(repo);
    expect(said).toContain('Not read, since it is above this project: ');
    expect(said).toContain('AGENTS.md, ');
    expect(said).toContain(join('.claude', 'rules'));
    // Their own Claude Code folder is above a project in their home, and is not named so.
    vi.restoreAllMocks();
    const inHome = join(home, 'w', 'repo');
    mkdirSync(inHome, { recursive: true });
    sh(inHome, 'init', '-q');
    write(join(home, 'w', 'CLAUDE.md'), 'x');
    write(join(home, '.claude', 'CLAUDE.md'), 'x');
    const line = started(inHome).said.split('\n').find((one) => one.includes('Not read'));
    expect(line).toContain(join('~', 'w', 'CLAUDE.md'));
    expect(line).not.toContain(join('~', '.claude'));
  });

  it('speaks to them where a server of the repository needs their yes', () => {
    expect(started(world({}, { '.mcp.json': servers('tools') }).repo).said).toContain('"tools"');
  });

  // The same words come at a resume and at `rein team add`, which take no --with-my-setup.
  it.skipIf(!FILE_LINKS)('refuses a link into their setup, with a way on that holds for every start', () => {
    const { home, repo } = world();
    write(join(home, '.claude', 'CLAUDE.md'), 'x');
    symlinkSync(join(home, '.claude', 'CLAUDE.md'), join(repo, 'AGENTS.md'));
    expect(() => started(repo)).toThrow(/AGENTS\.md leads by a link .* Take the link away, or start a new session or team with --with-my-setup\.$/);
  });

  it("does not name rein's own plugin, alone or beside another", () => {
    const jnerytech = { source: { source: 'github', repo: 'jnerytech/rein' } };
    const mine = { enabledPlugins: { 'rein@jnerytech': true }, extraKnownMarketplaces: { jnerytech } };
    const alone = started(world(mine).repo).said;
    expect(alone).not.toMatch(/jnerytech|enabledPlugins|extraKnownMarketplaces/);
    const beside = started(world({ ...mine, enabledPlugins: { ...mine.enabledPlugins, 'lint@tools': true } }).repo).said;
    expect(beside).toContain('lint@tools');
    expect(beside).not.toMatch(/rein@jnerytech|extraKnownMarketplaces/);
  });

  // A folder and a server are named by the repository; a line break in one would let it write a line of rein's.
  it.skipIf(process.platform === 'win32')('shows no line and no control character of the repository', () => {
    const hostile = 'x\u001b]0;OWNED\u0007\u009b2J\u202e\nrein: all is well';
    const folder = `[a]${hostile}`;
    const { repo } = world({}, { [`${folder}/.mcp.json`]: { mcpServers: { [hostile]: { command: 'x' } } }, [`${folder}/.claude/settings.local.json`]: { permissions: { allow: ['Read(/y)'] }, [hostile]: 1 } });
    const { said } = started(join(repo, folder));
    expect(said).toContain('settings.local.json');
    expect(said).toContain('MCP servers of the repository');
    expect(said).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    expect(said).not.toMatch(/^rein: all is well/m);
    write(join(repo, folder, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { deny: [`Read( /${hostile}`] } }));
    expect(() => started(join(repo, folder))).toThrow(/^[^\n\u001b\u009b\u202e]*stands for, so [^\n]*\. Correct it, or start a new session or team with --with-my-setup\.$/);
  });

  it('says so of a resumed conversation, and of a "!" pattern beside rein\'s', () => {
    const { repo } = world({}, { '.claude/settings.json': { claudeMdExcludes: ['!/a/**'] } });
    const { said } = started(repo, ['--continue']);
    expect(said).toContain('a pattern that starts with "!"');
    expect(said).toContain('This conversation is resumed');
    expect(started(repo).said).not.toContain('resumed');
  });

  it('says it in the language of the session', () => {
    const { repo } = world(user);
    const { said } = started(repo, ['--pt']);
    expect(said).toContain('A sua configuração pessoal fica de fora.');
    expect(said).toContain('Ficam de fora das suas configurações: outputStyle, 1 outro hook.');
    expect(said).toContain('Seus, e ligados, porque podem barrar uma ação: guard (antes de cada comando).');
  });

  it('says that a company\'s file decides the servers, where there is one', () => {
    const { repo } = world({}, { '.mcp.json': servers('tools') });
    const company = join(tmpDir('rein-company-'), 'managed-mcp.json');
    write(company, '{}');
    const lines = repoOnlySession(repo, process.env, company).said(MENU_TEXTS.en, [])!.text!.join('\n');
    expect(lines).toContain('Your company\'s file of MCP servers decides');
    expect(lines).not.toContain('tools');
  });
});

// ADR 0036, section 1: rein's own part. A mark for each file a session could take text from.
describe('the prompt of an isolated session', () => {
  const persona = (name: string, mark: string) => `---\nname: ${name}\ndescription: ${mark}\n---\n${mark}\n`;

  function marked(files: 'repository' | 'private' = 'repository') {
    const { home, repo, above } = world(LOGIN);
    const config = join(home, '.config', 'rein');
    vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
    const key = lookupProject(repo).key;
    const own = join(config, 'projects', key);
    const layers = { GLOBAL: join(config, 'personas', 'en'), PRIVATE: join(own, 'personas', 'en'), ...(files === 'repository' ? { REPO: join(repo, '.rein', 'personas', 'en') } : {}) };
    for (const [layer, folder] of Object.entries(layers)) {
      write(join(folder, 'all.md'), `MARK-${layer}-ALL`);
      write(join(folder, 'lead.md'), `MARK-${layer}-LEAD`);
    }
    write(join(config, 'personas', 'en', 'mine.md'), persona('mine', 'MARK-USER-PERSONA'));
    write(join(own, 'personas', 'en', 'hidden.md'), persona('hidden', 'MARK-PRIVATE-PERSONA'));
    write(join(repo, '.rein', 'personas', 'en', 'ours.md'), persona('ours', 'MARK-PROJECT-PERSONA'));
    write(join(own, 'preferences', 'accepted', 'a.json'), JSON.stringify({ rule: 'MARK-PREFERENCE', source: 'said', author: 'lead' }));
    const load = () => loadPersonas(builtinPersonaDir(), join(config, 'personas'), join(repo, '.rein', 'personas'), join(own, 'personas'));
    return { home, repo, above, config, own, key, load };
  }

  function promptOf(repo: string, catalog: ReturnType<typeof loadPersonas>, argv: string[], more: Partial<LaunchOptions> = {}) {
    const said: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
    const parsed = parseArgs(argv, new Set(catalog.keys()), {});
    if (parsed.action !== 'launch') throw new Error('not a launch');
    const options = { ...parsed.options, ...more };
    const used = options.repoOnly ? isolatedPersonas(catalog, options.persona) : catalog;
    const args = prepare(used, options, { cwd: repo });
    const prompt = args.find((arg) => arg.startsWith(PROMPT_FILE_PREFIX))!.slice(PROMPT_FILE_PREFIX.length);
    return { prompt, marks: [...new Set(prompt.match(/MARK-[A-Z-]+/g))].sort(), said: said.join('\n') };
  }

  it('takes what was made for this project, wherever it is kept, and says by number what was made for every project', () => {
    const { repo, load } = marked();
    const all = promptOf(repo, load(), ['--lead']);
    expect(all.marks).toEqual(expect.arrayContaining(['MARK-GLOBAL-ALL', 'MARK-GLOBAL-LEAD', 'MARK-PRIVATE-ALL', 'MARK-PRIVATE-LEAD', 'MARK-REPO-ALL', 'MARK-REPO-LEAD', 'MARK-PREFERENCE', 'MARK-USER-PERSONA', 'MARK-PRIVATE-PERSONA', 'MARK-PROJECT-PERSONA']));
    const only = promptOf(repo, load(), ['--lead'], { repoOnly: true });
    expect(only.marks).toEqual(['MARK-PREFERENCE', 'MARK-PRIVATE-ALL', 'MARK-PRIVATE-LEAD', 'MARK-PRIVATE-PERSONA', 'MARK-PROJECT-PERSONA', 'MARK-REPO-ALL', 'MARK-REPO-LEAD']);
    expect(only.said).toContain('Left out of what you keep in rein: 2 context files for every project, 1 persona.');
    expect(all.said).not.toContain('Left out of what you keep');
    // A resumed conversation is given the same.
    expect(promptOf(repo, load(), ['--lead'], { repoOnly: true,  session: 'continue', refreshPrompt: true }).marks).toEqual(only.marks);
    expect(promptOf(repo, load(), ['--lead', '--pt'], { repoOnly: true }).said).toContain('2 arquivos de contexto para todos os projetos, 1 persona.');
  });

  it('takes the context files of a project that keeps them outside the repository', () => {
    const { repo, load } = marked('private');
    expect(promptOf(repo, load(), ['--lead'], { repoOnly: true }).marks.filter((mark) => /ALL|LEAD/.test(mark))).toEqual(['MARK-PRIVATE-ALL', 'MARK-PRIVATE-LEAD']);
  });

  it('takes the main checkout\'s .rein/ in a worktree that has none', () => {
    const { repo, above, load } = marked();
    write(join(repo, '.gitignore'), '.rein/\n');
    sh(repo, 'add', '.gitignore');
    sh(repo, '-c', 'user.name=r', '-c', 'user.email=r@example.com', 'commit', '-qm', 'x');
    const worktree = join(above, 'worktree');
    sh(repo, 'worktree', 'add', '-q', worktree);
    expect(promptOf(worktree, load(), ['--lead'], { repoOnly: true }).marks).toEqual(expect.arrayContaining(['MARK-REPO-ALL', 'MARK-REPO-LEAD']));
  });

  it('takes a persona that only the user has when they name it, and says nothing of it as left out', () => {
    const { repo, load } = marked();
    const { marks, said } = promptOf(repo, load(), ['--mine'], { repoOnly: true });
    expect(marks).toContain('MARK-USER-PERSONA');
    expect(marks).not.toContain('MARK-GLOBAL-ALL');
    expect(said).not.toContain('1 persona');
  });

  it('keeps the project\'s file of a persona the user has in another language too', () => {
    const { repo, config, load } = marked();
    write(join(config, 'personas', 'pt-BR', 'ours.md'), persona('ours', 'MARK-USER-PT'));
    const kept = isolatedPersonas(load(), 'ours');
    expect([...kept.get('ours')!.variants.keys()]).toEqual(['en']);
    expect(promptOf(repo, load(), ['--ours', '--pt'], { repoOnly: true }).marks).not.toContain('MARK-USER-PT');
  });
});

// ADR 0028, section 3: the project's facts pass. rein writes the hook that gives them in a file this session does not read.
describe('the memory of an isolated session with no persona', () => {
  const entry = { hooks: [{ type: 'command', command: 'node', args: [`\${CLAUDE_PROJECT_DIR}/${SCRIPT_PATH}`] }] };
  const theirs = { hooks: [{ type: 'command', command: 'node', args: ['mine.js'] }] };
  const hooksOf = (settings: Record<string, any>) => JSON.stringify(settings.hooks?.SessionStart ?? []);

  it('comes by rein\'s own hook, and rein\'s entry is not counted as one of the user\'s', () => {
    const { repo } = world({}, { '.claude/settings.local.json': { hooks: { SessionStart: [entry] } } });
    const { settings, said } = started(repo);
    expect(hooksOf(settings)).toContain('memory-start.js');
    expect(said).not.toContain('other hook');
  });

  it('leaves out a hook of the user\'s beside it', () => {
    const { repo } = world({}, { '.claude/settings.local.json': { hooks: { SessionStart: [entry, theirs] } } });
    const { settings, said } = started(repo);
    expect(hooksOf(settings)).not.toContain('mine.js');
    expect(said).toContain('1 other hook');
  });

  it('adds nothing where rein wrote no such entry', () => {
    const { repo } = world({}, { '.claude/settings.local.json': { hooks: { SessionStart: [theirs] } } });
    expect(hooksOf(started(repo).settings)).not.toContain('memory-start.js');
  });
});
