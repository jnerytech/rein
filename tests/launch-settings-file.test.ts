import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { launch, prepare, settingsFilesDir, TICK_MS } from '../src/launch.js';
import { SETTINGS_FILE_PREFIX } from '../src/connection.js';
import { parseArgs } from '../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { tmpDir } from './fakes/tmp.js';
import { fakeProgram } from './fakes/program.js';
import { POSIX_MODES } from './fakes/machine.js';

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
