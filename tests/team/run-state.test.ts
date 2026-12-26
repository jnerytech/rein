import { existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeMember, stopRun } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, startTeam } from '../../src/team/launch.js';
import { runDir, RunBusyError, takeLock, updateRun, withRunLock, writeRun, type TeamRun, readRun } from '../../src/team/registry.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// A team's record against failing commands, stops and stuck locks: fakes only, except the lock tests (a folder in tmp).
vi.mock('../../src/team/tmux.js', () => {
  const reached = () => {
    throw new Error('a scenario reached tmux');
  };
  const names = ['hasTmux', 'requireTmux', 'hasSession', 'newSessionArgs', 'remainOnExitArgs', 'newDetachedSession', 'isPaneDead', 'killSession', 'attachSession'];
  return { ...Object.fromEntries(names.map((n) => [n, reached])), attachCommand: (name: string) => `tmux attach -t ${name}` };
});
vi.mock('../../src/claude-store.js', async (original) => ({
  ...(await original<object>()),
  fsClaudeStore: () => {
    throw new Error("a scenario reached Claude Code's files");
  },
}));

const CWD = '/repos/imgx';
const NOW = new Date('2026-12-10T12:00:00Z');
const LATER = new Date('2026-12-10T13:00:00Z');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
let home = '';

beforeAll(() => {
  home = tmpDir('rein-run-state-');
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(home, 'state'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'claude'));
});
afterAll(() => vi.unstubAllEnvs());

function started(personas: string[], ports: FakePorts = fakePorts(NOW)): { ports: FakePorts; run: TeamRun } {
  startTeam(teamFromPersonas(personas), 'team', catalog, { cwd: CWD }, ports);
  return { ports, run: ports.runs.read('imgx-team-01') };
}

describe('add that fails', () => {
  it('leaves no member recorded when the host cannot start its session', () => {
    const { ports, run } = started(['tester']);
    ports.host.failNextStart(new Error('tmux: server exited unexpectedly'));
    expect(() => addMember(run, 'reviewer', {}, catalog, LATER, ports)).toThrow(/tmux/);
    expect(ports.runs.read(run.run).members.map((m) => m.name)).toEqual(['tester-01']);
  });

  it('does not use up a slot of a dynamic team', () => {
    const ports = fakePorts(NOW);
    startTeam({ ...teamFromPersonas([]), dynamic: { max: 1 } }, 'dyn', catalog, { cwd: CWD }, ports);
    const run = ports.runs.read('imgx-dyn-01');
    ports.host.failNextStart(new Error('tmux: no server'));
    expect(() => addMember(run, 'tester', {}, catalog, LATER, ports)).toThrow(/tmux/);
    expect(() => addMember(run, 'tester', {}, catalog, LATER, ports)).not.toThrow();
    expect(ports.runs.read(run.run).members.map((m) => m.name)).toEqual(['tester-01']);
  });

  it('puts a member it was bringing back among the removed again', () => {
    const { ports, run } = started(['tester']);
    removeMember(run, 'tester-01', undefined, {}, NOW, ports);
    ports.host.failNextStart(new Error('tmux: no server'));
    expect(() => addMember(run, 'tester-01', {}, catalog, LATER, ports)).toThrow(/tmux/);
    const [member] = ports.runs.read(run.run).members;
    expect(member).toMatchObject({ name: 'tester-01', removedAt: NOW.toISOString() });
    expect(member!.revivedAt).toBeUndefined();
  });
});

describe('a stopped team', () => {
  it('is refused by add, which starts no session', () => {
    const { ports, run } = started(['tester']);
    stopRun(run, ports);
    expect(() => addMember(run, 'reviewer', {}, catalog, LATER, ports)).toThrow(/Team imgx-team-01 is stopped/);
    expect(ports.runs.read(run.run).members.map((m) => m.name)).toEqual(['tester-01']);
    expect(ports.host.sessions.size).toBe(0);
  });

  it('is refused by refresh', () => {
    const { ports, run } = started(['tester']);
    stopRun(run, ports);
    expect(() => refreshMembers(run, ['tester-01'], {}, catalog, ports)).toThrow(/Team imgx-team-01 is stopped/);
    expect(ports.host.sessions.size).toBe(0);
  });

  it('is not brought up further by a resume that a stop interrupts', () => {
    const { ports, run } = started(['tester', 'reviewer']);
    stopRun(run, ports);
    const before = ports.host.starts.length;
    // The stop of another terminal comes once the first member is up.
    const start = ports.host.start.bind(ports.host);
    let interrupted = false;
    ports.host.start = (id, spec) => {
      const outcome = start(id, spec);
      if (!interrupted) {
        interrupted = true;
        stopRun(ports.runs.read(run.run), ports);
      }
      return outcome;
    };
    expect(() => resumeTeam(ports.runs.read(run.run), catalog, { now: LATER, interactive: false }, ports)).toThrow(
      /Team imgx-team-01 was stopped while it was resuming.*Started before that: tester-01/,
    );
    expect(ports.host.starts).toHaveLength(before + 1);
    expect(ports.host.sessions.size).toBe(0);
  });
});

describe('remove while add starts the member', () => {
  it('ends the session that add started, so the record and the host agree', () => {
    const { ports, run } = started(['tester']);
    removeMember(run, 'tester-01', undefined, {}, NOW, ports);
    // A remove lands after add recorded the member and before its session starts.
    const start = ports.host.start.bind(ports.host);
    ports.host.start = (id, spec) => {
      removeMember(run, 'tester-01', undefined, {}, LATER, ports);
      return start(id, spec);
    };
    expect(() => addMember(run, 'tester-01', {}, catalog, LATER, ports)).toThrow(/removed from team imgx-team-01 while it started/);
    expect(ports.runs.read(run.run).members[0]!.removedAt).toBeDefined();
    expect(ports.host.sessions.size).toBe(0);
  });
});

describe('add that brings a member back while remove is ending its session', () => {
  it('keeps the session that add started, so the record and the host agree', () => {
    const { ports, run } = started(['tester']);
    removeMember(run, 'tester-01', undefined, {}, NOW, ports);
    addMember(run, 'tester-01', {}, catalog, NOW, ports);
    // Another rein brings the member back after remove wrote its record and before it kills the session.
    const update = ports.runs.update.bind(ports.runs);
    let revived = false;
    ports.runs.update = ((id: string, change: Parameters<typeof update>[1]) => {
      const done = update(id, change);
      if (!revived) {
        revived = true;
        addMember(run, 'tester-01', {}, catalog, LATER, ports);
      }
      return done;
    }) as typeof ports.runs.update;
    removeMember(run, 'tester-01', undefined, {}, LATER, ports);
    expect(ports.runs.read(run.run).members[0]!.removedAt).toBeUndefined();
    expect(ports.host.probe('rein-imgx-team-01-tester-01')).toBe('running');
    expect(ports.warnings.join('\n')).toMatch(/tester-01 was brought back meanwhile/);
  });
});

describe('stop with the run busy', () => {
  it('ends the sessions and says the record was not updated', () => {
    const { ports, run } = started(['tester', 'reviewer']);
    ports.runs.update = () => {
      throw new RunBusyError('Team imgx-team-01 is busy: another rein team command (pid 1) holds it.');
    };
    expect(stopRun(run, ports)).toBe(2);
    expect(ports.host.sessions.size).toBe(0);
    expect(ports.warnings.join('\n')).toMatch(/is busy.*not marked stopped/);
  });

  it('claims no session stopped before one is, so none when stopping them fails', () => {
    const { ports, run } = started(['tester', 'reviewer']);
    ports.runs.update = () => {
      throw new RunBusyError('Team imgx-team-01 is busy: another rein team command (pid 1) holds it.');
    };
    ports.host.stop = () => {
      throw new Error('tmux does not answer');
    };
    expect(() => stopRun(run, ports)).toThrow('tmux does not answer');
    expect(ports.warnings.join('\n')).toContain('The sessions are being stopped, but imgx-team-01 is not marked stopped.');
    expect(ports.warnings.join('\n')).not.toContain('are stopped');
  });

  // Windows can refuse the lock, or the replacement of the record, with an error of its own.
  it('ends the sessions when Windows goes on refusing the lock, and elsewhere gives the error', () => {
    const { ports, run } = started(['tester', 'reviewer']);
    const folder = tmpDir('rein-lock-');
    const open = (() => {
      throw Object.assign(new Error("EPERM: operation not permitted, open 'x.lock'"), { code: 'EPERM' });
    }) as typeof openSync;
    ports.runs.update = () => withRunLock(run.run, () => ({ run, result: undefined as never }), { dir: folder, timeoutMs: 100, ports: { platform: 'win32', open } });
    ports.platform = 'linux';
    expect(() => stopRun(run, ports)).toThrow(/EPERM/);
    expect(ports.host.sessions.size).toBe(2);
    ports.platform = 'win32';
    expect(stopRun(run, ports)).toBe(2);
    expect(ports.host.sessions.size).toBe(0);
    expect(ports.warnings.join('\n')).toMatch(/EPERM.*x\.lock'\. The sessions are being stopped, but imgx-team-01 is not marked stopped/);
  });
});

describe('the run lock', () => {
  const dir = (): string => {
    const folder = tmpDir('rein-lock-');
    mkdirSync(folder, { recursive: true });
    return folder;
  };
  const ME = process.pid;
  const startOf = (pid: number): string | undefined => (pid === ME ? 'now' : undefined);
  /** For the cases that get the lock: taking a stale one over takes several file calls, and a slow disk must not end the wait first. */
  const AMPLE_MS = 5000;

  it('is taken over when its pid belongs to another process now (reused after a reboot)', () => {
    const folder = dir();
    // Alive, as every pid of a process is, but it started at another time than the one that took the lock.
    writeFileSync(join(folder, 'x-team-01.lock'), `${ME} before-the-reboot`);
    expect(withRunLock('x-team-01', () => 'ran', { dir: folder, timeoutMs: AMPLE_MS, startOf })).toBe('ran');
  });

  it('is kept while the process that took it runs', () => {
    const folder = dir();
    writeFileSync(join(folder, 'x-team-01.lock'), `${ME} now`);
    expect(() => withRunLock('x-team-01', () => 1, { dir: folder, timeoutMs: 100, startOf })).toThrow(RunBusyError);
    // One written before locks carried a start time: only its pid can tell.
    writeFileSync(join(folder, 'x-team-01.lock'), String(ME));
    expect(() => withRunLock('x-team-01', () => 1, { dir: folder, timeoutMs: 100, startOf })).toThrow(RunBusyError);
  });

  it('is not taken over while another rein is taking over the same stale lock', () => {
    const folder = dir();
    writeFileSync(join(folder, 'x-team-01.lock'), '2147483646');
    writeFileSync(join(folder, 'x-team-01.lock.takeover'), '');
    expect(() => withRunLock('x-team-01', () => 1, { dir: folder, timeoutMs: 100, alive: () => false })).toThrow(RunBusyError);
    expect(readFileSync(join(folder, 'x-team-01.lock'), 'utf8')).toBe('2147483646');
  });

  it('is taken over once the rein taking it over has died', () => {
    const folder = dir();
    writeFileSync(join(folder, 'x-team-01.lock'), '2147483646');
    const guard = join(folder, 'x-team-01.lock.takeover');
    writeFileSync(guard, '');
    const old = new Date(Date.now() - 60_000);
    utimesSync(guard, old, old);
    expect(withRunLock('x-team-01', () => 'ran', { dir: folder, timeoutMs: AMPLE_MS, alive: () => false })).toBe('ran');
    expect(existsSync(guard)).toBe(false);
  });
});

// Each case stops a rein at one point and lets another act there, which real processes would do only by chance.
describe('a team lock and a rein that is paused', () => {
  const busy = () => new Error('busy');
  const other = { timeoutMs: 0, staleMs: 5_000, alive: () => true, startOf: () => 'other' };
  const aMinuteAgo = (file: Parameters<typeof utimesSync>[0]): void => {
    const then = new Date(Date.now() - 60_000);
    utimesSync(file, then, then);
  };

  it('is held by one of two reins when the first is paused right after creating its first file', () => {
    const folder = tmpDir('rein-lock-');
    const lock = join(folder, 'x-team-01.lock');
    let paused = false;
    const open = ((...args: Parameters<typeof openSync>) => {
      const fd = openSync(...args);
      if (!paused) {
        paused = true;
        aMinuteAgo(args[0]);
        takeLock(lock, busy, other);
      }
      return fd;
    }) as typeof openSync;
    expect(() => takeLock(lock, busy, { timeoutMs: 0, staleMs: 5_000, alive: () => true, ports: { open } })).toThrow('busy');
    expect(readFileSync(lock, 'utf8')).toBe(`${process.pid} other`);
    expect(readdirSync(folder)).toEqual(['x-team-01.lock']);
  });

  it('is not removed by its release once another rein holds it', () => {
    const lock = join(tmpDir('rein-lock-'), 'x-team-01.lock');
    const release = takeLock(lock, busy, { startOf: () => 'first' });
    // Taken over, as from a holder judged dead.
    takeLock(lock, busy, { ...other, alive: () => false });
    release();
    expect(readFileSync(lock, 'utf8')).toBe(`${process.pid} other`);
  });

  it('keeps an empty lock created after the old empty one it found was left over', () => {
    const lock = join(tmpDir('rein-lock-'), 'x-team-01.lock');
    writeFileSync(lock, '');
    aMinuteAgo(lock);
    // While this rein takes the takeover file, another takes the old lock over and creates its own, not yet written (an older rein).
    const open = ((...args: Parameters<typeof openSync>) => {
      if (String(args[0]).endsWith('.takeover')) {
        unlinkSync(lock);
        writeFileSync(lock, '');
      }
      return openSync(...args);
    }) as typeof openSync;
    expect(() => takeLock(lock, busy, { timeoutMs: 0, staleMs: 5_000, ports: { open } })).toThrow('busy');
    expect(existsSync(lock)).toBe(true);
  });

  it('appears with its owner already written, in the form older reins read', () => {
    const lock = join(tmpDir('rein-lock-'), 'x-team-01.lock');
    const seen: string[] = [];
    const link = ((from: string, to: string) => {
      seen.push(`${existsSync(to)} ${readFileSync(from, 'utf8')}`);
      linkSync(from, to);
    }) as typeof linkSync;
    takeLock(lock, busy, { startOf: () => '123', ports: { link } })();
    expect(seen).toEqual([`false ${process.pid} 123`]);
    expect(existsSync(lock)).toBe(false);
  });

  it('is still taken on a disk without hard links', () => {
    const folder = tmpDir('rein-lock-');
    const lock = join(folder, 'x-team-01.lock');
    const link = (() => {
      throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' });
    }) as typeof linkSync;
    const release = takeLock(lock, busy, { startOf: () => '123', ports: { link } });
    expect(readFileSync(lock, 'utf8')).toBe(`${process.pid} 123`);
    expect(() => takeLock(lock, busy, { timeoutMs: 0, alive: () => true, ports: { link } })).toThrow('busy');
    release();
    expect(readdirSync(folder)).toEqual([]);
  });
});

// Windows refuses to create a lock another process has just released, so the refusal is faked here.
describe('a team lock that Windows refuses for a moment', () => {
  const refusing = (code: string, times: number, platform: NodeJS.Platform = 'win32') => {
    let refused = 0;
    const open = ((...args: Parameters<typeof openSync>) => {
      if (refused++ < times) throw Object.assign(new Error(code), { code });
      return openSync(...args);
    }) as typeof openSync;
    return { platform, open };
  };

  it.each(['EPERM', 'EACCES', 'EBUSY'])('is tried again after %s', (code) => {
    const folder = tmpDir('rein-lock-');
    expect(withRunLock('x-team-01', () => 'ran', { dir: folder, ports: refusing(code, 3) })).toBe('ran');
    expect(existsSync(join(folder, 'x-team-01.lock'))).toBe(false);
  });

  it('gives that error once the lock was not to be had in its time limit', () => {
    const started = Date.now();
    expect(() => withRunLock('x-team-01', () => 1, { dir: tmpDir('rein-lock-'), timeoutMs: 100, ports: refusing('EPERM', Infinity) })).toThrow(expect.objectContaining({ code: 'EPERM' }));
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
  });

  it('takes a stale lock over when the takeover file is refused for a moment', () => {
    const folder = tmpDir('rein-lock-');
    writeFileSync(join(folder, 'x-team-01.lock'), '2147483646');
    let refused = 0;
    const open = ((...args: Parameters<typeof openSync>) => {
      if (String(args[0]).endsWith('.takeover') && refused++ === 0) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      return openSync(...args);
    }) as typeof openSync;
    expect(withRunLock('x-team-01', () => 'ran', { dir: folder, alive: () => false, ports: { platform: 'win32', open } })).toBe('ran');
  });

  it('leaves no lock behind when its removal, and the takeover file\'s, are refused for a moment', () => {
    const folder = tmpDir('rein-lock-');
    writeFileSync(join(folder, 'x-team-01.lock'), '2147483646');
    const refused = new Set<string>();
    // Each lock file's removal is refused twice.
    const calls = new Map<string, number>();
    const unlink = ((path: string) => {
      const n = (calls.get(path) ?? 0) + 1;
      calls.set(path, n);
      if (n <= 2) {
        refused.add(path);
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      }
      unlinkSync(path);
    }) as typeof unlinkSync;
    expect(withRunLock('x-team-01', () => 'ran', { dir: folder, alive: () => false, ports: { platform: 'win32', unlink } })).toBe('ran');
    expect([...refused].sort()).toEqual([join(folder, 'x-team-01.lock'), join(folder, 'x-team-01.lock.takeover')]);
    expect(readdirSync(folder)).toEqual([]);
  });

  it('is not tried again elsewhere', () => {
    expect(() => withRunLock('x-team-01', () => 1, { dir: tmpDir('rein-lock-'), ports: refusing('EPERM', 1, 'linux') })).toThrow(expect.objectContaining({ code: 'EPERM' }));
  });
});

describe('a record that names another run', () => {
  it('is neither read nor written, so it cannot reach that run', () => {
    const folder = tmpDir('rein-mismatch-');
    const base: TeamRun = {
      run: 'a-team-01',
      team: 'team',
      cwd: '/x',
      startedAt: '2026-01-01T00:00:00Z',
      lead: { persona: 'lead', autocompact: 'off', session: 's' },
      members: [],
      options: { lang: 'en', permission: 'yolo', workDir: runDir('a-team-01'), model: 'opus', effort: 'high' },
      stoppedAt: null,
    };
    writeRun(base, folder);
    writeRun({ ...base, run: 'b-team-01', cwd: '/y' }, folder);
    // A file restored by hand: b's name, a's content.
    writeFileSync(join(folder, 'b-team-01.json'), readFileSync(join(folder, 'a-team-01.json')));
    const refused = `The record ${join(folder, 'b-team-01.json')} names another run ("a-team-01")`;
    expect(() => readRun('b-team-01', folder)).toThrow(refused);
    expect(() => updateRun('b-team-01', (r) => void (r.stoppedAt = 'X'), { dir: folder })).toThrow(refused);
    expect(JSON.parse(readFileSync(join(folder, 'a-team-01.json'), 'utf8')).stoppedAt).toBeNull();
    // A member can write the record: the name it carries never reaches the terminal as it is.
    writeFileSync(join(folder, 'b-team-01.json'), JSON.stringify({ ...base, run: 'x\u001b]0;own\u0007y' }));
    expect(() => readRun('b-team-01', folder)).toThrow(/names another run \("[^\u0000-\u001f]*"\)/);
  });
});
