import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROMPT_FILE_PREFIX } from '../src/command.js';
import { SETTINGS_FILE_PREFIX } from '../src/connection.js';
import { promptFilesDir, prepare, removeStaleSessionFiles, runSession, settingsFilesDir } from '../src/launch.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { systemPrompt } from './fakes/prompt.js';
import { tmpDir } from './fakes/tmp.js';
import { fakeProgram } from './fakes/program.js';
import { terminalShell } from '../src/command.js';

// ADR 0003, section 5: a command line of Windows holds 32,767 characters, so the system prompt goes to claude in a file of mode 600
// that lives as long as the session.

// A disk that fills up while a file is written: part of the text is there, and the write fails.
const disk = vi.hoisted(() => ({ full: false }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  const write = fs.writeFileSync;
  return {
    ...fs,
    writeFileSync: (...args: Parameters<typeof write>) => {
      if (!disk.full) return write(...args);
      write(args[0], 'part', args[2]);
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    },
  };
});

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const WINDOWS_COMMAND_LINE = 32_767;
/** A full path in a printed line: from a drive or a root up to a space, a quote or a parenthesis. */
const FULL_PATH = /(?:[A-Za-z]:[\\/]|(?<![\w.\\/-])\/)[^\s"'()]*/g;

/** A project whose context alone is longer than a command line of Windows: line endings, quotes and accents as a user's file has them. */
function bigProject(): { cwd: string; env: NodeJS.ProcessEnv } {
  const base = tmpDir('rein-prompt-');
  const cwd = join(base, 'shop');
  const folder = join(cwd, '.rein', 'personas', 'en');
  mkdirSync(folder, { recursive: true });
  // A lone carriage return and an escape sequence too: a terminal would draw over what --print-cmd shows.
  writeFileSync(join(folder, 'all.md'), `${'- Say "não" to %PATH% and $HOME, then \\ go on.\r\n'.repeat(1000)}- rule\rtouch PWNED\u001b[2K\n`);
  return { cwd, env: { XDG_CONFIG_HOME: join(base, 'config'), HOME: base } };
}

function bigArgs(): string[] {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return prepare(catalog, { persona: 'developer', lang: 'en', permission: 'yolo', session: 'new', passthrough: [] }, bigProject());
}

/** A claude that writes to `seen` its arguments and what the prompt file holds while it runs. */
function fakeClaude(seen: string): string {
  const bin = join(tmpDir('rein-fake-claude-'), 'claude');
  const script = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = args[args.indexOf('--append-system-prompt-file') + 1];
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, file, mode: fs.statSync(file).mode & 0o777, text: fs.readFileSync(file, 'utf8') }));
`;
  return fakeProgram(bin, script);
}

// A state folder of its own: the tests of other files share the run's home.
beforeEach(() => vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-state-')));
afterEach(() => {
  disk.full = false;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('the system prompt file of a session', () => {
  it('is not made by prepare, which the menu preview and --print-cmd use', () => {
    bigArgs();
    expect(existsSync(promptFilesDir())).toBe(false);
  });

  it('keeps a prompt longer than a Windows command line out of the arguments, with the same text, and is gone after', async () => {
    const seen = join(tmpDir('rein-seen-'), 'seen.json');
    const args = bigArgs();
    const prompt = systemPrompt(args)!;
    expect(prompt.length).toBeGreaterThan(WINDOWS_COMMAND_LINE);

    expect(await runSession(fakeClaude(seen), args)).toEqual({ code: 0 });

    const run = JSON.parse(readFileSync(seen, 'utf8')) as { args: string[]; file: string; mode: number; text: string };
    expect(run.args.join(' ').length).toBeLessThan(WINDOWS_COMMAND_LINE);
    expect(run.text).toBe(prompt);
    expect(run.file.startsWith(promptFilesDir())).toBe(true);
    expect(run.file).toContain(`${process.pid}-`);
    if (process.platform !== 'win32') expect(run.mode).toBe(0o600);
    expect(readdirSync(promptFilesDir())).toEqual([]);
  });

  it('is gone when claude does not start', async () => {
    const args = bigArgs();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // A full path to an .exe, which rein tries to start on every system.
    expect(await runSession(join(tmpDir('rein-missing-'), 'claude-bin.exe'), args)).toEqual({ code: 127 });
    expect(readdirSync(promptFilesDir())).toEqual([]);
  });

  it('leaves no session file behind when claude is refused its command line', async () => {
    const args = ['--settings', `${SETTINGS_FILE_PREFIX}{"env":{}}`, '--append-system-prompt-file', `${PROMPT_FILE_PREFIX}text`];
    const close = vi.fn(() => Promise.resolve());

    // No command line holds this: spawn throws instead of reporting an error later.
    await expect(runSession(process.execPath, [...args, 'x'.repeat(2 * 1024 * 1024)], { close })).rejects.toThrow(/spawn/);
    expect([...readdirSync(promptFilesDir()), ...readdirSync(settingsFilesDir())]).toEqual([]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('goes as an argument when its file cannot be written, and the session opens', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const seen = join(tmpDir('rein-seen-'), 'seen.json');
    mkdirSync(dirname(promptFilesDir()), { recursive: true });
    writeFileSync(promptFilesDir(), 'a file where the folder belongs');
    // The settings file goes first, and nothing of it is left.
    const script = `require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(1)))`;
    const args = ['-e', script, '--', '--settings', `${SETTINGS_FILE_PREFIX}{"env":{}}`, '--append-system-prompt-file', `${PROMPT_FILE_PREFIX}text`];

    expect(await runSession(process.execPath, args)).toEqual({ code: 0 });

    expect((JSON.parse(readFileSync(seen, 'utf8')) as string[]).slice(-2)).toEqual(['--append-system-prompt', 'text']);
    expect(said).toHaveBeenCalledWith(expect.stringMatching(/^rein: could not write the system prompt file, so the text goes as an argument: /));
    expect(readdirSync(settingsFilesDir())).toEqual([]);
  });

  it('is not left half written on a full disk, neither for the settings nor for the prompt', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    disk.full = true;

    await expect(runSession(process.execPath, ['--settings', `${SETTINGS_FILE_PREFIX}{"env":{}}`])).rejects.toThrow(/ENOSPC/);
    expect(readdirSync(settingsFilesDir())).toEqual([]);

    expect(await runSession(process.execPath, ['-e', '', '--', '--append-system-prompt-file', `${PROMPT_FILE_PREFIX}text`])).toEqual({ code: 0 });
    expect(readdirSync(promptFilesDir())).toEqual([]);
  });

  it('of a killed rein is deleted at the next start, and that of a running one stays', () => {
    const dir = tmpDir('rein-prompts-');
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    // A folder with such a name is not rein's to delete, and does not stop the start.
    mkdirSync(join(dir, `${dead}-0.md`));
    for (const name of [`${dead}-1.md`, `${process.pid}-1.md`, 'notes.md']) writeFileSync(join(dir, name), 'x');
    removeStaleSessionFiles(dir);
    expect(readdirSync(dir).sort()).toEqual([`${dead}-0.md`, `${process.pid}-1.md`, 'notes.md'].sort());
  });

  it('is shown by --print-cmd as a placeholder, after its text in comment lines', async () => {
    const { cwd, env } = bigProject();
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void printed.push(line));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('HOME', env.HOME!);
    vi.stubEnv('XDG_CONFIG_HOME', env.XDG_CONFIG_HOME!);
    const before = { cwd: process.cwd(), argv: process.argv };
    try {
      process.chdir(cwd);
      process.argv = ['node', 'rein', '--developer', '--print-cmd'];
      // Importing the command line runs it.
      await import('../src/cli.js');
      // With claude installed, the line starts with its program by its full path, a Windows one under Git Bash; PowerShell calls
      // a quoted one with `&`.
      const powershell = terminalShell() === 'powershell';
      const program = powershell ? /^(& \{ \$PSNativeCommandArgumentPassing = 'Legacy'; )?(claude|& '.*claude(\.exe)?') / : /^(claude|['"]?\/.*\/claude['"]?|'[A-Za-z]:\\.*\\claude\.exe') /;
      await vi.waitFor(() => expect(printed.at(-1)).toMatch(program), { timeout: 10_000 });

      const lines = printed.join('\n').split('\n');
      expect(lines.at(-1)).toContain(powershell ? " --append-system-prompt-file '<system prompt>' " : ' --append-system-prompt-file <system prompt> ');
      // None of the persona's text is in the command. Its paths aside, it holds rein's own settings alone: a path is as long
      // as the machine's folders are, and the line names one for each file it keeps the session from editing.
      expect(lines.at(-1)).not.toContain('não');
      expect(lines.at(-1)!.replaceAll(FULL_PATH, '<path>').length).toBeLessThan(2_000);
      expect(lines.filter((line) => line === '#   - Say "não" to %PATH% and $HOME, then \\ go on.')).toHaveLength(1000);
      expect(lines.filter((line) => !line.startsWith('#'))).toEqual([lines.at(-1)]);
      // The lone carriage return ends a comment line too, and the escape sequence is shown, not sent to the terminal.
      expect(lines).toContain('#   - rule');
      expect(lines).toContain('#   touch PWNED\\x1b[2K');
      expect(printed.join('\n')).not.toMatch(/[\r\u001b]/);
      expect(existsSync(promptFilesDir())).toBe(false);
    } finally {
      process.chdir(before.cwd);
      process.argv = before.argv;
    }
  });
});
