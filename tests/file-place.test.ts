/** The one answer to "is this path in that folder?", and the short path with `~`, on POSIX and Windows paths (ADR 0018). */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isBelow, isUnder, tildePath } from '../src/file-place.js';

const { posix, win32 } = path;

describe('isUnder and isBelow', () => {
  const cases: [name: string, paths: typeof path, dir: string, file: string, under: boolean][] = [
    ['a file in the folder', posix, '/a/b', '/a/b/c', true],
    ['a name that starts with two dots', posix, '/a/b', '/a/b/..c', true],
    ['a sibling with the same start', posix, '/a/b', '/a/bc', false],
    ['the folder above', posix, '/a/b', '/a', false],
    ['a way out with ..', posix, '/a/b', '/a/b/../c', false],
    ['the root of the disk', posix, '/', '/a', true],
    ['another letter case on Linux', posix, '/a/b', '/a/B/c', false],
    ['a backslash on Linux, which is part of a name', posix, '/a/b', '/a/b\\c', false],
    ['a relative path and a full folder', posix, '/a/b', 'c', false],
    ['a full path and a relative folder', posix, 'a', '/a/c', false],
    ['two relative paths', posix, 'a', 'a/c', true],
    ['two relative paths side by side', posix, 'a', 'ac', false],
    ['another letter case on Windows', win32, 'C:\\Users\\Ann', 'c:\\users\\ann\\x', true],
    ['forward slashes on Windows', win32, 'C:\\a\\b', 'C:/a/b/c', true],
    ['another drive', win32, 'C:\\a', 'D:\\a\\b', false],
    ['a path of a drive that names no folder of it', win32, 'C:\\a', 'C:a\\b', false],
    ['a sibling with the same start on Windows', win32, 'C:\\a\\b', 'C:\\a\\bc', false],
    ['a way out with .. on Windows', win32, 'C:\\a\\b', 'C:\\a\\b\\..\\c', false],
    ['a share', win32, '\\\\host\\share\\a', '\\\\HOST\\share\\a\\b', true],
    ['another share', win32, '\\\\host\\share', '\\\\host\\other\\b', false],
  ];
  it.each(cases)('%s', (_, paths, dir, file, under) => {
    expect(isUnder(dir, file, paths)).toBe(under);
    expect(isBelow(dir, file, paths)).toBe(under);
  });

  it('counts the folder itself as under it, and not as below it', () => {
    for (const [paths, dir, same] of [
      [posix, '/a/b', '/a/b'],
      [posix, '/a/b', '/a/b/'],
      [win32, 'C:\\a\\B', 'c:\\a\\b\\'],
    ] as const) {
      expect(isUnder(dir, same, paths)).toBe(true);
      expect(isBelow(dir, same, paths)).toBe(false);
    }
  });
});

describe('tildePath', () => {
  it('writes the home folder ~, for itself and what is in it', () => {
    expect(tildePath('/home/u/x/y', '/home/u', posix)).toBe('~/x/y');
    expect(tildePath('/home/u', '/home/u', posix)).toBe('~');
    expect(tildePath('/home/u/x', '/home/u/', posix)).toBe('~/x');
    expect(tildePath('c:\\users\\ann\\x', 'C:\\Users\\Ann', win32)).toBe('~\\x');
    expect(tildePath('C:/Users/Ann/x', 'C:\\Users\\Ann', win32)).toBe('~\\x');
  });

  it('leaves a path that is not in it, and every path when the home folder is none or the root', () => {
    expect(tildePath('/home/ursula/x', '/home/u', posix)).toBe('/home/ursula/x');
    expect(tildePath('D:\\Users\\Ann\\x', 'C:\\Users\\Ann', win32)).toBe('D:\\Users\\Ann\\x');
    expect(tildePath('/etc/x', '/', posix)).toBe('/etc/x');
    expect(tildePath('/etc/x', '', posix)).toBe('/etc/x');
  });
});
