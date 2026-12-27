import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseArgs } from '../src/args.js';
import { buildClaudeArgs, formatCommand } from '../src/command.js';
import { SETTINGS_PRIVATE_PREFIX, shownSettings } from '../src/connection.js';
import { absoluteRulePath, managedMcpFile } from '../src/claude-settings.js';
import { prepare, withSettingsFile } from '../src/launch.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import type { LaunchOptions } from '../src/options.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import type { ProfileSession } from '../src/profile-session.js';
import { checkSessionProject, describeSessionProject } from '../src/project-connection.js';
import { repoOnlySession } from '../src/repo-only.js';
import { parseTeamArgs } from '../src/team/args.js';
import { POSIX_MODES, stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0028, step 1: a single session of `--repo-only`, from rein's arguments to claude's. Every key is a fake one.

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
  const parsed = parseArgs(['--plain', '--repo-only', ...argv], new Set(catalog.keys()), {});
  if (parsed.action !== 'launch') throw new Error('not a launch');
  return parsed.options;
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
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('rein --repo-only, the command line', () => {
  it('is rein\'s own flag, and no argument of claude', () => {
    expect(options(['-p', 'hi'])).toMatchObject({ repoOnly: true, passthrough: ['-p', 'hi'] });
    expect(parseArgs(['--plain'], new Set(), {})).not.toHaveProperty('options.repoOnly');
    // After `--` nothing is rein's to judge.
    expect(options(['--', '--setting-sources']).passthrough).toEqual(['--', '--setting-sources']);
  });

  it.each([
    [['--repo-only', '--setting-sources', 'user'], '--setting-sources cannot be used together'],
    [['--repo-only', '--setting-sources=project'], '--setting-sources cannot be used together'],
    [['--repo-only', '-i'], '--interactive cannot be used together'],
    [['--repo-only', 'team'], 'not available for a team'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseArgs(argv, new Set(catalog.keys()), {})).toThrow(message);
  });

  it.each([[['--repo-only']], [['my-team', '--repo-only']], [['--members', 'developer', '--repo-only']]])('is refused by rein team %j', (argv) => {
    expect(() => parseTeamArgs(argv, {})).toThrow('not available for a team');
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

describe('the settings of a --repo-only session', () => {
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

  it('leave a session with nothing to hide as it is, which may go to the background', () => {
    const { repo } = world({ enabledPlugins: { x: true } });
    const { value } = started(repo, ['--bg']);
    expect(value.startsWith('{')).toBe(true);
  });

  it.each(['--bg', '--background', '--tmux'])('refuse %s when they hold a key', (flag) => {
    const { repo } = world(LOGIN);
    expect(() => started(repo, [flag])).toThrow(`${flag} cannot be used with --repo-only`);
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
    expect(() => started(repo, ['--bg'])).toThrow('--bg cannot be used with --repo-only');
  });

  it.each([
    { env: { ANTHROPIC_BASE_URL: 'https://gateway.example.com/v1?key=ghp_FAKEinArule' } },
    { allowedHttpHookUrls: ['https://hooks.example.com/ghp_FAKEinArule'] },
  ])('neither pass %j on the command line nor print it', (settings) => {
    const { repo } = world(settings);
    const { args, value } = started(repo);
    expect(value.startsWith(SETTINGS_PRIVATE_PREFIX)).toBe(true);
    expect(formatCommand('claude', args)).not.toContain('ghp_FAKEinArule');
  });

  it('keep any setting of the user\'s off the command line, a harmless one too', () => {
    const { repo } = world({ cleanupPeriodDays: 3 });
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

describe('what the start of a --repo-only session says', () => {
  const hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [] }], Stop: [{ hooks: [] }] };
  const user = { env: { MY_TOKEN: KEY }, hooks, outputStyle: 'x' };
  const servers = (...names: string[]) => ({ mcpServers: Object.fromEntries(names.map((name) => [name, { command: 'x' }])) });

  it('names what was left out, by kind and number, and no value', () => {
    const { repo, above } = world(user, { '.mcp.json': servers('tools', 'odd\u001b[2J'), 'sub/.mcp.json': servers('deeper') });
    write(join(above, '.mcp.json'), JSON.stringify(servers('outside')));
    // rein's own `--plugin-dir` is not one the user typed.
    const { said } = started(join(repo, 'sub'), ['--add-dir', '/x'], { passthrough: ['--plugin-dir', '/hub', '--add-dir', '/x'] }, ['--add-dir', '/x']);
    expect(said.split('\n')).toEqual([
      expect.stringContaining('Only this repository (--repo-only)'),
      'rein: left out of your settings: outputStyle, 1 environment variable, 1 other hook',
      'rein: these hooks of yours no longer protect you here: PreToolUse (Bash)',
      'rein: MCP servers of the repository, all left out for now: deeper, tools, odd?[2J',
      'rein: kept, as you typed them: --add-dir',
    ]);
    expect(said).not.toContain(KEY);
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
    expect(() => started(join(repo, folder))).toThrow(/^[^\n\u001b\u009b\u202e]*stands for\.$/);
  });

  it('says so of a resumed conversation, and of a "!" pattern beside rein\'s', () => {
    const { repo } = world({}, { '.claude/settings.json': { claudeMdExcludes: ['!/a/**'] } });
    const { said } = started(repo, ['--continue']);
    expect(said).toContain('a pattern that starts with "!"');
    expect(said).toContain('this conversation is resumed');
    expect(started(repo).said).not.toContain('resumed');
  });

  it('says it in the language of the session', () => {
    const { repo } = world(user);
    const { said } = started(repo, ['--pt']);
    expect(said).toContain('Só este repositório (--repo-only)');
    expect(said).toContain('deixado de fora das suas configurações: outputStyle, 1 variável de ambiente, 1 outro hook');
    expect(said).toContain('estes hooks seus deixam de proteger você aqui: PreToolUse (Bash)');
  });

  it('says that a company\'s file decides the servers, where there is one', () => {
    const { repo } = world({}, { '.mcp.json': servers('tools') });
    const company = join(tmpDir('rein-company-'), 'managed-mcp.json');
    write(company, '{}');
    const lines = repoOnlySession(repo, process.env, company).lines(MENU_TEXTS.en, []).join('\n');
    expect(lines).toContain('your company\'s file of MCP servers decides');
    expect(lines).not.toContain('tools');
  });
});
