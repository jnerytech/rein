/**
 * git answers with a folder in its own spelling: on Windows a terminal opened at `c:\…` gets `C:/…` back, and the team
 * must not take its repository for a worktree of the user's. The platform and what git and the disk answer are stood
 * in, so the run that measures coverage passes through the Windows rules; the last block runs on a real Windows disk.
 */
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkoutRoot, contextRoot, sameFolder } from '../src/locations.js';
import { memberWorktree, worktreeBase } from '../src/team/workspace.js';
import type { Git } from '../src/team/worktree.js';
import { git, sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, realpathSync: Object.assign(vi.fn(actual.realpathSync), { native: vi.fn(actual.realpathSync.native) }) };
});
vi.mock('../src/locations.js', async (original) => {
  const actual = await original<typeof import('../src/locations.js')>();
  return { ...actual, checkoutRoot: vi.fn(actual.checkoutRoot), contextRoot: vi.fn(actual.contextRoot) };
});

const real = process.platform;
const onPlatform = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { value: platform, configurable: true });
const onDisk = vi.mocked(realpathSync.native) as unknown as ReturnType<typeof vi.fn>;
const top = vi.mocked(checkoutRoot);
const main = vi.mocked(contextRoot);
afterEach(() => {
  onPlatform(real);
  vi.clearAllMocks();
});

/** git as a checkout on `main` with a commit answers, whatever folder it is asked from. */
const answering = (): Git => (_cwd, args) => ({ ok: true, out: args[0] === 'symbolic-ref' ? 'refs/heads/main\n' : 'true\n', err: '' });

describe.skipIf(real === 'win32')('a repository on Windows, however its folder is written', () => {
  it('is not taken for a linked worktree when git spells it otherwise', () => {
    onPlatform('win32');
    // The disk has one name for the folder, whichever way it is asked about.
    onDisk.mockImplementation((path: string) => path.replace(/^c:/, 'C:').replace('LONGNA~1', 'LongName'));
    main.mockReturnValue('c:/Users/LONGNA~1/repo');
    top.mockReturnValue('C:/Users/LongName/repo');
    expect(worktreeBase('c:/Users/LONGNA~1/repo', true, answering())).toEqual({ base: 'main', repo: 'c:/Users/LONGNA~1/repo' });
    expect(memberWorktree('/w', 'run-01', 'dev-01', 'C:/Users/LongName/repo/src', 'c:/Users/LONGNA~1/repo').cwd).toBe(join('/w', 'dev-01', 'src'));
    // Another folder is still a worktree of the user's.
    top.mockReturnValue('C:/Users/LongName/repo-wt');
    expect(worktreeBase('C:/Users/LongName/repo-wt', true, answering())).toEqual({ reason: 'linked' });
  });

  it('takes a folder that cannot be read as it is named', () => {
    onPlatform('win32');
    onDisk.mockImplementation(() => {
      throw new Error('ENOENT');
    });
    expect(sameFolder('C:/Gone', 'c:/gone')).toBe(true);
    expect(sameFolder('C:/gone', 'C:/gone2')).toBe(false);
  });
});

describe.skipIf(real !== 'win32')('a repository on a Windows disk, opened as c:\\ with other capitals', () => {
  it('gets worktrees, and a member of a subfolder works in that subfolder', () => {
    const repo = join(tmpDir('rein-drive-'), 'repo');
    mkdirSync(join(repo, 'src'), { recursive: true });
    sh(repo, 'init', '-q', '-b', 'main');
    sh(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
    const typed = repo[0]!.toLowerCase() + repo.slice(1).toUpperCase();
    for (const cwd of [repo, typed, join(typed, 'SRC')]) expect(worktreeBase(cwd, true, git)).toMatchObject({ base: 'main' });
    expect(memberWorktree('C:\\w', 'run-01', 'dev-01', join(typed, 'SRC'), typed).cwd).toBe('C:\\w\\dev-01\\src');
  });
});
