import { spawnSync } from 'node:child_process';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDotenvFile } from '../src/dotenv-file.js';
import { tmpDir } from './fakes/tmp.js';
import { FILE_LINKS, NAMED_PIPES, POSIX_MODES } from './fakes/machine.js';

describe('reading a dotenv file', () => {
  const dir = () => tmpDir('rein-dotenv-');

  it('gives the text, who owns the file and its mode', () => {
    const file = join(dir(), 'a.env');
    writeFileSync(file, 'A=1\n', { mode: 0o600 });
    const read = readDotenvFile(file);
    expect(read).toMatchObject({ text: 'A=1\n', mode: expect.any(Number) });
    if (POSIX_MODES) expect('mode' in read && read.mode & 0o777).toBe(0o600);
  });

  it.skipIf(!FILE_LINKS)('refuses a link, a named pipe, a folder, and a file over 64 KB; a missing file is missing', () => {
    const d = dir();
    writeFileSync(join(d, 'real'), 'A=1\n');
    symlinkSync(join(d, 'real'), join(d, 'link'));
    writeFileSync(join(d, 'big'), `A=${'x'.repeat(64 * 1024)}\n`);
    expect(readDotenvFile(join(d, 'link'))).toEqual({ unreadable: 'link' });
    if (NAMED_PIPES) {
      spawnSync('mkfifo', [join(d, 'pipe')]);
      expect(readDotenvFile(join(d, 'pipe'))).toEqual({ unreadable: 'not-file' });
    }
    expect(readDotenvFile(d)).toEqual({ unreadable: 'not-file' });
    expect(readDotenvFile(join(d, 'big'))).toEqual({ unreadable: 'too-big' });
    expect(readDotenvFile(join(d, 'nothing'))).toEqual({ unreadable: 'missing' });
  });
});
