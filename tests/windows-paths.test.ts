/**
 * One folder under several spellings on Windows (`c:\…` and `C:\…`): the team of a project is found, and the lead's
 * guard knows its memory folder. The platform and the disk's names are stood in, so the run that measures coverage
 * passes through the Windows rules; the last block runs on a real Windows disk.
 */
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refusal } from '../src/hooks/lead-guard.js';
import { sameProject } from '../src/team/registry.js';
import { tmpDir } from './fakes/tmp.js';

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, realpathSync: Object.assign(vi.fn(actual.realpathSync), { native: vi.fn(actual.realpathSync.native) }) };
});

const real = process.platform;
const onPlatform = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { value: platform, configurable: true });
const onDisk = vi.mocked(realpathSync.native) as unknown as ReturnType<typeof vi.fn>;
afterEach(() => {
  onPlatform(real);
  vi.clearAllMocks();
});

const edit = (file: string, memory: string) => refusal({ tool_input: { file_path: file } }, memory);

describe('the team of a project on Windows', () => {
  it('is found whatever the capitals, from the folder, one above or one below', () => {
    onPlatform('win32');
    expect(sameProject('c:\\Repos\\X', 'C:\\repos\\x')).toBe(true);
    expect(sameProject('c:\\repos\\x', 'C:\\Repos\\x\\src')).toBe(true);
    expect(sameProject('C:\\repos\\x\\src', 'c:\\repos\\x')).toBe(true);
    expect(sameProject('C:\\repos\\x', 'C:\\repos\\x2')).toBe(false);
    expect(sameProject('C:\\repos\\x', 'D:\\repos\\x')).toBe(false);
  });

  it('elsewhere takes capitals and \\ as part of a name', () => {
    onPlatform('linux');
    expect(sameProject('/repos/x', '/repos/x/src')).toBe(true);
    expect(sameProject('/repos/x', '/repos/X')).toBe(false);
    expect(sameProject('/repos/x', '/repos/x\\src')).toBe(false);
  });
});

describe.skipIf(real === 'win32')("the lead's guard on Windows, with the disk's names stood in", () => {
  it('lets in a path the disk names as the memory folder, and no other', () => {
    const base = tmpDir('rein-guard-win-');
    const memory = join(base, 'Memory');
    mkdirSync(memory);
    // Two folders on this disk, one folder to the stood-in Windows disk.
    mkdirSync(join(base, 'memory'));
    mkdirSync(join(base, 'other'));
    onPlatform('win32');
    onDisk.mockImplementation((path: string) => path.replace(/\/memory(?=\/|$)/, '/Memory'));
    expect(edit(join(base, 'memory', 'a.md'), memory)).toBeUndefined();
    expect(edit(join(base, 'memory', 'new', 'a.md'), memory)).toBeUndefined();
    expect(edit(join(base, 'other', 'a.md'), memory)).toContain('does not edit files');
    // A disk that names both as they are keeps them apart, as a case-sensitive folder of Windows does.
    onDisk.mockImplementation((path: string) => path);
    expect(edit(join(base, 'memory', 'a.md'), memory)).toContain('does not edit files');
  });
});

describe.skipIf(real !== 'win32')("the lead's guard on a Windows disk", () => {
  it('knows its memory folder in another letter case, and opens no other', () => {
    const base = tmpDir('rein-guard-');
    const memory = join(base, 'memory');
    mkdirSync(memory);
    const typed = memory.toUpperCase().replace(/^./, (drive) => drive.toLowerCase());
    expect(edit(join(typed, 'a.md'), memory)).toBeUndefined();
    expect(edit(join(typed, 'new', 'a.md'), memory)).toBeUndefined();
    expect(edit(join(base, 'memory2', 'a.md'), memory)).toContain('does not edit files');
    expect(edit(join(base, 'a.md'), memory)).toContain('does not edit files');
  });
});
