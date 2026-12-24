/** rein's own git runs no file-system monitor and no bare-name program from the folder it works in. */
import { chmodSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pathNamedInFull, runGit } from '../src/locations.js';
import { GIT_ENV, sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';
import { POSIX_MODES } from './fakes/machine.js';

/** A repository with one commit, plus programs that drop a marker when run. */
function repo() {
  const base = realpathSync(tmpDir('rein-harden-'));
  const dir = join(base, 'repo');
  mkdirSync(dir);
  sh(dir, 'init', '-q', '-b', 'main');
  write(join(dir, 'a.txt'), 'a');
  sh(dir, 'add', 'a.txt');
  sh(dir, 'commit', '-q', '-m', 'a');
  const program = (name: string): string => {
    const marker = join(base, `${name}-ran`);
    const script = join(base, `${name}.sh`);
    write(script, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
    chmodSync(script, 0o755);
    return marker;
  };
  return { base, dir, program };
}

describe('rein git runs no file-system monitor the repository names', () => {
  it('does not run the repository fsmonitor', () => {
    const r = repo();
    const marker = r.program('fsmonitor');
    sh(r.dir, 'config', 'core.fsmonitor', join(r.base, 'fsmonitor.sh'));
    runGit(r.dir, ['status', '--porcelain'], { env: GIT_ENV });
    expect(existsSync(marker)).toBe(false);
  });
});

describe('rein git runs a program named by a bare word only from a folder PATH names in full', () => {
  it.skipIf(!POSIX_MODES)('does not run a bare-name content filter planted in the repository when "." is on PATH', () => {
    const base = realpathSync(tmpDir('rein-harden-path-'));
    const dir = join(base, 'repo');
    mkdirSync(dir);
    sh(dir, 'init', '-q', '-b', 'main');
    // A clean filter named by a bare word, with that word as a program inside the repository.
    const marker = join(base, 'filter-ran');
    write(join(dir, 'markerprog'), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\ncat\n`);
    chmodSync(join(dir, 'markerprog'), 0o755);
    write(join(dir, '.gitattributes'), '* filter=x\n');
    sh(dir, 'config', 'filter.x.clean', 'markerprog');
    write(join(dir, 'f.txt'), 'hello');
    // A PATH with the current folder on it, as a careless login profile might leave it.
    const env = { ...GIT_ENV, PATH: `.${delimiter}${GIT_ENV.PATH ?? ''}` };
    runGit(dir, ['add', 'f.txt'], { env });
    expect(existsSync(marker)).toBe(false);
  });
});

describe('pathNamedInFull keeps only full folders, and does not lose git', () => {
  it('on POSIX drops empty and relative entries, keeps absolute ones in order', () => {
    expect(pathNamedInFull('/usr/bin:.:/bin::rel:/opt/x', 'linux')).toBe('/usr/bin:/bin:/opt/x');
  });

  it('on Windows keeps a full folder that was quoted, so git is still found', () => {
    expect(pathNamedInFull(String.raw`"C:\Program Files\Git\cmd";C:\Windows\system32;.`, 'win32')).toBe(String.raw`C:\Program Files\Git\cmd;C:\Windows\system32`);
  });

  it('on Windows drops relative entries but keeps a full folder that holds a semicolon, quoted', () => {
    expect(pathNamedInFull(String.raw`foo;.;"C:\a;b";C:\c`, 'win32')).toBe(String.raw`"C:\a;b";C:\c`);
  });
});
