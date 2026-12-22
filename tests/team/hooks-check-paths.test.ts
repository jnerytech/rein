import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { broadAllow } from '../../src/team/hooks-check.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0017, section 9: an allow rule of the user's over a persona folder is told. A rule writes a path with forward
// slashes, and a Windows drive as `//c/…`; the folders rein watches are written as the system writes them.

function broad(folders: string[], root: string, ...allow: string[]): string[] {
  const dir = tmpDir('rein-claude-');
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ permissions: { allow } }));
  return broadAllow(dir, folders, root)?.rules ?? [];
}

describe('a rule over a persona folder of Windows', () => {
  const root = 'C:\\repos\\shop';
  const folders = ['C:\\repos\\shop\\.rein\\personas', 'C:\\Users\\me\\.config\\rein\\personas'];
  const covering = ['Edit(.rein/personas/**)', 'Edit(./.rein/personas/en/qa.md)', 'Write(//c/repos/shop/.rein/**)', 'Edit(//c/Users/me/.config/rein/personas/en/qa.md)', 'Edit(//c/repos/**)'];

  it.each(covering)('is told: %s', (rule) => {
    expect(broad(folders, root, rule)).toEqual([rule]);
  });

  // Windows names a drive in either case.
  it.each(['Edit(//C/repos/shop/.rein/**)', 'Edit(//C/Users/me/.config/rein/personas/**)', 'Edit(//c/Repos/Shop/.rein/**)'])('is told in other capitals: %s', (rule) => {
    expect(broad(folders, root, rule)).toEqual([rule]);
  });

  it('is not told in other capitals where they make another folder', () => {
    expect(broad(['/repos/shop/.rein/personas'], '/repos/shop', 'Edit(//repos/Shop/.rein/**)')).toEqual([]);
  });

  it.each(['Edit(src/**)', 'Edit(//c/repos/shop/src/**)', 'Edit(//d/repos/shop/.rein/personas/**)', 'Edit(.rein/personas-old/**)'])('is not: %s', (rule) => {
    expect(broad(folders, root, rule)).toEqual([]);
  });

  it('is told for a share and for a folder under the home', () => {
    expect(broad(['\\\\server\\share\\shop\\.rein\\personas'], '\\\\server\\share\\shop', 'Edit(.rein/personas/**)')).toHaveLength(1);
    expect(broad([join(homedir(), '.config', 'rein', 'personas')], root, 'Edit(~/.config/rein/personas/**)')).toHaveLength(1);
  });
});
