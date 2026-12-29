import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { teamCacheTtl } from '../src/connection.js';
import { prepare } from '../src/launch.js';
import { reviewerFor } from '../src/memory/reviewer.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import type { LaunchOptions } from '../src/options.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// What rein sets in the `--settings` of every session, and of a team's: the advisor off, and the prompt cache of one hour.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const GATEWAY = 'https://gateway.example.com';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** A home with the user's `settings.json`, and a repository. */
function world(user: object = {}) {
  const above = tmpDir('rein-session-env-');
  const home = join(above, 'home');
  const repo = join(above, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  write(join(home, '.claude', 'settings.json'), JSON.stringify(user));
  stubHome(home);
  vi.stubEnv('XDG_STATE_HOME', join(home, 'state'));
  for (const name of ['CLAUDECODE', 'CLAUDE_CONFIG_DIR', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) vi.stubEnv(name, undefined);
  return { repo, env: { ...process.env } };
}

interface Settings {
  env: Record<string, string>;
  promptCacheTtl?: string;
}

/** The arguments of a session in `repo`, the lead's or a member's when `team`, and its `--settings`. */
function session(repo: string, team: boolean, options: Partial<LaunchOptions> = {}) {
  const said: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
  const args = prepare(catalog, { persona: 'developer', lang: 'en', permission: 'yolo', session: 'new', passthrough: [], ...options }, { cwd: repo, ...(team ? { connection: { team: true } } : {}) });
  const value = args[args.indexOf('--settings') + 1]!;
  return { args, said: said.join('\n'), settings: JSON.parse(value.slice(value.indexOf('{'))) as Settings };
}

describe('the advisor', () => {
  const off = { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1' };

  it('is off in a single session, a plain one and a team one', () => {
    const { repo } = world();
    expect(session(repo, false).settings.env).toMatchObject(off);
    expect(session(repo, false, { persona: undefined }).settings.env).toMatchObject(off);
    expect(session(repo, true).settings.env).toMatchObject(off);
  });

  it('stays off whatever the person typed or wrote', () => {
    const on = { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '0' };
    const { repo } = world({ advisorModel: 'opus', env: on });
    const typed = session(repo, false, { passthrough: ['--settings', JSON.stringify({ env: on })] });
    expect(typed.settings.env).toMatchObject(off);
  });

  it('says one line for a typed --advisor and leaves it out, its model too', () => {
    const { repo } = world();
    for (const typed of [['--advisor', 'opus'], ['--advisor=opus']]) {
      const { args, said } = session(repo, false, { passthrough: [...typed, '--verbose', '--', '--advisor'] });
      expect(args.slice(args.indexOf('--verbose'))).toEqual(['--verbose', '--', '--advisor']);
      expect(args).not.toContain('opus');
      expect(args.filter((arg) => arg.startsWith('--advisor'))).toEqual(['--advisor']);
      expect(said).toContain(MENU_TEXTS.en.connection.advisorLeftOut);
    }
    expect(session(repo, false).said).not.toContain('advisor');
  });

  it('is off in the call that reviews the notes', () => {
    const { env } = world();
    // The call looks for `claude` and starts nothing: any program stands in, so none has to be installed.
    expect((reviewerFor(undefined, { ...env, REIN_CLAUDE_BIN: process.execPath }).settings as Settings).env).toMatchObject(off);
  });
});

describe("the prompt cache of a team's sessions", () => {
  it('asks for one hour in a team, and not in a single session', () => {
    const { repo } = world();
    expect(session(repo, true).settings.promptCacheTtl).toBe('1h');
    expect(session(repo, false).settings).not.toHaveProperty('promptCacheTtl');
  });

  it('asks nothing behind a gateway, unless the person wrote that it may', () => {
    const env = { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: 'sk-fake-1234' };
    expect(session(world({ env }).repo, true).settings).not.toHaveProperty('promptCacheTtl');
    expect(session(world({ env, promptCacheTtl: '1h' }).repo, true).settings.promptCacheTtl).toBe('1h');
  });

  it("keeps the person's own value: their settings, and the project's file before them", () => {
    const { repo } = world({ promptCacheTtl: '5m' });
    expect(session(repo, true).settings.promptCacheTtl).toBe('5m');
    write(join(repo, '.claude', 'settings.local.json'), JSON.stringify({ promptCacheTtl: '1h' }));
    expect(session(repo, true).settings.promptCacheTtl).toBe('1h');
  });

  it("keeps the person's own value in an isolated team, whose Claude Code does not read their settings", () => {
    const { repo } = world({ env: { CLAUDE_CODE_PROMPT_CACHE_TTL: '5m' } });
    expect(session(repo, true, { repoOnly: true }).settings.promptCacheTtl).toBe('5m');
  });

  it.each([
    ['nothing written, no address', [], '', {}, '1h'],
    ["Anthropic's own address", [], 'https://api.anthropic.com', {}, '1h'],
    ['a gateway', [], GATEWAY, {}, undefined],
    ['the translator on this machine', [], 'http://127.0.0.1:4000', {}, undefined],
    ['a cloud provider in the session', [], '', { CLAUDE_CODE_USE_BEDROCK: '1' }, undefined],
    ['a cloud provider in the settings', [{ env: { CLAUDE_CODE_USE_VERTEX: 'true' } }], '', {}, undefined],
    ['the variable before the setting', [{ promptCacheTtl: '1h' }, { env: { CLAUDE_CODE_PROMPT_CACHE_TTL: '5m' } }], '', {}, '5m'],
    ['the first file before the others', [{ promptCacheTtl: '5m' }, { promptCacheTtl: '1h' }], '', {}, '5m'],
    ['a value Claude Code ignores', [{ promptCacheTtl: '2h' }], '', {}, '1h'],
  ])('%s', (_what, files, address, env, ttl) => {
    expect(teamCacheTtl(files, address, env)).toBe(ttl);
  });
});
