import { spawn, type ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { isProcessAlive } from '../../../src/claude-store.js';
import { endKeeper, endProcesses, endServer, isSameProcess, processesUnder, procInspect, systemProcesses, type ProcessPorts } from '../../../src/team/opencode/process.js';
import { fakeOpencode } from './fake.js';

const SERVER = { pid: 500, start: '123', port: 4100 };

/** A system with one process, and what it takes to be the server unless a test says otherwise. */
function system(change: Partial<ProcessPorts> & { args?: string[]; owner?: number; dies?: NodeJS.Signals } = {}) {
  const sent: NodeJS.Signals[] = [];
  let living = true;
  const ports: ProcessPorts = {
    uid: 1000,
    alive: () => living,
    startOf: () => '123',
    inspect: () => (living ? { uid: change.owner ?? 1000, args: change.args ?? ['/x/bin/opencode', 'serve', '--port', '0'] } : 'gone'),
    listens: (_pid, port) => port === 4100,
    under: () => [],
    signal: (_pid, signal) => {
      sent.push(signal);
      if (signal === (change.dies ?? 'SIGTERM')) living = false;
    },
    wait: async () => {},
    ...change,
  };
  return { ports, sent };
}

describe('ending a leftover server', () => {
  it('asks it to end when it is the recorded one', async () => {
    const { ports, sent } = system();
    expect(await endServer(SERVER, ports)).toEqual({ ended: true });
    expect(sent).toEqual(['SIGTERM']);
  });

  it.each(['opencode', '/a/opencode2', '/n/@opencode/cli/bin/opencode.exe'])('knows %s for opencode', async (name) => {
    const { ports } = system({ args: [name, 'serve'] });
    expect(await endServer(SERVER, ports)).toEqual({ ended: true });
  });

  it('knows the outer process of an isolation that runs opencode serve', async () => {
    const { ports } = system({ args: ['/usr/bin/unshare', '--user', '--', '/bin/sh', '-c', 'script', 'rein-jail', '/x/bin/opencode', 'serve'] });
    expect(await endServer(SERVER, ports)).toEqual({ ended: true });
  });

  it('kills one that stays', async () => {
    const { ports, sent } = system({ dies: 'SIGKILL' });
    expect(await endServer(SERVER, ports)).toEqual({ ended: true });
    expect(sent).toEqual(['SIGTERM', 'SIGKILL']);
  });

  it.each([
    ['its pid went to another process', { startOf: () => '999' }, 'did not start when', false],
    ['the system does not tell when it started', { startOf: () => undefined }, 'did not start when', true],
    ['it is another user\'s', { owner: 0 }, 'another user', false],
    ['there is no user to compare with', { uid: undefined }, 'another user', true],
    ['it is another program', { args: ['/usr/bin/tmux', 'serve'] }, 'not opencode serve', false],
    ['it is opencode\'s screen', { args: ['opencode', '--server', 'u'] }, 'not opencode serve', false],
    ['it is another unshare', { args: ['unshare', '--user', 'opencode', 'serve'] }, 'not opencode serve', false],
    ['it is an isolation that runs something else', { args: ['unshare', 'rein-jail', '/bin/sh', 'serve'] }, 'not opencode serve', false],
    ['it listens elsewhere', { listens: () => false }, 'does not listen on port 4100', true],
  ])('ends nothing when %s', async (_name, change, why, mayRun) => {
    const { ports, sent } = system(change);
    const done = await endServer(SERVER, ports);
    expect(done).toMatchObject({ ended: false });
    expect(done.kept).toContain('process 500 was not ended');
    expect(done.kept).toContain(why);
    expect(done.running).toBe(mayRun);
    expect(sent).toEqual([]);
  });

  it('ends nothing without a recorded start time', async () => {
    const { ports, sent } = system();
    expect((await endServer({ pid: 500, port: 4100 }, ports)).kept).toContain('did not start when');
    expect(sent).toEqual([]);
  });

  it('has nothing to do when the process is gone, and says so of one it cannot look at', async () => {
    // A zombie still answers to its pid: it is gone all the same.
    const gone = system({ inspect: () => 'gone' });
    expect(await endServer(SERVER, gone.ports)).toEqual({ ended: false });
    const hidden = system({ inspect: () => 'unknown' });
    expect((await endServer(SERVER, hidden.ports)).kept).toContain('rein cannot tell what it is');
    expect([...gone.sent, ...hidden.sent]).toEqual([]);
  });

  it('does not kill a process that took the pid while rein waited', async () => {
    let start = '123';
    const { ports, sent } = system({ dies: 'SIGQUIT', startOf: () => start, wait: async () => void (start = '999') });
    expect(await endServer(SERVER, ports)).toEqual({ ended: true });
    expect(sent).toEqual(['SIGTERM']);
  });

  it('tells a live process from a dead one and from a later one with its pid', () => {
    const { ports } = system();
    expect(isSameProcess({ pid: 500, start: '123' }, ports)).toBe(true);
    expect(isSameProcess({ pid: 500 }, ports)).toBe(true);
    expect(isSameProcess({ pid: 500, start: '1' }, ports)).toBe(false);
    expect(isSameProcess({ pid: 500, start: '123' }, { ...ports, alive: () => false })).toBe(false);
  });
});

describe('ending the process that keeps a member', () => {
  const keeper = { pid: 500, start: '123' };
  const args = ['/usr/bin/node', '/n/rein/dist/cli.js', 'team', 'member', 'shop-01', 'reviewer-01', '--revived'];

  it('ends the one that keeps this member', async () => {
    const { ports, sent } = system({ args });
    expect(await endKeeper(keeper, 'shop-01', 'reviewer-01', ports)).toEqual({ ended: true });
    expect(sent).toEqual(['SIGTERM']);
  });

  it.each([
    ['another member\'s', { args }, 'developer-01', 'does not keep this member'],
    ['a tmux server that started with its command', { args: ['tmux', '-S', '/s', 'new-session', '-d', '--', ...args] }, 'reviewer-01', 'does not keep this member'],
    ['a shell that holds those words', { args: ['/bin/sh', '/n/rein/dist/cli.js', 'team', 'member', 'shop-01', 'reviewer-01'] }, 'reviewer-01', 'does not keep this member'],
    ['node running another script', { args: ['node', '/x/run.js', 'team', 'member', 'shop-01', 'reviewer-01'] }, 'reviewer-01', 'does not keep this member'],
    ['one that started at another time', { args, startOf: () => '999' }, 'reviewer-01', 'did not start when'],
    ['another user\'s', { args, owner: 0 }, 'reviewer-01', 'another user'],
  ])('leaves %s alone', async (_what, change, member, why) => {
    const { ports, sent } = system(change);
    expect((await endKeeper(keeper, 'shop-01', member, ports)).kept).toContain(why);
    expect(sent).toEqual([]);
  });

  it('names what runs under a process, never this one, and ends only what is still the same', async () => {
    const under = processesUnder(1, system({ under: () => [501, process.pid, 502], startOf: (pid) => (pid === 502 ? undefined : '123') }).ports);
    expect(under).toEqual([{ pid: 501, start: '123' }]);
    const another = system({ startOf: () => '999' });
    await endProcesses(under, another.ports);
    expect(another.sent).toEqual([]);
    const same = system();
    await endProcesses(under, same.ports);
    expect(same.sent).toEqual(['SIGTERM']);
  });
});

describe.skipIf(process.platform !== 'linux')('ending a leftover server, with real processes', () => {
  const children: ChildProcess[] = [];
  afterEach(() => {
    for (const child of children.splice(0)) child.kill('SIGKILL');
  });

  /** A server with no supervisor, as one left behind; resolves with what a state file would hold of it. */
  async function leftover() {
    const fake = fakeOpencode();
    const child = spawn(fake.bin, ['serve', '--hostname', '127.0.0.1', '--port', '0'], { env: { ...fake.env, OPENCODE_PASSWORD: 'x' }, stdio: ['ignore', 'pipe', 'ignore'] });
    children.push(child);
    const port = await new Promise<number>((resolve) => child.stdout.on('data', (chunk) => resolve(Number(/:(\d+)/.exec(String(chunk))![1]))));
    return { pid: child.pid!, start: systemProcesses().startOf(child.pid!)!, port };
  }

  it('ends it', async () => {
    const server = await leftover();
    expect(await endServer(server)).toEqual({ ended: true });
  });

  it('leaves it when the port or the start time in the file is another', async () => {
    const server = await leftover();
    expect((await endServer({ ...server, port: server.port === 1 ? 2 : 1 })).kept).toContain('does not listen');
    expect((await endServer({ ...server, start: '1' })).kept).toContain('did not start when');
    expect(isProcessAlive(server.pid)).toBe(true);
  });

  it('ends what runs under a process, one that left its terminal too', async () => {
    const shell = spawn('/bin/sh', ['-c', 'setsid sleep 60 & echo up; wait'], { stdio: ['ignore', 'pipe', 'ignore'] });
    children.push(shell);
    await new Promise((resolve) => shell.stdout.once('data', resolve));
    await expect.poll(() => processesUnder(shell.pid!).map((one) => systemProcesses().inspect(one.pid))).toEqual([expect.objectContaining({ args: ['sleep', '60'] })]);
    const under = processesUnder(shell.pid!);
    shell.kill('SIGKILL');
    await endProcesses(under);
    expect(systemProcesses().inspect(under[0]!.pid)).toBe('gone');
  });

  it('leaves a process that is not opencode, whatever the file says', async () => {
    const other = spawn('sleep', ['30']);
    children.push(other);
    await new Promise((resolve) => other.once('spawn', resolve));
    // `spawn` is said while the program is still taking the process: its arguments come a moment later.
    await expect.poll(() => typeof systemProcesses().inspect(other.pid!)).toBe('object');
    const server = { pid: other.pid!, start: systemProcesses().startOf(other.pid!)!, port: 4100 };
    expect((await endServer(server)).kept).toContain('not opencode serve');
    expect(isProcessAlive(other.pid!)).toBe(true);
  });
});

describe('a process with no arguments', () => {
  const stat = (state: string) => (name: string): string => (name === 'cmdline' ? '' : `12 (a b) c) ${state} 1 12 12 0`);

  it('is gone as a zombie, and one rein cannot tell while it runs', () => {
    expect(procInspect(process.pid, stat('Z'))).toBe('gone');
    for (const state of ['R', 'S', 'D', 'T']) expect(procInspect(process.pid, stat(state))).toBe('unknown');
  });
});

describe.skipIf(process.platform !== 'linux')('what a process listens on', () => {
  it('includes what a process under it listens on', async () => {
    const script = "require('node:net').createServer().listen(0, '127.0.0.1', function () { console.log(this.address().port) }); setInterval(() => {}, 1000)";
    // The shell stays, so the server is one process under it.
    const shell = spawn('/bin/sh', ['-c', '"$0" -e "$1"; true', process.execPath, script], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    try {
      const port = await new Promise<number>((resolve) => shell.stdout.once('data', (chunk) => resolve(Number(String(chunk).trim()))));
      expect(systemProcesses().listens(shell.pid!, port)).toBe(true);
      expect(systemProcesses().listens(process.pid, port)).toBe(true);
      // Not one beside it.
      const beside = spawn('sleep', ['60']);
      expect(systemProcesses().listens(beside.pid!, port)).toBe(false);
      beside.kill('SIGKILL');
    } finally {
      process.kill(-shell.pid!, 'SIGKILL');
    }
  });
});
