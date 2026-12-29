/**
 * What each of the four openers of a guided session hands to `claude` (ADR 0015): the command line, the menu, the reading
 * copy of personas and the offer of a team's start. What they do differently on purpose shows here.
 */
import { mkdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LaunchHooks } from '../src/launch.js';
import { stubHome } from './fakes/machine.js';
import { fakeProgram } from './fakes/program.js';
import { sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const seen = vi.hoisted(() => ({
  sessions: [] as { args: string[]; hooks: LaunchHooks }[],
  /** The user's flags each opener shows to the profile's hooks. */
  userFlags: [] as (readonly string[] | undefined)[],
  refreshes: 0,
  opened: 0,
  /** The `guided` argument of each of those openings. */
  guided: [] as unknown[],
  menu: undefined as (() => Promise<object>) | undefined,
}));
vi.mock('../src/launch.js', async (original) => ({
  ...(await original<object>()),
  launch: (_bin: string, args: string[], hooks: LaunchHooks) => void seen.sessions.push({ args, hooks }),
  runSession: async (_bin: string, args: string[], hooks: LaunchHooks) => (seen.sessions.push({ args, hooks }), { code: 0 }),
  endLike: () => {},
}));
vi.mock('../src/session-project.js', async (original) => ({
  ...(await original<object>()),
  openSessionProject: async (...args: unknown[]) => void (seen.opened++, seen.guided.push((args[3] as { guided?: boolean }).guided ?? false)),
}));
vi.mock('../src/interactive.js', async (original) => ({
  ...(await original<object>()),
  runInteractive: async () => seen.menu!(),
}));
vi.mock('../src/profile-session.js', async (original) => {
  const actual = await original<typeof import('../src/profile-session.js')>();
  return { ...actual, soloHooks: (...args: Parameters<typeof actual.soloHooks>) => (seen.userFlags.push(args[2]), actual.soloHooks(...args)) };
});
vi.mock('../src/claude-cli.js', async (original) => {
  const actual = await original<typeof import('../src/claude-cli.js')>();
  return { ...actual, withPromptRefresh: (...args: Parameters<typeof actual.withPromptRefresh>) => (seen.refreshes++, actual.withPromptRefresh(...args)) };
});

const before = { cwd: process.cwd(), argv: process.argv, tty: [process.stdin.isTTY, process.stdout.isTTY] as const };

afterEach(() => {
  process.chdir(before.cwd);
  process.argv = before.argv;
  [process.stdin.isTTY, process.stdout.isTTY] = before.tty;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Object.assign(seen, { sessions: [], userFlags: [], refreshes: 0, opened: 0, guided: [], menu: undefined });
});

/** A repository in a home of its own, entered, on a terminal, with a claude that is never started. */
function world() {
  const base = realpathSync(tmpDir('rein-openers-'));
  const root = join(base, 'shop');
  mkdirSync(root);
  sh(root, 'init', '--quiet');
  stubHome(join(base, 'home'));
  vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
  vi.stubEnv('REIN_LANG', 'en');
  vi.stubEnv('REIN_CLAUDE_BIN', fakeProgram(join(base, 'claude'), '#!/usr/bin/env node\n'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.chdir(root);
  [process.stdin.isTTY, process.stdout.isTTY] = [true, true];
  return { base, root };
}

/** Imports the command line, which runs it, and waits for the session it starts. */
async function cli(...argv: string[]) {
  process.argv = ['node', 'rein', ...argv];
  vi.resetModules();
  await import('../src/cli.js');
  await vi.waitFor(() => expect(seen.sessions).toHaveLength(1), { timeout: 10_000 });
}

/** The one session started: its flags, what its guard watches and may write, and how its opener asked for it. */
function opened(root: string) {
  expect(seen.sessions).toHaveLength(1);
  const { args, hooks } = seen.sessions[0]!;
  const settings = JSON.parse(args[args.indexOf('--settings') + 1]!) as { hooks: { PreToolUse: { matcher: string }[] } };
  const files = JSON.parse(hooks.env!.REIN_GUARD_FILES!) as string[];
  return {
    flags: args.filter((arg) => arg.startsWith('--')),
    guarded: settings.hooks.PreToolUse.map((entry) => entry.matcher),
    writes: files.map((file) => relative(root, file).replaceAll('\\', '/')),
    userFlags: seen.userFlags.map((flags) => flags !== undefined),
    refreshes: seen.refreshes,
    projectOpened: seen.opened,
  };
}

/** What every opener asks of `claude`. */
const SESSION = {
  flags: ['--append-system-prompt-file', '--model', '--effort', '--autocompact', '--name', '--settings', '--plugin-dir', '--permission-mode', '--setting-sources'],
  // The creator's on what it may write, and the guard of `.env` (ADR 0037).
  guarded: ['Edit|Write|NotebookEdit', 'Read|Edit|Write|NotebookEdit|Grep|Glob|Bash|PowerShell|Monitor'],
};

const builtins = async () => (await import('../src/personas.js')).loadPersonas((await import('../src/personas.js')).builtinPersonaDir(), '/nonexistent');

describe('the openers of a guided session', () => {
  it('rein context new', async () => {
    const w = world();
    await cli('context', 'new', 'all');
    expect(opened(w.root)).toEqual({ ...SESSION, writes: ['.rein/personas/en/all.md', '.rein/personas/en/maintainer.md'], userFlags: [true], refreshes: 1, projectOpened: 1 });
    // A guided session installs no memory in the repository (ADR 0026, section 4).
    expect(seen.guided).toEqual([true]);
  });

  it('rein persona new', async () => {
    const w = world();
    await cli('persona', 'new', 'helper');
    expect(opened(w.root)).toEqual({ ...SESSION, writes: ['.rein/personas/en/helper.md'], userFlags: [true], refreshes: 1, projectOpened: 1 });
    expect(seen.guided).toEqual([true]);
  });

  it('the menu', async () => {
    const w = world();
    seen.menu = async () => {
      const { parsePersonaNew, personaNewLaunch } = await import('../src/persona-new.js');
      const { options, target } = personaNewLaunch(parsePersonaNew(['helper']), new Set((await builtins()).keys()), 'en', process.cwd(), process.env);
      return { confirmed: true, options, personaNew: target };
    };
    await cli();
    expect(opened(w.root)).toEqual({ ...SESSION, writes: ['.rein/personas/en/helper.md'], userFlags: [true], refreshes: 0, projectOpened: 1 });
    expect(seen.guided).toEqual([true]);
  });

  it('the menu, with a reading copy: the session may write it too', async () => {
    const w = world();
    seen.menu = async () => {
      const { contextNewLaunch } = await import('../src/context-new.js');
      const names = new Set((await builtins()).keys()).add('persona-creator');
      const { options, targets, copies } = contextNewLaunch({ names: ['developer'] }, names, 'pt-BR', process.cwd(), process.env);
      return { confirmed: true, options, contextNew: targets, contextCopies: copies };
    };
    await cli();
    expect(opened(w.root).writes).toEqual(['.rein/personas/en/developer.md', expect.stringMatching(/\/copies\/pt-BR\/context\/developer\.md$/), '.rein/personas/en/maintainer.md']);
  });

  it('the reading copy of a persona', async () => {
    const w = world();
    const { runPersonaCopy } = await import('../src/context-session.js');
    const { parsePersonaCopy } = await import('../src/persona-copy.js');
    const { textsFor } = await import('../src/menu-texts.js');
    const catalog = await builtins();
    await runPersonaCopy(parsePersonaCopy(['developer'], new Set(catalog.keys()), textsFor('en')), catalog, 'pt-BR');
    const { writes, ...rest } = opened(w.root);
    expect(rest).toEqual({ ...SESSION, userFlags: [true], refreshes: 1, projectOpened: 0 });
    // Only the copy, in rein's config folder: the English file is rein's own.
    expect(writes).toEqual(['../config/rein/copies/pt-BR/personas/developer.md']);
  });

  it("the offer of a team's start", async () => {
    const w = world();
    const { guidedContextSession } = await import('../src/context-session.js');
    await guidedContextSession(['all'], await builtins(), 'en');
    expect(opened(w.root)).toEqual({ ...SESSION, writes: ['.rein/personas/en/all.md', '.rein/personas/en/maintainer.md'], userFlags: [false], refreshes: 1, projectOpened: 0 });
  });
});
