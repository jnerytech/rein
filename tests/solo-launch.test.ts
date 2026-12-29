/** Each way of starting a session with a persona gives it what a single session gets of the notes (ADR 0024). */
import { setProjectIsolated } from '../src/isolation.js';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeProjectDir } from '../src/shared/claude-paths.js';
import { stubHome } from './fakes/machine.js';
import { fakeProgram } from './fakes/program.js';
import { sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';
import { SETTINGS_PRIVATE_PREFIX } from '../src/connection.js';

const started = vi.hoisted(() => [] as string[][]);
/** What each launch was to run after a claude left in the background. */
const detached = vi.hoisted(() => [] as (((claudeDir: string, sessions: string[]) => void) | undefined)[]);
/** The `guided` argument each session's opening was given. */
const guided = vi.hoisted(() => [] as unknown[]);
/** What the menu chooses. */
const menu = vi.hoisted(() => ({ options: {} as Record<string, unknown> }));
const NEW_SESSION = { persona: 'architect', session: 'new', permission: 'default', lang: 'en', passthrough: [] };
vi.mock('../src/launch.js', async (original) => ({ ...(await original<object>()), launch: (_bin: string, args: string[], hooks?: { onDetached?: (claudeDir: string, sessions: string[]) => void }) => void (started.push(args), detached.push(hooks?.onDetached)) }));
vi.mock('../src/session-project.js', async (original) => ({
  ...(await original<object>()),
  openSessionProject: async (...args: unknown[]) => void guided.push((args[3] as { guided?: boolean }).guided ?? false),
}));
vi.mock('../src/interactive.js', async (original) => ({
  ...(await original<object>()),
  runInteractive: async () => ({ confirmed: true, options: menu.options }),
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
    menu.options = NEW_SESSION;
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
    // Marked to go in a file where the command line would not take them, as on Windows (ADR 0036).
    const value = args[args.indexOf('--settings') + 1]!.replace(SETTINGS_PRIVATE_PREFIX, '');
    expect(JSON.parse(value).env).toMatchObject({ REIN_SOLO_PERSONA: 'architect', REIN_SOLO_FOLDER: process.cwd() });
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
  const run = async (argv: string[], modes: string[], more?: (project: string) => void) => {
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
    const lines = [{ type: 'custom-title', customTitle: `${basename(process.cwd())}-architect-01` }, { type: 'user', entrypoint: 'cli' }, ...modes.map((permissionMode) => ({ type: 'permission-mode', permissionMode }))];
    writeFileSync(join(project, `${ID}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n'));
    more?.(project);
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
  ])('asks before acting and says so for %s', async (_what, argv, modes) => {
    const { mode, said } = await run(argv, modes);
    expect(mode).toBe('default');
    expect(said).toContain(UNKNOWN);
  });

  it.each([[[`-r${ID}`]], [['-pr', ID]], [[`-pr${ID}`]]])('reads %j as a resume, as claude does', async (argv) => {
    expect((await run(argv, ['plan'])).mode).toBe('plan');
  });

  it.each([
    ['in a terminal', ['--continue'], 'default'],
    ['with -p', ['-p', '--continue', 'x'], 'yolo'],
  ])('judges the conversation claude continues %s, beside a newer one of `claude -p`', async (_how, argv, mode) => {
    const unattended = '22222222-1111-4222-8333-944455556666';
    const result = await run(argv, ['default'], (project) => {
      const file = join(project, `${unattended}.jsonl`);
      writeFileSync(file, [{ type: 'user', entrypoint: 'sdk-cli' }, { type: 'permission-mode', permissionMode: 'bypassPermissions' }].map((line) => JSON.stringify(line)).join('\n'));
      utimesSync(file, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
    });
    expect([result.args[result.args.indexOf('--resume') + 1], result.mode]).toEqual([mode === 'yolo' ? unattended : ID, mode]);
  });

  it('gives claude the id it judged in place of `--continue`', async () => {
    const { args } = await run(['--continue', 'again'], ['plan']);
    expect(args).not.toContain('--continue');
    expect([args[args.indexOf('--resume') + 1], args.at(-1)]).toEqual([ID, 'again']);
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

describe('a session is resumed as it was opened, isolated or not', () => {
  const before = { cwd: process.cwd(), argv: process.argv, tty: [process.stdin.isTTY, process.stdout.isTTY] as const };
  afterEach(() => {
    process.chdir(before.cwd);
    process.argv = before.argv;
    [process.stdin.isTTY, process.stdout.isTTY] = before.tty;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    started.length = 0;
    guided.length = 0;
  });

  const OPENED = 'was opened without your own setup, so it is resumed that way';
  const BEGAN = 'was opened with your own setup, so it is resumed that way';
  const CANNOT = 'cannot tell how the session you resume was opened';
  const WITH = '--with-my-setup';

  /** A scratch repository beside the folders of rein and of claude. */
  const scratch = () => {
    const base = tmpDir('rein-solo-repo-only-');
    const root = join(base, 'shop');
    mkdirSync(root);
    sh(root, 'init', '--quiet');
    stubHome(join(base, 'home'));
    vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
    vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(base, 'claude-folder'));
    vi.stubEnv('REIN_CLAUDE_BIN', fakeProgram(join(base, 'claude'), '#!/usr/bin/env node\n'));
    vi.stubEnv('REIN_LANG', 'en');
    process.chdir(root);
    const transcripts = join(base, 'claude-folder', 'projects', encodeProjectDir(process.cwd()));
    mkdirSync(transcripts, { recursive: true });
    return { base, transcripts };
  };

  /** Runs rein once: what claude gets, and what rein says. */
  const start = async (argv: string[]) => {
    started.length = 0;
    process.argv = ['node', 'rein', ...argv];
    const said: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((text) => void said.push(String(text)));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.resetModules();
    await import('../src/cli.js');
    await vi.waitFor(() => expect(started).toHaveLength(1), { timeout: 10_000 });
    const args = started[0]!;
    const value = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
    return { args, sources: value('--setting-sources'), id: value('--session-id'), said: said.join('\n') };
  };

  /** What claude leaves of the conversation `id`. */
  const save = (transcripts: string, id: string, ...entries: object[]) =>
    writeFileSync(join(transcripts, `${id}.jsonl`), [{ type: 'custom-title', customTitle: 'shop-architect-01' }, { type: 'user', entrypoint: 'cli' }, { type: 'permission-mode', permissionMode: 'default' }, ...entries].map((entry) => JSON.stringify(entry)).join('\n'));

  it.each([
    ['--last', ['--architect', '--last']],
    ['--continue', ['--continue']],
    ['--resume with its id', ['--resume', 'ID']],
  ])('turns it on again with %s', async (_how, argv) => {
    const { transcripts } = scratch();
    const opened = await start(['--architect']);
    expect([opened.sources, opened.said.includes(OPENED)]).toEqual(['project', false]);
    save(transcripts, opened.id!);
    const resumed = await start(argv.map((arg) => (arg === 'ID' ? opened.id! : arg)));
    expect(resumed.said).toContain(OPENED);
    expect([resumed.sources, resumed.id]).toEqual(['project', undefined]);
  });

  it.each([
    ['a saved session picked', (id: string) => ({ session: 'resume', resumeId: id })],
    ['"continue"', () => ({ session: 'continue' })],
  ])('turns it on from the menu too, with %s', async (_how, chosen) => {
    const { transcripts } = scratch();
    const opened = await start(['--architect']);
    save(transcripts, opened.id!);
    menu.options = { ...NEW_SESSION, ...chosen(opened.id!) };
    [process.stdin.isTTY, process.stdout.isTTY] = [true, true];
    const resumed = await start([]);
    expect(resumed.said).toContain(OPENED);
    expect([resumed.sources, resumed.args[resumed.args.indexOf('--resume') + 1]]).toEqual(['project', opened.id]);
    expect(resumed.args).not.toContain('--continue');
  });

  it('turns it on from another worktree of the repository, where claude resumes it by its id too', async () => {
    const { base, transcripts } = scratch();
    const opened = await start(['--architect']);
    save(transcripts, opened.id!);
    const root = process.cwd();
    sh(root, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--quiet', '--allow-empty', '-m', 'one');
    sh(root, 'worktree', 'add', '--quiet', join(base, 'shop-side'));
    process.chdir(join(base, 'shop-side'));
    const resumed = await start(['--resume', opened.id!]);
    expect(resumed.said).toContain(OPENED);
    expect([resumed.sources, resumed.args[resumed.args.indexOf('--permission-mode') + 1]]).toEqual(['project', 'default']);
  });

  it('keeps it for the conversation a `/clear` started, and names the one a fork makes', async () => {
    const { transcripts } = scratch();
    const opened = await start(['--architect']);
    save(transcripts, opened.id!);
    const cleared = '0b6a1f9e-1111-4222-8333-944455556666';
    save(transcripts, cleared, { type: 'assistant', session_id: opened.id });
    const resumed = await start(['--resume', cleared]);
    expect(resumed.said).toContain(OPENED);

    const fork = await start(['--resume', cleared, '--fork-session']);
    expect(fork.id).toBeDefined();
    expect(fork.sources).toBe('project');
    save(transcripts, fork.id!);
    expect((await start(['--resume', fork.id!])).said).toContain(OPENED);
  });

  it('records an id of the user\'s own, and names no other', async () => {
    const { transcripts } = scratch();
    const own = '7c0e7f51-1111-4222-8333-944455556666';
    const opened = await start(['--architect', '--session-id', own]);
    expect(opened.args.filter((arg) => arg === '--session-id')).toHaveLength(1);
    save(transcripts, own);
    expect((await start(['--resume', own])).said).toContain(OPENED);
  });

  it('names none under --bg, where claude chooses it, and records the one claude chose', async () => {
    const { base, transcripts } = scratch();
    detached.length = 0;
    const opened = await start(['--architect', '--bg', '--safe']);
    expect([opened.id, opened.said.includes('session id')]).toEqual([undefined, false]);
    const chosen = '7c0e7f51-1111-4222-8333-944455556666';
    detached.at(-1)!(join(base, 'claude-folder'), [chosen]);
    save(transcripts, chosen);
    expect((await start(['--resume', chosen])).said).toContain(OPENED);
  });

  it('says that a resume will not know, where claude left no name of the background session', async () => {
    const { base } = scratch();
    detached.length = 0;
    await start(['--architect', '--bg', '--safe']);
    const said: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((text) => void said.push(String(text)));
    detached.at(-1)!(join(base, 'claude-folder'), []);
    expect(said.join(' ').replaceAll(/\s+/g, ' ')).toContain('Claude Code chooses the session id, and rein did not find it');
  });

  it('records nothing of a background session opened with the person\'s setup', async () => {
    scratch();
    detached.length = 0;
    await start(['--architect', WITH, '--bg']);
    expect(detached).toEqual([undefined]);
  });

  it('goes on with the person\'s setup where it began with it, and says so', async () => {
    const { transcripts } = scratch();
    const opened = await start(['--architect', WITH]);
    expect([opened.id, opened.sources]).toEqual([undefined, undefined]);
    save(transcripts, '7c0e7f51-1111-4222-8333-944455556666');
    const resumed = await start(['--architect', '--last']);
    expect([resumed.sources, resumed.said.includes(OPENED), resumed.said.includes(CANNOT), resumed.said.includes(BEGAN)]).toEqual([undefined, false, false, true]);
  });

  it('refuses to add the person\'s setup to one that began without it', async () => {
    const { transcripts } = scratch();
    const opened = await start(['--architect']);
    save(transcripts, opened.id!);
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    started.length = 0;
    process.argv = ['node', 'rein', WITH, '--resume', opened.id!];
    const said: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((text) => void said.push(String(text)));
    vi.resetModules();
    await import('../src/cli.js');
    await vi.waitFor(() => expect(said.join(' ').replaceAll(/\s+/g, ' ')).toContain('opened without your own setup, so it cannot be resumed with it'), { timeout: 10_000 });
    expect(started).toEqual([]);
    exit.mockRestore();
  });

  it('follows what the project\'s settings say, for a new one', async () => {
    scratch();
    expect(setProjectIsolated(process.cwd(), process.env, false)).toBe(true);
    expect((await start(['--architect'])).sources).toBeUndefined();
    // A session does not make that choice for the person.
    expect(setProjectIsolated(process.cwd(), { ...process.env, CLAUDECODE: '1' }, true)).toBe(false);
    expect(setProjectIsolated(process.cwd(), process.env, true)).toBe(true);
    expect((await start(['--architect'])).sources).toBe('project');
  });

  it('leaves a plain one as Claude Code is', async () => {
    scratch();
    expect((await start(['--plain'])).sources).toBeUndefined();
  });

  it('says that it cannot tell for one picked in the list of claude, only where a session had it', async () => {
    scratch();
    expect((await start(['--resume'])).said).not.toContain(CANNOT);
    await start(['--architect']);
    // With the person's setup, as a conversation from before has it: none loses its tools half way.
    const picked = await start(['--architect', '--resume']);
    expect([picked.sources, picked.said.includes(CANNOT)]).toEqual([undefined, true]);
  });

  it('says that it cannot record it or read the record, and starts', async () => {
    const { base, transcripts } = scratch();
    mkdirSync(join(base, 'state', 'rein'), { recursive: true });
    writeFileSync(join(base, 'state', 'rein', 'repo-only'), 'not a folder');
    const opened = await start(['--architect']);
    expect(opened.said).toContain('could not record that this session runs without your own setup');
    expect(opened.sources).toBe('project');
    save(transcripts, opened.id!);
    expect((await start(['--architect', '--last'])).said).toContain('cannot read its record of how this session was opened');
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

