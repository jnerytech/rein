/** The person's guards in an isolated session (ADR 0036, section 4): what passes, what is named as not working, what stays out. */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { guardsOf, withoutReinPlugin } from '../src/guards.js';
import type { OwnFile } from '../src/repo-only.js';
import { write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const file = (settings: object, from: OwnFile['from'] = 'user'): OwnFile => ({ file: `/u/${from}.json`, settings: settings as OwnFile['settings'], folder: '/u', from });
const command = (text = 'check') => [{ matcher: 'Bash', hooks: [{ type: 'command', command: text }] }];

function world() {
  const claudeDir = join(tmpDir('rein-guards-'), 'claude');
  const project = join(claudeDir, '..', 'shop');
  const of = (files: OwnFile[], repository: object[] = []) => guardsOf({ files, repository: repository as Record<string, unknown>[], claudeDir, projects: [project] });
  const json = (path: string, value: unknown) => write(join(claudeDir, path), JSON.stringify(value));
  return { claudeDir, project, of, json };
}

describe('the hooks', () => {
  it('are guards on every event but those that have no say, a new one of Claude Code too', () => {
    const hooks = { PreToolUse: command(), PostToolUse: command(), UserPromptSubmit: command(), NewInTheNextVersion: command(), SessionStart: command(), Notification: command(), MessageDisplay: command() };
    const { on, settings } = world().of([file({ hooks })]);
    expect(on).toEqual(['PreToolUse (Bash): check', 'PostToolUse (Bash): check', 'UserPromptSubmit (Bash): check', 'NewInTheNextVersion (Bash): check']);
    expect(Object.keys(settings.hooks as object)).toEqual(['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'NewInTheNextVersion', 'MessageDisplay']);
    // Or a repository that turns hooks off would silence them.
    expect(settings.disableAllHooks).toBe(false);
  });

  it('that call a server which stays out are named and never counted as on', () => {
    const { on, broken, settings } = world().of([file({ hooks: { PreToolUse: [{ hooks: [{ type: 'mcp_tool', server: 'policy', tool: 'x' }] }] } })]);
    expect({ on, broken, settings }).toEqual({ on: [], broken: [{ name: 'PreToolUse: policy', why: 'server' }], settings: { disableAllHooks: false } });
  });

  it('whose program is not there are named, in each way a full path is written', () => {
    const { claudeDir, of } = world();
    const there = join(claudeDir, 'my guard.sh');
    write(there, '');
    const hooks = { PreToolUse: [...command(`"${there}" --x`), ...command(join(claudeDir, 'gone.sh')), ...command('~/no/such/guard'), ...command('$HOME/no/such/guard'), ...command('$OTHER/guard'), ...command('node guard.js')] };
    const { on, broken } = of([file({ hooks })]);
    expect(broken.map(({ why }) => why)).toEqual(['program', 'program', 'program']);
    expect(on).toEqual([`PreToolUse (Bash): ${there}`, 'PreToolUse (Bash): $OTHER/guard', 'PreToolUse (Bash): guard.js']);
  });

  it('of a file rein cannot tell about are counted, and do not pass', () => {
    const guards = world().of([file({ hooks: { PreToolUse: command('theirs') }, enabledPlugins: { 'a@b': true } }, 'doubt')]);
    expect(guards).toMatchObject({ on: [], broken: [], unsure: 2, settings: {} });
  });

  it('do not pass when the person turned their hooks off, whatever a file in doubt says', () => {
    const { of } = world();
    const on = file({ hooks: { PreToolUse: command() } });
    expect(of([on, file({ disableAllHooks: true }, 'local')]).settings).toEqual({});
    expect(of([on, file({ disableAllHooks: true }, 'doubt')]).on).toHaveLength(1);
  });
});

describe("rein's own plugin", () => {
  const mine = { source: { source: 'github', repo: 'jnerytech/rein' } };

  it('is taken out of the settings, with its marketplace when nothing else comes from it', () => {
    expect(withoutReinPlugin({ model: 'x', enabledPlugins: { 'rein@jnerytech': true }, extraKnownMarketplaces: { jnerytech: mine } })).toEqual({ model: 'x' });
    expect(withoutReinPlugin({ enabledPlugins: { 'rein@jnerytech': true, 'a@b': true }, extraKnownMarketplaces: { jnerytech: mine, b: {} } })).toEqual({ enabledPlugins: { 'a@b': true }, extraKnownMarketplaces: { b: {} } });
    const beside = { enabledPlugins: { 'other@jnerytech': true }, extraKnownMarketplaces: { jnerytech: mine } };
    expect(withoutReinPlugin({ ...beside, enabledPlugins: { ...beside.enabledPlugins, 'rein@jnerytech': true } })).toEqual(beside);
  });

  it('leaves settings that do not have it as they are', () => {
    for (const settings of [{}, { enabledPlugins: 'x' }, { enabledPlugins: { 'a@b': true }, extraKnownMarketplaces: { jnerytech: mine } }]) expect(withoutReinPlugin(settings as Record<string, unknown>)).toBe(settings);
  });
});

describe('the variables a guard may read', () => {
  const hooks = { PreToolUse: command() };

  it('pass, but for those that steer Claude Code or rein and those of an account', () => {
    const env = { MY_POLICY: 'on', CLAUDE_CODE_PLUGIN_DIRS: '/x', claude_code_x: '1', REIN_LANG: 'en', ANTHROPIC_API_KEY: 'k' };
    expect(world().of([file({ hooks, env })]).settings.env).toEqual({ MY_POLICY: 'on' });
  });

  it('leave the repository its own value, and are named when it is another', () => {
    const { settings, repositorySets } = world().of([file({ hooks, env: { A: '1', B: '1', C: '1' } })], [{ env: { A: '2', B: '1' } }]);
    expect(settings.env).toEqual({ C: '1' });
    expect(repositorySets).toEqual(['A']);
  });

  it('stay out with no guard', () => {
    expect(world().of([file({ env: { MY_POLICY: 'on' } })]).settings).toEqual({});
  });
});

describe('the plugins', () => {
  const source = { source: 'github', repo: 'me/mine' };
  const GUARD = { hooks: { PreToolUse: command() } };

  /** `grd@mk`, installed from a marketplace of the person's. */
  function installed(hooks: object | undefined, manifest: object | null = {}, entry: object | null = {}) {
    const w = world();
    const market = join(w.claudeDir, 'plugins', 'marketplaces', 'mk');
    const folder = join(w.claudeDir, 'plugins', 'cache', 'mk', 'grd', '1');
    write(join(folder, 'README.md'), '');
    if (manifest) write(join(folder, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'grd', ...manifest }));
    if (entry) write(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'other', ...GUARD }, { name: 'grd', source: './grd', ...entry }] }));
    if (hooks) write(join(folder, 'hooks', 'hooks.json'), JSON.stringify(hooks));
    w.json('plugins/installed_plugins.json', { plugins: { 'grd@mk': [{ scope: 'user', installPath: folder }] } });
    w.json('plugins/known_marketplaces.json', { mk: { source, installLocation: market } });
    return { ...w, folder };
  }
  const settings = { enabledPlugins: { 'grd@mk': true, 'off@mk': false }, extraKnownMarketplaces: { mk: { source: { repo: 'me/mine', source: 'github' } } }, pluginConfigs: { 'grd@mk': { options: { level: 'high' } }, 'other@mk': {} } };

  it('with a guard pass as an entry, with their options and the marketplace they come from', () => {
    const { on, settings: passed } = installed(GUARD).of([file(settings)]);
    expect(on).toEqual(['grd@mk']);
    expect(passed).toEqual({ enabledPlugins: { 'grd@mk': true }, extraKnownMarketplaces: settings.extraKnownMarketplaces, pluginConfigs: { 'grd@mk': { options: { level: 'high' } } }, disableAllHooks: false });
  });

  it.each<[string, object | undefined, object]>([
    ['no hook', undefined, {}],
    ['only hooks with no say', { hooks: { SessionStart: command() } }, {}],
  ])('with %s stay out, and are named as such', (_, hooks, manifest) => {
    expect(installed(hooks, manifest).of([file(settings)])).toMatchObject({ on: [], broken: [], quiet: ['grd@mk'], settings: {} });
  });

  it.each<[string, object | undefined, object | null, (object | null)?]>([
    ['hooks written in the marketplace', undefined, {}, GUARD],
    ['no manifest, and hooks written in the marketplace', undefined, null, { strict: false, ...GUARD }],
    ['a marketplace that cannot be read', undefined, {}, null],
    ['hooks written in the manifest', undefined, GUARD],
    ['hooks in a file of another name', undefined, { hooks: './gone.json' }],
    ['a hook file outside the plugin', undefined, { hooks: '../../x.json' }],
    ['hooks written as code', { modules: ['./register.ts'] }, {}],
  ])('with %s come in', (_, hooks, manifest, entry) => {
    expect(installed(hooks, manifest, entry).of([file(settings)]).on).toEqual(['grd@mk']);
  });

  it.each<[string, object, object]>([
    ['its manifest', { mcpServers: { a: { command: 'a' } } }, {}],
    ['the entry of the marketplace', {}, { mcpServers: './servers.json' }],
  ])('that have servers are named as coming in without them: by %s', (_name, manifest, entry) => {
    const { withoutServers, on, things } = installed(GUARD, manifest, entry).of([file(settings)]);
    expect([withoutServers, on, things.map(({ hasServers }) => hasServers)]).toEqual([['grd@mk'], ['grd@mk'], [true]]);
    expect(installed(GUARD).of([file(settings)]).withoutServers).toEqual([]);
  });

  it('whose guard calls a server are named as not working, since the servers of a plugin stay out', () => {
    const { on, broken } = installed({ hooks: { PreToolUse: [{ hooks: [{ type: 'mcp_tool', server: 'x' }] }] } }).of([file(settings)]);
    expect({ on, broken }).toEqual({ on: [], broken: [{ name: 'grd@mk', why: 'server' }] });
  });

  it('are pinned to the source the person trusted, and stay out where rein cannot tell that it is theirs', () => {
    const theirs = { source: { source: 'directory', path: './other' } };
    const w = installed(GUARD);
    const repository = [{ extraKnownMarketplaces: { mk: theirs } }];
    expect(w.of([file(settings)], repository)).toMatchObject({ on: ['grd@mk'], settings: { extraKnownMarketplaces: { mk: { source } } } });
    const { extraKnownMarketplaces: _own, ...undeclared } = settings;
    expect(w.of([file(undeclared)], []).on).toEqual(['grd@mk']);
    const other = [{ name: 'grd@mk', why: 'marketplace' }];
    expect(w.of([file(undeclared)], repository)).toMatchObject({ on: [], broken: other, settings: {} });
    expect(w.of([file(undeclared), file({ extraKnownMarketplaces: { mk: theirs } }, 'doubt')]).broken).toEqual(other);
    w.json('plugins/known_marketplaces.json', { mk: theirs });
    expect(w.of([file(settings)])).toMatchObject({ on: [], broken: other, settings: {} });
  });

  it('stay on when only the repository turns them off, and out when the person does for this project', () => {
    const w = installed(GUARD);
    expect(w.of([file(settings)], [{ enabledPlugins: { 'grd@mk': false } }]).on).toEqual(['grd@mk']);
    expect(w.of([file(settings), file({ enabledPlugins: { 'grd@mk': false } }, 'doubt')]).on).toEqual(['grd@mk']);
    expect(w.of([file(settings), file({ enabledPlugins: { 'grd@mk': false } }, 'local')])).toMatchObject({ on: [], broken: [] });
  });

  it('are read where a marketplace that is a folder has them', () => {
    const w = installed(undefined);
    const market = join(w.claudeDir, 'market');
    write(join(market, 'grd', 'hooks', 'hooks.json'), JSON.stringify(GUARD));
    const from = { source: 'directory', path: market };
    w.json('plugins/known_marketplaces.json', { mk: { source: from, installLocation: market } });
    write(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'grd' }] }));
    w.json('plugins/installed_plugins.json', { plugins: { 'grd@mk': [{ scope: 'user', installPath: w.folder, entryDeclarations: { relativeSource: './grd' } }] } });
    expect(w.of([file({ ...settings, extraKnownMarketplaces: { mk: { source: from } } })]).on).toEqual(['grd@mk']);
  });

  it('of the skills folder go as a folder, and do not count as on when they have options', () => {
    const w = world();
    for (const [name, more] of [['plain', {}], ['asks', { userConfig: { level: {} } }]] as const) {
      w.json(`skills/${name}/.claude-plugin/plugin.json`, { name, ...more });
      w.json(`skills/${name}/hooks/hooks.json`, GUARD);
    }
    const guards = w.of([file({})]);
    expect(guards.folders.toSorted()).toEqual(['asks', 'plain'].map((name) => join(w.claudeDir, 'skills', name)));
    expect(guards).toMatchObject({ on: ['plain@skills-dir'], broken: [{ name: 'asks@skills-dir', why: 'options' }] });
    expect(w.of([file({ enabledPlugins: { 'plain@skills-dir': false, 'asks@skills-dir': false } })]).folders).toEqual([]);
  });
});
