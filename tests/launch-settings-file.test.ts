import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { launch, prepare, settingsFilesDir, TICK_MS } from '../src/launch.js';
import { SETTINGS_FILE_PREFIX } from '../src/connection.js';
import { parseArgs } from '../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { absoluteRulePath, anchorSettings } from '../src/claude-settings.js';
import { tmpDir } from './fakes/tmp.js';
import { fakeProgram } from './fakes/program.js';
import { POSIX_MODES, FILE_LINKS, WILDCARD_NAMES } from './fakes/machine.js';

// ADR 0012, section 10: a `--settings` the user gave as a file is joined with rein's fixed values into a
// file of mode 600 that lives as long as the session. Every key is a fake one.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const KEY = 'sk-fake-key-1234';

/** A claude that writes what it sees to `seen` and then exits, or waits to be killed. `seen` appears complete: a test may read it while claude runs. */
function fakeClaude(seen: string, wait: boolean): string {
  const bin = join(tmpDir('rein-fake-claude-'), 'claude');
  const script = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = args[args.indexOf('--settings') + 1];
fs.writeFileSync(${JSON.stringify(`${seen}.part`)}, JSON.stringify({ file, mode: fs.statSync(file).mode & 0o777, text: fs.readFileSync(file, 'utf8'), args, agentViewOff: process.env.CLAUDE_CODE_DISABLE_AGENT_VIEW }));
fs.renameSync(${JSON.stringify(`${seen}.part`)}, ${JSON.stringify(seen)});
${wait ? 'setInterval(() => {}, 1000);' : ''}
`;
  return fakeProgram(bin, script);
}

function userFile(): string {
  const file = join(tmpDir('rein-user-settings-'), 'mine.json');
  writeFileSync(file, JSON.stringify({ model: 'opus', env: { ANTHROPIC_AUTH_TOKEN: KEY } }));
  return file;
}

function argsWith(file: string, more: string[] = []): string[] {
  const parsed = parseArgs(['--settings', file, '--print', 'hi', ...more], new Set(catalog.keys()), {});
  if (parsed.action !== 'launch') throw new Error('not a launch');
  return prepare(catalog, parsed.options);
}

const waitFor = (done: () => boolean, ms = 10000): Promise<void> =>
  new Promise((resolve, reject) => {
    const until = Date.now() + ms;
    const tick = () => (done() ? resolve() : Date.now() > until ? reject(new Error('timed out')) : setTimeout(tick, 25));
    tick();
  });

afterEach(() => vi.restoreAllMocks());

describe('the --settings file of a session', () => {
  it('is not made by prepare, which the menu preview and --print-cmd use', () => {
    const args = argsWith(userFile());
    expect(args[args.indexOf('--settings') + 1]!.startsWith(SETTINGS_FILE_PREFIX)).toBe(true);
    expect(existsSync(settingsFilesDir())).toBe(false);
  });

  it('is made with mode 600 for the session, holds the user\'s file and rein\'s values, and is gone when the session ends', async () => {
    const seen = join(tmpDir('rein-seen-'), 'seen.json');
    let exited: number | undefined;
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => void (exited = code ?? 0)) as never);
    launch(fakeClaude(seen, false), argsWith(userFile()));
    await waitFor(() => exited !== undefined);
    const run = JSON.parse(readFileSync(seen, 'utf8')) as { file: string; mode: number; text: string; args: string[] };
    expect(run.file.startsWith(settingsFilesDir())).toBe(true);
    expect(run.file).toContain(`${process.pid}-`);
    if (POSIX_MODES) expect(run.mode).toBe(0o600);
    expect(JSON.parse(run.text)).toMatchObject({ model: 'opus', env: { ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_BASE_URL: '' } });
    // The key is in the file, and not in the arguments claude was started with.
    expect(run.args.join(' ')).not.toContain(KEY);
    expect(existsSync(run.file)).toBe(false);
    expect(readdirSync(settingsFilesDir())).toEqual([]);
  });

  it('is gone when the terminal closes: SIGHUP reaches claude, and rein deletes the file as it ends', async () => {
    const seen = join(tmpDir('rein-seen-'), 'seen.json');
    let ended = false;
    vi.spyOn(process, 'exit').mockImplementation((() => void (ended = true)) as never);
    // Without a handler the signal would end the test's own process: the last `process.kill` is the one rein makes at the end.
    const kill = process.kill.bind(process);
    vi.spyOn(process, 'kill').mockImplementation(((pid: number, signal?: string | number) => {
      if (pid === process.pid && signal !== 0 && signal !== undefined) return (ended = true);
      return kill(pid, signal);
    }) as never);
    const [hups, terms] = [process.listenerCount('SIGHUP'), process.listenerCount('SIGTERM')];
    launch(fakeClaude(seen, true), argsWith(userFile()));
    await waitFor(() => existsSync(seen));
    const { file } = JSON.parse(readFileSync(seen, 'utf8')) as { file: string };
    expect(existsSync(file)).toBe(true);
    if (POSIX_MODES) expect(statSync(file).mode & 0o777).toBe(0o600);
    process.emit('SIGHUP');
    await waitFor(() => ended);
    expect(existsSync(file)).toBe(false);
    // The handlers that pass the signal on are gone when rein repeats it, or they would catch it and rein would exit with 0.
    expect(process.listenerCount('SIGHUP')).toBe(hups);
    expect(process.listenerCount('SIGTERM')).toBe(terms);
  });

  it('runs the tick every 15 s while claude runs, and stops it when claude ends', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const seen = join(tmpDir('rein-seen-'), 'seen.json');
      let exited: number | undefined;
      vi.spyOn(process, 'exit').mockImplementation(((code?: number) => void (exited = code ?? 0)) as never);
      const tick = vi.fn();
      launch(fakeClaude(seen, false), argsWith(userFile()), { tick });
      vi.advanceTimersByTime(TICK_MS * 2);
      expect(tick).toHaveBeenCalledTimes(2);
      await waitFor(() => exited !== undefined);
      vi.advanceTimersByTime(TICK_MS * 2);
      expect(tick).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a session with --settings <file> has no background mode (ADR 0012, section 10)', () => {
  const settingsOf = (args: string[]): { disableAgentView?: boolean; env: Record<string, string> } => {
    const value = args[args.indexOf('--settings') + 1]!;
    return JSON.parse(value.replace(SETTINGS_FILE_PREFIX, '')) as { disableAgentView?: boolean; env: Record<string, string> };
  };

  it.each(['--bg', '--background', '--tmux', '--tmux=classic'])('refuses %s: rein deletes the file that the detached session reads', (flag) => {
    expect(() => argsWith(userFile(), [flag])).toThrow(`${flag.split('=')[0]} cannot be used with --settings <file>`);
  });

  it('takes the same words after -- as text, and takes the flags with --settings as JSON text', () => {
    expect(() => argsWith(userFile(), ['--', '--bg'])).not.toThrow();
    for (const flag of ['--bg', '--background', '--tmux']) {
      const args = argsWith('{"model":"opus"}', [flag]);
      expect(args).toContain(flag);
      expect(settingsOf(args)).not.toHaveProperty('disableAgentView');
      expect(settingsOf(args).env).not.toHaveProperty('CLAUDE_CODE_DISABLE_AGENT_VIEW');
    }
  });

  it('turns agent view off over the user\'s own values, in the file and in the environment of claude', async () => {
    const file = join(tmpDir('rein-user-settings-'), 'mine.json');
    writeFileSync(file, JSON.stringify({ disableAgentView: false, env: { CLAUDE_CODE_DISABLE_AGENT_VIEW: '0' } }));
    const seen = join(tmpDir('rein-seen-'), 'seen.json');
    let exited: number | undefined;
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => void (exited = code ?? 0)) as never);
    launch(fakeClaude(seen, false), argsWith(file));
    await waitFor(() => exited !== undefined);
    const run = JSON.parse(readFileSync(seen, 'utf8')) as { text: string; agentViewOff?: string };
    expect(JSON.parse(run.text)).toMatchObject({ disableAgentView: true, env: { CLAUDE_CODE_DISABLE_AGENT_VIEW: '1' } });
    expect(run.agentViewOff).toBe('1');
  });
});

// Claude Code counts some paths of a settings file from that file's folder, and rein passes a copy that is elsewhere.
describe('the paths in a --settings file', () => {
  const fileIn = (folder: string, settings: object): string => {
    mkdirSync(folder, { recursive: true });
    const file = join(folder, 'mine.json');
    writeFileSync(file, JSON.stringify(settings));
    return file;
  };
  const passed = (value: string) => {
    const args = argsWith(value);
    return JSON.parse(args[args.indexOf('--settings') + 1]!.replace(SETTINGS_FILE_PREFIX, '')) as {
      permissions: { deny: string[]; ask: string[]; allow: string[]; additionalDirectories: string[] };
      sandbox: { filesystem: Record<string, string[]>; credentials: { files: { path: string; mode: string }[] } };
      hooks: object;
    };
  };
  const folderOf = () => realpathSync(tmpDir('rein-paths-'));

  it('starts a rule\'s /x at the folder of the file, in deny, ask and allow', () => {
    const folder = folderOf();
    const rules = ['Read(/private/**)', 'Edit(/keys)', 'Write(/a/)', 'Grep(/g/**)'];
    const at = absoluteRulePath(folder);
    const anchored = [`Read(${at}/private/**)`, `Edit(${at}/keys)`, `Write(${at}/a/)`, `Grep(${at}/g/**)`];
    const { permissions } = passed(fileIn(folder, { permissions: { deny: rules, ask: rules, allow: rules } }));
    expect(permissions.deny).toEqual(expect.arrayContaining(anchored));
    expect(permissions.ask).toEqual(anchored);
    expect(permissions.allow).toEqual(anchored);
    for (const rule of rules) expect([...permissions.deny, ...permissions.ask, ...permissions.allow]).not.toContain(rule);
  });

  it('leaves what means the same in any folder: ~/x, //x, x, ./x, a ! rule, and rules of other tools', () => {
    const rules = ['Read(~/x)', 'Read(//etc/x)', 'Read(x/**)', 'Read(./x)', 'Read(!/x)', 'Bash(/usr/bin/x:*)', 'WebFetch(domain:example.com)', 'Read'];
    const hooks = { PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', if: 'Read(/x)', command: '/x' }] }] };
    const settings = passed(fileIn(folderOf(), { permissions: { allow: rules, additionalDirectories: ['./d', '../e'] }, hooks }));
    expect(settings.permissions.allow).toEqual(rules);
    expect(settings.permissions.additionalDirectories).toEqual(['./d', '../e']);
    expect(settings.hooks).toMatchObject(hooks);
  });

  it('starts the relative paths of the sandbox at the folder of the file, and leaves the others', () => {
    const folder = folderOf();
    const paths = ['./a', 'b/c', '../d', '/e', '//f', '~/g'];
    const anchored = [join(folder, 'a'), join(folder, 'b', 'c'), resolve(folder, '../d'), '/e', '//f', '~/g'];
    const filesystem = { allowWrite: paths, denyWrite: paths, denyRead: paths, allowRead: paths };
    // `ask` takes a path, or an object with one and more.
    const objects = (all: string[]) => all.map((path) => ({ path, access: 'read' }));
    const ask = [...paths, ...objects(paths)];
    const { sandbox } = passed(fileIn(folder, { sandbox: { filesystem: { ...filesystem, ask, addedLater: paths, disabled: false }, credentials: { files: paths.map((path) => ({ path, mode: 'deny' })) } } }));
    expect(sandbox.filesystem).toEqual({ allowWrite: anchored, denyWrite: anchored, denyRead: anchored, allowRead: anchored, ask: [...anchored, ...objects(anchored)], addedLater: anchored, disabled: false });
    expect(sandbox.credentials.files).toEqual(anchored.map((path) => ({ path, mode: 'deny' })));
  });

  it('writes the characters of the folder that a rule reads as a pattern as ?', () => {
    const folder = join(folderOf(), WILDCARD_NAMES ? 'a [b] *c (d) {e}' : 'a [b] (d) {e}');
    const { permissions } = passed(fileIn(folder, { permissions: { deny: ['Read(/x/**)'] } }));
    expect(permissions.deny).toContain(`Read(${absoluteRulePath(folder).replace('[b]', '?b?').replace('*c', '?c')}/x/**)`);
    // No folder is made, so this runs where the system refuses the name.
    expect(anchorSettings({ permissions: { deny: ['Read(/x)'] } }, '/a/b*')).toMatchObject({ permissions: { deny: ['Read(//a/b?/x)'] } });
  });

  it.each(WILDCARD_NAMES ? ['a [b]', 'a*', 'a?'] : ['a [b]'])('leaves out and names an allow /x rule where the folder "%s" would also let in one beside it', (name) => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const folder = join(folderOf(), name);
    const file = fileIn(folder, { permissions: { deny: ['Read(/x)'], ask: ['Read(/y)'], allow: ['Read(/z/**)', 'Edit(/w)', 'Read(~/kept)', 'Bash(ls:*)'] } });
    const { permissions } = passed(file);
    expect(permissions.allow).toEqual(['Read(~/kept)', 'Bash(ls:*)']);
    expect(permissions.deny.some((rule) => rule.endsWith('/x)'))).toBe(true);
    expect(permissions.ask.some((rule) => rule.endsWith('/y)'))).toBe(true);
    const line = said.mock.calls.flat().join('\n');
    for (const part of [file, 'Read(/z/**)', 'Edit(/w)']) expect(line).toContain(part);
  });

  // No folder is made, so this runs where the system refuses these names.
  it.each(['/a/b*', '/a/b?', '/a/[b]'])('leaves out an allow /x rule of a file in %s, and tells of it', (folder) => {
    const told: string[] = [];
    expect(anchorSettings({ permissions: { allow: ['Read(/x)', 'Bash(ls:*)'] } }, folder, (rule) => told.push(rule))).toEqual({ permissions: { allow: ['Bash(ls:*)'] } });
    expect(told).toEqual(['Read(/x)']);
  });

  it('keeps the allow rules, and says nothing, where the folder has no such character', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const folder = join(folderOf(), 'a (b) {c}');
    const { permissions } = passed(fileIn(folder, { permissions: { allow: ['Read(/z)'] } }));
    expect(permissions.allow).toEqual([`Read(${absoluteRulePath(folder)}/z)`]);
    expect(said.mock.calls.flat().join('\n')).not.toContain('Read(/z)');
  });

  it('writes a deny rule for each spelling of an accented folder, and an allow rule as it is', () => {
    const folder = join(folderOf(), 'caf\u00e9');
    const { permissions } = passed(fileIn(folder, { permissions: { deny: ['Read(/x)'], allow: ['Read(/x)'] } }));
    expect(permissions.deny).toEqual(expect.arrayContaining([folder.normalize('NFC'), folder.normalize('NFD')].map((path) => `Read(${absoluteRulePath(path)}/x)`)));
    expect(permissions.allow).toEqual([`Read(${absoluteRulePath(folder)}/x)`]);
  });

  it.runIf(FILE_LINKS)('counts from the folder of the file a link leads to, as Claude Code does', () => {
    const real = folderOf();
    const link = join(folderOf(), 'linked.json');
    symlinkSync(fileIn(real, { permissions: { deny: ['Read(/x)'] } }), link);
    expect(passed(link).permissions.deny).toContain(`Read(${absoluteRulePath(real)}/x)`);
  });

  it('leaves the rules of --settings given as JSON text, which count from the working folder either way', () => {
    const { permissions } = passed('{"permissions":{"deny":["Read(/x)"]},"sandbox":{"filesystem":{"denyRead":["./y"]}}}');
    expect(permissions.deny).toContain('Read(/x)');
  });

  it('keeps a part that has not the shape Claude Code takes, for Claude Code to judge', () => {
    const settings = passed(fileIn(folderOf(), { permissions: { ask: 'Read(/x)', allow: [7, null] }, sandbox: { filesystem: { denyRead: './y' }, credentials: { files: [{ mode: 'deny' }, 'z'] } } }));
    expect(settings.permissions).toMatchObject({ ask: 'Read(/x)', allow: [7, null] });
    expect(settings.sandbox).toEqual({ filesystem: { denyRead: './y' }, credentials: { files: [{ mode: 'deny' }, 'z'] } });
  });
});
