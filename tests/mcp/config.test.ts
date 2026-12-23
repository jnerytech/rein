import { describe, expect, it } from 'vitest';
import { buildConfig, PRINTED_VARIABLES, type ConfigInputs, type ConfigResult, type PathFacts } from '../../src/mcp/config.js';
import { textsFor } from '../../src/menu-texts.js';

// ADR 0020, section 2: the printed configuration, on a disk made of the paths each case names.

const UID = 1000;
const dir = (mode = 0o755, uid = UID, gid = UID): PathFacts => ({ isFile: false, isDirectory: true, isExecutable: true, uid, gid, mode: 0o040000 | mode });
const file = (mode = 0o755, uid = UID, gid = UID): PathFacts => ({ isFile: true, isDirectory: false, isExecutable: (mode & 0o111) !== 0, uid, gid, mode: 0o100000 | mode });

const HOME = '/home/ana';
const NODE = `${HOME}/.nvm/versions/node/v26/bin/node`;
const CLI = `${HOME}/.nvm/versions/node/v26/lib/node_modules/@jnerytech/rein/dist/cli.js`;
const PATH = `${HOME}/.local/bin:${HOME}/.nvm/versions/node/v26/bin:/usr/bin`;

/** A machine with git, tmux, claude and node; `over` adds or replaces paths (null removes one), `links` point elsewhere. */
function disk(over: Record<string, PathFacts | null> = {}, links: Record<string, string> = {}): ConfigInputs['disk'] {
  const all: Record<string, PathFacts | null> = {
    '/usr/bin/git': file(0o755, 0, 0),
    '/usr/bin/tmux': file(0o755, 0, 0),
    [`${HOME}/.local/bin/claude`]: file(),
    [NODE]: file(),
    [CLI]: file(0o644),
    ...over,
  };
  for (const path of Object.keys(all)) {
    if (all[path] === null) continue;
    for (let at = path; at !== '/'; ) {
      at = at.slice(0, at.lastIndexOf('/')) || '/';
      if (all[at] === undefined) all[at] = at === '/' || at.startsWith('/usr') || at === '/home' ? dir(0o755, 0, 0) : dir();
    }
  }
  const real = (path: string): string => {
    for (const [from, to] of Object.entries(links)) if (path === from || path.startsWith(`${from}/`)) return real(to + path.slice(from.length));
    return path;
  };
  return {
    realpath: (path) => (all[real(path)] ? real(path) : undefined),
    facts: (path) => all[real(path)] ?? undefined,
  };
}

const inputs = (over: Partial<ConfigInputs> = {}, env: NodeJS.ProcessEnv = {}): ConfigInputs => ({
  client: 'claude-desktop',
  only: [],
  env: { PATH, WSL_DISTRO_NAME: 'Ubuntu-24.04', ...env },
  platform: 'linux',
  isWsl: true,
  home: HOME,
  uid: UID,
  node: NODE,
  cli: CLI,
  projects: [],
  disk: disk(),
  ...over,
});

const say = textsFor('en');
const printed = (result: ConfigResult) => {
  if ('refusal' in result) throw new Error(result.refusal(say));
  return { text: result.text, notes: result.notes(say).join('\n') };
};
const refusal = (result: ConfigResult) => ('refusal' in result ? result.refusal(say) : undefined);
const args = (result: ConfigResult): string[] => (JSON.parse(printed(result).text) as { mcpServers: { rein: { args: string[] } } }).mcpServers.rein.args;
const pathOf = (result: ConfigResult) => args(result).find((arg) => arg.startsWith('PATH='))!.slice(5).split(':');

describe('the printed command', () => {
  it('is wsl.exe with the full paths in WSL', () => {
    const { text } = printed(buildConfig(inputs({ only: ['/home/ana/a shop'] })));
    expect(JSON.parse(text)).toEqual({
      mcpServers: { rein: { command: 'wsl.exe', args: ['-d', 'Ubuntu-24.04', '--exec', '/usr/bin/env', `PATH=${PATH}`, NODE, CLI, 'mcp', '--only', '/home/ana/a shop'] } },
    });
  });

  it('is /usr/bin/env on Linux and macOS', () => {
    for (const platform of ['linux', 'darwin'] as const) {
      const { text } = printed(buildConfig(inputs({ platform, isWsl: false })));
      expect(JSON.parse(text)).toEqual({ mcpServers: { rein: { command: '/usr/bin/env', args: [`PATH=${PATH}`, NODE, CLI, 'mcp'] } } });
    }
  });

  it('is one claude mcp add line for Claude Code, quoted for a shell, without wsl.exe or the distribution', () => {
    const { text } = printed(buildConfig(inputs({ client: 'claude-code', only: ["/home/ana/ana's $shop"] }, { WSL_DISTRO_NAME: undefined })));
    expect(text).toBe(`claude mcp add --scope user rein -- /usr/bin/env PATH=${PATH} ${NODE} ${CLI} mcp --only '/home/ana/ana'\\''s $shop'`);
  });

  it('stops in WSL without the name of the distribution, and on native Windows', () => {
    expect(refusal(buildConfig(inputs({}, { WSL_DISTRO_NAME: '' })))).toBe(say.mcpConfig.noDistribution);
    expect(refusal(buildConfig(inputs({ platform: 'win32' })))).toBe(say.mcpConfig.windows);
  });

  it('refuses an npx cache', () => {
    expect(refusal(buildConfig(inputs({ cli: `${HOME}/.npm/_npx/1a2b/node_modules/@jnerytech/rein/dist/cli.js` })))).toBe(say.mcpConfig.npxCache);
  });

  it('says where to paste it', () => {
    expect(printed(buildConfig(inputs())).notes).toContain('%APPDATA%\\Claude\\claude_desktop_config.json');
    expect(printed(buildConfig(inputs({ platform: 'darwin', isWsl: false }))).notes).toContain('~/Library/Application Support/Claude/');
    expect(printed(buildConfig(inputs({ client: 'claude-code' }))).notes).toContain(say.mcpConfig.pasteCode);
  });
});

describe('the variables', () => {
  it('prints only the named ones, when set and not empty, on both outputs', () => {
    const env: NodeJS.ProcessEnv = { ANTHROPIC_API_KEY: 'MARKED-1', HTTPS_PROXY: 'MARKED-2', REIN_GATEWAY_URL: 'MARKED-3', NODE_OPTIONS: 'MARKED-4', HOME: 'MARKED-5', XDG_STATE_HOME: '/s', XDG_CONFIG_HOME: '/c', CLAUDE_CONFIG_DIR: '/d', REIN_LANG: 'pt-BR', REIN_AUTOCOMPACT: '', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '500000' };
    for (const client of ['claude-desktop', 'claude-code'] as const) {
      const { text, notes } = printed(buildConfig(inputs({ client }, env)));
      expect(`${text}\n${notes}`).not.toContain('MARKED');
      for (const set of ['XDG_STATE_HOME=/s', 'XDG_CONFIG_HOME=/c', 'CLAUDE_CONFIG_DIR=/d', 'REIN_LANG=pt-BR', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW=500000']) expect(text).toContain(set);
      expect(text).not.toContain('REIN_AUTOCOMPACT');
      expect(text).not.toContain('WSL_DISTRO_NAME');
    }
    expect(PRINTED_VARIABLES).toHaveLength(7);
  });

  it('warns that TMUX_TMPDIR does not go with the configuration', () => {
    const { text, notes } = printed(buildConfig(inputs({}, { TMUX_TMPDIR: '/run/sockets' })));
    expect(text).not.toContain('TMUX_TMPDIR');
    expect(notes).toContain(say.mcpConfig.tmuxFolder);
    expect(printed(buildConfig(inputs())).notes).not.toContain('TMUX_TMPDIR');
  });

  it.each(['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR'])('stops when %s is not a full path', (name) => {
    expect(refusal(buildConfig(inputs({}, { [name]: 'state' })))).toBe(say.mcpConfig.notFullPath(name));
  });

  it('stops when a value has a control character', () => {
    for (const result of [buildConfig(inputs({}, { REIN_LANG: 'en\nX=1' })), buildConfig(inputs({ only: ['/a\tb'] }))]) expect(refusal(result)).toBe(say.mcpConfig.controlCharacter);
  });

  it('takes a REIN_CLAUDE_BIN that is a full path in a safe folder, and needs no claude in PATH then', () => {
    const over = { [`${HOME}/.local/bin/claude`]: null, '/opt/claude/claude-9': file(0o755, 0, 0), '/opt/claude': dir(0o755, 0, 0), '/opt': dir(0o755, 0, 0) };
    const result = buildConfig(inputs({ disk: disk(over) }, { REIN_CLAUDE_BIN: '/opt/claude/claude-9' }));
    expect(args(result)).toContain('REIN_CLAUDE_BIN=/opt/claude/claude-9');
    expect(printed(result).notes).toContain(say.mcpConfig.uses('claude', '/opt/claude/claude-9'));
  });

  it('stops on a REIN_CLAUDE_BIN that is relative, in an unsafe folder or not there, and looks a bare name up', () => {
    const over = { '/tmp/x/claude': file(), '/tmp/x': dir(), '/tmp': dir(0o1777, 0, 0) };
    expect(refusal(buildConfig(inputs({}, { REIN_CLAUDE_BIN: 'bin/claude' })))).toContain(say.mcpConfig.why.relative);
    expect(refusal(buildConfig(inputs({ disk: disk(over) }, { REIN_CLAUDE_BIN: '/tmp/x/claude' })))).toContain(say.mcpConfig.why.writable);
    expect(refusal(buildConfig(inputs({}, { REIN_CLAUDE_BIN: '/usr/bin/claude' })))).toBe(say.mcpConfig.notAProgram('/usr/bin/claude'));
    expect(refusal(buildConfig(inputs({}, { REIN_CLAUDE_BIN: 'claude-next' })))).toBe(say.mcpConfig.notInPath('claude-next'));
  });
});

describe('the filtered PATH', () => {
  const filtered = (folders: string, over: Partial<ConfigInputs> = {}) => buildConfig(inputs(over, { PATH: `${folders}:${PATH}` }));
  const kept = PATH.split(':');
  const withDisk = (folder: string, facts: PathFacts, more: Record<string, PathFacts> = {}) => filtered(folder, { disk: disk({ [folder]: facts, ...more }) });

  it('keeps the order, and drops repeats and folders that are not there', () => {
    expect(pathOf(filtered(`/usr/bin/:/nowhere:/usr/bin`))).toEqual(['/usr/bin', ...kept.slice(0, 2)]);
  });

  it('reports the folders others can change by the topmost one that fails, and counts those that are not there', () => {
    const open = { '/mnt/c': dir(0o777, 0, 0), '/mnt': dir(0o755, 0, 0), '/mnt/c/a': dir(0o777, 0, 0), '/mnt/c/b/bin': dir(0o777, 0, 0), '/opt/x': dir(0o777, 0, 0), '/opt': dir(0o755, 0, 0) };
    const { notes } = printed(filtered('/mnt/c/a:/nowhere:/mnt/c/b/bin:/opt/x:/gone', { disk: disk(open) }));
    expect(notes.split('\n').filter((line) => line.startsWith('Left out'))).toEqual([
      say.mcpConfig.droppedMany(2, '/mnt/c', say.mcpConfig.why.writable),
      say.mcpConfig.dropped('/opt/x', say.mcpConfig.why.writable),
      say.mcpConfig.droppedMissing(2),
    ]);
  });

  it('says what was left out first, then the programs, the warnings, and last where to paste', () => {
    const { notes } = printed(filtered('.', { disk: disk({ '/usr/bin/tmux': null }) }));
    const lines = notes.split('\n');
    expect(lines.slice(0, 3)).toEqual([say.mcpConfig.dropped('.', say.mcpConfig.why.relative), say.mcpConfig.uses('git', '/usr/bin/git'), say.mcpConfig.uses('claude', `${HOME}/.local/bin/claude`)]);
    expect(lines.slice(3)).toEqual([say.mcpConfig.noTmux, say.mcpConfig.seesAll, say.mcpConfig.pasteDesktop('%APPDATA%\\Claude\\claude_desktop_config.json')]);
  });

  it('drops a folder that is not a full path, the empty entry included', () => {
    expect(pathOf(filtered('.::bin'))).toEqual(kept);
    expect(printed(filtered('.')).notes).toContain(say.mcpConfig.dropped('.', say.mcpConfig.why.relative));
  });

  it('drops a folder in a node_modules, also through a link', () => {
    const at = '/home/ana/shop/node_modules/.bin';
    expect(pathOf(withDisk(at, dir()))).toEqual(kept);
    expect(pathOf(filtered('/home/ana/bin', { disk: disk({ [at]: dir() }, { '/home/ana/bin': at }) }))).toEqual(kept);
  });

  it('drops a folder in a project, as written or as its real path', () => {
    const bin = '/home/ana/shop/bin';
    expect(pathOf(filtered(bin, { projects: ['/home/ana/shop'], disk: disk({ [bin]: dir() }) }))).toEqual(kept);
    // A link in the project to a safe folder: the project's agents can point it elsewhere.
    expect(pathOf(filtered('/home/ana/shop/tools', { projects: ['/home/ana/shop'], disk: disk({ '/home/ana/shop': dir() }, { '/home/ana/shop/tools': '/usr/bin' }) }))).toEqual(kept);
    // A project named through a link holds what is in the real folder.
    expect(pathOf(filtered(bin, { projects: ['/home/ana/link'], disk: disk({ [bin]: dir() }, { '/home/ana/link': '/home/ana/shop' }) }))).toEqual(kept);
    // A folder whose name only starts as a project's is another folder.
    expect(pathOf(filtered('/home/ana/shop-bin', { projects: ['/home/ana/shop'], disk: disk({ '/home/ana/shop-bin': dir() }) }))).toContain('/home/ana/shop-bin');
  });

  it('skips the project rule for a root that is the home folder or holds it', () => {
    for (const root of [HOME, '/home', '/']) expect(pathOf(buildConfig(inputs({ projects: [root] })))).toEqual(kept);
  });

  it('keeps nvm’s Node, inside the repository ~/.nvm', () => {
    expect(pathOf(buildConfig(inputs({ projects: ['/home/ana/shop'], disk: disk({ [`${HOME}/.nvm/.git`]: dir() }) })))).toEqual(kept);
  });

  it.each([
    ['writable by all', dir(0o777)],
    ['writable by all with the sticky bit', dir(0o1777, 0, 0)],
    ['writable by another group', dir(0o775, UID, 27)],
    ['another user’s', dir(0o755, 1001, 1001)],
  ])('drops a folder %s, and one under it', (_, facts) => {
    expect(pathOf(withDisk('/opt/x', facts, { '/opt': dir(0o755, 0, 0) }))).toEqual(kept);
    expect(pathOf(withDisk('/opt/x/bin', dir(), { '/opt/x': facts, '/opt': dir(0o755, 0, 0) }))).toEqual(kept);
  });

  it('drops a link whose own folder others can write, and one that leads to such a folder', () => {
    const open = { '/opt': dir(0o777, 0, 0) };
    expect(pathOf(filtered('/opt/link', { disk: disk(open, { '/opt/link': '/usr/bin' }) }))).toEqual(kept);
    expect(pathOf(filtered('/home/ana/link', { disk: disk({ ...open, '/opt/bin': dir() }, { '/home/ana/link': '/opt/bin' }) }))).toEqual(kept);
  });

  it.each([
    ['the user’s own group', dir(0o775, UID, UID), 'linux'],
    ['root’s group', dir(0o775, 0, 0), 'linux'],
    ['admin on macOS', dir(0o775, UID, 80), 'darwin'],
  ] as const)('keeps a folder writable by %s', (_, facts, platform) => {
    expect(pathOf(filtered('/opt/x', { platform, isWsl: platform === 'linux', disk: disk({ '/opt/x': facts, '/opt': dir(0o755, 0, 0) }) }))).toContain('/opt/x');
  });

  it('gives group 80 nothing outside macOS', () => {
    expect(pathOf(withDisk('/opt/x', dir(0o775, UID, 80), { '/opt': dir(0o755, 0, 0) }))).toEqual(kept);
  });
});

describe('the programs', () => {
  it.each(['git', 'claude'])('stops without %s, saying only that it is not in PATH', (name) => {
    const at = name === 'git' ? '/usr/bin/git' : `${HOME}/.local/bin/claude`;
    expect(refusal(buildConfig(inputs({ disk: disk({ [at]: null, [`${HOME}/.local/bin`]: dir(), '/usr/bin': dir(0o755, 0, 0) }) })))).toBe(say.mcpConfig.notInPath(name));
  });

  it.each(['git', 'claude'])('names the %s it found in a folder that is left out, and why', (name) => {
    const over = { '/usr/bin/git': null, [`${HOME}/.local/bin/claude`]: null, [`${HOME}/.local/bin`]: dir(), '/usr/bin': dir(0o755, 0, 0), [`/home/ana/shop/bin/${name}`]: file() };
    const kept = name === 'git' ? {} : { '/usr/bin/git': file(0o755, 0, 0) };
    const result = buildConfig(inputs({ projects: ['/home/ana/shop'], disk: disk({ ...over, ...kept }) }, { PATH: `/home/ana/shop/bin:${PATH}` }));
    expect(refusal(result)).toBe(say.mcpConfig.leftOut(name, `/home/ana/shop/bin/${name}`, say.mcpConfig.why.project));
  });

  it('passes over a file that cannot be run', () => {
    expect(refusal(buildConfig(inputs({ disk: disk({ '/usr/bin/git': file(0o644, 0, 0) }) })))).toBe(say.mcpConfig.notInPath('git'));
  });

  it('warns without tmux, and says which programs will be used', () => {
    const { notes } = printed(buildConfig(inputs({ disk: disk({ '/usr/bin/tmux': null }) })));
    expect(notes).toContain(say.mcpConfig.noTmux);
    expect(notes).toContain(say.mcpConfig.uses('git', '/usr/bin/git'));
    expect(notes).toContain(say.mcpConfig.uses('claude', `${HOME}/.local/bin/claude`));
  });

  it('warns without --only, and not with it', () => {
    expect(printed(buildConfig(inputs())).notes).toContain(say.mcpConfig.seesAll);
    expect(printed(buildConfig(inputs({ only: ['/home/ana/shop'] }))).notes).not.toContain(say.mcpConfig.seesAll);
  });

  it('warns of a program that a kept folder links into a project, or that others can change', () => {
    const planted = '/home/ana/shop/claude';
    const linked = buildConfig(inputs({ projects: ['/home/ana/shop'], disk: disk({ [planted]: file(), [`${HOME}/.local/bin/claude`]: null, [`${HOME}/.local/bin`]: dir() }, { [`${HOME}/.local/bin/claude`]: planted }) }));
    expect(printed(linked).notes).toContain(say.mcpConfig.unsafeFile(planted));
    const open = buildConfig(inputs({ disk: disk({ '/usr/bin/git': file(0o777, 0, 0), '/usr/bin/tmux': file(0o757, 0, 0) }) }));
    for (const path of ['/usr/bin/git', '/usr/bin/tmux']) expect(printed(open).notes).toContain(say.mcpConfig.unsafeFile(path));
    const asked = buildConfig(inputs({ projects: ['/home/ana/shop'], disk: disk({ [planted]: file(), '/opt': dir(0o755, 0, 0) }, { '/opt/claude': planted }) }, { REIN_CLAUDE_BIN: '/opt/claude' }));
    expect(printed(asked).notes).toContain(say.mcpConfig.unsafeFile(planted));
  });

  it('prints rein’s own path with a warning when a project or another user can change it', () => {
    const clone = '/home/ana/rein';
    const cli = `${clone}/dist/cli.js`;
    const inProject = buildConfig(inputs({ cli, projects: [clone], disk: disk({ [cli]: file(0o644) }) }));
    expect(args(inProject)).toContain(cli);
    expect(printed(inProject).notes).toContain(say.mcpConfig.unsafeFile(cli));
    expect(printed(buildConfig(inputs({ cli, disk: disk({ [cli]: file(0o666) }) }))).notes).toContain(say.mcpConfig.unsafeFile(cli));
    expect(printed(buildConfig(inputs())).notes).not.toContain('Warning');
  });
});
