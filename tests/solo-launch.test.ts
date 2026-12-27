/** Each way of starting a session with a persona gives it what a single session gets of the notes (ADR 0024). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeProjectDir } from '../src/shared/claude-paths.js';
import { stubHome } from './fakes/machine.js';
import { fakeProgram } from './fakes/program.js';
import { sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const started = vi.hoisted(() => [] as string[][]);
/** The `guided` argument each session's opening was given. */
const guided = vi.hoisted(() => [] as unknown[]);
vi.mock('../src/launch.js', async (original) => ({ ...(await original<object>()), launch: (_bin: string, args: string[]) => void started.push(args) }));
vi.mock('../src/session-project.js', async (original) => ({
  ...(await original<object>()),
  openSessionProject: async (...args: unknown[]) => void guided.push((args[3] as { guided?: boolean }).guided ?? false),
}));
vi.mock('../src/interactive.js', async (original) => ({
  ...(await original<object>()),
  runInteractive: async () => ({ confirmed: true, options: { persona: 'architect', session: 'new', permission: 'default', lang: 'en', passthrough: [] } }),
}));

describe('a session with a persona gets the notes', () => {
  const before = { cwd: process.cwd(), argv: process.argv, tty: [process.stdin.isTTY, process.stdout.isTTY] as const };
  afterEach(() => {
    process.chdir(before.cwd);
    process.argv = before.argv;
    [process.stdin.isTTY, process.stdout.isTTY] = before.tty;
    vi.unstubAllEnvs();
    started.length = 0;
    guided.length = 0;
  });

  it.each([
    ['from the command line', ['--architect']],
    ['from the menu', []],
  ])('%s', async (_way, argv) => {
    const base = tmpDir('rein-solo-launch-');
    const root = join(base, 'shop');
    mkdirSync(root);
    sh(root, 'init', '--quiet');
    stubHome(join(base, 'home'));
    vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
    vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
    vi.stubEnv('REIN_CLAUDE_BIN', fakeProgram(join(base, 'claude'), '#!/usr/bin/env node\n'));
    process.chdir(root);
    process.argv = ['node', 'rein', ...argv];
    [process.stdin.isTTY, process.stdout.isTTY] = [true, true];

    vi.resetModules();
    // Importing the command line runs it.
    await import('../src/cli.js');
    await vi.waitFor(() => expect(started).toHaveLength(1), { timeout: 10_000 });

    const args = started[0]!;
    expect(JSON.parse(args[args.indexOf('--settings') + 1]!).env).toMatchObject({ REIN_SOLO_PERSONA: 'architect', REIN_SOLO_FOLDER: process.cwd() });
    expect(args.join('\n')).toContain('## Project notes');
    // Not a guided session, so its start installs the memory in the repository.
    expect(guided).toHaveLength(1);
    expect(guided[0]).toBeFalsy();
  });
});

describe('a resumed session is not looser than it was opened', () => {
  const before = { cwd: process.cwd(), argv: process.argv };
  afterEach(() => {
    process.chdir(before.cwd);
    process.argv = before.argv;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    started.length = 0;
  });

  const ID = '0b6a1f9e-1111-4222-8333-944455556666';
  const kept = (mode: string) => `Resuming in ${mode} mode`;
  const UNKNOWN = 'does not know which mode';

  /** Starts rein beside one saved session of the architect, which recorded `modes`; what claude gets, and what rein says. */
  const run = async (argv: string[], modes: string[]) => {
    const base = tmpDir('rein-solo-resume-');
    stubHome(join(base, 'home'));
    vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
    vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(base, 'claude-folder'));
    vi.stubEnv('REIN_CLAUDE_BIN', fakeProgram(join(base, 'claude'), '#!/usr/bin/env node\n'));
    vi.stubEnv('REIN_LANG', 'en');
    process.chdir(base);
    const project = join(base, 'claude-folder', 'projects', encodeProjectDir(process.cwd()));
    mkdirSync(project, { recursive: true });
    const lines = [{ type: 'custom-title', customTitle: `${basename(process.cwd())}-architect-01` }, ...modes.map((permissionMode) => ({ type: 'permission-mode', permissionMode }))];
    writeFileSync(join(project, `${ID}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n'));
    process.argv = ['node', 'rein', ...argv];
    const said: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((text) => void said.push(String(text)));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.resetModules();
    await import('../src/cli.js');
    await vi.waitFor(() => expect(started).toHaveLength(1), { timeout: 10_000 });
    const args = started[0]!;
    const at = args.indexOf('--permission-mode');
    const mode = args.includes('--dangerously-skip-permissions') ? 'yolo' : args[at + 1];
    return { args, mode, said: said.join('\n') };
  };

  it.each([
    ['--last', ['--architect', '--last']],
    ['--resume with its id', ['--resume', ID]],
    ['-r with its id', ['--architect', '-r', ID]],
    ['--continue', ['--continue']],
    ['-c with a persona', ['--architect', '-c']],
  ])('takes the recorded mode with %s', async (_how, argv) => {
    const { mode, said } = await run(argv, ['default']);
    expect(mode).toBe('default');
    expect(said).toContain(kept('default'));
    expect(said).not.toContain(UNKNOWN);
  });

  it.each([
    // The stricter of how it began and how it was left.
    [['default', 'bypassPermissions'], 'default'],
    [['bypassPermissions', 'plan'], 'plan'],
    [['plan', 'acceptEdits'], 'plan'],
    [['auto', 'acceptEdits'], 'acceptEdits'],
    [['dontAsk'], 'default'],
  ])('resumes a session recorded as %j in %s mode', async (modes, mode) => {
    expect((await run(['--architect', '--last'], modes)).mode).toBe(mode);
  });

  it('keeps a session opened in yolo in yolo, with nothing to say', async () => {
    const { mode, said } = await run(['--architect', '--last'], ['bypassPermissions']);
    expect(mode).toBe('yolo');
    expect(said).not.toContain(kept('yolo'));
  });

  it.each([
    [['--architect', '--last', '--mode', 'yolo'], 'yolo'],
    [['--architect', '--last', '--safe'], 'default'],
    [['--architect', '--last', '--permission-mode', 'acceptEdits'], 'acceptEdits'],
    [['--continue', '--dangerously-skip-permissions'], undefined],
  ])('lets the mode typed win: %j', async (argv, mode) => {
    const result = await run(argv, ['plan']);
    expect(result.mode).toBe(argv.includes('--dangerously-skip-permissions') ? 'yolo' : mode);
    expect(result.said).not.toContain('mode, which');
    expect(result.said).not.toContain(UNKNOWN);
  });

  it.each([
    ['a session that records none', ['--architect', '--last'], []],
    ["claude's own list", ['--resume'], ['default']],
    ['a word claude searches its list with', ['--resume', 'login'], ['default']],
  ])('runs as before and says so for %s', async (_what, argv, modes) => {
    const { mode, said } = await run(argv, modes);
    expect(mode).toBe('yolo');
    expect(said).toContain(UNKNOWN);
  });

  it('says it in the language asked for', async () => {
    expect((await run(['--architect', '--last', '--pt'], ['plan'])).said).toContain('Retomando no modo plan');
  });

  it.each([
    ['--last', ['--architect', '--last']],
    ['--continue', ['--continue']],
  ])('warns about auto mode behind a gateway when %s takes it from the record', async (_how, argv) => {
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://gateway.example');
    const { mode, said } = await run(argv, ['auto']);
    expect(mode).toBe('auto');
    expect(said.split('may not let it through')).toHaveLength(2);
  });

  it('says nothing of a mode for a new session', async () => {
    const { mode, said } = await run(['--architect'], ['plan']);
    expect(mode).toBe('yolo');
    expect(said).not.toContain(UNKNOWN);
    expect(said).not.toContain('mode, which');
  });
});

describe('a request that claude would cut short', () => {
  const before = { cwd: process.cwd(), argv: process.argv };
  afterEach(() => {
    process.chdir(before.cwd);
    process.argv = before.argv;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    started.length = 0;
  });

  it.each([
    ['with the line that quotes it', ['--model', 'opus'], "rein --model opus 'fix it'"],
    ['in words alone where a line would repeat what may be a key', ['--append-system-prompt', 'sk-FAKE'], 'put the request in quotes.'],
  ])('is said on the error output %s, and the session starts with the arguments as typed', async (_how, options, said) => {
    const base = tmpDir('rein-solo-cut-');
    stubHome(join(base, 'home'));
    vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
    vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
    vi.stubEnv('REIN_CLAUDE_BIN', fakeProgram(join(base, 'claude'), '#!/usr/bin/env node\n'));
    vi.stubEnv('REIN_LANG', 'en');
    process.chdir(base);
    process.argv = ['node', 'rein', ...options, 'fix', 'it'];
    const errors: string[] = [];
    const printed: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((text) => void errors.push(String(text)));
    vi.spyOn(console, 'log').mockImplementation((text) => void printed.push(String(text)));

    vi.resetModules();
    await import('../src/cli.js');
    await vi.waitFor(() => expect(started).toHaveLength(1), { timeout: 10_000 });

    expect(errors.join('')).toContain('Claude Code reads only');
    expect(errors.join('')).toContain(said);
    expect(errors.join('')).not.toContain('sk-FAKE');
    expect(printed.join('')).not.toContain('reads only');
    expect(started[0]!.slice(-2)).toEqual(['fix', 'it']);
  });
});

