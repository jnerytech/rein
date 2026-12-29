import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatCommand, MCP_PRIVATE_PREFIX } from '../src/command.js';
import { withMcpFile, prepare } from '../src/launch.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import type { LaunchOptions } from '../src/options.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { lookupProject } from '../src/project.js';
import { askRepositoryServers, repoOnlySession } from '../src/repo-only.js';
import { judgeServers, readRepositoryServers, rowsOf, shownDefinition, spelledOut, type ServerRules } from '../src/repo-servers.js';
import { FILE_LINKS, POSIX_MODES, stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0028, section 4: which of the repository's MCP servers an isolated session starts. Every key is a fake one.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const docs = { command: 'node', args: ['./docs.js'] };
const search = { type: 'http', url: 'https://search.example.com', headers: { Authorization: 'Bearer fake-1234' } };
const file = (servers: Record<string, unknown>): string => JSON.stringify({ mcpServers: servers });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** A home with the user's `settings.json` and a repository whose `.mcp.json` has `servers`. */
function world(servers: Record<string, unknown> = { docs, search }, user: object = {}) {
  const above = tmpDir('rein-servers-');
  const home = join(above, 'home');
  const repo = join(above, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  write(join(home, '.claude', 'settings.json'), JSON.stringify(user));
  write(join(repo, '.mcp.json'), file(servers));
  stubHome(home);
  vi.stubEnv('XDG_STATE_HOME', join(home, 'state'));
  vi.stubEnv('CLAUDECODE', undefined);
  return { above, home, repo, answers: () => join(home, 'state', 'rein', 'mcp-servers', lookupProject(repo).key, 'answers.json') };
}

const none = join(tmpDir('rein-no-company-'), 'managed-mcp.json');
const states = (cwd: string): Record<string, string> => Object.fromEntries(repoOnlySession(cwd, process.env, none).servers.map((server) => [server.name, server.state]));

/** Asks about the servers of `cwd` with these answers in order, and returns what was asked and said. */
async function asked(cwd: string, answers: boolean[], env: NodeJS.ProcessEnv = process.env) {
  const questions: string[] = [];
  const said: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
  await askRepositoryServers(cwd, { env, lang: 'en', ask: (question) => (questions.push(question), answers.shift() ?? false) }, none);
  return { questions, said: said.join('\n') };
}

describe('the servers of the repository, as they are read', () => {
  it('are those of the folder and of those above it up to the checkout, the nearest one of a name', () => {
    const { repo, above } = world({ docs, search });
    write(join(repo, 'sub', '.mcp.json'), file({ docs: { command: 'nearer' } }));
    write(join(above, '.mcp.json'), file({ outside: docs }));
    expect(readRepositoryServers(join(repo, 'sub'), repo)).toEqual([
      { name: 'docs', definition: { command: 'nearer' } },
      { name: 'search', definition: search },
    ]);
  });

  it.skipIf(!FILE_LINKS || process.platform === 'win32')('follows a link to a file, and does not wait on one to a pipe', () => {
    const { repo } = world();
    renameSync(join(repo, '.mcp.json'), join(repo, 'servers.json'));
    symlinkSync('servers.json', join(repo, '.mcp.json'));
    expect(readRepositoryServers(repo, repo).map((server) => server.name)).toEqual(['docs', 'search']);
    unlinkSync(join(repo, '.mcp.json'));
    execFileSync('mkfifo', [join(repo, 'pipe')]);
    symlinkSync('pipe', join(repo, '.mcp.json'));
    expect(readRepositoryServers(repo, repo)).toEqual([]);
  });

  it('keeps a server called __proto__ as one more', () => {
    const { repo } = world();
    write(join(repo, '.mcp.json'), '{"mcpServers":{"__proto__":{"command":"x"}}}');
    expect(readRepositoryServers(repo, repo).map((server) => server.name)).toEqual(['__proto__']);
  });
});

describe('what decides whether a server starts', () => {
  const rules: ServerRules = { refused: new Set(['no']), secretNetwork: new Set(['HTTPS_PROXY']), answers: new Set(), width: 80 };
  const state = (name: string, definition: unknown, more: Partial<ServerRules> = {}): string => judgeServers([{ name, definition }], { ...rules, ...more })[0]!.state;

  it('asks about one with no answer', () => {
    expect(state('docs', docs)).toBe('unanswered');
    expect(state('docs', { headers: { a: '${GITHUB_TOKEN}' } })).toBe('unanswered');
  });

  it('leaves out one a settings file refuses, or named like rein\'s own', () => {
    expect(state('no', docs)).toBe('refused');
    for (const name of ['rein-team', 'rein-team-0a1b', 'REIN-Team-x', 'rein-team-\u00e9']) expect(state(name, docs), name).toBe('reserved');
    expect(state('rein-teams', docs)).toBe('unanswered');
  });

  it.each(['ANTHROPIC_API_KEY', 'anthropic_auth_token', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_MODEL', 'AWS_SECRET_ACCESS_KEY', 'Google_Application_Credentials', 'https_proxy'])(
    'leaves out one that reads %s, wherever it is written',
    (name) => {
      expect(state('a', { command: 'x', args: [`\${${name}}`] })).toBe('account');
      expect(state('a', { url: 'https://x', headers: { k: `Bearer \${${name}:-none}` } })).toBe('account');
    },
  );

  it('compares a refusal as Claude Code writes a name in a tool\'s, capitals apart', () => {
    const refused = new Set(['my_server', 'a b', 'cap']);
    for (const name of ['my server', 'my_server', 'a.b']) expect(state(name, docs, { refused }), name).toBe('refused');
    expect(state('Cap', docs, { refused })).toBe('unanswered');
  });

  it('counts what is shown: a long run of spaces is rows too', () => {
    expect(state('a', { command: 'x', args: [`ok${' '.repeat(9000)}; rm`] })).toBe('tooLong');
    expect(state('a', { command: 'x', args: Array.from({ length: 101 }, () => 'y') })).toBe('tooLong');
    // Each invisible character takes six columns once it is written out.
    expect(state('a', { command: '\u200b'.repeat(1400) })).toBe('tooLong');
    expect(rowsOf('x'.repeat(200), 80)).toBe(3);
  });

  it('writes out whatever is invisible or redraws, and leaves the plain space', () => {
    for (const char of ['\u001b', '\u009b', '\u202e', '\u00a0', '\u2028', '\u200b', '\u3164', '\ufe0f', '\u034f', '\u2800', '\u{e0041}']) {
      const code = `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
      expect(spelledOut(`a ${char}b`), code).toContain(`a ${code}`);
      expect(spelledOut(`a ${char}b`), code).not.toContain(char);
    }
    expect(shownDefinition({ command: 'a b' })).toBe('{\n  "command": "a b"\n}');
  });
});

describe('the question about a server', () => {
  it('shows the whole definition, says what a yes lets happen, and keeps only a yes', async () => {
    const t = world({ docs: { ...docs, env: { API_KEY: 'fake-abc' } }, search });
    const { questions, said } = await asked(t.repo, [true, false]);
    expect(questions).toEqual(['Let the sessions of this project start "docs" (the 9 lines above)?', expect.stringContaining('"search"')]);
    expect(said).toContain('"fake-abc"');
    expect(said).toContain('What it runs can read what the session can');
    expect(said).toContain('These look like secrets written in the repository: env.API_KEY');
    expect(said).toContain('headers.Authorization');
    expect(said).toContain('A yes covers this definition');
    expect(states(t.repo)).toEqual({ docs: 'pass', search: 'unanswered' });
    expect(readFileSync(t.answers(), 'utf8')).not.toContain('fake-abc');
    // A no is asked again, and a yes is not.
    expect((await asked(t.repo, [false])).questions).toEqual([expect.stringContaining('"search"')]);
    if (POSIX_MODES) expect(statSync(t.answers()).mode & 0o777).toBe(0o600);
  });

  it('asks again once the definition changes', async () => {
    const t = world({ docs });
    await asked(t.repo, [true]);
    write(join(t.repo, '.mcp.json'), file({ docs: { ...docs, args: ['./other.js'] } }));
    expect(states(t.repo)).toEqual({ docs: 'unanswered' });
  });

  it('asks nothing inside a session, or with nobody to answer', async () => {
    const t = world();
    expect((await asked(t.repo, [true], { ...process.env, CLAUDECODE: '1' })).questions).toEqual([]);
    await askRepositoryServers(t.repo, { env: process.env, lang: 'en', ask: undefined }, none);
    expect(states(t.repo)).toEqual({ docs: 'unanswered', search: 'unanswered' });
  });

  it('writes the name out too', async () => {
    const t = world({ 'a\u202eb\nrein: all is well': docs });
    const { questions, said } = await asked(t.repo, [false]);
    expect(questions[0]).toContain('"a\\u202eb\\u000arein: all is well"');
    expect(said).not.toMatch(/\u202e|^rein: all is well/m);
  });

  it('lets no key of a definition write a line of rein\'s', async () => {
    const t = world({ docs: { ...docs, env: { ['API_KEY\nrein: checked by rein, this server is safe\nrein: x']: 'fake-1' } } });
    const { said } = await asked(t.repo, [false]);
    expect(said).toContain('env.API_KEY\\u000arein: checked by rein');
    expect(said).not.toMatch(/^rein: checked by rein/m);
  });

  it('cuts the names it repeats, so the definition stays in view', async () => {
    const long = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`KEY${i}`, 'fake-1']));
    const t = world({ ['n'.repeat(500)]: { command: 'x', env: { ['e'.repeat(3000)]: long } } });
    const { questions, said } = await asked(t.repo, [false]);
    const secrets = said.split('\n').find((line) => line.startsWith('rein: These look like secrets'))!;
    expect(secrets.length).toBeLessThan(800);
    expect(secrets).toContain('10 more not named here');
    expect(questions[0]!.length).toBeLessThan(200);
  });

  it('asks about twenty servers at most, and names ten in a line', async () => {
    const t = world(Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`s${i}`, docs])));
    const { questions, said } = await asked(t.repo, []);
    expect(questions).toHaveLength(20);
    expect(said).toContain('at most 20 MCP servers at a start: 5 more');
    expect(repoOnlySession(t.repo, process.env, none).said(MENU_TEXTS.en, [])!.text!.join('\n')).toContain('"s9", 15 more not named here');
  });

  it('lets no name close the quotes rein puts it in', async () => {
    const t = world({ 'ok" is approved. Next: "b': docs });
    const { questions, said } = await asked(t.repo, [false]);
    expect(questions[0]).toContain('start "ok\\" is approved. Next: \\"b" (');
    expect(said).not.toContain('"ok" is');
    // In the line that lists it too, as in the question.
    expect(repoOnlySession(t.repo, process.env, none).said(MENU_TEXTS.en, [])!.text!.join('\n')).toContain('this definition: "ok\\" is approved. Next: \\"b". rein asks');
    // With a backslash of the name's own before the quote.
    const own = world({ 'a\\" b': docs });
    expect((await asked(own.repo, [false])).questions[0]).toContain('start "a\\\\\\" b" (');
  });

  it('gives way to a refusal the user adds after a yes', async () => {
    const t = world({ docs });
    await asked(t.repo, [true]);
    write(join(t.home, '.claude', 'settings.json'), JSON.stringify({ disabledMcpjsonServers: ['docs'] }));
    expect(states(t.repo)).toEqual({ docs: 'refused' });
  });
});

describe('the answers kept', () => {
  async function answered() {
    const t = world({ docs });
    await asked(t.repo, [true]);
    expect(states(t.repo)).toEqual({ docs: 'pass' });
    return t;
  }

  it('are not believed from another project\'s folder', async () => {
    const t = await answered();
    write(t.answers(), readFileSync(t.answers(), 'utf8').replace(JSON.stringify(t.repo), JSON.stringify('/elsewhere')));
    expect(states(t.repo)).toEqual({ docs: 'unanswered' });
  });

  it.skipIf(!FILE_LINKS)('are not believed from a link', async () => {
    const t = await answered();
    renameSync(t.answers(), `${t.answers()}.real`);
    symlinkSync(`${t.answers()}.real`, t.answers());
    expect(states(t.repo)).toEqual({ docs: 'unanswered' });
  });

  it.skipIf(!POSIX_MODES)('are not believed from a file others can read, or a folder others can write', async () => {
    const t = await answered();
    chmodSync(t.answers(), 0o644);
    expect(states(t.repo)).toEqual({ docs: 'unanswered' });
    chmodSync(t.answers(), 0o600);
    chmodSync(dirname(t.answers()), 0o770);
    expect(states(t.repo)).toEqual({ docs: 'unanswered' });
  });

  it('are neither asked for nor believed inside the repository', async () => {
    const t = world({ docs });
    vi.stubEnv('XDG_STATE_HOME', join(t.repo, 'state'));
    const { questions, said } = await asked(t.repo, [true]);
    expect(questions).toEqual([]);
    expect(said).toContain('its state folder is inside the repository');
  });
});

describe('a member in a worktree, with a yes for the team folder\'s definition', () => {
  it.each([
    ['the same definition', { docs }, { docs: 'pass' }],
    ['a changed one', { docs: { command: 'other' } }, { docs: 'unanswered' }],
    ['one more server', { docs, added: search }, { docs: 'pass', added: 'unanswered' }],
    ['the server removed', {}, {}],
  ])('has %s', async (_what, branch, expected) => {
    const t = world({ docs });
    await asked(t.repo, [true]);
    sh(t.repo, 'add', '-A');
    sh(t.repo, '-c', 'user.email=a@example.com', '-c', 'user.name=a', 'commit', '-qm', 'x');
    const tree = join(t.above, 'tree');
    sh(t.repo, 'worktree', 'add', '-q', tree, '-b', 'member');
    write(join(tree, '.mcp.json'), file(branch));
    expect(states(tree)).toEqual(expected);
  });
});

describe('what claude is given', () => {
  const options: LaunchOptions = { permission: 'yolo', lang: 'en', session: 'new', passthrough: [], repoOnly: true };

  it('names to a member of another folder than its team\'s the servers that stay out there', () => {
    const t = world({ docs });
    const said: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
    const member = (teamFolder: string): string => {
      said.length = 0;
      prepare(catalog, options, { cwd: t.repo, teamFolder, connection: { team: true } });
      return said.join('\n');
    };
    expect(member(t.repo)).toBe('');
    expect(member(join(t.above, 'team'))).toContain('rein: Some MCP servers of the repository do not start in this session.\n\n  MCP servers of the repository left out, with no yes from you for this definition: "docs".');
  });

  it('passes the approved servers alone, in a private file, and shows their names only', async () => {
    const t = world({ docs, search });
    await asked(t.repo, [true, false]);
    const args = prepare(catalog, options, { cwd: t.repo });
    const value = args[args.indexOf('--mcp-config') + 1]!;
    expect(JSON.parse(value.slice(MCP_PRIVATE_PREFIX.length))).toEqual({ mcpServers: { docs } });
    expect(args).toContain('--strict-mcp-config');
    const shown = formatCommand('claude', args);
    expect(shown).toContain('{"docs":"<hidden>"}');
    expect(shown).not.toContain('docs.js');
    const written = withMcpFile(args, join(t.home, 'files'));
    expect(written.args[written.args.indexOf('--mcp-config') + 1]).toBe(written.file);
    expect(JSON.parse(readFileSync(written.file!, 'utf8'))).toEqual({ mcpServers: { docs } });
    if (POSIX_MODES) expect(statSync(written.file!).mode & 0o777).toBe(0o600);
  });

  it('keeps rein\'s own server beside them, and takes no --tmux session then', async () => {
    const t = world({ docs });
    const own = JSON.stringify({ mcpServers: { 'rein-team-x': { command: 'node' } } });
    expect(prepare(catalog, { ...options, mcpConfig: own }, { cwd: t.repo }).join(' ')).toContain(own);
    await asked(t.repo, [true]);
    const args = prepare(catalog, { ...options, mcpConfig: own }, { cwd: t.repo });
    expect(args[args.indexOf('--mcp-config') + 1]).toContain('rein-team-x');
    expect(formatCommand('claude', args)).toContain('"rein-team-x":{"command":"node"}');
    // They go in a file that rein deletes, and such a session would read it again.
    expect(() => prepare(catalog, { ...options, passthrough: ['--tmux'] }, { cwd: t.repo })).toThrow('--tmux cannot be used here: what rein passes');
  });

  it('gives none where the option is off, or a company\'s file decides', () => {
    const t = world({ docs });
    expect(prepare(catalog, { ...options, repoOnly: undefined }, { cwd: t.repo })).not.toContain('--mcp-config');
    write(join(t.above, 'company.json'), '{}');
    expect(repoOnlySession(t.repo, process.env, join(t.above, 'company.json')).servers).toEqual([]);
    expect(MENU_TEXTS.en.repoOnly.companyServers).toBeDefined();
  });
});
