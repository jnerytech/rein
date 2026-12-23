import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsageError } from '../src/args.js';
import { SETTINGS_FILE_PREFIX } from '../src/connection.js';
import { contextNewGuard, creatorSession } from '../src/context-new.js';
import { meterArgs } from '../src/hooks/quota-meter.js';
import { textsFor } from '../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { teamFromPersonas, type TeamDef } from '../src/team/definition.js';
import { broadAllow } from '../src/team/hooks-check.js';
import { startTeam } from '../src/team/launch.js';
import { absoluteRulePath, leadSettings, shWord } from '../src/team/lead-settings.js';
import { modelCallsSettings, turnsDir } from '../src/team/model-calls.js';
import { realPorts, type TeamPorts } from '../src/team/ports.js';
import { mergeSettings, meterSettings, setQuota } from '../src/team/quota.js';
import { resumeTeam } from '../src/team/resume.js';
import type { TeamRun } from '../src/team/registry.js';
import { leadArgs } from '../src/team/session-args.js';
import { fakePorts, type FakePorts } from './fakes/ports.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0004 and 0013 on native Windows: the hooks of the sessions run where there is no `sh`, and a guard that cannot run
// refuses the tool. The platform is passed in, so these run everywhere.

// A fake `claude` is a path that names its version (`fakeClaude`), answered here: a script would not run on every system.
vi.mock('node:child_process', async (actual) => {
  const real = await actual<typeof import('node:child_process')>();
  const spawnSync = (command: string, ...rest: unknown[]) => {
    const version = /claude-(mute|\d+\.\d+\.\d+)\.exe$/.exec(command)?.[1];
    if (version === undefined) return (real.spawnSync as (...all: unknown[]) => unknown)(command, ...rest);
    return version === 'mute' ? { status: 1, stdout: '' } : { status: 0, stdout: `${version} (Claude Code)\n` };
  };
  return { ...real, spawnSync };
});

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NODE = 'C:\\Program Files (x86)\\it\'s & co\\node.exe';
const GUARD = 'C:\\Users\\me\\it\'s & (co)\\lead-guard.js';

type Hook = { type: string; command: string; args?: string[]; onFailure?: string };
type Settings = {
  hooks: { PreToolUse?: { matcher: string; hooks: Hook[] }[]; PostToolBatch?: { hooks: Hook[] }[] };
  permissions?: { deny: string[] };
  statusLine?: { type: string; command: string };
};

const hooksOf = (settings: Settings, event: 'PreToolUse' | 'PostToolBatch'): Hook[] => (settings.hooks[event] ?? []).flatMap((entry) => entry.hooks);
const settingsOf = (args: string[]): Settings => {
  const value = args[args.indexOf('--settings') + 1]!;
  return JSON.parse(value.startsWith(SETTINGS_FILE_PREFIX) ? value.slice(SETTINGS_FILE_PREFIX.length) : value);
};

/** A `claude` that only answers `--version`; with no `version`, one that answers nothing of the sort. */
function fakeClaude(dir: string, version?: string): string {
  return join(dir, `claude-${version ?? 'mute'}.exe`);
}

function sandbox(platform: NodeJS.Platform, { version, state = 'state dir & (more)' }: { version?: string; state?: string } = {}) {
  const base = realpathSync(tmpDir('rein-winhooks-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, state), HOME: base, REIN_CLAUDE_BIN: fakeClaude(base, version) };
  const fake: FakePorts = fakePorts(new Date('2026-12-22T12:00:00Z'), env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions, platform, ask: (() => undefined) as unknown as TeamPorts['ask'] };
  const start = (def: TeamDef = teamFromPersonas(['developer'])) => startTeam(def, 'team', catalog, { cwd }, ports);
  return { base, cwd, env, fake, ports, start, run: (): TeamRun => ports.runs.read(RUN) };
}

const withQuota: TeamDef = { ...teamFromPersonas(['developer']), quota: { limits: { '5h': 80, '7d': 60 } } };

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('the guard of the lead and of a guided session', () => {
  const lead = (platform: NodeJS.Platform) => leadSettings('/p', NODE, GUARD, undefined, undefined, platform) as Settings;
  const guided = (platform: NodeJS.Platform) => contextNewGuard(['/p/a.md'], [], [], NODE, GUARD, [], platform).settings as Settings;

  it.each([['lead', lead], ['guided', guided]] as const)('%s: on Windows runs node with no shell and refuses when it cannot run', (_who, settings) => {
    expect(hooksOf(settings('win32'), 'PreToolUse')).toEqual([{ type: 'command', command: NODE, args: [GUARD], onFailure: 'block' }]);
  });

  it.each([['lead', lead], ['guided', guided]] as const)('%s: elsewhere is the sh line it was', (_who, settings) => {
    expect(hooksOf(settings('linux'), 'PreToolUse')).toEqual([{ type: 'command', command: `${shWord(NODE)} ${shWord(GUARD)} || exit 2` }]);
  });
});

describe('the hooks of a batch', () => {
  it('on Windows run node with no shell, and go on failing open', () => {
    const t = sandbox('win32', { version: '2.1.295' });
    t.start(withQuota);
    for (const [who, settings] of [
      ['lead', settingsOf(leadArgs(t.run(), catalog, undefined, undefined, t.ports))],
      ['developer-01', meterSettings(t.run(), 'developer-01', t.ports) as Settings],
    ] as const) {
      const [hook] = hooksOf(settings, 'PostToolBatch');
      expect(hook).toEqual({ type: 'command', command: process.execPath, args: [expect.stringMatching(/quota-guard\.js$/), expect.stringContaining('state dir & (more)'), who, expect.stringContaining(`${who}.md`)] });
    }
    const [calls] = hooksOf(modelCallsSettings(t.run(), 'developer-01', t.env, 'win32') as Settings, 'PostToolBatch');
    expect(calls).toEqual({ type: 'command', command: process.execPath, args: [expect.stringMatching(/model-calls-guard\.js$/), turnsDir(RUN, t.env), 'developer-01'] });
    // The lead's arguments are built with the platform of the ports.
    expect(hooksOf(settingsOf(leadArgs(t.run(), catalog, undefined, undefined, t.ports)), 'PreToolUse')[0]).toMatchObject({ command: process.execPath, onFailure: 'block' });
  });

  it('elsewhere are the sh lines they were', () => {
    const t = sandbox('linux', { version: '2.1.221' });
    t.start(withQuota);
    const settings = settingsOf(leadArgs(t.run(), catalog, undefined, undefined, t.ports));
    for (const hook of hooksOf(settings, 'PostToolBatch')) {
      expect(Object.keys(hook)).toEqual(['type', 'command']);
      expect(hook.command).toContain(`${shWord(process.execPath)} `);
    }
  });

  it('keep their arguments and what refuses when two settings are joined', () => {
    const guard = leadSettings('/p', NODE, GUARD, undefined, undefined, 'win32');
    const batch = modelCallsSettings({ run: RUN } as TeamRun, 'lead', { XDG_STATE_HOME: '/s' }, 'win32');
    const merged = mergeSettings(guard, batch) as Settings;
    expect(hooksOf(merged, 'PreToolUse')).toEqual(hooksOf(guard as Settings, 'PreToolUse'));
    expect(hooksOf(merged, 'PostToolBatch')).toEqual(hooksOf(batch as Settings, 'PostToolBatch'));
  });

  it('keep the tools each of two settings allows', () => {
    expect(mergeSettings({ permissions: { allow: ['a'] } }, { permissions: { allow: ['b'], deny: ['c'] } })).toMatchObject({ permissions: { allow: ['a', 'b'], deny: ['c'] } });
  });
});

describe('the deny rules', () => {
  const env = { XDG_STATE_HOME: 'C:\\Users\\me\\AppData' };
  const run = { run: RUN, options: { lang: 'en', quota: { limits: { '5h': 80 } } } } as unknown as TeamRun;

  it('name a Windows path as Claude Code matches it', () => {
    const calls = (modelCallsSettings(run, 'developer-01', env, 'win32') as Settings).permissions!.deny;
    expect(calls).toContain(`Edit(//c/Users/me/AppData/rein/teams/${RUN}/turns/**)`);
    const quota = (meterSettings(run, 'developer-01', { env, platform: 'win32' }) as Settings).permissions!.deny;
    const dir = `//c/Users/me/AppData/rein/teams/${RUN}/quota`;
    expect(quota.filter((r) => r.startsWith('Edit('))).toEqual(['state.json', '*.json', 'watch/**', 'seen/**'].map((name) => `Edit(${dir}/${name})`));
    expect(quota.filter((r) => r.startsWith('Edit(') && r.includes('\\'))).toEqual([]);
    expect(absoluteRulePath('\\\\server\\share\\dir')).toBe('//server/share/dir');
  });

  // Linux and macOS have the PowerShell tool too (`CLAUDE_CODE_USE_POWERSHELL_TOOL` with pwsh): a `Bash` rule alone would not hold there.
  it.each(['win32', 'linux', 'darwin'] as const)('have the PowerShell twin of every command on %s', (platform) => {
    const lead = (leadSettings('/p', NODE, GUARD, undefined, undefined, platform) as Settings).permissions!.deny;
    const guided = (contextNewGuard([], [], [], NODE, GUARD, [], platform).settings as Settings).permissions!.deny;
    for (const rules of [lead, guided]) {
      for (const bash of rules.filter((r) => r.startsWith('Bash('))) expect(rules).toContain(`PowerShell(${bash.slice('Bash('.length, -':*)'.length)} *)`);
    }
    expect(lead).toContain('PowerShell(git push *)');
    for (const cmdlet of ['Remove-Item', 'Copy-Item', 'Move-Item', 'Rename-Item', 'New-Item', 'Set-Content', 'Add-Content', 'Clear-Content', 'Out-File', 'Tee-Object']) {
      expect(guided).toContain(`PowerShell(${cmdlet} *)`);
    }
    expect((meterSettings(run, 'developer-01', { env, platform }) as Settings).permissions!.deny).toContain('PowerShell(rein team quota*)');
    expect((modelCallsSettings(run, 'developer-01', env, platform) as Settings).permissions!.deny).toContain('PowerShell(rein team calls*)');
  });

  it('of the user that allow every PowerShell command are told', () => {
    const dir = tmpDir('rein-claude-');
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ permissions: { allow: ['PowerShell', 'PowerShell(*)', 'PowerShell(Get-ChildItem *)', 'Read'] } }));
    expect(broadAllow(dir)!.rules).toEqual(['PowerShell', 'PowerShell(*)']);
  });
});

describe('the status line of the quota meter', () => {
  const run = (dir?: string) => ({ run: RUN, options: { lang: 'en', quota: { limits: { '5h': 80, '7d': 60 } }, ...(dir ? { profile: { dir } } : {}) } }) as unknown as TeamRun;
  const env = { XDG_STATE_HOME: 'C:\\Users\\me & (co)\\state' };
  const line = (profile?: string, platform: NodeJS.Platform = 'win32') => (meterSettings(run(profile), 'lead', { env, platform }) as Settings).statusLine!.command;
  const script = fileURLToPath(new URL('../src/hooks/quota-meter.js', import.meta.url));
  const state = join(env.XDG_STATE_HOME, 'rein');

  it('on Windows reads the same in Git Bash and PowerShell: bare node, every word quoted, none empty', () => {
    expect(line()).toBe(`node '${script}' '${join(state, 'teams', RUN, 'quota')}' 'lead' '5h=80,7d=60' '-' '${join(state, 'quota-samples.jsonl')}'`);
    expect(line('C:\\Users\\me\\.claude')).toContain(" 'C:\\Users\\me\\.claude' ");
  });

  it('elsewhere is the sh line it was', () => {
    expect(line(undefined, 'linux')).toContain(`${shWord(process.execPath)} `);
    expect(line(undefined, 'linux')).toContain(" '' ");
  });

  it.each(["'", '\u2018', '\u2019', '\u201a', '\u201b', '\n', '\u007f', '\u009b'])('stops, naming the path, when a word has %j', (char) => {
    let thrown: unknown;
    try {
      line(`C:\\Users\\o${char}brien\\.claude`);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(UsageError);
    const message = (thrown as Error).message;
    expect(message).toContain('brien');
    expect(message).not.toMatch(/\p{Cc}/u);
  });

  it('a team does not start without its meter', () => {
    const t = sandbox('win32', { version: '2.1.295', state: "o'brien" });
    expect(() => t.start(withQuota)).toThrow(UsageError);
    expect(t.fake.execs).toEqual([]);
    expect(t.ports.runs.list()).toEqual([]);
    // Without a limit there is no line, so nothing to refuse.
    expect(() => t.start()).not.toThrow();
  });

  it('the meter reads `-` as no value', () => {
    expect(meterArgs(['/q', 'lead', '5h=80', '-', '-'])).toEqual({ dir: '/q', member: 'lead', limits: { '5h': 80 } });
    expect(meterArgs(['/q', 'lead', '5h=80', '', ''])).toEqual({ dir: '/q', member: 'lead', limits: { '5h': 80 } });
  });
});

describe('a limit turned on for a running team', () => {
  it('is refused, and not written, when the status line of its meter cannot be', () => {
    const t = sandbox('win32', { version: '2.1.295', state: "o'brien" });
    t.start();
    const before = t.run();
    expect(() => setQuota(before, { limits: { '5h': 80 } }, t.ports)).toThrow(UsageError);
    // A limit in the record would stop every resume of the team.
    expect(t.run()).toEqual(before);
    expect(() => resumeTeam(t.run(), catalog, {}, t.ports)).not.toThrow();
  });

  // One team in each case: two in one test are near the time limit on Windows.
  it.each([['linux', "o'brien"], ['win32', 'state']] as const)('is written on %s when the state folder is %s', (platform, state) => {
    const t = sandbox(platform, { version: '2.1.295', state });
    t.start();
    expect(setQuota(t.run(), { limits: { '5h': 80 } }, t.ports).options.quota).toEqual({ limits: { '5h': 80 } });
  });
});

describe('the node the status line starts on Windows', () => {
  /** A team with a limit whose PATH is one folder, with or without a `node.exe` in it. */
  function opened(platform: NodeJS.Platform, hasNode: boolean) {
    const t = sandbox(platform, { version: '2.1.295' });
    const bin = join(t.base, 'bin');
    mkdirSync(bin);
    if (hasNode) writeFileSync(join(bin, 'node.exe'), '');
    t.env.Path = `.;${bin}`;
    t.start(withQuota);
    return t;
  }
  const told = (t: ReturnType<typeof opened>) => t.fake.warnings.filter((line) => line.includes('node.exe')).length;

  it('is told when PATH has none, at the start and at a resume', () => {
    const t = opened('win32', false);
    expect(told(t)).toBe(1);
    resumeTeam(t.run(), catalog, {}, t.ports);
    expect(told(t)).toBe(2);
  });

  it('is not when PATH has it, or elsewhere', () => {
    expect(told(opened('win32', true))).toBe(0);
    expect(told(opened('linux', false))).toBe(0);
  });
});

describe('a resume that is refused', () => {
  it('starts nothing and changes nothing when the meter\'s status line cannot be written', () => {
    const t = sandbox('win32', { version: '2.1.295' });
    t.start(withQuota);
    // The store keeps its folder; what the status line would name now has a quote.
    t.ports.runs = realPorts({ ...t.env }).runs;
    t.env.XDG_STATE_HOME = join(t.base, "o'brien");
    const before = t.run();
    const starts = t.fake.host.starts.length;
    expect(() => resumeTeam(before, catalog, {}, t.ports)).toThrow(UsageError);
    expect(t.fake.host.starts).toHaveLength(starts);
    expect(t.fake.execs).toHaveLength(1);
    expect(t.run()).toEqual(before);
  });
});

describe('the Claude Code the guards need on Windows', () => {
  it.each(['2.1.294', '2.0.999', '1.9.999'])('a team does not start with %s', (version) => {
    const t = sandbox('win32', { version });
    expect(() => t.start()).toThrow(new RegExp(`${version.replaceAll('.', '\\.')}.*2\\.1\\.295.*claude update`, 's'));
    expect(t.fake.execs).toEqual([]);
    expect(t.ports.runs.list()).toEqual([]);
  });

  it.each(['2.1.295', '2.1.1000', '2.2.0', '10.0.0'])('it starts with %s', (version) => {
    const t = sandbox('win32', { version });
    t.start();
    expect(t.fake.execs).toHaveLength(1);
  });

  it('starts and says so when the version cannot be read', () => {
    const t = sandbox('win32');
    t.start();
    expect(t.fake.execs).toHaveLength(1);
    expect(t.fake.warnings.join('\n')).toContain('2.1.295');
  });

  it('is not asked for elsewhere', () => {
    const t = sandbox('linux', { version: '2.1.221' });
    t.start();
    expect(t.fake.execs).toHaveLength(1);
    expect(t.fake.warnings.join('\n')).not.toContain('2.1.295');
  });

  it('a team is not resumed with an older one, and no member is brought back', () => {
    const t = sandbox('win32', { version: '2.1.295' });
    t.start();
    const sessions = t.fake.host.starts.length;
    t.env.REIN_CLAUDE_BIN = fakeClaude(t.base, '2.1.294');
    expect(() => resumeTeam(t.run(), catalog, {}, t.ports)).toThrow(/2\.1\.295/);
    expect(t.fake.execs).toHaveLength(1);
    expect(t.fake.host.starts).toHaveLength(sessions);
  });

  // Open when the resume was planned and closed by the time of opening: the check is made where the lead is opened.
  it('is asked for when the lead closed while the team was being resumed', () => {
    const t = sandbox('win32', { version: '2.1.295' });
    t.start();
    t.env.REIN_CLAUDE_BIN = fakeClaude(t.base, '2.1.294');
    const lead = t.run().lead.session;
    let asked = 0;
    vi.spyOn(t.fake.claude, 'liveState').mockImplementation((session) => (session === lead && asked++ === 0 ? 'idle' : undefined));
    expect(() => resumeTeam(t.run(), catalog, { interactive: true }, t.ports)).toThrow(/2\.1\.295/);
    expect(t.fake.execs).toHaveLength(1);
  });

  const creator = (platform: NodeJS.Platform, version?: string) => {
    const base = realpathSync(tmpDir('rein-winguided-'));
    const env = { HOME: base, XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: join(base, 'claude') };
    return creatorSession({ files: [join(base, 'a.md')], personaFolders: false }, new Set(catalog.keys()), fakeClaude(base, version), textsFor('en'), 'default', base, env, platform);
  };

  it('a guided session does not open with an older one', () => {
    expect(() => creator('win32', '2.1.294')).toThrow(/2\.1\.294.*2\.1\.295/s);
    expect(creator('win32', '2.1.295').notes.join('\n')).not.toContain('could not be read');
    expect(creator('win32').notes.join('\n')).toContain('could not be read');
    expect(() => creator('linux', '2.1.221')).not.toThrow();
  });
});

describe('the advice about a key in the settings.json of the folder', () => {
  it.each(['en', 'pt-BR'])('%s: on Windows names a command cmd.exe runs', (lang) => {
    const { keyInFolder } = textsFor(lang).connection;
    const win = keyInFolder('f', 'C:\\Users\\me\\.claude', 'ANTHROPIC_API_KEY', 'win32');
    expect(win).toContain(`"apiKeyHelper": ${JSON.stringify('type "C:\\Users\\me\\.claude\\rein-api-key"')}`);
    expect(win).not.toContain("cat '");
    expect(win).not.toContain('umask');
    expect(keyInFolder('f', '/home/me/.claude', 'ANTHROPIC_API_KEY', 'linux')).toContain(`"apiKeyHelper": "cat '/home/me/.claude/rein-api-key'"`);
  });
});

describe('a guard of Windows run as Claude Code runs it', () => {
  // The exec form: `command` and `args`, no shell. A script that is not there ends in an exit other than 0 and 2, which only `onFailure` turns into a refusal.
  it('ends in an error when its script is gone', () => {
    const [hook] = hooksOf(leadSettings('/p', process.execPath, '/no such/lead-guard.js', undefined, undefined, 'win32') as Settings, 'PreToolUse');
    const result = spawnSync(hook!.command, hook!.args, { input: '{}', encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(hook!.onFailure).toBe('block');
  });
});
