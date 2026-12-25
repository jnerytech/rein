/**
 * The Windows rules of claude-store.ts, run off Windows: the platform and what the disk answers are stood in, so the
 * run that measures coverage passes through them. What Claude Code and the real disk do on Windows is in the
 * Windows-only tests of claude-store.test.ts and claude-store-trust.test.ts.
 */
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeFolder, fsClaudeStore, scanSessions } from '../src/claude-store.js';
import { repositoryRoot } from '../src/locations.js';
import { tmpDir } from './fakes/tmp.js';

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, realpathSync: Object.assign(vi.fn(actual.realpathSync), { native: vi.fn(actual.realpathSync.native) }) };
});
vi.mock('../src/locations.js', async (original) => ({ ...(await original<typeof import('../src/locations.js')>()), repositoryRoot: vi.fn() }));

const real = process.platform;
const onPlatform = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { value: platform, configurable: true });
const opened = vi.mocked(realpathSync) as unknown as ReturnType<typeof vi.fn>;
const onDisk = vi.mocked(realpathSync.native) as unknown as ReturnType<typeof vi.fn>;
const root = vi.mocked(repositoryRoot);

let dir: string;
let configPath: string;
beforeEach(() => {
  dir = tmpDir('rein-store-win-');
  configPath = join(dir, '.claude.json');
  onPlatform('win32');
  // A folder is as it was typed; `disk` changes what the system says it is called.
  opened.mockImplementation((path: string) => path);
  onDisk.mockImplementation((path: string) => path);
});
afterEach(() => {
  onPlatform(real);
  vi.resetAllMocks();
});

const trusted = (...keys: string[]) => writeFileSync(configPath, JSON.stringify({ projects: Object.fromEntries(keys.map((key) => [key, { hasTrustDialogAccepted: true }])) }));
const isTrusted = (cwd: string) => fsClaudeStore({}, { claudeDir: dir, configPath }).isTrusted(cwd);

describe.skipIf(real === 'win32')('a folder as Claude Code writes it on Windows', () => {
  it('takes each name in the capitals of the disk, never the drive letter', () => {
    onDisk.mockReturnValue('C:/Users/Me/Repo');
    expect(claudeFolder('c:/users/me/repo')).toBe('c:/Users/Me/Repo');
  });

  it('keeps a name the disk calls otherwise, as a short name', () => {
    onDisk.mockReturnValue('C:/Users/LongName/Repo');
    expect(claudeFolder('C:/users/LONGNA~1/repo')).toBe('C:/Users/LONGNA~1/Repo');
  });

  it('keeps the whole folder when the disk puts it elsewhere, as for a subst drive', () => {
    onDisk.mockReturnValue('C:/long/way/to/repo');
    expect(claudeFolder('R:/repo')).toBe('R:/repo');
  });

  it('gives back a folder that cannot be read', () => {
    opened.mockImplementation(() => {
      throw new Error('ENOENT');
    });
    expect(claudeFolder('C:/gone')).toBe('C:/gone');
  });
});

describe.skipIf(real === 'win32')('trust on Windows', () => {
  it('is read under the key with /', () => {
    root.mockReturnValue(undefined);
    trusted('C:/repos/x');
    expect(isTrusted('C:\\repos\\x')).toBe(true);
    trusted('C:\\repos\\x');
    expect(isTrusted('C:\\repos\\x')).toBe(false);
  });

  it('in a repository takes the drive letter the folder was opened with, on the same drive alone', () => {
    root.mockReturnValue('C:/repos/x');
    trusted('c:/repos/x');
    expect(isTrusted('c:/repos/x/sub')).toBe(true);
    expect(isTrusted('C:/repos/x')).toBe(false);
    // Another drive, or a root on a share: the root stands as git names it.
    trusted('C:/repos/x', '//server/share/x');
    expect(isTrusted('d:/worktrees/x')).toBe(true);
    root.mockReturnValue('//server/share/x');
    expect(isTrusted('c:/repos/x')).toBe(true);
  });
});

describe.skipIf(real === 'win32')('sessions on Windows', () => {
  it('are of a folder whatever the capitals', () => {
    mkdirSync(join(dir, 'sessions'));
    writeFileSync(join(dir, 'sessions', 'a.json'), JSON.stringify({ pid: process.pid, cwd: 'C:/Repos/X', name: 'x-01' }));
    const names = () => [...scanSessions(dir, 'c:/repos/x', 'x-', () => true).names];
    expect(names()).toEqual(['x-01']);
    onPlatform('linux');
    expect(names()).toEqual([]);
  });
});
