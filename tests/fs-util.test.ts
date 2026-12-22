import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heldByWindows, readPlain, REPLACE_WAIT_MS, removeFile, replaceFile, tempPathOf, writeFileAtomic, writeJsonAtomic } from '../src/fs-util.js';
import { FILE_LINKS, POSIX_MODES } from './fakes/machine.js';
import { tmpDir } from './fakes/tmp.js';

describe('atomic writes', () => {
  let dir: string;
  let outside: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rein-atomic-'));
    outside = mkdtempSync(join(tmpdir(), 'rein-outside-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it('writes the text, leaves no temporary file and makes the folder', () => {
    const file = join(dir, 'a', 'b.md');
    writeFileAtomic(file, 'new\n');
    expect(readFileSync(file, 'utf8')).toBe('new\n');
    expect(readdirSync(join(dir, 'a'))).toEqual(['b.md']);
    writeJsonAtomic(join(dir, 'c.json'), { a: 1 });
    expect(JSON.parse(readFileSync(join(dir, 'c.json'), 'utf8'))).toEqual({ a: 1 });
  });

  it.skipIf(!FILE_LINKS)('does not write through a link put where the old temporary name was', () => {
    const file = join(dir, 'ctx.md');
    const target = join(outside, 'victim.txt');
    writeFileSync(target, 'untouched');
    symlinkSync(target, `${file}.${process.pid}.tmp`);
    writeFileAtomic(file, 'new\n');
    expect(readFileSync(target, 'utf8')).toBe('untouched');
    expect(readFileSync(file, 'utf8')).toBe('new\n');
  });

  it('gives the file the mode asked for, under the umask', () => {
    const file = join(dir, 'private.md');
    writeFileAtomic(file, 'x', 0o600);
    if (POSIX_MODES) expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('uses a name that is not the same twice', () => {
    expect(tempPathOf(join(dir, 'x'))).not.toBe(tempPathOf(join(dir, 'x')));
  });

  it.skipIf(!FILE_LINKS)('replaces a link at the target and does not follow it', () => {
    const file = join(dir, 'ctx.md');
    const target = join(outside, 'victim.txt');
    writeFileSync(target, 'untouched');
    symlinkSync(target, file);
    writeFileAtomic(file, 'new\n');
    expect(readFileSync(target, 'utf8')).toBe('untouched');
    expect(lstatSync(file).isSymbolicLink()).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe('new\n');
  });

  it('removes its temporary file when the rename fails', () => {
    const file = join(dir, 'folder');
    mkdirSync(join(file, 'inside'), { recursive: true });
    expect(() => writeFileAtomic(file, 'x')).toThrow();
    expect(readdirSync(dir)).toEqual(['folder']);
  });
});

describe('replacing a file another process has open', () => {
  const refusal = (code: string) => Object.assign(new Error(code), { code });

  it.each(['EPERM', 'EACCES', 'EBUSY'])('is tried again on Windows while it answers %s', (code) => {
    const rename = vi.fn().mockImplementationOnce(() => {
      throw refusal(code);
    }).mockImplementationOnce(() => {
      throw refusal(code);
    });
    replaceFile('a.tmp', 'a', { platform: 'win32', rename });
    expect(rename.mock.calls).toEqual([['a.tmp', 'a'], ['a.tmp', 'a'], ['a.tmp', 'a']]);
  });

  it('gives up after a bounded time, with the last error', () => {
    const rename = vi.fn(() => {
      throw refusal('EPERM');
    });
    const from = performance.now();
    expect(() => replaceFile('a.tmp', 'a', { platform: 'win32', rename })).toThrow(refusal('EPERM'));
    const took = performance.now() - from;
    expect(took).toBeGreaterThanOrEqual(REPLACE_WAIT_MS);
    expect(took).toBeLessThan(REPLACE_WAIT_MS * 3);
    expect(rename.mock.calls.length).toBeGreaterThan(2);
  });

  it('tries a removal again too, on Windows only', () => {
    const unlink = vi.fn().mockImplementationOnce(() => {
      throw refusal('EPERM');
    });
    removeFile('a.lock', { platform: 'win32', unlink });
    expect(unlink.mock.calls).toEqual([['a.lock'], ['a.lock']]);
    const refused = vi.fn(() => {
      throw refusal('EPERM');
    });
    expect(() => removeFile('a.lock', { platform: 'linux', unlink: refused })).toThrow(refusal('EPERM'));
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['win32', 'ENOENT'],
    ['linux', 'EPERM'],
    ['darwin', 'EBUSY'],
  ] as const)('is tried once on %s for %s', (platform, code) => {
    const rename = vi.fn(() => {
      throw refusal(code);
    });
    expect(() => replaceFile('a.tmp', 'a', { platform, rename })).toThrow(refusal(code));
    expect(rename).toHaveBeenCalledTimes(1);
  });

  // On Windows a rename over a file that is being read is refused; elsewhere it never is.
  it('succeeds while another process keeps reading the file', async () => {
    const dir = tmpDir('rein-replace-');
    const file = join(dir, 'a.json');
    writeFileSync(file, 'start');
    // It ends by itself too, if this test does not get to end it.
    const loop = `const fs = require('node:fs'); const until = Date.now() + 60000; process.stdout.write('reading');
      while (Date.now() < until) { try { fs.readFileSync(process.argv[1]); } catch {} }`;
    const reader = spawn(process.execPath, ['-e', loop, file], { stdio: ['ignore', 'pipe', 'inherit'] });
    let last = 'start';
    let gaveUp = 0;
    try {
      await once(reader.stdout!, 'data');
      for (let i = 0; i < 300; i++) {
        const from = performance.now();
        try {
          writeFileAtomic(file, String(i));
          last = String(i);
        } catch (err) {
          // Against a reader that never stops, Windows may refuse for the whole wait. Anything else is a failure.
          if (!heldByWindows(err) || performance.now() - from < REPLACE_WAIT_MS) throw err;
          gaveUp++;
        }
      }
    } finally {
      reader.kill();
      await once(reader, 'exit');
    }
    expect(gaveUp).toBeLessThan(10);
    expect(readFileSync(file, 'utf8')).toBe(last);
    expect(readdirSync(dir)).toEqual(['a.json']);
  }, 60_000);
});

describe('readPlain', () => {
  const codeOf = (read: () => unknown): string | undefined => {
    try {
      read();
    } catch (err) {
      return (err as NodeJS.ErrnoException).code;
    }
    return undefined;
  };

  it('reads a regular file, and says by its code what it does not', () => {
    const dir = tmpDir('rein-read-plain-');
    writeFileSync(join(dir, 'file'), 'text');
    mkdirSync(join(dir, 'folder'));
    expect(readPlain(join(dir, 'file'), 4).toString()).toBe('text');
    expect(codeOf(() => readPlain(join(dir, 'file'), 3))).toBe('EFTYPE');
    expect(codeOf(() => readPlain(join(dir, 'folder'), 4))).toBe('EISDIR');
    expect(codeOf(() => readPlain(join(dir, 'missing'), 4))).toBe('ENOENT');
  });

  it.skipIf(!FILE_LINKS)('refuses a link', () => {
    const dir = tmpDir('rein-read-plain-');
    writeFileSync(join(dir, 'file'), 'text');
    symlinkSync(join(dir, 'file'), join(dir, 'link'));
    expect(codeOf(() => readPlain(join(dir, 'link'), 4))).toBe('ELOOP');
  });

  it('throws what Windows answers for a file held a moment, so a caller can tell it', () => {
    const dir = tmpDir('rein-read-plain-');
    writeFileSync(join(dir, 'file'), 'text');
    const open = () => {
      throw Object.assign(new Error('held'), { code: 'EPERM' });
    };
    expect(codeOf(() => readPlain(join(dir, 'file'), 4, { platform: 'win32', open }))).toBe('EPERM');
  });
});
