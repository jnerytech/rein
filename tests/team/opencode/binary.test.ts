import { mkdirSync, symlinkSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkVersion, findOpencode, isSupportedVersion, onWindowsDrive } from '../../../src/team/opencode/binary.js';
import { WINDOWS } from '../../fakes/machine.js';
import { fakeProgram } from '../../fakes/program.js';
import { tmpDir } from '../../fakes/tmp.js';
import { fakeOpencode } from './fake.js';

it.each([
  ['opencode v2.6.7', true],
  ['2.6.8', true],
  ['v2.7.0-beta.1', true],
  ['v2.10.0', true],
  ['v2.6.6', false],
  ['v2.5.9', false],
  ['1.19.6', false],
  ['3.0.0', false],
  ['', false],
])('takes version %j: %s', (text, taken) => {
  expect(isSupportedVersion(text)).toBe(taken);
});

const MOUNTS = [
  '/dev/sdd / ext4 rw 0 0',
  'drivers /usr/lib/wsl/drivers 9p ro,aname=drivers;fmask=222 0 0',
  'C:\\134 /mnt/c 9p rw,noatime,aname=drvfs;path=C:\\;uid=1000 0 0',
  'D: /data/win\\040disk drvfs rw 0 0',
  '/dev/sde /mnt/c/linux ext4 rw 0 0',
].join('\n');

it.each([
  ['/mnt/c/Users/x/npm/opencode', true],
  ['/data/win disk/opencode', true],
  ['/usr/local/bin/opencode', false],
  ['/usr/lib/wsl/drivers/opencode', false],
  ['/mnt/cache/opencode', false],
  ['/mnt/c/linux/opencode', false],
])('knows a Windows drive by its filesystem: %s is one: %s', (path, windows) => {
  expect(onWindowsDrive(path, MOUNTS)).toBe(windows);
});

describe.skipIf(WINDOWS)('looking up opencode', () => {
  /** A folder with a program named opencode, and the mounts that make `windows` a Windows drive. */
  const folder = (name: string): string => {
    const dir = join(tmpDir('rein-path-'), name);
    mkdirSync(dir);
    fakeProgram(join(dir, 'opencode'), '#!/bin/sh\n');
    return dir;
  };
  const windowsAt = (dir: string) => () => `C: ${dir} drvfs rw 0 0`;

  it('passes over a Windows launcher for the one of this system, also through a link', () => {
    const windows = folder('win');
    const linux = folder('linux');
    const linked = tmpDir('rein-path-');
    symlinkSync(join(windows, 'opencode'), join(linked, 'opencode'));
    const PATH = [linked, windows, linux].join(delimiter);
    expect(findOpencode({ PATH }, { platform: 'linux', mounts: windowsAt(windows) })).toBe(join(linux, 'opencode'));
  });

  it('refuses when the only one is the Windows one', () => {
    const windows = folder('win');
    expect(() => findOpencode({ PATH: windows }, { platform: 'linux', mounts: windowsAt(windows) })).toThrow(
      `The opencode found (${join(windows, 'opencode')}) is the Windows one. Install it inside WSL: npm install -g @opencode/cli@2`,
    );
  });

  it('says how to install it when there is none, and passes over relative folders of the PATH', () => {
    expect(() => findOpencode({ PATH: `.${delimiter}bin${delimiter}${tmpDir()}` })).toThrow('opencode is not installed. Install it: npm install -g @opencode/cli@2');
  });

  it('refuses a version 1, saying which version it is and what to install', () => {
    const fake = fakeOpencode({ FAKE_VERSION: '1.19.6' });
    expect(() => checkVersion(fake.bin, fake.env)).toThrow('is version 1.19.6. rein needs version 2.6.7 or a later version 2: npm install -g @opencode/cli@2');
  });

  it('takes the version it needs', () => {
    const fake = fakeOpencode();
    expect(() => checkVersion(findOpencode(fake.env), fake.env)).not.toThrow();
  });
});
