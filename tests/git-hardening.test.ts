/** rein's own git runs no file-system monitor and no bare-name program from the folder it works in. */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GIT_NO_PROGRAMS, pathNamedInFull, runGit } from '../src/locations.js';
import { pathNamedInFull as envKeyPathNamedInFull, readProfileKey } from '../src/hooks/env-key.js';
import { copyFolder } from '../src/team/copy.js';
import { create, reset, state } from '../src/team/worktree.js';
import { GIT_ENV, git, loseObject, partialBy, sh, signHead, write } from './fakes/repo.js';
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

describe('rein git fetches nothing by itself, so a partial clone runs no program its config names', () => {
  /** A partial clone by its own config that lacks the tree of its first commit, and the mark of the program it names. */
  function partial() {
    const r = repo();
    const marker = r.program('ssh');
    write(join(r.dir, 'b.txt'), 'b');
    sh(r.dir, 'add', 'b.txt');
    sh(r.dir, 'commit', '-q', '-m', 'b');
    loseObject(r.dir, 'HEAD~1^{tree}');
    partialBy(r.dir, join(r.base, 'ssh.sh'));
    return { ...r, marker };
  }

  it.skipIf(!POSIX_MODES).each([
    ['log', ['log', '--name-only', '--format=%H']],
    ['diff', ['diff', '--name-only', 'HEAD~1', 'HEAD']],
  ])('runs none for %s', (_, args) => {
    const r = partial();
    expect(runGit(r.dir, args, { env: GIT_ENV }).ok).toBe(false);
    expect(existsSync(r.marker)).toBe(false);
  });

  // To tell that a staged file was renamed and edited, git reads what it was.
  it.skipIf(!POSIX_MODES)('runs none for status, with an edited rename staged', () => {
    const r = repo();
    const marker = r.program('ssh');
    const text = Array.from({ length: 200 }, (_, i) => i).join('\n');
    write(join(r.dir, 'b.txt'), text);
    sh(r.dir, 'add', 'b.txt');
    sh(r.dir, 'commit', '-q', '-m', 'b');
    sh(r.dir, 'mv', 'b.txt', 'c.txt');
    write(join(r.dir, 'c.txt'), `${text}\none more`);
    sh(r.dir, 'add', 'c.txt');
    loseObject(r.dir, 'HEAD:b.txt');
    partialBy(r.dir, join(r.base, 'ssh.sh'));
    expect(runGit(r.dir, ['status', '--porcelain'], { env: GIT_ENV }).ok).toBe(false);
    expect(existsSync(marker)).toBe(false);
    runGit(r.dir, ['status', '--porcelain'], { env: GIT_ENV, fetch: true });
    expect(existsSync(marker)).toBe(true);
  });

  it.skipIf(!POSIX_MODES)('runs it where the call asks for the fetch by name', () => {
    const r = partial();
    runGit(r.dir, ['log', '--name-only', '--format=%H'], { env: GIT_ENV, fetch: true });
    expect(existsSync(r.marker)).toBe(true);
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

  it.skipIf(!POSIX_MODES)('both places start git with no fetch', () => {
    const base = realpathSync(tmpDir('rein-harden-env-'));
    const log = join(base, 'env');
    write(join(base, 'bin', 'git'), `#!/bin/sh\necho "$GIT_NO_LAZY_FETCH:\${GIT_ALLOW_PROTOCOL-unset}" >> ${JSON.stringify(log)}\nexit 1\n`);
    chmodSync(join(base, 'bin', 'git'), 0o755);
    const r = repo();
    const env = { ...GIT_ENV, PATH: `${join(base, 'bin')}${delimiter}${GIT_ENV.PATH ?? ''}`, GIT_ALLOW_PROTOCOL: 'ssh' };
    runGit(r.dir, ['status'], { env });
    const file = join(r.dir, '.env');
    write(file, 'REIN_GATEWAY_URL=https://gw.example\nREIN_GATEWAY_KEY=not-a-key\n');
    chmodSync(file, 0o600);
    readProfileKey([file], 'https://gw.example', 'env', env);
    const seen = readFileSync(log, 'utf8').trim().split('\n');
    expect(seen.length).toBeGreaterThan(1);
    expect([...new Set(seen)]).toEqual(['1:']);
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
  // Finds git to run it inside an isolated member's view alone: what it runs outside goes through runGit.
  const inside = join('team', 'opencode', 'repository.ts');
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
    const offenders = files.filter((rel) => !allowed.has(rel) && rel !== inside && resolves.test(readFileSync(join(srcDir, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });

  // In a repository the user chose to start something in, and for what writes files there: a partial clone needs it.
  // The commit a person chose in a setup is the third: their own hook may look for something on a server.
  it("only the calls that make or move a member's worktree, the one from an isolated member's folder and a setup's commit ask git to fetch", () => {
    const asking = files.flatMap((rel) => (readFileSync(join(srcDir, rel), 'utf8').match(/^.*(?:\bMAY_FETCH\b|\bfetch:\s*true).*$/gm) ?? []).map((line) => `${rel.replaceAll('\\', '/')} ${/'(rev-parse|worktree|merge|read-tree)'/.exec(line)?.[1] ?? 'declares it'}`));
    expect(asking).toEqual(['setup/commit.ts declares it', 'team/opencode/repository.ts declares it', 'team/worktree.ts declares it', 'team/worktree.ts rev-parse', 'team/worktree.ts worktree', 'team/worktree.ts merge', 'team/worktree.ts read-tree', 'team/worktree.ts read-tree']);
  });

  it('the one that finds git for an isolation starts none outside, and runs it inside with programs switched off', () => {
    const source = readFileSync(join(srcDir, inside), 'utf8');
    expect(source).not.toMatch(/spawnSync\([^)]*git|programPath[^\n]*spawn/);
    expect(source).toContain('${SWITCHED_OFF.map(quoted)');
    expect(source).toContain("[...SWITCHED_OFF, 'upload-pack'");
  });

  it('every git call of a hardened site starts with GIT_NO_PROGRAMS', () => {
    const hook = readFileSync(join(srcDir, 'hooks', 'env-key.ts'), 'utf8').match(/\bspawnSync\(.*/g) ?? [];
    expect(hook).not.toEqual([]);
    for (const call of hook) expect(call).toMatch(/^spawnSync\(\w+, \[\.\.\.GIT_NO_PROGRAMS, /);
    // Elsewhere every argument list comes from gitCommand, which is where the switches are put.
    const locations = readFileSync(join(srcDir, 'locations.ts'), 'utf8');
    expect(locations).toContain("args: [...GIT_NO_PROGRAMS, '-C', cwd, ...args], env");
    expect(locations.match(/\bspawnSync\(.*/g)).toEqual([expect.stringMatching(/^spawnSync\(command\.program, command\.args, /)]);
    for (const call of readFileSync(join(srcDir, 'setup', 'commit.ts'), 'utf8').match(/\bspawn(Sync)?\(.*/g) ?? []) expect(call).toMatch(/^spawn\(command\.program, command\.args, /);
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

describe("a team's worktree in a real partial clone, whose content is still at its remote", () => {
  it.skipIf(!POSIX_MODES)('is made and moved to the base, as those calls ask for the fetch', () => {
    const base = realpathSync(tmpDir('rein-harden-partial-'));
    const origin = join(base, 'origin');
    const clone = join(base, 'clone');
    write(join(origin, 'a.txt'), 'one\n');
    sh(origin, 'init', '-q', '-b', 'main');
    sh(origin, 'config', 'uploadpack.allowFilter', 'true');
    sh(origin, 'add', 'a.txt');
    sh(origin, 'commit', '-q', '-m', 'one');
    // The content of this branch is in no checkout of the clone.
    sh(origin, 'checkout', '-q', '-b', 'old');
    write(join(origin, 'a.txt'), 'of the old branch\n');
    sh(origin, 'commit', '-q', '-a', '-m', 'old');
    write(join(origin, 'b.txt'), 'later\n');
    sh(origin, 'add', 'b.txt');
    sh(origin, 'commit', '-q', '-m', 'later');
    sh(origin, 'checkout', '-q', 'main');
    sh(base, 'clone', '-q', '--filter=blob:none', `file://${origin}`, clone);
    sh(clone, 'branch', 'old', 'origin/old~1');
    const spec = { repo: clone, path: join(base, 'worktree'), branch: 'rein/x/developer', base: 'old' };
    create(git, spec, { lockReason: 'test' });
    expect(readFileSync(join(spec.path, 'a.txt'), 'utf8')).toBe('of the old branch\n');
    sh(clone, 'update-ref', 'refs/heads/old', 'origin/old');
    expect(reset(git, spec, state(git, spec))).toEqual({ ok: true });
    expect(readFileSync(join(spec.path, 'b.txt'), 'utf8')).toBe('later\n');
    // The copy of what is not committed needs nothing from the remote.
    write(join(spec.path, 'a.txt'), 'changed\n');
    write(join(spec.path, 'new.txt'), 'new\n');
    const marker = join(base, 'fetched');
    const program = join(base, 'ssh.sh');
    write(program, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nexit 1\n`);
    chmodSync(program, 0o755);
    sh(clone, 'config', 'remote.origin.url', 'ssh://host.invalid/shop.git');
    sh(clone, 'config', 'core.sshCommand', program);
    const [copy] = copyFolder(spec.path, 'x', new Date());
    expect(copy).toMatchObject({ left: [] });
    expect(copy!.ref).toBeDefined();
    expect(sh(clone, 'show', `${copy!.ref}:a.txt`)).toBe('changed');
    expect(existsSync(marker)).toBe(false);
  });
});
