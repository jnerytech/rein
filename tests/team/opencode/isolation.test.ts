/**
 * What an opencode member sees (ADR 0021, section 5, items 6 and 7): the list, the reasons a system gives less, what only
 * a person decides, and, where this system can, the view itself made for real.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  acceptUnisolated,
  addedFolders,
  addFolder,
  canIsolate,
  givesAway,
  isAcceptedWith,
  isolationReasons,
  memberView,
  reinFiles,
  tryNamespaces,
  writeMarker,
  type Shown,
  type ViewOptions,
} from '../../../src/team/opencode/isolation.js';
import { jailCommand, JAIL_FAILED, type JailPlan } from '../../../src/team/opencode/jail.js';
import { socketFilter } from '../../../src/team/opencode/seccomp.js';
import { WINDOWS } from '../../fakes/machine.js';
import { tmpDir } from '../../fakes/tmp.js';

const CAN_HERE = canIsolate(isolationReasons());

/** A user with logins, another project of theirs, and a folder to work in. */
function setup() {
  const base = realpathSync(tmpDir('rein-view-'));
  const at = (...parts: string[]): string => join(base, ...parts);
  for (const dir of ['home/.ssh', 'home/other', 'home/tool/bin', 'home/tool/lib/node_modules/pkg', 'work', 'kept', 'root', 'marker-folder']) mkdirSync(at(dir), { recursive: true });
  writeFileSync(at('home', '.ssh', 'id'), 'FALSE-KEY\n');
  writeFileSync(at('home', '.npmrc'), '//registry.invalid/:_authToken=FALSE-TOKEN\n');
  writeFileSync(at('home', 'other', 'secret'), 'OTHER-PROJECT\n');
  writeFileSync(at('home', 'tool', 'bin', 'own-tool'), '#!/bin/sh\necho tool-ran\n', { mode: 0o755 });
  writeFileSync(at('work', 'frozen'), 'x\n');
  const seen: NodeJS.ProcessEnv = { HOME: at('home'), XDG_STATE_HOME: at('home', '.local', 'state'), XDG_CONFIG_HOME: at('home', '.config') };
  writeMarker(at('marker-folder', 'marker'));
  const options = (change: Partial<ViewOptions> = {}): ViewOptions => ({
    env: { PATH: `${at('home', 'tool', 'bin')}:/usr/bin:/bin`, TMPDIR: at('home'), XDG_STATE_HOME: seen.XDG_STATE_HOME },
    seen,
    root: at('root'),
    keptHome: at('kept'),
    marker: at('marker-folder', 'marker'),
    shown: [{ path: at('work'), write: true }, { path: at('work', 'frozen') }],
    programs: [],
    added: [],
    ...change,
  });
  return { base, at, seen, options };
}

const sources = (plan: JailPlan, kind: 'ro' | 'rw'): string[] => plan.entries.flatMap((entry) => (entry.kind === kind ? [entry.src] : []));

describe.skipIf(WINDOWS)('the list of what a member sees', () => {
  // Only Linux builds this view; elsewhere `/etc` may be a link, which is not shown.
  it.skipIf(process.platform !== 'linux')('shows what it was given and the tools of the PATH, with their packages, and nothing else of the home', () => {
    const s = setup();
    const view = memberView(s.options());
    expect(sources(view.plan, 'rw')).toEqual([s.at('kept'), s.at('work')]);
    expect(sources(view.plan, 'ro')).toEqual(expect.arrayContaining(['/usr', '/etc', s.at('work', 'frozen'), s.at('home', 'tool', 'bin'), s.at('home', 'tool', 'lib', 'node_modules')]));
    expect(sources(view.plan, 'ro').filter((path) => path.startsWith(s.at('home')))).toEqual([s.at('home', 'tool', 'bin'), s.at('home', 'tool', 'lib', 'node_modules')]);
  });

  it('gives a home of its own, links into it what keeps its real path, and leaves no variable that points elsewhere', () => {
    const s = setup();
    const view = memberView(s.options());
    expect(view.env).toMatchObject({ HOME: s.at('kept') });
    expect(Object.keys(view.env).filter((name) => /^(XDG_STATE_HOME|XDG_CONFIG_HOME|TMPDIR)$/.test(name))).toEqual([]);
    expect(view.plan.links.map((link) => link.at)).toEqual(
      expect.arrayContaining([s.at('kept', '.local', 'state', 'rein'), s.at('kept', 'tool', 'bin')]),
    );
  });

  it('leaves out a folder of the PATH that would give something away', () => {
    const s = setup();
    const env = { PATH: `${s.at('home')}:${s.at('home', '.ssh')}:/usr/bin` };
    const view = memberView(s.options({ env }));
    expect([...sources(view.plan, 'ro'), ...sources(view.plan, 'rw')].filter((path) => path.startsWith(s.at('home')))).toEqual([]);
    expect(view.env.PATH).toContain('/usr/bin');
  });

  it('leaves out a folder of the PATH that holds the project or a repository', () => {
    const s = setup();
    mkdirSync(s.at('tools-repo', '.git'), { recursive: true });
    mkdirSync(s.at('work', 'node_modules', '.bin'), { recursive: true });
    mkdirSync(s.at('projects', 'shop'), { recursive: true });
    const env = { PATH: [s.at('projects', 'shop'), s.at('projects'), s.at('tools-repo'), s.at('work', 'node_modules', '.bin')].join(':') };
    const view = memberView(s.options({ env, shown: [], project: s.at('projects', 'shop') }));
    expect(sources(view.plan, 'ro').filter((path) => path.startsWith(s.base))).toEqual([s.at('work', 'node_modules', '.bin')]);
  });

  it('names a folder of the PATH by where it is when it is a link', () => {
    const s = setup();
    symlinkSync(s.at('home', 'tool', 'bin'), s.at('home', 'linked'));
    expect(memberView(s.options({ env: { PATH: s.at('home', 'linked') } })).env.PATH).toBe(s.at('home', 'tool', 'bin'));
  });

  it('tells a folder that would give away the home, a login, or rein state from one that would not', () => {
    const s = setup();
    mkdirSync(s.at('home', 'node', 'etc'), { recursive: true });
    mkdirSync(s.at('home', '.local', 'share', 'opencode'), { recursive: true });
    mkdirSync(s.at('home', '.config', 'gh'), { recursive: true });
    writeFileSync(s.at('home', 'node', 'etc', 'npmrc'), '');
    for (const folder of ['/', s.base, s.at('home'), s.at('home', '.ssh'), s.at('home', 'node'), s.at('home', '.local'), s.at('home', '.config', 'gh')]) {
      expect(givesAway(folder, s.seen), folder).toBeDefined();
    }
    expect(givesAway(s.at('home', 'tool'), s.seen)).toBeUndefined();
  });
});

describe.skipIf(WINDOWS)('what only a person decides', () => {
  const yes = () => true;

  it('adds a folder from a terminal, and no folder that gives something away', () => {
    const s = setup();
    addFolder(s.at('work'), s.at('home', 'other'), s.seen, true);
    expect(addedFolders(s.at('work'), s.seen)).toEqual([s.at('home', 'other')]);
    expect(() => addFolder(s.at('work'), s.at('home', '.ssh'), s.seen, true)).toThrow('would give away');
    expect(() => addFolder(s.at('work'), s.at('nowhere'), s.seen, true)).toThrow('is not a folder');
    expect(() => addFolder(s.at('home', 'tool', 'bin'), s.at('home', 'tool'), s.seen, true)).toThrow('would give away');
    expect(() => addFolder(s.at('work'), s.at('home', 'tool'), s.seen, false)).toThrow('Only a person');
    expect(() => addFolder(s.at('work'), s.at('home', 'tool'), { ...s.seen, CLAUDECODE: '1' }, true)).toThrow('Only a person');
  });

  it('asks once to work with less, and again when there is more to accept', () => {
    const s = setup();
    const asked: string[] = [];
    const ask = (text: string) => (asked.push(text), true);
    const question = { cwd: s.at('work'), env: s.seen, ask, command: 'rein team add reviewer' };
    acceptUnisolated(question, []);
    acceptUnisolated(question, ['network']);
    acceptUnisolated(question, ['network']);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('rein cannot hide your logins from this member here');
    expect(isAcceptedWith(s.at('work'), ['network'], s.seen)).toBe(true);
    expect(isAcceptedWith(s.at('work'), ['network', 'sockets'], s.seen)).toBe(false);
    acceptUnisolated(question, ['network', 'sockets']);
    expect(asked).toHaveLength(2);
  });

  it('accepts nothing without a terminal, inside a session or when the answer is no', () => {
    const s = setup();
    const question = { cwd: s.at('work'), env: s.seen, command: 'rein team add reviewer' };
    expect(() => acceptUnisolated(question, ['namespaces'])).toThrow('run `rein team add reviewer` in a terminal outside any session');
    expect(() => acceptUnisolated({ ...question, ask: yes, env: { ...s.seen, REIN_TEAM_MEMBER: 'x' } }, ['namespaces'])).toThrow('outside any session');
    expect(() => acceptUnisolated({ ...question, ask: () => false }, ['namespaces'])).toThrow('Not accepted');
    expect(isAcceptedWith(s.at('work'), ['namespaces'], s.seen)).toBe(false);
  });
});

describe('the reasons a system gives less', () => {
  it('asks and keeps nothing about a trial that ran out of time, which says nothing lasting of the system', () => {
    const s = setup();
    const asked: string[] = [];
    const ask = (question: string): boolean => (asked.push(question), true);
    const question = { cwd: s.at('work'), env: s.seen, ask, command: 'rein team shop' };
    expect(() => acceptUnisolated(question, ['timeout'])).toThrow('did not end within 15 seconds. To try again: `rein team shop`');
    expect(() => acceptUnisolated({ ...question, ask: undefined }, ['timeout'])).toThrow('To try again');
    expect(asked).toEqual([]);
    expect(isAcceptedWith(s.at('work'), ['timeout'], s.seen)).toBe(false);
    // What a system lacks is still asked once and kept.
    acceptUnisolated(question, ['namespaces']);
    expect(isAcceptedWith(s.at('work'), ['namespaces'], s.seen)).toBe(true);
  });

  it.skipIf(!CAN_HERE)('does not believe a mount that ends well and leaves everything writable', () => {
    const s = setup();
    mkdirSync(s.at('old'));
    writeFileSync(s.at('old', 'mount'), '#!/bin/sh\ncase "$*" in *remount*) exit 0;; esac\nexec /bin/mount "$@"\n', { mode: 0o755 });
    const trial = () => tryNamespaces(`${s.at('old')}:/usr/sbin:/usr/bin:/sbin:/bin`);
    expect(isolationReasons({ platform: 'linux', trial })).toEqual(['unshare']);
  });

  it.skipIf(!CAN_HERE)('takes an `ip` that cannot set the network up as no network of its own', () => {
    const s = setup();
    mkdirSync(s.at('old'));
    writeFileSync(s.at('old', 'ip'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const trial = () => tryNamespaces(`${s.at('old')}:/usr/sbin:/usr/bin:/sbin:/bin`);
    expect(isolationReasons({ platform: 'linux', trial })).toEqual(['network']);
  });

  it.skipIf(!CAN_HERE)('ends a trial that does not end at its limit, and leaves no process of it', async () => {
    const s = setup();
    mkdirSync(s.at('old'));
    // A `mount` that never answers, with a child of its own; the number tells these processes from any other.
    const seconds = `30.${process.pid}`;
    writeFileSync(s.at('old', 'mount'), `#!/bin/sh\n/bin/sleep ${seconds} &\nexec /bin/sleep ${seconds}\n`, { mode: 0o755 });
    const running = () => readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).filter((pid) => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').includes(seconds);
      } catch {
        return false;
      }
    });
    const before = Date.now();
    const reasons = isolationReasons({ platform: 'linux', trial: () => tryNamespaces(`${s.at('old')}:/usr/sbin:/usr/bin:/sbin:/bin`, 1000) });
    expect(Date.now() - before).toBeLessThan(10_000);
    expect(reasons).toEqual(['timeout']);
    await vi.waitFor(() => expect(running()).toEqual([]));
  });

  it('says why a system cannot isolate', () => {
    expect(isolationReasons({ platform: 'darwin' })).toEqual(['platform']);
    const trial = (missing: boolean, said: string) => () => ({ missing, said });
    expect(isolationReasons({ platform: 'linux', trial: trial(true, '') })).toEqual(['unshare']);
    expect(isolationReasons({ platform: 'linux', trial: trial(false, "unshare: unrecognized option '--map-user'") })).toEqual(['unshare']);
    expect(isolationReasons({ platform: 'linux', trial: trial(false, 'unshare: unshare failed: Operation not permitted') })).toEqual(['namespaces']);
    expect(isolationReasons({ platform: 'linux', trial: trial(false, 'rein-trial: no network of its own') })).toEqual(['network']);
    expect(isolationReasons({ platform: 'linux', trial: trial(false, 'rein-trial: no filter of sockets') })).toEqual(['sockets']);
    // Without the program that installs it, or the one that sets up its network.
    expect(isolationReasons({ platform: 'linux', trial: trial(false, 'unshare: failed to execute /usr/bin/perl: No such file or directory') })).toEqual(['sockets']);
    expect(isolationReasons({ platform: 'linux', trial: trial(false, '/bin/sh: 9: ip: not found\nrein-trial: no network of its own') })).toEqual(['network']);
    expect(isolationReasons({ platform: 'linux', trial: trial(false, 'rein-trial: the trial did not end') })).toEqual(['timeout']);
    expect(isolationReasons({ platform: 'linux', trial: () => undefined })).toEqual([]);
    // A processor rein has no filter for: nothing is tried.
    expect(isolationReasons({ platform: 'linux', arch: 'riscv64', trial: () => undefined })).toEqual(['sockets']);
    expect(canIsolate([])).toBe(true);
    expect((['platform', 'unshare', 'namespaces', 'network', 'sockets', 'timeout'] as const).map((one) => canIsolate([one]))).toEqual([false, false, false, false, false, false]);
  });
});

// On a system whose /etc/fstab names `/` by UUID, `mount` cannot make a remount without a source: the view's /dev has no disk.
describe.skipIf(!socketFilter())('the script that makes the view', () => {
  it('names a source in every remount, so mount does not read /etc/fstab', () => {
    const plan: JailPlan = { root: '/nonexistent', entries: [], links: [], checks: [] };
    const script = jailCommand(plan, { cwd: '/', bin: '/bin/true', args: [], path: '/usr/bin', detached: false, ids: { uid: 0, gid: 0 } }).args.join('\n');
    const remounts = script.split('\n').filter((line) => /\bmount .*remount/.test(line));
    expect(remounts).toHaveLength(2);
    for (const line of remounts) expect(line).toMatch(/remount,bind,ro none /);
  });
});

// The view made for real. Where the system cannot make it (another platform, or user namespaces refused), these are left out.
const CAN = CAN_HERE;

describe.skipIf(!CAN)('the view made for real', () => {
  /** Runs `script` in the view of `options`, with `sh`. */
  function inside(s: ReturnType<typeof setup>, script: string, options: ViewOptions = s.options()) {
    const view = memberView(options);
    const command = jailCommand(view.plan, { cwd: s.at('work'), bin: '/bin/sh', args: ['-c', script], path: view.env.PATH!, detached: true, ids: { uid: process.getuid!(), gid: process.getgid!() } });
    // `unshare --fork` ignores SIGTERM: without SIGKILL the limit does not hold, and vitest cannot stop a blocked call.
    const done = spawnSync(command.file, command.args, { env: view.env, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    return { out: done.stdout, err: done.stderr, status: done.status, lines: done.stdout.split('\n').filter(Boolean) };
  }

  it('does not show the logins, another project or the file that means the home is seen', () => {
    const s = setup();
    const done = inside(s, `for f in ${s.at('home', '.ssh', 'id')} ${s.at('home', '.npmrc')} ${s.at('home', 'other', 'secret')} ${s.at('marker-folder', 'marker')}; do [ -e "$f" ] && echo "seen $f"; done; ls -A ${s.at('home')}; own-tool`);
    expect(done.err).toBe('');
    expect(done.lines).toEqual(['tool', 'tool-ran']);
  });

  it('lets the folder be written, and nothing that is read-only, also as root of a new namespace', () => {
    const s = setup();
    const done = inside(
      s,
      `echo in > made && echo wrote
       echo x > frozen || echo refused-file
       echo x > /usr/rein-test || echo refused-system
       echo x > ${s.at('home', 'new')}
       umount ${s.at('work')} || echo refused-umount
       unshare -rm sh -c 'mount -o remount,bind,rw ${s.at('work', 'frozen')} || echo refused-nested; umount -l /usr || echo refused-nested-umount'`,
    );
    expect(done.lines).toEqual(['wrote', 'refused-file', 'refused-system', 'refused-umount', 'refused-nested', 'refused-nested-umount']);
    expect(existsSync(s.at('work', 'made'))).toBe(true);
    // The home of this test is under `/tmp`, which inside is a folder of its own: what is written there stays inside.
    expect(existsSync(s.at('home', 'new'))).toBe(false);
  });

  it('has no terminal, no process of others, and leaves nothing running', () => {
    const s = setup();
    const done = inside(s, `(: < /dev/tty) 2>/dev/null && echo tty; ls /dev/pts; [ -e /proc/${process.pid} ] && [ "$(cat /proc/${process.pid}/comm)" = node ] && echo sees; setsid sleep 37.13 >/dev/null 2>&1 & echo started`);
    expect(done.lines).toEqual(['ptmx', 'started']);
    expect(spawnSync('pgrep', ['-f', 'sleep 37\\.13'], { encoding: 'utf8' }).stdout).toBe('');
  });

  it('is not led elsewhere by a link left in the folder or in its home', () => {
    const s = setup();
    symlinkSync(s.at('home', '.ssh'), s.at('work', 'link'));
    mkdirSync(s.at('kept', '.local'), { recursive: true });
    symlinkSync(s.at('work'), s.at('kept', '.local', 'state'));
    const done = inside(s, `cat link/id 2>/dev/null || echo dangles; readlink "$HOME/.local/state/rein"; [ -L "$HOME/.local/state" ] || echo folder`);
    expect(done.lines).toEqual(['dangles', s.at('home', '.local', 'state', 'rein'), 'folder']);
    expect(existsSync(s.at('work', 'rein'))).toBe(false);
  });

  it('shows a copy in the place of a file, which root of a new namespace cannot take away or go around', () => {
    const s = setup();
    writeFileSync(s.at('work', 'settings'), 'ORIGINAL\n');
    writeFileSync(s.at('copy'), 'COPY\n');
    const shown: Shown[] = [{ path: s.at('work'), write: true }, { path: s.at('copy'), dst: s.at('work', 'settings') }];
    const done = inside(s, `cat settings; unshare -rm sh -c 'umount settings; mkdir /tmp/x && mount --bind ${s.at('work')} /tmp/x; cat settings /tmp/x/settings 2>/dev/null; true'`, s.options({ shown }));
    expect(done.lines).not.toContain('ORIGINAL');
    expect(done.lines.slice(0, 2)).toEqual(['COPY', 'COPY']);
  });

  it('makes read-only also what is mounted under a folder that is read-only', () => {
    const s = setup();
    for (const dir of [s.at('outer', 'under it'), s.at('outer', 'plain')]) mkdirSync(dir, { recursive: true });
    const view = memberView(s.options({ shown: [{ path: s.at('work'), write: true }, { path: s.at('outer') }] }));
    const script = `cat "${s.at('outer')}/under it/file"; echo x > "${s.at('outer')}/under it/new" || echo refused`;
    const command = jailCommand(view.plan, { cwd: s.at('work'), bin: '/bin/sh', args: ['-c', script], path: view.env.PATH!, detached: true, ids: { uid: process.getuid!(), gid: process.getgid!() } });
    // The mount under the folder is made in a namespace of the test's own, before the view is made in it.
    const around = ['--user', '--map-root-user', '--mount', '/bin/sh', '-c', 'mount -t tmpfs none "$0" && echo host > "$0/file" && exec "$@"', s.at('outer', 'under it'), command.file, ...command.args];
    const done = spawnSync('/usr/bin/unshare', around, { env: view.env, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    expect(done.stdout.split('\n').filter(Boolean)).toEqual(['host', 'refused']);
  });

  it('starts nothing when what has to be shown is a link', () => {
    const s = setup();
    symlinkSync(s.at('home'), s.at('linked'));
    const shown: Shown[] = [{ path: s.at('work'), write: true }, { path: s.at('linked') }];
    const done = inside(s, 'echo ran', s.options({ shown }));
    expect(done.status).toBe(JAIL_FAILED);
    expect(done.out).toBe('');
    expect(done.err).toContain('is a link');
  });

  it('starts nothing when the check finds what should not be seen', () => {
    const s = setup();
    const done = inside(s, 'echo ran', s.options({ marker: s.at('work', 'frozen') }));
    expect(done.status).toBe(JAIL_FAILED);
    expect(done.out).toBe('');
    expect(done.err).toContain('did not pass its own check');
  });
});

describe('what a member runs rein with', () => {
  /** An installed rein: its folder, and packages at `places` under the folder that holds it. */
  const installed = (places: Record<string, string[]>): string => {
    const base = realpathSync(tmpDir());
    for (const [place, needs] of Object.entries(places)) {
      mkdirSync(join(base, place, 'dist'), { recursive: true });
      writeFileSync(join(base, place, 'package.json'), JSON.stringify({ dependencies: Object.fromEntries(needs.map((name) => [name, '*'])) }));
    }
    return base;
  };

  it('is its own files and the packages it needs, where npm hoisted them, and no other one of that folder', () => {
    const base = installed({
      'node_modules/@x/rein': ['prompts'],
      'node_modules/prompts': ['core'],
      'node_modules/core': [],
      'node_modules/of-the-project': [],
    });
    const found = reinFiles(join(base, 'node_modules', '@x', 'rein'));
    expect(found.folders.sort()).toEqual(['node_modules/@x/rein/dist', 'node_modules/@x/rein/package.json', 'node_modules/core', 'node_modules/prompts'].map((path) => join(base, path)));
    expect(found.links).toEqual([]);
  });

  it('takes the package nested in the one that needs it before one above', () => {
    const base = installed({ rein: ['prompts'], 'rein/node_modules/prompts': ['core'], 'rein/node_modules/prompts/node_modules/core': [], 'node_modules/core': [] });
    const found = reinFiles(join(base, 'rein'));
    expect(found.folders).toContain(join(base, 'rein', 'node_modules', 'prompts', 'node_modules', 'core'));
    expect(found.folders).not.toContain(join(base, 'node_modules', 'core'));
  });

  it.skipIf(process.platform === 'win32')('follows the links a package manager made, and says them', () => {
    const base = installed({ 'store/rein/node_modules/rein': ['prompts'], 'store/prompts/node_modules/prompts': ['core'], 'store/core/node_modules/core': [] });
    const link = (at: string, to: string): void => {
      mkdirSync(dirname(join(base, at)), { recursive: true });
      symlinkSync(join(base, to), join(base, at));
    };
    link('store/rein/node_modules/prompts', 'store/prompts/node_modules/prompts');
    link('store/prompts/node_modules/core', 'store/core/node_modules/core');
    const found = reinFiles(join(base, 'store', 'rein', 'node_modules', 'rein'));
    expect(found.folders).toContain(join(base, 'store', 'core', 'node_modules', 'core'));
    expect(found.links).toEqual([
      { at: join(base, 'store/rein/node_modules/prompts'), target: join(base, 'store/prompts/node_modules/prompts') },
      { at: join(base, 'store/prompts/node_modules/core'), target: join(base, 'store/core/node_modules/core') },
    ]);
  });
});
