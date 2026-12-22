import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempPathOf, writeFileAtomic, writeJsonAtomic } from '../src/fs-util.js';
import { FILE_LINKS, POSIX_MODES } from './fakes/machine.js';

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
