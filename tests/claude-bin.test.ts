import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalizedError } from '../src/args.js';
import { claudeProgram, findClaude, requireClaude, type ProgramFiles } from '../src/claude-bin.js';
import { checkGuardVersion, claudeSignedIn, claudeSupports, claudeVersion } from '../src/claude-cli.js';
import { claudeBin, runSession } from '../src/launch.js';
import { textsFor } from '../src/menu-texts.js';
import { tmpDir } from './fakes/tmp.js';

vi.mock('node:child_process', async (actual) => ({ ...(await actual<typeof import('node:child_process')>()), spawn: vi.fn(), spawnSync: vi.fn() }));

// Which claude rein starts on native Windows: npm installs `claude.cmd`, which only a shell runs. The platform, the
// PATH and the files are passed in, so these run everywhere.

const NPM = 'C:\\Users\\me\\AppData\\Roaming\\npm';
const TARGET = 'node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
const NATIVE = 'C:\\Users\\me\\.local\\bin';

/** Files that exist, with the two first bytes of each. */
function files(...paths: (string | [string, string])[]): ProgramFiles {
  const all = new Map(paths.map((p) => (typeof p === 'string' ? [p, 'MZ'] : p)));
  return { isFile: (path) => all.has(path), start: (path) => all.get(path) ?? '' };
}

const npmInstall = [`${NPM}\\claude.cmd`, `${NPM}\\${TARGET}`];
const path = (...folders: string[]) => ({ Path: folders.join(';') });
const pathOf = (env: NodeJS.ProcessEnv, there: ProgramFiles): string => {
  const found = findClaude(env, there);
  if ('path' in found) return found.path;
  throw found.problem;
};

describe('the claude of native Windows', () => {
  it('is the program the npm launcher starts, which rein starts itself', () => {
    expect(pathOf(path(NPM), files(...npmInstall))).toBe(`${NPM}\\${TARGET}`);
  });

  it('is the first one in the order of PATH, and a claude.exe before a claude.cmd of the same folder', () => {
    const there = files(`${NATIVE}\\claude.exe`, ...npmInstall);
    expect(pathOf(path(NATIVE, NPM), there)).toBe(`${NATIVE}\\claude.exe`);
    expect(pathOf(path(NPM, NATIVE), there)).toBe(`${NPM}\\${TARGET}`);
    expect(pathOf(path(NPM), files(`${NPM}\\claude.exe`, ...npmInstall))).toBe(`${NPM}\\claude.exe`);
  });

  it.each(['', '.', 'bin', '.\\bin', 'C:bin', 'C:', '\\bin', '\\\\server'])('looks in no folder that PATH does not name in full: %j', (entry) => {
    // What a relative entry would reach, from whatever folder rein was started in.
    const planted = files(...['claude.exe', 'bin\\claude.exe', '.\\claude.exe', 'C:bin\\claude.exe', 'C:claude.exe', '\\bin\\claude.exe', '\\\\server\\claude.exe'], `${NPM}\\claude.exe`);
    expect(pathOf(path(entry, NPM), planted)).toBe(`${NPM}\\claude.exe`);
    expect(findClaude(path(entry), planted)).toHaveProperty('problem');
  });

  it('takes a quoted folder, one of a share, and expands no %VAR%', () => {
    expect(pathOf(path(`"C:\\a;b"`), files('C:\\a;b\\claude.exe'))).toBe('C:\\a;b\\claude.exe');
    expect(pathOf(path('\\\\server\\share\\bin'), files('\\\\server\\share\\bin\\claude.exe'))).toBe('\\\\server\\share\\bin\\claude.exe');
    expect(findClaude(path('%APPDATA%\\npm'), files(`${NPM}\\claude.exe`))).toHaveProperty('problem');
  });

  it('reads PATH whatever its letters, as a child process of Node would', () => {
    const there = files(`${NPM}\\claude.exe`);
    expect(pathOf({ PATH: NPM }, there)).toBe(`${NPM}\\claude.exe`);
    expect(pathOf({ pAtH: NPM }, there)).toBe(`${NPM}\\claude.exe`);
    expect(pathOf({ Path: NATIVE, PATH: NPM }, there)).toBe(`${NPM}\\claude.exe`);
  });

  it('stops at a claude.cmd whose program is not where npm puts it, and names it', () => {
    const found = findClaude(path(NPM, NATIVE), files(`${NPM}\\claude.cmd`, `${NATIVE}\\claude.exe`));
    expect(found).toHaveProperty('problem');
    const { problem } = found as { problem: LocalizedError };
    for (const lang of ['en', 'pt-BR']) {
      expect(problem.localized(textsFor(lang))).toContain(`${NPM}\\claude.cmd`);
      expect(problem.localized(textsFor(lang))).toContain('REIN_CLAUDE_BIN');
    }
  });

  it('says that the npm installation did not finish when the target is not a program', () => {
    const there = files(`${NPM}\\claude.cmd`, [`${NPM}\\${TARGET}`, 'ec']);
    expect(() => pathOf(path(NPM), there)).toThrow(/npm install -g @anthropic-ai\/claude-code/);
  });

  describe('REIN_CLAUDE_BIN', () => {
    const named = (value: string, there: ProgramFiles, ...folders: string[]) => pathOf({ ...path(...folders), REIN_CLAUDE_BIN: value }, there);

    it('as a name is looked up the same way', () => {
      expect(named('claude-beta', files(`${NPM}\\claude-beta.exe`), NPM)).toBe(`${NPM}\\claude-beta.exe`);
      expect(named('claude.cmd', files(`${NATIVE}\\claude.exe`, ...npmInstall), NATIVE, NPM)).toBe(`${NPM}\\${TARGET}`);
      expect(named('claude.exe', files(...npmInstall, `${NATIVE}\\claude.exe`), NPM, NATIVE)).toBe(`${NATIVE}\\claude.exe`);
    });

    it('as a full path is a claude.exe, or a claude.cmd with its program beside it', () => {
      expect(named('D:\\tools\\claude.EXE', files())).toBe('D:\\tools\\claude.EXE');
      expect(named(`${NPM}\\claude.cmd`, files(...npmInstall))).toBe(`${NPM}\\${TARGET}`);
      expect(() => named(`${NPM}\\claude.cmd`, files(`${NPM}\\claude.cmd`))).toThrow(/claude\.cmd/);
    });

    it.each(['C:\\x\\claude.bat', 'C:\\x\\claude.ps1', 'C:\\x\\claude', 'claude.bat', 'claude.ps1', '.\\claude.exe', 'bin\\claude.exe', 'C:claude.exe', '\\x\\claude.exe'])('refuses %s', (value) => {
      expect(() => named(value, files(value, `${NPM}\\claude.exe`, `${NPM}\\${value}`), NPM)).toThrow(/REIN_CLAUDE_BIN/);
    });

    it('is shown with its control characters written out', () => {
      expect(() => named('a\u001b[2J\\claude', files())).toThrow(/a\\x1b\[2J/);
    });
  });

  it('is what claudeBin gives on Windows; elsewhere a name with a folder stays as the person gave it', () => {
    const env = { PATH: '', REIN_CLAUDE_BIN: './my claude' };
    expect(claudeBin(env, 'linux')).toBe('./my claude');
    expect(claudeProgram('./my claude', env, 'linux')).toBe('./my claude');
    expect(claudeBin({ PATH: '' }, 'linux')).toBe('claude');
    expect(() => claudeProgram('claude', { PATH: '' }, 'linux')).toThrow(LocalizedError);
    // Nothing there to find: the name stays, for the start to say why it cannot run.
    expect(claudeBin({ PATH: 'C:\\nowhere' }, 'win32')).toBe('claude');
    expect(claudeProgram('C:\\x\\claude.exe', {}, 'win32')).toBe('C:\\x\\claude.exe');
    expect(() => claudeProgram('claude', { PATH: '.' }, 'win32')).toThrow(LocalizedError);
  });
});

describe('a start on Windows with no claude found', () => {
  const real = process.platform;
  const saved = process.env.PATH;
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    process.env.PATH = '.;bin';
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: real });
    process.env.PATH = saved;
    vi.restoreAllMocks();
    vi.mocked(spawn).mockReset();
    vi.mocked(spawnSync).mockReset();
  });

  it('has no version for the guards to check: it says so and hands the name to nobody', () => {
    expect(checkGuardVersion('claude', textsFor('en'), 'win32')).toContain('could not be read');
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it('never hands the bare name to the system', async () => {
    expect(claudeVersion('claude')).toBeUndefined();
    expect(claudeSupports('claude', '--x')).toBeUndefined();
    expect(() => claudeSignedIn('claude', '/d', { PATH: '.' })).toThrow(LocalizedError);
    const onNotStarted = vi.fn();
    expect(await runSession('claude', [], { onNotStarted })).toEqual({ code: 127 });
    expect(onNotStarted).toHaveBeenCalledOnce();
    expect(spawn).not.toHaveBeenCalled();
    expect(spawnSync).not.toHaveBeenCalled();
  });
});

describe.skipIf(process.platform === 'win32')('whether claude is installed, asked before anything is made', () => {
  const none = tmpDir('rein-no-claude-');

  it.each([['no claude in PATH', {}], ['a REIN_CLAUDE_BIN that is not there', { REIN_CLAUDE_BIN: join(none, 'claude') }]])('stops with %s, and says how to install it', (_, more) => {
    expect(() => requireClaude({ PATH: none, ...more })).toThrow(/not found\. Install Claude Code \(npm install -g @anthropic-ai\/claude-code/);
  });

  it('goes on with one in PATH, and with a REIN_CLAUDE_BIN that is there', () => {
    const dir = tmpDir('rein-claude-');
    writeFileSync(join(dir, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
    expect(() => requireClaude({ PATH: dir })).not.toThrow();
    expect(() => requireClaude({ PATH: none, REIN_CLAUDE_BIN: join(dir, 'claude') })).not.toThrow();
  });
});
