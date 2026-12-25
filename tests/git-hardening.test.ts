/** rein's own git runs no file-system monitor and no bare-name program from the folder it works in. */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GIT_NO_PROGRAMS, pathNamedInFull, runGit } from '../src/locations.js';
import { pathNamedInFull as envKeyPathNamedInFull, readProfileKey } from '../src/hooks/env-key.js';
import { GIT_ENV, sh, signHead, write } from './fakes/repo.js';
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

describe('rein git hands no signature to a program the repository names', () => {
  it.skipIf(!POSIX_MODES)('runs no gpg.program for a log that the config says to show signatures in', () => {
    const r = repo();
    const marker = r.program('gpg');
    signHead(r.dir);
    sh(r.dir, 'config', 'log.showSignature', 'true');
    sh(r.dir, 'config', 'gpg.program', join(r.base, 'gpg.sh'));
    runGit(r.dir, ['log', '-1', '--format=%H'], { env: GIT_ENV });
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

describe('the git of the profile-key hook', () => {
  it.skipIf(!POSIX_MODES)('does not run the repository fsmonitor', () => {
    const r = repo();
    const marker = r.program('fsmonitor');
    sh(r.dir, 'config', 'core.fsmonitor', join(r.base, 'fsmonitor.sh'));
    const file = join(r.dir, '.env');
    write(file, 'REIN_GATEWAY_URL=https://gw.example\nREIN_GATEWAY_KEY=not-a-key\n');
    chmodSync(file, 0o600);
    readProfileKey([file], 'https://gw.example', 'env', GIT_ENV);
    expect(existsSync(marker)).toBe(false);
  });
});

describe('what git is given by the hardened call sites', () => {
  /** A repository, and a `git` first on PATH that only writes down what each call of it was given. */
  function recorded() {
    const r = repo();
    const log = join(r.base, 'calls');
    const folder = join(r.base, 'bin');
    mkdirSync(folder);
    write(join(folder, 'git'), `#!/bin/sh\necho "$*" >> ${JSON.stringify(log)}\nexit 1\n`);
    chmodSync(join(folder, 'git'), 0o755);
    const env = { ...GIT_ENV, PATH: `${folder}${delimiter}${GIT_ENV.PATH ?? ''}` };
    return { ...r, env, calls: () => readFileSync(log, 'utf8').trim().split('\n') };
  }
  const first = `${GIT_NO_PROGRAMS.join(' ')} -C `;

  it.skipIf(!POSIX_MODES)('runGit starts it with GIT_NO_PROGRAMS', () => {
    const r = recorded();
    runGit(r.dir, ['status'], { env: r.env });
    expect(r.calls()).toEqual([`${first}${r.dir} status`]);
  });

  it.skipIf(!POSIX_MODES)('the profile-key hook starts each of its calls with the same', () => {
    const r = recorded();
    const file = join(r.dir, '.env');
    write(file, 'REIN_GATEWAY_URL=https://gw.example\nREIN_GATEWAY_KEY=not-a-key\n');
    chmodSync(file, 0o600);
    readProfileKey([file], 'https://gw.example', 'env', r.env);
    expect(r.calls().length).toBeGreaterThan(1);
    for (const call of r.calls()) expect(call.startsWith(first), call).toBe(true);
  });
});

describe("the profile-key hook's own copy of pathNamedInFull stays equal to the one in locations", () => {
  const cases = [
    ['/usr/bin:.:/bin::rel:/opt/x', 'linux'],
    [String.raw`"C:\Program Files\Git\cmd";C:\Windows\system32;.`, 'win32'],
    [String.raw`foo;.;"C:\a;b";C:\c`, 'win32'],
    ['', 'linux'],
    ['', 'win32'],
  ] as const;
  for (const [path, platform] of cases) {
    it(`agrees on ${platform} for ${JSON.stringify(path)}`, () => {
      expect(envKeyPathNamedInFull(path, platform)).toBe(pathNamedInFull(path, platform));
    });
  }
});

describe('only the hardened call sites start git, and they pass GIT_NO_PROGRAMS', () => {
  const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
  // The two places rein resolves and starts git itself: the central runGit, and the standalone profile-key hook that
  // imports only `node:` and so repeats the hardening. Any new place would resolve git the same way and show up here.
  const allowed = new Set(['locations.ts', join('hooks', 'env-key.ts')]);
  const resolves = /programPath\(\s*['"]git['"]|\bgitProgram\s*\(|(?:spawnSync|spawn|execFileSync|execFile|execSync)\(\s*['"]git(?:\.exe|\.com)?['"]/;

  function walk(dir: string, prefix = ''): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const rel = prefix ? join(prefix, entry.name) : entry.name;
      if (entry.isDirectory()) return walk(join(dir, entry.name), rel);
      return entry.name.endsWith('.ts') ? [rel] : [];
    });
  }

  const files = walk(srcDir);

  it('no source file outside the hardened sites resolves or starts git', () => {
    const offenders = files.filter((rel) => !allowed.has(rel) && resolves.test(readFileSync(join(srcDir, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('every git call of a hardened site starts with GIT_NO_PROGRAMS', () => {
    for (const rel of allowed) {
      const calls = readFileSync(join(srcDir, rel), 'utf8').match(/\bspawnSync\(.*/g) ?? [];
      expect(calls, rel).not.toEqual([]);
      for (const call of calls) expect(call, rel).toMatch(/^spawnSync\(\w+, \[\.\.\.GIT_NO_PROGRAMS, /);
    }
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
