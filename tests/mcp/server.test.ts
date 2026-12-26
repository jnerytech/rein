import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script, without types.
import { bundleSdk } from '../../scripts/bundle-sdk.mjs';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0020: the built `rein mcp` as a child process, as a client starts it, with the SDK bundled.

const root = resolve(import.meta.dirname, '..', '..');
// Inside the repository, so the built code finds the dependencies of rein.
const built = join(root, 'node_modules', '.cache', `rein-mcp-test-${process.pid}`);
const cli = join(built, 'dist', 'cli.js');
const hook = join(built, 'loaded.mjs');

beforeAll(async () => {
  mkdirSync(built, { recursive: true });
  copyFileSync(join(root, 'package.json'), join(built, 'package.json'));
  // What rein reads beside `dist/` to give a persona.
  for (const folder of ['personas', 'blocks']) cpSync(join(root, folder), join(built, folder), { recursive: true });
  execFileSync(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(root, 'tsconfig.build.json'), '--outDir', join(built, 'dist')]);
  await bundleSdk(join(built, 'dist'));
  // Says which of rein's MCP modules a command loads.
  writeFileSync(hook, "import { registerHooks } from 'node:module';\nregisterHooks({ load(url, context, next) { if (url.includes('/mcp/')) process.stderr.write(`loaded ${url}\\n`); return next(url, context); } });\n");
}, 120_000);
afterAll(() => rmSync(built, { recursive: true, force: true }));

/** A state folder with a team in each of the projects `shop` and `bank`. */
function world() {
  const base = realpathSync(tmpDir('rein-mcp-'));
  const env = { PATH: process.env.PATH ?? '', HOME: base, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config') };
  const teams = join(env.XDG_STATE_HOME, 'rein', 'teams');
  mkdirSync(teams, { recursive: true });
  for (const name of ['shop', 'bank']) {
    mkdirSync(join(base, name));
    const run = `${name}-team-01`;
    writeFileSync(join(teams, `${run}.json`), JSON.stringify({ schemaVersion: 7, run, team: 'team', cwd: join(base, name), startedAt: '2026-12-22T09:00:00.000Z', lead: { persona: 'lead', session: `${run}-lead-01` }, members: [], options: { lang: 'en', workDir: join(teams, run) }, stoppedAt: null }));
  }
  return { base, env, teams };
}

type Request = { id?: number; method: string; params?: object };

const LEGACY: Request[] = [
  { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
  { method: 'notifications/initialized' },
];
const ENVELOPE = {
  _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} },
};
const tool = (id: number, name: string, args: object = {}): Request => ({ id, method: 'tools/call', params: { name, arguments: args } });
/** The same requests as the protocol of 2026 sends them: no handshake, an envelope in each. */
const modern = (requests: Request[]): Request[] => [{ id: 1, method: 'server/discover', params: ENVELOPE }, ...requests.map((r) => ({ ...r, params: { ...r.params, ...ENVELOPE } }))];

/** Runs `rein mcp`, sends the requests, closes its input, and gives what it wrote and how it ended. */
function serve(env: Record<string, string>, requests: Request[], args: string[] = [], nodeArgs: string[] = []) {
  const input = requests.map((r) => `${JSON.stringify({ jsonrpc: '2.0', ...r })}\n`).join('');
  const run = spawnSync(process.execPath, [...nodeArgs, cli, 'mcp', ...args], { cwd: env.HOME, env, input, encoding: 'utf8', timeout: 30_000 });
  const lines = run.stdout.split('\n').filter(Boolean);
  const answers = lines.map((line) => JSON.parse(line) as { jsonrpc: string; id: number; result?: { content?: { text: string }[]; isError?: boolean; tools?: { name: string }[] } });
  const text = (id: number): string => answers.find((a) => a.id === id)?.result?.content?.[0]?.text ?? '';
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, answers, text };
}

describe.each([
  ['the protocol of 2025', (requests: Request[]) => [...LEGACY, ...requests]],
  ['the protocol of 2026', modern],
])('rein mcp with %s', (_what, speak) => {
  it('answers its tools with protocol alone, and ends when its input closes', () => {
    const w = world();
    const run = serve(w.env, speak([{ id: 2, method: 'tools/list' }, tool(3, 'list_teams'), tool(4, 'team_status', { team: 'shop-team-01' }), tool(5, 'read_board', { team: 'shop-team-01' })]));
    expect(run.status).toBe(0);
    expect(run.answers.map((a) => a.jsonrpc)).toEqual(Array(run.answers.length).fill('2.0'));
    expect(run.answers.find((a) => a.id === 2)?.result?.tools?.map((t) => t.name)).toEqual(['list_teams', 'team_status', 'read_board', 'list_personas', 'read_persona']);
    expect(JSON.parse(run.text(3)).teams.map((t: { name: string }) => t.name).sort()).toEqual(['bank-team-01', 'shop-team-01']);
    expect(JSON.parse(run.text(4))).toMatchObject({ name: 'shop-team-01', project: 'shop' });
    expect(run.text(5)).toBe('This team has no board that rein can show. (board_unavailable)');
    expect(run.stderr).toBe('rein mcp: read_board: board_unavailable\n');
  });

  it('shows only the teams of --only, and a hidden one as a missing one', () => {
    const w = world();
    const run = serve(w.env, speak([tool(2, 'list_teams'), tool(3, 'team_status', { team: 'bank-team-01' }), tool(4, 'team_status', { team: 'none-team-01' })]), ['--only', join(w.base, 'shop')]);
    expect(JSON.parse(run.text(2)).teams.map((t: { name: string }) => t.name)).toEqual(['shop-team-01']);
    expect(run.text(3)).toBe(run.text(4));
    expect(run.text(3)).toBe('No team with that name. (no_team)');
  });
});

describe.each([
  ['the protocol of 2025', (requests: Request[]) => [...LEGACY, ...requests]],
  ['the protocol of 2026', modern],
])('the personas with %s', (_what, speak) => {
  const get = (id: number, name: string, args?: object): Request => ({ id, method: 'prompts/get', params: { name, ...(args ? { arguments: args } : {}) } });

  it('gives each as a prompt with the text of read_persona, and no description of a file', () => {
    const w = world();
    const folder = join(w.env.XDG_CONFIG_HOME, 'rein', 'personas', 'en');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'poet.md'), '---\nname: poet\ndescription: MARKED description\n---\nYou are the poet.\n');
    const run = serve(w.env, speak([
      { id: 2, method: 'prompts/list' },
      { id: 3, method: 'tools/list' },
      tool(4, 'read_persona', { persona: 'developer', language: 'pt-BR' }),
      get(5, 'developer', { language: 'pt-BR' }),
      tool(6, 'read_persona', { persona: 'poet' }),
      get(7, 'poet'),
      get(8, 'developer', {}),
      get(12, 'developer', { language: '' }),
      get(13, 'persona-creator'),
      get(9, 'developer', { language: 'xx-nothing' }),
      get(10, 'lead'),
      tool(11, 'list_personas'),
    ]));
    const answer = (id: number) => run.answers.find((a) => a.id === id) as unknown as { result?: { prompts?: { name: string; description: string; arguments?: { name: string; required: boolean }[] }[]; messages?: { role: string; content: { type: string; text: string } }[] }; error?: { message: string } };
    const prompts = answer(2).result!.prompts!;
    expect(prompts.map((p) => p.name)).toContain('poet');
    expect(prompts.map((p) => p.name)).not.toContain('lead');
    expect(prompts.map((p) => p.name)).not.toContain('persona-creator');
    expect(prompts.find((p) => p.name === 'poet')!.arguments).toEqual([expect.objectContaining({ name: 'language', required: false })]);
    expect(JSON.stringify([answer(2), answer(3)])).not.toContain('MARKED');
    for (const id of [5, 7, 8]) expect([id, answer(id)?.error]).toEqual([id, undefined]);
    for (const [fromTool, fromPrompt] of [[4, 5], [6, 7]] as const) {
      expect(answer(fromPrompt).result!.messages).toEqual([{ role: 'user', content: { type: 'text', text: (JSON.parse(run.text(fromTool)) as { text: string }).text } }]);
    }
    expect(answer(8).result!.messages![0]!.content.text).not.toContain('Reply to the user');
    expect(answer(9).error!.message).toContain('bad_language');
    expect(answer(10).error).toBeDefined();
    expect(answer(13).error).toBeDefined();
    expect(answer(12).result).toEqual(answer(8).result);
    expect(run.text(11)).toContain('MARKED description');
    expect(run.stdout).not.toContain(w.base);
  });
});

describe.skipIf(process.platform === 'win32')('a persona folder that a member could fill', () => {
  it('leaves the server and the other personas working, and writes a code alone', () => {
    const w = world();
    const folder = join(w.env.XDG_CONFIG_HOME, 'rein', 'personas', 'en');
    mkdirSync(folder, { recursive: true });
    const own = (name: string) => `---\nname: ${name}\ndescription: d\n---\nYou are ${name}.\n`;
    writeFileSync(join(folder, 'poet.md'), own('poet'));
    // A name that an object has already: the SDK keeps its prompts in one.
    writeFileSync(join(folder, 'constructor.md'), own('constructor'));
    writeFileSync(join(folder, 'bare.md'), 'SECRET no header');
    mkdirSync(join(folder, 'old.md'));
    writeFileSync(join(w.base, 'elsewhere.md'), own('linked'));
    symlinkSync(join(w.base, 'elsewhere.md'), join(folder, 'linked.md'));
    execFileSync('mkfifo', [join(folder, 'piped.md')]);
    const run = serve(w.env, [...LEGACY, { id: 2, method: 'prompts/list' }, tool(3, 'read_persona', { persona: 'constructor' }), tool(4, 'list_teams')]);
    expect(run.status).toBe(0);
    const names = (run.answers.find((a) => a.id === 2) as unknown as { result: { prompts: { name: string }[] } }).result.prompts.map((p) => p.name);
    expect(names).toContain('poet');
    expect(names).toContain('developer');
    for (const name of ['linked', 'piped', 'bare', 'constructor']) expect(names).not.toContain(name);
    expect(run.text(3)).toContain('You are constructor.');
    expect(run.text(4)).toContain('shop-team-01');
    expect(`${run.stdout}${run.stderr}`).not.toContain('SECRET');
    expect(run.stderr).not.toContain(w.base);
    expect([...new Set(run.stderr.split('\n').filter(Boolean))].sort()).toEqual(['rein mcp: personas: no_prompt', 'rein mcp: personas: refused', 'rein mcp: personas: unreadable']);
  });
});

describe('rein mcp with a bad option', () => {
  const list = [...LEGACY, tool(2, 'list_teams')];

  it.each([
    ['--only with no value', () => ['--only']],
    ['--only followed by an option', () => ['--only', '--only']],
    ['an empty value', () => ['--only', '']],
    ['an empty value after =', () => ['--only=']],
    ['a relative path', () => ['--only', 'shop']],
    ['a folder that does not exist', (base: string) => ['--only', join(base, 'gone')]],
    ['a file', (base: string) => ['--only', join(base, 'state', 'rein', 'teams', 'shop-team-01.json')]],
    ['a bad value beside a good one', (base: string) => ['--only', join(base, 'shop'), '--only', join(base, 'gone')]],
    ['an unknown option', () => ['--allow', 'stop']],
    ['a word', () => ['shop']],
  ])('stops before it answers anything: %s', (_what, args) => {
    const w = world();
    const run = serve(w.env, list, args(w.base));
    expect(run.status).not.toBe(0);
    expect(run.status).not.toBeNull();
    expect(run.stdout).toBe('');
    expect(run.stderr).toMatch(/--only|Unknown option/);
    expect(run.stderr).not.toContain('team-01"');
  });
});

describe('rein mcp and what files hold', () => {
  it('puts nothing of a broken record on standard error', () => {
    const w = world();
    writeFileSync(join(w.teams, 'shop-team-01.json'), '{"run":"shop-team-01","key":"secretmarker","cwd":"/secretmarker",');
    const run = serve(w.env, [...LEGACY, tool(2, 'team_status', { team: 'shop-team-01' }), tool(3, 'read_board', { team: 'shop-team-01' }), tool(4, 'list_teams')]);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('rein mcp: team_status: record_unreadable\nrein mcp: read_board: record_unreadable\n');
    expect(run.stdout).not.toContain('secretmarker');
  });
});

// A member can put a named pipe where rein or git reads a file: a plain read of it waits for a writer for ever, and the server
// with it, for every team.
describe.skipIf(process.platform === 'win32')('a named pipe in the way of a query', () => {
  /** `shop` as a repository with its board in `.rein/runs/`, and a tmux team member, so a query reads and runs all it can. */
  function repoWorld() {
    const w = world();
    const shop = join(w.base, 'shop');
    execFileSync('git', ['init', '-q', shop]);
    const dir = join(shop, '.rein', 'runs', 'shop-team-01');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'board.md'), 'the board');
    writeFileSync(join(w.teams, 'shop-team-01.json'), JSON.stringify({ schemaVersion: 7, run: 'shop-team-01', team: 'team', cwd: shop, startedAt: '2026-12-22T09:00:00.000Z', lead: { persona: 'lead', session: 'shop-team-01-lead-01' }, members: [], options: { lang: 'en', workDir: dir, board: join(dir, 'board.md') }, stoppedAt: null }));
    return w;
  }
  const queries = [...LEGACY, tool(2, 'list_teams'), tool(3, 'team_status', { team: 'shop-team-01' }), tool(4, 'read_board', { team: 'shop-team-01' })];
  const pipe = (base: string, file: string) => {
    mkdirSync(dirname(join(base, file)), { recursive: true });
    rmSync(join(base, file), { force: true });
    execFileSync('mkfifo', [join(base, file)]);
  };

  it('has a board to answer with, without one', () => {
    expect(serve(repoWorld().env, queries).text(4)).toContain('the board');
  });

  it('gives a tmux that does not answer its time, and says no session is known to be down', () => {
    const w = repoWorld();
    const record = join(w.teams, 'shop-team-01.json');
    const run = JSON.parse(readFileSync(record, 'utf8')) as { members: object[] };
    run.members = [{ name: 'developer-01', persona: 'developer', session: 'shop-team-01-developer-01', host: { kind: 'tmux', id: 'rein-shop-team-01-developer-01' }, addedAt: '2026-12-22T09:00:00.000Z' }];
    writeFileSync(record, JSON.stringify(run));
    mkdirSync(join(w.base, 'bin'));
    writeFileSync(join(w.base, 'bin', 'tmux'), '#!/bin/sh\nexec sleep 60\n', { mode: 0o755 });
    const served = serve({ ...w.env, PATH: `${join(w.base, 'bin')}:${w.env.PATH}` }, [...LEGACY, tool(3, 'team_status', { team: 'shop-team-01' })]);
    expect(served.status).toBe(0);
    expect((JSON.parse(served.text(3)) as { sessions: { state: string }[] }).sessions.map((one) => one.state)).toEqual(['unknown', 'unknown']);
  }, 40_000);

  it.each([
    'shop/.rein/config.json',
    'shop/.rein/.gitignore',
    'shop/.rein/board/.gitignore',
    'shop/.rein/boards/.gitignore',
    'shop/.rein/specs/.gitignore',
    'shop/.rein/runs/.gitignore',
    'config/rein/projects/any-00000000/project.json',
    '.claude/sessions/1.json',
    // What git reads: rein gives git a time to answer in.
    'shop/.git/config',
    'shop/.git/HEAD',
    'shop/.git/index',
    'shop/.gitignore',
  ])('does not hold the server: %s', (file) => {
    const w = repoWorld();
    pipe(w.base, file);
    const run = serve(w.env, queries);
    expect(run.status).toBe(0);
    expect(run.answers.map((a) => a.id).sort()).toEqual([1, 2, 3, 4]);
  }, 40_000);
});

// ADR 0020, step 1c. Git and the program standing in for claude are in `/usr/bin`, which the filter of PATH keeps anywhere.
describe.skipIf(process.platform === 'win32')('rein mcp config', () => {
  function configWorld() {
    const w = world();
    const env = { ...w.env, PATH: '/usr/bin:/bin', REIN_CLAUDE_BIN: '/usr/bin/true', CLAUDE_CONFIG_DIR: join(w.base, 'claude'), WSL_DISTRO_NAME: 'Ubuntu-test' };
    const config = (args: string[], over: Record<string, string> = {}) => spawnSync(process.execPath, [cli, 'mcp', 'config', ...args], { cwd: w.base, env: { ...env, ...over }, encoding: 'utf8', timeout: 30_000 });
    return { ...w, env, config };
  }
  /** What the client starts, from inside Linux: the printed command less `wsl.exe -d <name> --exec`, in an empty environment. */
  const start = (command: string[]) => {
    const [program, ...args] = command[0] === 'wsl.exe' ? command.slice(4) : command;
    const input = [...LEGACY, tool(2, 'list_teams')].map((r) => `${JSON.stringify({ jsonrpc: '2.0', ...r })}\n`).join('');
    const run = spawnSync(program!, args, { env: {}, input, encoding: 'utf8', timeout: 30_000 });
    const answer = run.stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line) as { id: number; result: { content: { text: string }[] } }).find((a) => a.id === 2);
    return (JSON.parse(answer?.result.content[0]!.text ?? '{"teams":[]}') as { teams: { name: string }[] }).teams.map((t) => t.name).sort();
  };

  it('prints JSON alone, the warning on standard error, and the command in it starts the server', () => {
    const w = configWorld();
    const run = w.config([]);
    expect(run.status).toBe(0);
    expect(run.stderr).toContain('Without --only');
    const { command, args } = (JSON.parse(run.stdout) as { mcpServers: { rein: { command: string; args: string[] } } }).mcpServers.rein;
    expect(start([command, ...args])).toEqual(['bank-team-01', 'shop-team-01']);
  });

  it('prints for Claude Code a line that a shell reads back, with --only', () => {
    const w = configWorld();
    const odd = join(w.base, "it's $HOME");
    mkdirSync(odd);
    const run = w.config(['--client', 'claude-code', '--only', join(w.base, 'shop'), `--only=${odd}`]);
    expect(run.status).toBe(0);
    expect(run.stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(run.stdout).toMatch(/^claude mcp add --scope user rein -- \/usr\/bin\/env /);
    const words = execFileSync('/bin/sh', ['-c', `printf '%s\\0' ${run.stdout.slice('claude '.length)}`], { env: {}, encoding: 'utf8' }).split('\0').slice(0, -1);
    expect(words.slice(-4)).toEqual(['--only', join(w.base, 'shop'), '--only', odd]);
    expect(start(words.slice(words.indexOf('--') + 1))).toEqual(['shop-team-01']);
  });

  it.each([
    ['--allow', ['--allow', 'stop'], {}],
    ['an unknown client', ['--client', 'cursor'], {}],
    ['--only with a folder that is not there', ['--only', '/nowhere'], {}],
    ['a state folder that is not a full path', [], { XDG_STATE_HOME: 'state' }],
    ['no git in PATH', [], { PATH: '/nowhere' }],
  ])('prints nothing on standard output when it stops: %s', (_what, args, over) => {
    const run = configWorld().config(args as string[], over as Record<string, string>);
    expect(run.stdout).toBe('');
    expect(run.status).toBe(2);
    expect(run.stderr).not.toBe('');
  });

  // A `git` planted in the project, ahead in PATH, answers nothing: the project is told from its files, and dropped.
  it.each([
    ['the project', (shop: string) => shop],
    ['a linked worktree of it', (shop: string, tree: string) => tree],
  ])('drops the folder of a planted git when it runs in %s', (_what, where) => {
    const w = configWorld();
    const shop = join(w.base, 'shop');
    const tree = join(w.base, 'tree');
    const git = (...args: string[]) => execFileSync('git', ['-C', shop, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' });
    git('init', '-q');
    git('commit', '-q', '--allow-empty', '-m', 's');
    git('worktree', 'add', '-q', '--detach', tree);
    mkdirSync(join(shop, 'bin'));
    writeFileSync(join(shop, 'bin', 'git'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const run = spawnSync(process.execPath, [cli, 'mcp', 'config'], { cwd: where(shop, tree), env: { ...w.env, PATH: `${join(shop, 'bin')}:${w.env.PATH}` }, encoding: 'utf8', timeout: 30_000 });
    expect(run.status).toBe(0);
    expect(run.stderr).toContain(`Left out of PATH: ${join(shop, 'bin')} (inside a project`);
    expect(run.stderr).toContain('Will use git: /usr/bin/git');
  });

  it('hands TMUX_TMPDIR to what the client starts, in an empty environment', () => {
    const w = configWorld();
    const { command, args } = (JSON.parse(w.config([], { TMUX_TMPDIR: w.base }).stdout) as { mcpServers: { rein: { command: string; args: string[] } } }).mcpServers.rein;
    const words = command === 'wsl.exe' ? args.slice(3) : [command, ...args];
    // The same command with `env` in the place of rein, which says what arrived.
    const [program, ...assignments] = words.slice(0, words.indexOf(process.execPath));
    const arrived = execFileSync(program!, [...assignments, '/usr/bin/env'], { env: {}, encoding: 'utf8' }).split('\n');
    expect(arrived).toContain(`TMUX_TMPDIR=${w.base}`);
  });

  it('speaks Portuguese with --pt and REIN_LANG, leaving usage errors in English', () => {
    const w = configWorld();
    expect(w.config(['--pt']).stderr).toContain('Sem --only');
    expect(w.config([], { REIN_LANG: 'pt-BR' }).stderr).toContain('Sem --only');
    expect(w.config(['--pt', '--allow']).stderr).toContain('Unknown option');
  });
});

describe('the package', () => {
  it('loads the SDK for rein mcp alone', () => {
    const w = world();
    const load = ['--import', pathToFileURL(hook).href];
    const version = spawnSync(process.execPath, [...load, cli, '--version'], { cwd: w.base, env: w.env, encoding: 'utf8' });
    expect(version.status).toBe(0);
    expect(version.stderr).not.toMatch(/mcp\/(sdk|server|tools)\.js/);
    expect(serve(w.env, [], [], load).stderr).toMatch(/mcp\/sdk\.js/);
  });

  it('holds the bundle and its licences, and adds no dependency', () => {
    const npm = process.env.npm_execpath ? [process.execPath, process.env.npm_execpath] : ['npm'];
    const packed = JSON.parse(execFileSync(npm[0]!, [...npm.slice(1), 'pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: built, encoding: 'utf8' })) as unknown;
    // npm 12 names each entry by the package; an earlier one gives a list.
    const [entry] = Array.isArray(packed) ? packed : Object.values(packed as object);
    const files = (entry as { files: { path: string }[] }).files.map((f) => f.path);
    expect(files).toEqual(expect.arrayContaining(['dist/mcp/sdk.js', 'dist/mcp/sdk-licenses.txt', 'dist/mcp/server.js']));
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: object };
    expect(Object.keys(pkg.dependencies)).toEqual(['@clack/prompts']);
    const bundle = readFileSync(join(built, 'dist', 'mcp', 'sdk.js'), 'utf8');
    const imported = [...bundle.matchAll(/(?:from|import\()\s*"([^"]+)"/g)].map((m) => m[1]!);
    expect(imported.filter((name) => !name.startsWith('node:'))).toEqual([]);
    const licences = readFileSync(join(built, 'dist', 'mcp', 'sdk-licenses.txt'), 'utf8');
    for (const name of ['@modelcontextprotocol/server', '@modelcontextprotocol/core', 'zod', 'ajv', 'fast-uri']) expect(licences).toContain(`${name} `);
  });
});
