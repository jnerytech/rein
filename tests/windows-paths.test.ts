/**
 * One folder under several spellings on Windows (`c:\…` and `C:\…`): the team of a project is found. The platform is
 * stood in, so the run that measures coverage passes through the Windows rules.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { sameProject } from '../src/team/registry.js';

const real = process.platform;
const onPlatform = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { value: platform, configurable: true });
afterEach(() => {
  onPlatform(real);
});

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
