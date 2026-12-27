/** Each way of starting a session with a persona gives it what a single session gets of the notes (ADR 0024). */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

