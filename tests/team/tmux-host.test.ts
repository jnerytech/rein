import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionHost } from '../../src/team/host.js';
import { FakeHost } from '../fakes/fake-host.js';
import { tmpDir } from '../fakes/tmp.js';
import { TMUX } from '../fakes/machine.js';

// Pass-through spies on the process calls, so a test can see (or replace) what tmux gets.
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, execFileSync: vi.fn(actual.execFileSync), spawnSync: vi.fn(actual.spawnSync) };
});

const { execFileSync, spawn: spawnProcess, spawnSync } = await import('node:child_process');
const { FolderError, UsageError } = await import('../../src/args.js');
const { hostFor } = await import('../../src/team/host.js');
const { existsError } = await import('../../src/team/plan.js');
const { TmuxHost } = await import('../../src/team/tmux-host.js');
const { hasTmux, keeperCommand, sessionPanes, SESSION_PANES_FORMAT } = await import('../../src/team/tmux.js');
const { reinStateDir } = await import('../../src/locations.js');
const { enterMemberFolder } = await import('../../src/team/launch.js');
const { memberCommand } = await import('../../src/team/session-args.js');
const { isLeadSession, leadPlace, leadSessionId, leadView } = await import('../../src/team/lead-place.js');
const { attachSession, isOwnPane } = await import('../../src/team/tmux.js');
const { MENU_TEXTS } = await import('../../src/menu-texts.js');

const exec = vi.mocked(execFileSync);
const spawn = vi.mocked(spawnSync);
const spec = { cwd: '/repos/imgx', argv: ['claude', '--name', 'a b'], env: { REIN_RUN: 'imgx-team-01', EMPTY: '' } };

describe('TmuxHost', () => {
  /** What `spawnSync` answers while a tmux server is up. */
  const up = () => ({ status: 0 }) as ReturnType<typeof spawnSync>;
  beforeEach(() => {
    spawn.mockImplementation(up);
  });
  afterEach(() => {
    // Back to the real calls (the implementation given to vi.fn).
    exec.mockReset();
    spawn.mockReset();
  });

  it('sessionPanes reads a list-panes format with no control character, so it parses without a UTF-8 locale', () => {
    // A tab in the format would be printed as `_` to a client whose locale is not UTF-8, losing the divider;
    // the test mocks tmux and cannot see that rendering, so it checks the format carries no control byte.
    let format: string | undefined;
    exec.mockImplementation(((_file: string, args: readonly string[]) => {
      const at = args.indexOf('-F');
      if (args.includes('list-panes') && at >= 0) format = args[at + 1];
      return '$0 /usr/bin/node /opt/rein/cli.js team member run-x mem\n';
    }) as never);
    const panes = sessionPanes('rein-run-x-mem');
    expect(format).toBe(SESSION_PANES_FORMAT);
    expect(SESSION_PANES_FORMAT).not.toMatch(/[\u0000-\u001f]/);
    // The divider is the first space; the command keeps its own spaces.
    expect(panes).toEqual([{ session: '$0', command: '/usr/bin/node /opt/rein/cli.js team member run-x mem' }]);
  });

  it('stopMine leaves a session as other, not absent, when the pane read fails with no exit status', () => {
    // list-panes threw without a numeric exit status (tmux was there but the read did not complete): the session
    // may still be there, so a failed read must not look like a gone one, or a caller would act as if nothing needed
    // stopping. sessionPanes answers 'unreadable' and stopMine returns 'other' without even asking probe.
    exec.mockImplementation((() => {
      throw new Error('tmux read failed');
    }) as never);
    expect(new TmuxHost().stopMine('rein-run-x-mem', () => true)).toBe('other');
  });

  it('stopMine leaves a session as other when tmux itself cannot start, not absent', () => {
    // The likeliest failed read: on a loaded machine tmux cannot be forked. list-panes throws with no exit status
    // (status null), and has-session cannot start either — so probe alone would wrongly say absent. A read that
    // could not run must not report a session gone.
    exec.mockImplementation((() => {
      throw Object.assign(new Error('fork failed'), { status: null, code: 'EAGAIN' });
    }) as never);
    spawn.mockImplementation(() => ({ status: null, error: new Error('fork failed') }) as ReturnType<typeof spawnSync>);
    expect(new TmuxHost().stopMine('rein-run-x-mem', () => true)).toBe('other');
  });

  it('stopMine reports a gone session as absent: list-panes exited with a code, and has-session agrees', () => {
    // A gone session makes list-panes exit 1 (a numeric status), which says the session is not there; has-session
    // (spawnSync status 1) agrees, so stopMine answers 'absent' — a caller that stops a gone session learns there
    // is nothing to stop.
    exec.mockImplementation((() => {
      throw Object.assign(new Error('no such session'), { status: 1 });
    }) as never);
    spawn.mockImplementation(() => ({ status: 1 }) as ReturnType<typeof spawnSync>);
    expect(new TmuxHost().stopMine('rein-run-x-mem', () => true)).toBe('absent');
  });

  it('stopMine reports absent when there is no tmux at all, as before', () => {
    // No tmux: tmuxProgram throws a UsageError, which reads as "not there"; probe (has-session) also says no.
    exec.mockImplementation((() => {
      throw new UsageError('no tmux in PATH');
    }) as never);
    spawn.mockImplementation(() => ({ status: 1 }) as ReturnType<typeof spawnSync>);
    expect(new TmuxHost().stopMine('rein-run-x-mem', () => true)).toBe('absent');
  });

  it('describeStart is exactly the commands start runs', () => {
    exec.mockImplementation(() => '');
    expect(new TmuxHost().start('rein-x', spec)).toBe('started');
    // rein runs it by its full path; what it prints for a person to run has the name alone.
    const ran = exec.mock.calls.map(([file, args]) => [basename(file), ...(args as string[])]);
    const shown = new TmuxHost().describeStart('rein-x', spec);
    expect(shown.map((c) => c.cwd)).toEqual(['/repos/imgx', undefined]);
    expect(exec.mock.calls[0]![2]).toMatchObject({ cwd: '/repos/imgx', env: { PWD: '/repos/imgx' } });
    expect(ran).toEqual(shown.map((c) => c.argv));
    expect(ran).toEqual([
      ['tmux', 'new-session', '-d', '-s', 'rein-x', '-x', '200', '-y', '50',
        '-e', 'REIN_RUN=imgx-team-01', '-e', 'EMPTY=', '--', 'claude', '--name', 'a b'],
      ['tmux', 'set-option', '-t', '=rein-x:', 'remain-on-exit', 'on'],
    ]);
  });

  it('with no tmux server up, start opens one from rein\'s state folder, by a session that it ends', () => {
    exec.mockImplementation(() => '');
    spawn.mockImplementation(() => ({ status: 1 }) as never);
    expect(new TmuxHost().start('rein-x', spec)).toBe('started');
    const keeper = `rein-server-${process.pid}`;
    expect(exec.mock.calls.map(([, args, options]) => [(args as string[])[3], (options as { cwd?: string }).cwd])).toEqual([
      [keeper, reinStateDir()],
      ['rein-x', spec.cwd],
      ['remain-on-exit', undefined],
    ]);
    expect(spawn.mock.calls.map(([, args]) => args)).toEqual([['list-sessions'], ['kill-session', '-t', `=${keeper}`]]);
  });

  it('the session that opens the server runs a program the system has: node on Windows, which has no /bin/sh', () => {
    expect(keeperCommand('linux')).toEqual(['/bin/sh', '-c', 'read x']);
    expect(keeperCommand('win32')).toEqual([process.execPath, '-e', expect.stringMatching(/^setTimeout\(/)]);
  });

  it('start answers exists on a duplicate session', () => {
    exec.mockImplementationOnce(() => {
      throw Object.assign(new Error('failed'), { stderr: 'duplicate session: rein-x' });
    });
    expect(new TmuxHost().start('rein-x', spec)).toBe('exists');
  });

  it('start tries once more, and only once, when the tmux server exits under it', () => {
    const exiting = () => {
      throw Object.assign(new Error('failed'), { stderr: 'server exited unexpectedly\n' });
    };
    exec.mockImplementation(() => '').mockImplementationOnce(exiting);
    expect(new TmuxHost().start('rein-x', spec)).toBe('started');
    expect(exec.mock.calls.map(([, args]) => (args as string[])[0])).toEqual(['new-session', 'new-session', 'set-option']);
    exec.mockClear().mockImplementation(exiting);
    expect(() => new TmuxHost().start('rein-x', spec)).toThrow('failed');
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it('probe: absent, running or exited from has-session and pane_dead', () => {
    const host = new TmuxHost();
    const has = (status: number) => spawn.mockImplementationOnce(() => ({ status }) as ReturnType<typeof spawnSync>);
    has(1);
    expect(host.probe('rein-x')).toBe('absent');
    has(0);
    exec.mockImplementationOnce(() => '0\n');
    expect(host.probe('rein-x')).toBe('running');
    has(0);
    exec.mockImplementationOnce(() => '1\n');
    expect(host.probe('rein-x')).toBe('exited');
    has(0);
    exec.mockImplementationOnce(() => {
      throw new Error('gone');
    });
    expect(host.probe('rein-x')).toBe('exited');
  });

  it('gives the attach hint and is the host for tmux', () => {
    expect(new TmuxHost().attachHint('rein-x')).toBe('tmux attach -t rein-x');
    expect(hostFor('tmux')).toBeInstanceOf(TmuxHost);
    expect(() => hostFor('termix')).toThrow(UsageError);
  });

  it('stopIfExited is one tmux command: kill-session only while the pane is dead', () => {
    spawn.mockImplementation(() => ({ status: 1 }) as never);
    expect(new TmuxHost().stopIfExited('rein-x')).toBe(false);
    expect(basename(spawn.mock.calls[0]![0])).toBe('tmux');
    expect(spawn.mock.calls[0]![1]).toEqual(
      ['if-shell', '-F', '-t', '=rein-x:', '#{pane_dead}', 'kill-session -t "=rein-x"', 'has-session -t "=no.such.session:"'],
    );
  });

  it('says how to close a session that is in the way', () => {
    expect(existsError(new TmuxHost(), 'rein-x', () => 'team x was not started').message).toBe(
      'A tmux session named rein-x already exists, so team x was not started. Close it (tmux kill-session -t =rein-x) and run the command again.',
    );
  });

  /** Whether a lead's start sets rein's options, with a server that answers `#{config_files}` with `listed`. */
  const setsOptions = (listed: string): boolean => {
    exec.mockImplementation((_, args) => ((args as string[]).includes('display-message') ? `${listed}\n` : ''));
    const view = leadView(MENU_TEXTS.en);
    new TmuxHost().start('rein-x-lead-01', { ...spec, cwd: tmpDir('rein-conf-'), view });
    const started = exec.mock.calls.map(([, args]) => args as string[]).find((args) => args[0] === 'new-session')!;
    exec.mockClear();
    return started.includes('history-limit');
  };

  // In tmux 3.4 `#{config_files}` names what was loaded; in 3.6 (Ubuntu 26.04), every file it looks for.
  it('sets its options where no file the server names is there', () => {
    const folder = tmpDir('rein-conf-');
    expect(setsOptions('')).toBe(true);
    expect(setsOptions(`${join(folder, 'tmux.conf')},${join(folder, '.tmux.conf')}`)).toBe(true);
  });

  it('sets none where one of them is there', () => {
    const folder = tmpDir('rein-conf-');
    const file = join(folder, 'mine, too', '.tmux.conf');
    mkdirSync(join(folder, 'mine, too'));
    writeFileSync(file, '');
    writeFileSync(join(folder, '.tmux.conf'), '');
    expect(setsOptions(`${join(folder, 'tmux.conf')},${join(folder, '.tmux.conf')}`)).toBe(false);
    expect(setsOptions(join(folder, '.tmux.conf'))).toBe(false);
    // What the server names with `-f /dev/null`. Windows has no such file, and no lead in tmux.
    if (existsSync('/dev/null')) expect(setsOptions('/dev/null')).toBe(false);
    // A comma in a path cannot be told from the one between two: rein then leaves the settings alone.
    expect(setsOptions(file)).toBe(false);
  });
});

/**
 * Stands in for a tmux server on its way out: it drops the first connection on tmux's socket, as a
 * server that exits before accepting it does. A process of its own, since tmux runs synchronously here.
 */
const EXITING_SERVER = `const s = require('node:net').createServer((c) => { s.close(); c.destroy(); });
s.listen(process.argv[1], () => console.log('ready'));`;

describe('TmuxHost with a real tmux server that is exiting', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it.skipIf(!TMUX || !hasTmux())('start gets past it', async () => {
    const dir = tmpDir('rein-tmux-');
    const socket = join(dir, `tmux-${process.getuid!()}`, 'default');
    mkdirSync(join(socket, '..'), { mode: 0o700 });
    // A socket of its own, also when the tests run inside tmux.
    process.env.TMUX_TMPDIR = dir;
    delete process.env.TMUX;
    const exiting = spawnProcess(process.execPath, ['-e', EXITING_SERVER, socket], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await once(exiting.stdout!, 'data');
      const host = new TmuxHost();
      expect(host.start('rein-x', { cwd: tmpdir(), argv: ['sleep', '30'], env: {} })).toBe('started');
      expect(host.probe('rein-x')).toBe('running');
    } finally {
      // By socket path: never the server the tests run in.
      spawnSync('tmux', ['-S', socket, 'kill-server']);
      exiting.kill();
    }
  });
});

/** Waits (up to 5 s) until the session's command has ended. */
function waitExited(host: SessionHost, id: string): void {
  const until = Date.now() + 5000;
  while (host.probe(id) !== 'exited' && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
}

/**
 * The contract every SessionHost keeps (ADR 0002): one session per id; and `stopIfExited` ends only
 * a session whose command has exited, never one running under the same id. `end` makes a started
 * session's command end: tmux runs a short one, the fake is told.
 */
function hostContract(name: string, make: () => SessionHost, skip = false, end?: (host: SessionHost, id: string) => void) {
  it.skipIf(skip)(`${name}: stopIfExited ends an exited session only, never a running one of the same id`, () => {
    const host = make();
    // A quote and a space: the id reaches the command tmux parses itself. (tmux mangles '$' in names.)
    const id = `rein-test "a b-${process.pid}-${Date.now()}`;
    try {
      expect(host.stopIfExited!(id)).toBe(false);
      host.start(id, { cwd: tmpdir(), argv: ['sleep', '30'], env: {} });
      expect(host.stopIfExited!(id)).toBe(false);
      expect(host.probe(id)).toBe('running');
      host.stop(id);
      host.start(id, { cwd: tmpdir(), argv: end ? ['sleep', '30'] : ['sleep', '0.3'], env: {} });
      end?.(host, id);
      waitExited(host, id);
      expect(host.probe(id)).toBe('exited');
      expect(host.stopIfExited!(id)).toBe(true);
      expect(host.probe(id)).toBe('absent');
    } finally {
      host.stop(id);
    }
  });

  it.skipIf(skip)(`${name}: a second start of the same id answers exists`, () => {
    const host = make();
    const id = `rein-test-${process.pid}-${Date.now()}`;
    const run = { cwd: tmpdir(), argv: ['sleep', '30'], env: {} };
    try {
      expect(host.probe(id)).toBe('absent');
      expect(host.start(id, run)).toBe('started');
      expect(host.start(id, run)).toBe('exists');
      expect(host.probe(id)).toBe('running');
      expect(host.stop(id)).toBe(true);
      expect(host.probe(id)).toBe('absent');
    } finally {
      host.stop(id);
    }
  });
}

describe('SessionHost contract', () => {
  hostContract('FakeHost', () => new FakeHost(), false, (host, id) => (host as FakeHost).exit(id));
  hostContract('TmuxHost', () => new TmuxHost(), !TMUX || !hasTmux());

  it('FakeHost: an ended command is exited until stopped', () => {
    const host = new FakeHost();
    host.start('a', spec);
    host.exit('a');
    expect(host.probe('a')).toBe('exited');
    expect(host.start('a', spec)).toBe('exists');
    expect(host.stop('a')).toBe(true);
    expect(host.stop('a')).toBe(false);
  });

  it('FakeHost: records starts, fails on demand and checks on demand', () => {
    const host = new FakeHost();
    host.failNextStart(new Error('boom'));
    expect(() => host.start('a', spec)).toThrow('boom');
    expect(host.probe('a')).toBe('absent');
    expect(host.start('a', spec)).toBe('started');
    expect(host.starts).toEqual([{ id: 'a', spec }, { id: 'a', spec }]);
    expect(() => host.check()).not.toThrow();
    host.checkError = new UsageError('no host');
    expect(() => host.check()).toThrow(UsageError);
  });
});

/**
 * tmux reads `#(…)` as a shell command in the values it expands as formats, and `;` at the end of an argument as
 * the end of a command. A folder's name comes from outside rein: a real tmux must take it as a folder's name.
 */
describe.skipIf(!TMUX || !hasTmux())('TmuxHost with a real tmux server: names stay names', () => {
  const saved = { ...process.env };
  let base: string;
  let socket: string;
  /** What a command that tmux ran would create. */
  let marker: string;

  beforeEach(() => {
    base = realpathSync(tmpDir('rein-tmux-'));
    socket = join(base, `tmux-${process.getuid!()}`, 'default');
    marker = join(base, 'RAN');
    // A socket of its own, also when the tests run inside tmux.
    process.env.TMUX_TMPDIR = base;
    delete process.env.TMUX;
    delete process.env.TMUX_PANE;
    process.env.REIN_TEST_MARKER = marker;
  });

  afterEach(() => {
    // By socket path: never the server the tests run in.
    spawnSync('tmux', ['-S', socket, 'kill-server']);
    process.env = { ...saved };
  });

  const folder = (name: string): string => {
    const path = join(base, 'folders', name);
    mkdirSync(path, { recursive: true });
    return path;
  };

  /** What the session's command wrote to `file`, once it has. */
  const written = (file: string): string => {
    const until = Date.now() + 5000;
    while (!(existsSync(file) && readFileSync(file, 'utf8').endsWith('\n')) && Date.now() < until) sleep(20);
    return readFileSync(file, 'utf8').slice(0, -1);
  };
  const sleep = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

  /** Starts a session in `cwd` and returns the folder its command found itself in. */
  const startIn = (id: string, cwd: string): string => {
    const out = join(base, `${id}.pwd`);
    expect(new TmuxHost().start(id, { cwd, argv: ['sh', '-c', 'pwd -P > "$0"; sleep 30', out], env: {} })).toBe('started');
    return written(out);
  };

  const NAMES = ['#(touch $REIN_TEST_MARKER)', '#{session_name}', '#[x]', 'a##b', '#,x', '100%H', 'with space', `q'uo"te`, 'ends;', 'back\\slash'];

  it('starts in the folder itself and runs nothing, with a new server and with one already up', () => {
    NAMES.forEach((name, i) => expect(startIn(`rein-new-${i}`, folder(name)), name).toBe(folder(name)));
    NAMES.forEach((name, i) => expect(startIn(`rein-again-${i}`, folder(name)), name).toBe(folder(name)));
    sleep(300); // A `#(…)` job runs apart from the command that asked for it.
    expect(existsSync(marker)).toBe(false);
  });

  it('does the same when asked from inside tmux, and through a PWD that is a link', () => {
    expect(startIn('rein-first', folder('first'))).toBe(folder('first'));
    process.env.TMUX = `${socket},1,0`;
    process.env.TMUX_PANE = '%0';
    const target = folder(NAMES[0]!);
    symlinkSync(target, join(base, 'link'));
    process.env.PWD = join(base, 'link');
    expect(startIn('rein-inside', target)).toBe(target);
    sleep(300);
    expect(existsSync(marker)).toBe(false);
  });

  it('gives the program its arguments and variables as they are, semicolons included', () => {
    const out = join(base, 'argv');
    const argv = ['sh', '-c', 'printf "%s|" "$V" "$@" > "$0"; echo >> "$0"; sleep 30', out, 'a;', 'set-buffer', 'INJECTED', 'b\\;', ';'];
    expect(new TmuxHost().start('rein-x', { cwd: folder('x'), argv, env: { V: 'one;' } })).toBe('started');
    expect(written(out)).toBe('one;|a;|set-buffer|INJECTED|b\\;|;|');
    expect(spawnSync('tmux', ['-S', socket, 'show-buffer'], { stdio: 'ignore' }).status).not.toBe(0);
  });

  it('refuses a session name that tmux would read as more than a name, also for --print-cmd', () => {
    for (const id of ['rein-#(touch $REIN_TEST_MARKER)', 'rein-x;']) {
      const spec = { cwd: folder('x'), argv: ['sleep', '30'], env: {} };
      expect(() => new TmuxHost().start(id, spec)).toThrow(UsageError);
      expect(() => new TmuxHost().describeStart(id, spec)).toThrow(UsageError);
    }
    sleep(300);
    expect(existsSync(marker)).toBe(false);
  });

  it('says which folder cannot be opened, not that tmux is missing', () => {
    const gone = join(base, 'gone');
    expect(() => new TmuxHost().start('rein-x', { cwd: gone, argv: ['sleep', '30'], env: {} })).toThrow(`the folder ${gone} cannot be opened (ENOENT)`);
    expect(() => new TmuxHost().requireFolder(gone)).toThrow(FolderError);
  });

  it('prints no control character a name or a folder from the record holds', () => {
    const spec = { cwd: join(base, 'gone\u001b[2J'), argv: ['sleep', '30'], env: {} };
    for (const id of ['rein-x', 'rein-\u001b[31m#']) {
      expect(() => new TmuxHost().start(id, spec)).toThrow(expect.objectContaining({ message: expect.not.stringContaining('\u001b') }));
    }
  });

  it('does not run a tmux that the folder holds when PATH has a relative entry', () => {
    const cwd = folder('planted');
    writeFileSync(join(cwd, 'tmux'), '#!/bin/sh\ntouch "$REIN_TEST_MARKER"\n', { mode: 0o755 });
    process.env.PATH = `.::${process.env.PATH}`;
    expect(startIn('rein-x', cwd)).toBe(cwd);
    expect(existsSync(marker)).toBe(false);
  });

  it('asks about and ends sessions with that same tmux, not one that the folder rein runs in holds', () => {
    const planted = folder('planted');
    writeFileSync(join(planted, 'tmux'), '#!/bin/sh\ntouch "$REIN_TEST_MARKER"\n', { mode: 0o755 });
    process.env.PATH = `${relative(process.cwd(), planted)}:${process.env.PATH}`;
    const host = new TmuxHost();
    host.check();
    startIn('rein-x', folder('x'));
    expect(host.probe('rein-x')).toBe('running');
    expect(host.stopIfExited('rein-x')).toBe(false);
    expect(host.stop('rein-x')).toBe(true);
    expect(existsSync(marker)).toBe(false);
  });

  it('passes over a folder named tmux in PATH', () => {
    const bin = folder('bin');
    mkdirSync(join(bin, 'tmux'));
    process.env.PATH = `.:${bin}:${process.env.PATH}`;
    expect(startIn('rein-x', folder('x'))).toBe(folder('x'));
  });

  it('keeps one socket folder when TMUX_TMPDIR is relative', () => {
    process.env.TMUX_TMPDIR = relative(process.cwd(), base);
    startIn('rein-x', folder('x'));
    expect(new TmuxHost().probe('rein-x')).toBe('running');
  });

  it.skipIf(!existsSync('/proc/self/cwd'))('keeps no session folder busy: the server it starts stays in the state folder', () => {
    process.env.XDG_STATE_HOME = join(base, 'state');
    startIn('rein-x', folder('x'));
    const server = spawnSync('tmux', ['-S', socket, 'display-message', '-p', '#{pid}'], { encoding: 'utf8' }).stdout.trim();
    expect(realpathSync(`/proc/${server}/cwd`)).toBe(join(base, 'state', 'rein'));
    expect(spawnSync('tmux', ['-S', socket, 'list-sessions', '-F', '#{session_name}'], { encoding: 'utf8' }).stdout).toBe('rein-x\n');
  });

  it('leaves a folder that held a session free to be removed, and the server working', () => {
    const first = folder('first');
    startIn('rein-first', first); // This call opens the server, in that folder.
    new TmuxHost().stop('rein-first');
    startIn('rein-keep', folder('keep'));
    rmSync(first, { recursive: true });
    expect(startIn('rein-next', folder('next'))).toBe(folder('next'));
  });
});

const view = leadView(MENU_TEXTS.en);
const nap = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Waits (up to 5 s) until `check` holds. */
function until(check: () => boolean): void {
  const end = Date.now() + 5000;
  while (!check() && Date.now() < end) nap(20);
  expect(check()).toBe(true);
}

describe.skipIf(!TMUX || !hasTmux())('TmuxHost for the lead of a team, on its own socket', () => {
  const saved = { ...process.env };
  const id = leadSessionId('imgx-team-01');
  let base: string;
  let socket: string;
  /** A second server, whose panes are the terminals that attach to the first. */
  let terminals: string;

  beforeEach(() => {
    base = realpathSync(tmpDir('rein-lead-'));
    socket = join(base, `tmux-${process.getuid!()}`, 'default');
    terminals = join(base, `tmux-${process.getuid!()}`, 'terminals');
    // A socket of its own, also when the tests run inside tmux; and a home with no configuration of tmux.
    process.env.TMUX_TMPDIR = base;
    process.env.HOME = join(base, 'home');
    process.env.XDG_CONFIG_HOME = join(base, 'home', '.config');
    process.env.XDG_STATE_HOME = join(base, 'state');
    delete process.env.TMUX;
    delete process.env.TMUX_PANE;
    mkdirSync(join(base, 'home'));
  });

  afterEach(() => {
    // By socket path: never the server the tests run in.
    for (const path of [terminals, socket]) spawnSync('tmux', ['-S', path, 'kill-server']);
    process.env = { ...saved };
  });

  const tmux = (...args: string[]): string => spawnSync('tmux', ['-S', socket, ...args], { encoding: 'utf8' }).stdout.trimEnd();
  const show = (format: string): string => tmux('display-message', '-p', '-t', `=${id}:`, format);
  const options = () => [tmux('show-options', '-t', `=${id}:`), tmux('show-options', '-w', '-t', `=${id}:`), tmux('show-options', '-sv', 'extended-keys')];
  const sleeps = (argv: string[] = ['sleep', '30']) => ({ cwd: base, argv, env: { REIN_TEAM_RUN: 'imgx-team-01' }, view });
  /** A terminal of its own that runs `command`, on the second server. */
  const terminal = (name: string, command: string): void => {
    const made = spawnSync('tmux', ['-S', terminals, '-f', '/dev/null', 'new-session', '-d', '-s', name, '-x', '150', '-y', '40', '--', '/bin/sh', '-c', `${command}; echo rc=$?; sleep 30`]);
    expect(made.status).toBe(0);
  };
  const screenOf = (name: string): string => spawnSync('tmux', ['-S', terminals, 'capture-pane', '-p', '-t', `=${name}:`], { encoding: 'utf8' }).stdout;
  const clientsOf = (session: string): string[] => tmux('list-clients', '-t', `=${session}`, '-F', '#{client_name}').split('\n').filter(Boolean);

  // A machine with a tmux configuration of its own for every user cannot show what rein sets where there is none.
  it.skipIf(existsSync('/etc/tmux.conf'))('with no configuration, sets the history, the mouse and the status line', () => {
    const host = new TmuxHost();
    expect(host.start(id, sleeps(['sh', '-c', 'echo "$REIN_TEAM_RUN"; sleep 30']))).toBe('started');
    // The window the command runs in was made after the limit, and has the variables of the session.
    expect(show('#{history_limit} #{session_windows}')).toBe('50000 1');
    until(() => host.lastLines(id).includes('imgx-team-01'));
    const [session, window, keys] = options();
    expect(session).toContain('history-limit 50000');
    expect(session).toContain('mouse on');
    expect(session).toContain(`status-left "${view.status}"`);
    expect(window).toContain('remain-on-exit on');
    expect(window).toContain('allow-passthrough on');
    expect(keys).toBe('on');
  });

  describe('with the command typed on another tmux server', () => {
    const file = () => join(reinStateDir(), 'tmux', id);
    /** This terminal is a pane of the second server. */
    const moveToOther = () => {
      // tmux makes this folder only for its default server.
      mkdirSync(dirname(terminals), { recursive: true, mode: 0o700 });
      terminal('other', 'true');
      process.env.TMUX = `${terminals},1,0`;
    };
    const has = (path: string) => spawnSync('tmux', ['-S', path, 'has-session', '-t', `=${id}`]).status === 0;

    it('finds the session where it was started, starts it again there, and ends it', () => {
      const host = new TmuxHost();
      host.start(id, sleeps());
      expect(readFileSync(file(), 'utf8')).toBe(`${socket}\n`);
      expect(statSync(file()).mode & 0o777).toBe(0o600);
      moveToOther();
      expect(host.probe(id)).toBe('running');
      expect(host.start(id, sleeps())).toBe('exists');
      expect(host.startCommands(id)?.join()).toContain('sleep');
      expect(host.attachHint(id)).toBe(`tmux -S ${socket} attach -t ${id}`);
      expect(host.stopMine(id, () => false)).toBe('other');
      expect(host.stopMine(id, () => true)).toBe('closed');
      expect([has(socket), has(terminals)]).toEqual([false, false]);
    });

    it('works the other way round: started inside a server of the person\'s, ended from outside of tmux', () => {
      moveToOther();
      const host = new TmuxHost();
      host.start(id, sleeps());
      expect([has(socket), has(terminals)]).toEqual([false, true]);
      delete process.env.TMUX;
      expect(host.probe(id)).toBe('running');
      expect(host.stopMine(id, () => true)).toBe('closed');
      expect(has(terminals)).toBe(false);
    });

    it('starts on the server of the terminal once the one it was on is gone', () => {
      const host = new TmuxHost();
      host.start(id, sleeps());
      moveToOther();
      tmux('kill-server');
      rmSync(socket, { force: true });
      expect(host.probe(id)).toBe('absent');
      expect(host.start(id, sleeps())).toBe('started');
      expect(has(terminals)).toBe(true);
      expect(readFileSync(file(), 'utf8')).toBe(`${terminals}\n`);
    });

    it('asks no server that a changed file names, unless it is a socket and no link', () => {
      const host = new TmuxHost();
      host.start(id, sleeps());
      moveToOther();
      const link = join(base, 'link');
      symlinkSync(socket, link);
      writeFileSync(join(base, 'plain'), '');
      for (const path of [link, join(base, 'plain'), join(base, 'gone'), 'relative', `${socket}\n${terminals}`, '']) {
        writeFileSync(file(), path);
        expect(host.probe(id), path).toBe('absent');
        expect(host.attachHint(id)).toBe(`tmux attach -t ${id}`);
      }
      expect(has(socket)).toBe(true);
    });

    it('does not know the server of a session that an earlier rein started', () => {
      const host = new TmuxHost();
      host.start(id, sleeps());
      host.forget(id);
      moveToOther();
      expect(host.probe(id)).toBe('absent');
      expect(has(socket)).toBe(true);
    });
  });

  it('stopIfExited on a lead that runs leaves its pane as it is', () => {
    const host = new TmuxHost();
    host.start(id, sleeps());
    expect(host.stopIfExited(id)).toBe(false);
    // In view mode the pane would take what is typed, and `claude` would get none of it.
    expect(show('#{pane_mode}|#{pane_dead}')).toBe('|0');
  });

  it('with a configuration file, changes nothing but remain-on-exit', () => {
    writeFileSync(join(base, 'home', '.tmux.conf'), 'set -g prefix C-a\n');
    expect(new TmuxHost().start(id, sleeps())).toBe('started');
    expect(show('#{history_limit} #{session_windows}')).toBe('2000 1');
    const [session, window, keys] = options();
    expect(session).not.toMatch(/history-limit|mouse|status/);
    expect(window).toBe('remain-on-exit on');
    expect(keys).toBe('off');
  });

  it('keeps the settings of a configuration in a folder with non-ASCII letters, in a terminal without UTF-8', () => {
    process.env.HOME = join(base, 'joão');
    delete process.env.XDG_CONFIG_HOME;
    mkdirSync(process.env.HOME);
    writeFileSync(join(process.env.HOME, '.tmux.conf'), 'set -g history-limit 1234\n');
    process.env.LC_ALL = 'C';
    expect(new TmuxHost().start(id, sleeps())).toBe('started');
    expect(show('#{history_limit}')).toBe('1234');
  });

  it('never replaces the command of a session that is there', () => {
    const host = new TmuxHost();
    host.start(id, sleeps());
    const pane = show('#{pane_pid}');
    expect(host.start(id, sleeps(['sleep', '60']))).toBe('exists');
    expect(show('#{pane_pid} #{pane_dead}')).toBe(`${pane} 0`);
  });

  it('leaves no session behind when one of the commands fails', () => {
    const host = new TmuxHost();
    expect(() => host.start(id, { ...sleeps(), view: { ...view, history: -1 } })).toThrow();
    expect(host.probe(id)).toBe('absent');
  });

  it('ends no session of its name that it did not make, when a start fails', () => {
    const host = new TmuxHost();
    host.start(id, sleeps());
    const pane = show('#{pane_pid}');
    // tmux refuses a command this long before it runs any of it.
    expect(() => host.start(id, { ...sleeps(), env: { LONG: 'x'.repeat(20_000) } })).toThrow();
    expect(show('#{pane_pid} #{pane_dead}')).toBe(`${pane} 0`);
  });

  it('describeStart is the one command start runs, apart from the mark of the start', () => {
    const host = new TmuxHost();
    const [shown, ...more] = host.describeStart(id, sleeps());
    expect(more).toEqual([]);
    exec.mockClear();
    host.start(id, sleeps());
    const unmarked = (args: string[]): string[] => {
      const at = args.findIndex((arg) => arg.startsWith('REIN_SESSION_START='));
      return at < 0 ? args : [...args.slice(0, at - 1), ...args.slice(at + 1)];
    };
    expect(exec.mock.calls.map(([, args]) => ['tmux', ...unmarked(args as string[])])).toContainEqual(shown!.argv);
  });

  it('release detaches a client that attached and sends back one that switched', () => {
    const host = new TmuxHost();
    host.start(id, sleeps());
    host.start('rein-home', { cwd: base, argv: ['sleep', '30'], env: {} });
    terminal('direct', `TERM=xterm-256color tmux -S '${socket}' attach-session -t =${id}`);
    until(() => clientsOf(id).length === 1);
    terminal('switched', `TERM=xterm-256color tmux -S '${socket}' attach-session -t =rein-home`);
    until(() => clientsOf('rein-home').length === 1);
    const other = clientsOf('rein-home')[0]!;
    tmux('switch-client', '-c', other, '-t', `=${id}`);
    until(() => clientsOf(id).length === 2);

    host.release(id);

    until(() => clientsOf(id).length === 0);
    expect(clientsOf('rein-home')).toEqual([other]);
    until(() => screenOf('direct').includes('rc=0'));
    expect(screenOf('switched')).not.toContain('rc=');
  });

  it('knows that a session opened again under its name is not the one a pane was of', () => {
    const host = new TmuxHost();
    /** What tmux tells the process in the session's pane. */
    const inPane = (): NodeJS.ProcessEnv => {
      const [server, pane] = show('#{pid} #{pane_id}').split(' ');
      return { TMUX: `${socket},${server},0`, TMUX_PANE: pane };
    };
    host.start(id, sleeps());
    const first = inPane();
    expect(host.isReplaced(id, first)).toBe(false);
    // Nothing of the name: there is no other lead, and how this one ended is still to be told.
    host.stop(id);
    expect(host.isReplaced(id, first)).toBe(false);
    // Also where the server went with the session, and the new one gives the same pane ids again.
    host.start(id, sleeps());
    expect(host.isReplaced(id, first)).toBe(true);
    expect(host.isReplaced(id, inPane())).toBe(false);
    expect(host.isReplaced(id, {})).toBe(false);
  });

  it('lastLines gives the screen of a command that ended, with no control characters', () => {
    const host = new TmuxHost();
    expect(host.lastLines(id)).toEqual([]);
    host.start(id, sleeps(['sh', '-c', "printf 'one\\n\\ntwo \\033[31mred\\033[0m\\n'; exit 3"]));
    waitExited(host, id);
    expect(host.lastLines(id)).toEqual(['one', 'two red']);
  });

  it('knows its own panes, which TMUX alone does not tell', () => {
    const host = new TmuxHost();
    host.start(id, sleeps());
    const env = { ...process.env, TMUX: `${socket},1,0`, TMUX_PANE: show('#{pane_id}') };
    const own = statSync(show('#{pane_tty}')).rdev;
    expect(host.isThisPane(env, own)).toBe(true);
    // An editor opened from that pane: the variables, and a terminal of its own.
    expect(host.isThisPane(env, own + 1)).toBe(false);
    expect(host.isThisPane({ ...env, TMUX_PANE: undefined }, own)).toBe(false);
    expect(host.isThisPane({ ...env, TMUX: `${join(base, 'gone')},1,0` }, own)).toBe(false);

    const asked = { env, platform: 'linux' as const, interactive: true, source: 'claude.ai' as const };
    const seenBy = (device: number) => ({ check: () => host.check(), isThisPane: (from: NodeJS.ProcessEnv) => host.isThisPane(from, device) }) as unknown as SessionHost;
    expect(leadPlace({ ...asked, host: seenBy(own) })).toEqual({ place: 'terminal' });
    expect(leadPlace({ ...asked, host: seenBy(own + 1) })).toEqual({ place: 'tmux' });
  });

  it('tells the lead of a run from another session of its name', () => {
    const host = new TmuxHost();
    const cli = join(base, 'dist', 'cli.js');
    mkdirSync(join(cli, '..'));
    writeFileSync(cli, 'setTimeout(() => {}, 30000);\n');
    host.start(id, sleeps([process.execPath, cli, 'team', 'lead-session', 'imgx-team-01', '--files', base, 'a b']));
    expect(isLeadSession('imgx-team-01', host.startCommands(id) ?? [])).toBe(true);
    expect(isLeadSession('imgx-team-0', host.startCommands(id) ?? [])).toBe(false);
    host.stop(id);
    for (const argv of [['sleep', '30'], ['sh', '-c', 'sleep 30 # team lead-session imgx-team-01']]) {
      host.start(id, sleeps(argv));
      expect(isLeadSession('imgx-team-01', host.startCommands(id) ?? []), argv.join(' ')).toBe(false);
      host.stop(id);
    }
    // The session is gone now: the read fails, which is undefined (not an answer of no command).
    expect(host.startCommands(id)).toBeUndefined();
  });
});

describe('where the lead runs (ADR 0027, section 1)', () => {
  it('takes $TMUX_PANE at its word on native Windows, which has no terminal device to compare', () => {
    const env = { TMUX: '/tmp/msys/default,1,0', TMUX_PANE: '%3' };
    expect(isOwnPane(env, undefined, 'win32')).toBe(true);
    expect(isOwnPane({ ...env, TERM_PROGRAM: 'tmux' }, undefined, 'win32')).toBe(true);
    // An editor's terminal, opened from a pane: it inherits the variables and names itself.
    expect(isOwnPane({ ...env, TERM_PROGRAM: 'vscode' }, undefined, 'win32')).toBe(false);
    expect(isOwnPane({ ...env, TMUX_PANE: undefined }, undefined, 'win32')).toBe(false);
    expect(isOwnPane({ ...env, TMUX: undefined }, undefined, 'win32')).toBe(false);
    expect(isOwnPane(env, undefined, 'linux')).toBe(false);
  });

  const host = new FakeHost();
  host.inThisPane = false;
  const asked = { env: {}, platform: 'linux' as const, interactive: true, source: 'claude.ai' as const, host };

  it('goes to tmux from a terminal outside it', () => {
    expect(leadPlace(asked)).toEqual({ place: 'tmux' });
    expect(leadSessionId('imgx-team-01')).toBe('rein-imgx-team-01-lead-01');
  });

  it('stays in the terminal where tmux is not for it', () => {
    const here = { place: 'terminal' };
    expect(leadPlace({ ...asked, env: { REIN_LEAD_TMUX: 'off' } })).toEqual(here);
    expect(leadPlace({ ...asked, platform: 'win32' })).toEqual(here);
    expect(leadPlace({ ...asked, interactive: false })).toEqual(here);
    const inPane = new FakeHost();
    inPane.inThisPane = true;
    expect(leadPlace({ ...asked, host: inPane })).toEqual(here);
    const none = new FakeHost();
    none.inThisPane = false;
    none.checkError = new UsageError('no tmux');
    expect(leadPlace({ ...asked, host: none, source: 'provider' })).toEqual(here);
  });

  it('keeps the lead of a cloud provider\'s account in the terminal, and says why', () => {
    expect(leadPlace({ ...asked, source: 'provider' })).toEqual({ place: 'terminal', why: 'provider' });
  });

  it('puts no text of a record in the status line: fixed text, and formats tmux fills in', () => {
    for (const texts of Object.values(MENU_TEXTS)) {
      expect(leadView(texts).status.match(/#[({\[]?[a-z_]*/g)).toEqual(['#{session_name', '#{prefix']);
    }
  });
});

describe('attaching', () => {
  const run = (status: number, stderr = '') => ({ status, stderr }) as unknown as ReturnType<typeof spawnSync>;
  const calls = () => spawn.mock.calls.map(([, args, options]) => [(args as string[]).join(' '), (options as { env: NodeJS.ProcessEnv }).env.TERM]);
  const env = { PATH: process.env.PATH, TERM: 'xterm-new' };
  const refused = 'missing or unsuitable terminal: xterm-new\n';
  afterEach(() => {
    spawn.mockReset();
    vi.restoreAllMocks();
  });

  it.skipIf(!TMUX || !hasTmux())('keeps 24-bit colours, and tries xterm-256color when tmux cannot use TERM', () => {
    spawn.mockReturnValueOnce(run(1, refused)).mockReturnValueOnce(run(0));
    expect(attachSession('rein-x', { ...env, COLORTERM: 'truecolor' }, undefined)).toBe(0);
    expect(calls()).toEqual([['-T RGB attach-session -t =rein-x', 'xterm-new'], ['-T RGB attach-session -t =rein-x', 'xterm-256color']]);
  });

  it.skipIf(!TMUX || !hasTmux())('gives up after the second try, and says what tmux said', () => {
    const written = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    spawn.mockReturnValue(run(1, refused));
    expect(attachSession('rein-x', env, undefined)).toBe(1);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(written).toHaveBeenCalledWith(refused);
  });

  it.skipIf(!TMUX || !hasTmux())('leaves the colours out for a tmux that has no -T', () => {
    spawn.mockReturnValueOnce(run(1, 'tmux: unknown option -- T\nusage: tmux\n')).mockReturnValueOnce(run(0));
    expect(attachSession('rein-x', { ...env, COLORTERM: '24bit' }, undefined)).toBe(0);
    expect(calls().map(([args]) => args)).toEqual(['-T RGB attach-session -t =rein-x', 'attach-session -t =rein-x']);
  });

  it.skipIf(!TMUX || !hasTmux())('switches inside tmux, and attaches to the same server from a terminal that only inherited TMUX', () => {
    spawn.mockReturnValue(run(0));
    attachSession('rein-x', { ...env, TMUX: '/tmp/a,b/work,12,0' }, undefined);
    expect(calls()).toEqual([['switch-client -t =rein-x', 'xterm-new']]);
    spawn.mockClear();
    // A terminal that is not the pane TMUX_PANE names.
    exec.mockImplementationOnce(() => '/dev/null\n');
    attachSession('rein-x', { ...env, TMUX: '/tmp/a,b/work,12,0', TMUX_PANE: '%3' }, -1);
    expect(calls()).toEqual([['-S /tmp/a,b/work attach-session -t =rein-x', 'xterm-new']]);
    expect((spawn.mock.calls[0]![2] as { env: NodeJS.ProcessEnv }).env.TMUX).toBeUndefined();
  });
});

describe('on Windows, what tmux would garble (accented and other non-ASCII letters)', () => {
  const real = process.platform;
  const onPlatform = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  let folder: string;
  beforeEach(() => {
    folder = join(tmpDir('rein-garbled-'), 'meu jogo a\u00e7\u00e3o');
    mkdirSync(folder);
    onPlatform('win32');
    exec.mockImplementation(() => '');
    spawn.mockImplementation(() => ({ status: 0 }) as ReturnType<typeof spawnSync>);
  });
  afterEach(() => {
    onPlatform(real);
    vi.unstubAllEnvs();
    exec.mockReset();
    spawn.mockReset();
  });
  const opened = () => (exec.mock.calls[0]![2] as { cwd: string }).cwd;

  it('a session for such a folder opens in rein\'s state folder, and print-cmd says so', () => {
    expect(new TmuxHost().start('rein-x', { ...spec, cwd: folder })).toBe('started');
    expect(opened()).toBe(reinStateDir());
    expect(new TmuxHost().describeStart('rein-x', { ...spec, cwd: folder })[0]!.cwd).toBe(reinStateDir());
    // Elsewhere the session opens in its own folder, as before.
    onPlatform('linux');
    expect(new TmuxHost().describeStart('rein-x', { ...spec, cwd: folder })[0]!.cwd).toBe(folder);
  });

  it('a folder that is not there is still said as that', () => {
    expect(() => new TmuxHost().start('rein-x', { ...spec, cwd: join(folder, 'gone') })).toThrow(FolderError);
    expect(exec).not.toHaveBeenCalled();
  });

  it('refuses a command or a variable that would arrive changed, but not a folder of PATH', () => {
    const start = (argv: string[], env: Record<string, string>) => new TmuxHost().start('rein-x', { ...spec, argv, env });
    expect(() => start(['node', join(folder, 'profile')], {})).toThrow(/garbles/);
    expect(() => start(['node'], { XDG_STATE_HOME: folder })).toThrow(/garbles/);
    expect(exec).not.toHaveBeenCalled();
    expect(start(['node'], { PATH: folder })).toBe('started');
  });

  it('check refuses before anything is created when what every member needs has such a letter', () => {
    // A folder named in full, so that rein starts `tmux` by name, which is stood in: this machine need not have one.
    vi.stubEnv('PATH', folder);
    expect(() => new TmuxHost().check()).not.toThrow();
    vi.stubEnv('XDG_STATE_HOME', folder);
    expect(() => new TmuxHost().check()).toThrow(/garbles/);
  });

  it('a member whose profile files would arrive changed is refused while its command is built, before anything is made', () => {
    const command = (gateway?: string) => memberCommand({ run: 'run-01', cwd: folder } as never, { name: 'tester-01', gateway } as never, {});
    expect(() => command('mine')).toThrow(/garbles/);
    expect(command().at(-1)).toBe('tester-01');
  });

  it('the member process enters the folder its session could not open in', () => {
    const entered = (cwd: string, argv = ['team', 'member', 'run-01', 'tester-01']) => {
      const went: string[] = [];
      const run = { cwd, members: [{ name: 'tester-01' }] };
      enterMemberFolder(argv, { runs: { read: () => run } as never, chdir: (to) => went.push(to) });
      return went;
    };
    expect(entered(folder)).toEqual([folder]);
    expect(entered(spec.cwd)).toEqual([]);
    expect(entered(folder, ['team', 'status'])).toEqual([]);
    onPlatform('linux');
    expect(entered(folder)).toEqual([]);
  });
});
