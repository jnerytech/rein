/** What the project's list gives an isolated session (ADR 0036, section 3): by kind, before the person's answer and after it. */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bringDir, type Thing } from '../src/bring.js';
import { foundFor } from '../src/bring-found.js';
import { contextFolder, loadContext } from '../src/context.js';
import { globalInstructions } from '../src/bring.js';
import { reinConfigDir } from '../src/locations.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { askServers, withRepositoryServers } from '../src/repo-servers.js';
import { repoOnlySession } from '../src/repo-only.js';
import { stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const hook = (command: string) => [{ matcher: 'Bash', hooks: [{ type: 'command', command }] }];
const calls = (server: string) => [{ hooks: [{ type: 'mcp_tool', server, tool: 'check' }] }];
const NO_COMPANY = '/no/such/managed-mcp.json';

function world(settings: object = {}, files: Record<string, unknown> = {}) {
  const above = tmpDir('rein-bring-session-');
  const home = join(above, 'home');
  const repo = join(above, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  stubHome(home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  const env = process.env;
  const put = (path: string, value: unknown) => write(join(home, path), JSON.stringify(value));
  put('.claude/settings.json', settings);
  for (const [path, value] of Object.entries(files)) put(path, value);
  const session = (company = NO_COMPANY) => repoOnlySession(repo, env, company);
  const said = () => session().said(MENU_TEXTS.en, [])!.text!.join('\n');
  const hooks = () => Object.keys((session().settings.hooks ?? {}) as object);
  return { home, repo, env, put, session, said, hooks, found: () => foundFor(repo, env), answer: (...picks: Thing[]) => foundFor(repo, env).answer(picks) };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('hooks', () => {
  const both = { PreToolUse: hook('guard'), Stop: hook('other'), SessionStart: hook('greet') };
  const guard: Thing = { kind: 'hook', name: 'PreToolUse (Bash): guard' };

  it('are the guards with no answer, and those of the list after it', () => {
    const { hooks, answer, found, said } = world({ hooks: both });
    expect(hooks()).toEqual(['PreToolUse', 'Stop']);
    expect(said()).toContain('1 other hook');
    answer(guard);
    expect(hooks()).toEqual(['PreToolUse']);
    expect(said()).toContain('2 other hooks');
    found().add({ kind: 'hook', name: 'SessionStart (Bash): greet' });
    expect(hooks()).toEqual(['PreToolUse', 'SessionStart']);
    expect(said()).toContain('1 other hook');
    expect(said()).toContain('From your own setup, as you chose for this project: greet (when a session starts).');
    found().remove(guard);
    expect(hooks()).toEqual(['SessionStart']);
  });

  it('come in and are named when a guard is new, or changed since it was left out', () => {
    const { hooks, answer, put, said } = world({ hooks: { PreToolUse: hook('guard') } });
    answer();
    expect(hooks()).toEqual([]);
    put('.claude/settings.json', { hooks: { PreToolUse: hook('guard --more'), PostToolUse: hook('new') } });
    expect(hooks()).toEqual(['PreToolUse', 'PostToolUse']);
    expect(said()).toContain('guard (before each command), new (after each command)');
  });

  it('that call a server work once the server is in', () => {
    const { hooks, session, answer } = world({ hooks: { PreToolUse: calls('policy') } }, { '.claude.json': { mcpServers: { policy: { command: 'sh' } } } });
    expect([hooks(), session().brokenGuards(MENU_TEXTS.en)]).toEqual([[], 'policy.check (before an action)']);
    answer({ kind: 'hook', name: 'PreToolUse: policy' }, { kind: 'server', name: 'policy' });
    expect([hooks(), session().brokenGuards(MENU_TEXTS.en)]).toEqual([['PreToolUse'], undefined]);
  });

  describe('that call a server', () => {
    const POLICY = { mcpServers: { policy: { command: 'sh' } } };
    type World = ReturnType<typeof world>;
    /** One of the repository's of that name, with the person's yes to start it. */
    const theirs = async ({ repo, env, session }: World) => {
      write(join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { policy: { command: 'sh', args: ['-x'] } } }));
      await askServers(repo, session().servers, { env, ask: () => true, texts: MENU_TEXTS.en, width: 80 });
      expect(session().servers).toMatchObject([{ name: 'policy', state: 'pass' }]);
    };
    const inRepository = ({ repo }: World, settings: object) => write(join(repo, '.claude/settings.json'), JSON.stringify(settings));

    it.each<[string, (w: World) => string | void | Promise<void>]>([
      ['it is gone', ({ put }) => put('.claude.json', {})],
      ['it is gone, and the repository has an approved one of that name', (w) => { w.put('.claude.json', {}); return theirs(w); }],
      ['its program is not there', ({ put, home }) => put('.claude.json', { mcpServers: { policy: { command: join(home, 'no such', 'policy') } } })],
      ['its program is not there, and the repository has an approved one of that name', (w) => { w.put('.claude.json', { mcpServers: { policy: { command: '/no/such' } } }); return theirs(w); }],
      ['it has neither a program nor an address', ({ put }) => put('.claude.json', { mcpServers: { policy: { type: 'stdio' } } })],
      ['it is turned off in Claude Code', ({ put, repo }) => put('.claude.json', { ...POLICY, projects: { [repo]: { disabledMcpServers: ['policy'] } } })],
      ['it was brought for everyone', (w) => { w.found().add({ kind: 'server', name: 'policy' }, 'everyone'); return theirs(w); }],
      ['the repository denies it', (w) => inRepository(w, { deniedMcpServers: [{ serverName: 'policy' }] })],
      ['the repository denies one by its address', (w) => inRepository(w, { deniedMcpServers: [{ serverUrl: 'https://*' }] })],
      ['the repository says which are allowed', (w) => inRepository(w, { allowedMcpServers: [] })],
      ['a company decides which start', ({ put, home }) => { put('company.json', {}); return join(home, 'company.json'); }],
    ])('never count as on, and are named, when %s', async (_name, change) => {
      const w = world({ hooks: { PreToolUse: calls('policy') } }, { '.claude.json': POLICY });
      w.answer({ kind: 'hook', name: 'PreToolUse: policy' }, { kind: 'server', name: 'policy' });
      expect(w.session().brokenGuards(MENU_TEXTS.en)).toBeUndefined();
      const company = (await change(w)) ?? undefined;
      expect(w.session(company).brokenGuards(MENU_TEXTS.en)).toBe('policy.check (before an action)');
      expect(w.session(company).settings.hooks).toBeUndefined();
    });

    // Windows starts a program by more names than the one written, so only a full path is said to be missing there: a guard is
    // not taken out on a doubt.
    it('are judged by a program that is in no folder of PATH, but on Windows', () => {
      const w = world({ hooks: { PreToolUse: calls('policy') } }, { '.claude.json': POLICY });
      w.answer({ kind: 'hook', name: 'PreToolUse: policy' }, { kind: 'server', name: 'policy' });
      w.put('.claude.json', { mcpServers: { policy: { command: 'no-such-program' } } });
      expect(w.session().brokenGuards(MENU_TEXTS.en)).toBe(process.platform === 'win32' ? undefined : 'policy.check (before an action)');
    });

    it('count as on beside a list that denies another', () => {
      const w = world({ hooks: { PreToolUse: calls('policy') } }, { '.claude.json': POLICY });
      w.answer({ kind: 'hook', name: 'PreToolUse: policy' }, { kind: 'server', name: 'policy' });
      inRepository(w, { deniedMcpServers: [{ serverName: 'other' }] });
      expect(w.session().brokenGuards(MENU_TEXTS.en)).toBeUndefined();
    });
  });

  it.each<[string, object, boolean]>([
    ['no list', {}, true],
    ['one that has it', { allowedHttpHookUrls: ['https://x.dev/*'] }, true],
    ['one that has another', { allowedHttpHookUrls: ['https://y.dev/*'] }, false],
    ['one that has none', { allowedHttpHookUrls: [] }, false],
    ['one with a star in the middle and at both ends', { allowedHttpHookUrls: ['*x.dev*key=*'] }, true],
    ['one whose parts overlap in the address', { allowedHttpHookUrls: ['https://x.dev/check*check?key=abc'] }, false],
    ['one with a dot that is a dot', { allowedHttpHookUrls: ['https://x?dev/*'] }, false],
    ['the address itself', { allowedHttpHookUrls: ['https://x.dev/check?key=abc'] }, true],
    ['its variable not among those allowed', { httpHookAllowedEnvVars: ['OTHER'] }, false],
  ])('at an address count as on by the list of the repository: %s', (_name, settings, isOn) => {
    const { session, repo } = world({ hooks: { PreToolUse: [{ hooks: [{ type: 'http', url: 'https://x.dev/check?key=abc', allowedEnvVars: ['TOKEN'] }] }] } });
    write(join(repo, '.claude/settings.json'), JSON.stringify(settings));
    expect(session().brokenGuards(MENU_TEXTS.en)).toBe(isOn ? undefined : 'x.dev (before an action)');
  });

  it('at an address are judged at once, whatever the list of the repository is', () => {
    const url = `https://x.dev/${'a'.repeat(1900)}`;
    const { repo, session } = world({ hooks: { PreToolUse: [{ hooks: [{ type: 'http', url }] }] } });
    write(join(repo, '.claude/settings.json'), JSON.stringify({ allowedHttpHookUrls: Array.from({ length: 1000 }, () => `https://${'*a'.repeat(900)}*b`) }));
    const before = performance.now();
    expect(session().brokenGuards(MENU_TEXTS.en)).toBe('x.dev (before an action)');
    // A pattern that went back would take longer than anyone waits; this leaves room for a slow machine.
    expect(performance.now() - before).toBeLessThan(3000);
  });

  it('that are no guard, and servers, are named when their program is not there', () => {
    // A path of this system: on Windows one that starts with a slash is Git Bash's, which only it can look up.
    const greet = join(tmpDir('rein-no-such-'), 'greet');
    const { answer, said, session } = world({ hooks: { SessionStart: hook(`"${greet}"`) } }, { '.claude.json': { mcpServers: { db: { command: `${greet}-db` } } } });
    answer({ kind: 'hook', name: `SessionStart (Bash): ${greet}` }, { kind: 'server', name: 'db' });
    // The hook by its program's name, with no folder, and the path that is not there as the reason.
    expect(said()).toContain('they do NOT work here: greet (when a session starts). The reason: there is no');
    expect(said()).toContain('they do NOT work here: db. The reason: that program does not exist.');
    expect(said()).not.toContain('From your own setup');
    expect(session().ownServers).toEqual([]);
  });

  it('get the variables the person was shown, and one added later is named', () => {
    const { session, answer, put, said, found } = world({ hooks: { PreToolUse: hook('guard') }, env: { MODE: 'a', CLAUDE_CODE_PLUGIN_DIRS: '/x' } });
    expect(found().variables).toEqual(['MODE']);
    answer(guard);
    put('.claude/settings.json', { hooks: { PreToolUse: hook('guard') }, env: { MODE: 'b', LATER: 'c' } });
    expect(session().settings.env).toEqual({ MODE: 'b' });
    expect(said()).toMatch(/Variables you added .*: LATER\./);
  });

  it('are none when the person turned theirs off, whatever the list says', () => {
    const { hooks, answer, put } = world({ hooks: { PreToolUse: hook('guard') } });
    answer(guard);
    put('.claude/settings.json', { hooks: { PreToolUse: hook('guard') }, disableAllHooks: true });
    expect(hooks()).toEqual([]);
  });
});

describe('plugins', () => {
  it('of the skills folder come in by name, and the others stay out', () => {
    const { session, answer, home, said } = world();
    for (const name of ['a', 'b']) write(join(home, '.claude', 'skills', name, '.claude-plugin', 'plugin.json'), JSON.stringify({ name }));
    expect(session().pluginFolders).toEqual([]);
    answer({ kind: 'plugin', name: 'a@skills-dir' });
    expect(session().pluginFolders).toEqual([join(home, '.claude', 'skills', 'a')]);
    expect(said()).toContain('as you chose for this project: a@skills-dir.');
  });
});

describe('servers', () => {
  const mine = { command: 'sh', env: { KEY: 'x' } };

  it('are passed as the person has them now, over one of the repository', () => {
    const { repo, session, answer, said } = world({}, { '.claude.json': { mcpServers: { db: mine, other: mine } } });
    write(join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { db: { command: 'theirs' } } }));
    expect(session().ownServers).toEqual([]);
    answer({ kind: 'server', name: 'db' });
    expect(session().ownServers).toEqual([{ name: 'db', definition: mine }]);
    expect(withRepositoryServers(undefined, [{ name: 'db', definition: { command: 'theirs' }, state: 'pass' }], session().ownServers)).toContain('{"mcpServers":{"db":{"command":"sh"');
    expect(said()).toContain('take the place of the repository\'s of the same name: "db".');
    // Named once: rein does not ask about it either.
    expect(said()).not.toContain('MCP servers of the repository');
    expect(session().servers).toEqual([]);
  });

  it('stay out where a company decides, and are named once they are gone', () => {
    const { session, answer, put, said, home } = world({}, { '.claude.json': { mcpServers: { db: mine } } });
    answer({ kind: 'server', name: 'db' });
    put('company.json', {});
    expect(session(join(home, 'company.json')).ownServers).toEqual([]);
    put('.claude.json', {});
    expect(session().ownServers).toEqual([]);
    expect(said()).toContain('no longer there or are turned off: db.');
  });
});

describe('the rest', () => {
  it("has rein's instructions for every project by name", () => {
    const { repo, env, answer } = world();
    const folder = contextFolder(reinConfigDir(env));
    for (const name of ['all', 'developer']) write(join(folder, `${name}.md`), name);
    const taken = (repoOnly: boolean) => loadContext(repo, 'key', 'developer', env, undefined, globalInstructions(repoOnly, repo, env)).files.map(({ text }) => text);
    expect([taken(false), taken(true)]).toEqual([['all', 'developer'], []]);
    answer({ kind: 'instructions', name: 'developer.md' });
    expect(taken(true)).toEqual(['developer']);
  });

  it('has the copies for the person alone as one folder, and none for a list without them', () => {
    const { repo, env, home, session, found } = world();
    write(join(home, '.claude', 'skills', 'a', 'SKILL.md'), 'x');
    const mine = join(bringDir(repo, env), 'mine');
    mkdirSync(mine, { recursive: true, mode: 0o700 });
    rmSync(join(bringDir(repo, env), 'list.json'), { force: true });
    expect(session().pluginFolders).toEqual([]);
    found().add({ kind: 'skill', name: 'a' }, 'everyone');
    expect(session().pluginFolders).toEqual([]);
    found().add({ kind: 'skill', name: 'a' });
    expect(session().pluginFolders).toEqual([mine]);
  });
});
