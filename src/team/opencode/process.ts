/**
 * Telling a process for what it is, to end a member's opencode server that outlived its supervisor (ADR 0021, section 1).
 * The record of it is in the member's state file, which the member can write, so the file alone proves nothing: the process
 * must be `opencode serve`, or the outer process of an isolation that runs it (`jail.ts`), of this user, started when the
 * file says, and listening, itself or a process under it, on the recorded port. Otherwise nothing is ended. Linux reads
 * `/proc`; macOS asks `ps` and `lsof`; elsewhere rein cannot tell and ends nothing.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { isProcessAlive, procStartTime } from '../../claude-store.js';
import type { AgentProcess, AgentState } from '../../shared/agent-state.js';
import { JAIL_MARK } from './jail.js';

export interface ProcessInfo {
  uid: number;
  args: string[];
}

/** What could be read of a process. */
type Inspected = ProcessInfo | 'gone' | 'unknown';

export interface ProcessPorts {
  /** This user. */
  uid: number | undefined;
  alive(pid: number): boolean;
  /** When the process started; undefined when the system does not tell. */
  startOf(pid: number): string | undefined;
  /** `gone` when there is no such process, or only its remains (a zombie); `unknown` where rein cannot look. */
  inspect(pid: number): Inspected;
  /** Whether it, or a process under it, listens on this TCP port of this machine. */
  listens(pid: number, port: number): boolean;
  signal(pid: number, signal: NodeJS.Signals): void;
  wait(ms: number): Promise<void>;
}

const command = (file: string, args: string[]): string | undefined => {
  const run = spawnSync(file, args, { encoding: 'utf8', timeout: 5_000, env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C' } });
  return run.status === 0 ? run.stdout.trim() : undefined;
};

/** A file of `/proc/<pid>`. */
const procFile = (pid: number) => (name: string): string => readFileSync(`/proc/${pid}/${name}`, 'utf8');

export function procInspect(pid: number, read = procFile(pid)): Inspected {
  try {
    const args = read('cmdline').split('\0');
    args.pop();
    if (args.length) return { uid: statSync(`/proc/${pid}`).uid, args };
    // A zombie has no arguments, and neither has a process in the middle of its exec, which runs. The state follows the
    // name, which may hold spaces and parentheses.
    const stat = read('stat');
    return /^[ZXx]/.test(stat.slice(stat.lastIndexOf(')') + 2)) ? 'gone' : 'unknown';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ESRCH' ? 'gone' : 'unknown';
  }
}

/** The inodes of the sockets listening on `port`, from the process's view of the network. */
function listeningInodes(pid: number, port: number): Set<string> {
  const hex = port.toString(16).toUpperCase().padStart(4, '0');
  const inodes = new Set<string>();
  for (const table of ['tcp', 'tcp6']) {
    let text: string;
    try {
      text = readFileSync(`/proc/${pid}/net/${table}`, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      const fields = line.trim().split(/\s+/);
      // 0A is LISTEN.
      if (fields[1]?.endsWith(`:${hex}`) && fields[3] === '0A' && fields[9]) inodes.add(fields[9]);
    }
  }
  return inodes;
}

/** `pid` and every process under it. */
function family(pid: number): number[] {
  let under: number[] = [];
  try {
    under = readdirSync(`/proc/${pid}/task`).flatMap((task) => readFileSync(`/proc/${pid}/task/${task}/children`, 'utf8').split(' ').filter(Boolean).map(Number));
  } catch {
    // Gone, or a kernel that does not list them.
  }
  return [pid, ...under.flatMap(family)];
}

function holds(pid: number, inodes: ReadonlySet<string>): boolean {
  try {
    return readdirSync(`/proc/${pid}/fd`).some((fd) => {
      try {
        const inode = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${fd}`))?.[1];
        return inode !== undefined && inodes.has(inode);
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/** An isolation has a network of its own, so each process under `pid` is asked about its own. */
function procListens(pid: number, port: number): boolean {
  return family(pid).some((one) => {
    const inodes = listeningInodes(one, port);
    return inodes.size > 0 && holds(one, inodes);
  });
}

function psInspect(pid: number): Inspected {
  const found = /^\s*(\d+)\s+(\S.*)$/.exec(command('ps', ['-o', 'uid=,command=', '-p', String(pid)]) ?? '');
  if (found) return { uid: Number(found[1]), args: found[2]!.split(' ') };
  return isProcessAlive(pid) ? 'unknown' : 'gone';
}

export function systemProcesses(platform: NodeJS.Platform = process.platform): ProcessPorts {
  const mac = platform === 'darwin';
  const known = mac || platform === 'linux';
  return {
    uid: process.getuid?.(),
    alive: isProcessAlive,
    startOf: (pid) => (mac ? command('ps', ['-o', 'lstart=', '-p', String(pid)]) : procStartTime(pid)),
    inspect: (pid) => {
      if (mac) return psInspect(pid);
      if (known) return procInspect(pid);
      return isProcessAlive(pid) ? 'unknown' : 'gone';
    },
    listens: (pid, port) => (mac ? command('lsof', ['-nP', '-a', '-p', String(pid), `-iTCP:${port}`, '-sTCP:LISTEN', '-t']) !== undefined : procListens(pid, port)),
    signal: (pid, signal) => process.kill(pid, signal),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/** This process, as its state file names it. */
export function ownProcess(ports: ProcessPorts = systemProcesses()): AgentProcess {
  const start = ports.startOf(process.pid);
  return { pid: process.pid, ...(start === undefined ? {} : { start }) };
}

/** Whether the process the state file names still runs: its pid exists and started when the file says, where both are known. */
export function isSameProcess(named: AgentProcess, ports: ProcessPorts = systemProcesses()): boolean {
  if (!ports.alive(named.pid)) return false;
  if (named.start === undefined) return true;
  const start = ports.startOf(named.pid);
  return start === undefined || start === named.start;
}

const OPENCODE = /^opencode2?(\.exe)?$/;

/** Whether the arguments are `opencode serve`, or an isolation that was made to run it. */
function runsServer(args: readonly string[]): boolean {
  if (!args.includes('serve')) return false;
  if (OPENCODE.test(basename(args[0] ?? ''))) return true;
  return basename(args[0] ?? '') === 'unshare' && args.includes(JAIL_MARK) && args.some((one) => OPENCODE.test(basename(one)));
}

/** Why the process is not ended, and whether it may be the recorded server all the same. */
function notTheServer(server: NonNullable<AgentState['server']>, info: ProcessInfo, ports: ProcessPorts): { why: string; running: boolean } | undefined {
  const start = ports.startOf(server.pid);
  // Without a start time a pid may be anyone's by now.
  if (server.start === undefined || start !== server.start) return { why: 'it did not start when the recorded server did', running: server.start === undefined || start === undefined };
  if (ports.uid === undefined || info.uid !== ports.uid) return { why: 'it belongs to another user', running: ports.uid === undefined };
  if (!runsServer(info.args)) return { why: 'it is not opencode serve', running: false };
  if (!ports.listens(server.pid, server.port)) return { why: `it does not listen on port ${server.port}`, running: true };
  return undefined;
}

/** How long a server is given to end after being asked, before it is killed. */
const END_MS = 5_000;
const POLL_MS = 100;

async function endedWithin(server: AgentProcess, ms: number, ports: ProcessPorts): Promise<boolean> {
  for (let waited = 0; ; waited += POLL_MS) {
    if (ports.inspect(server.pid) === 'gone' || !isSameProcess(server, ports)) return true;
    if (waited >= ms) return false;
    await ports.wait(POLL_MS);
  }
}

/**
 * Ends the recorded server when the process can be shown to be it: asked first, killed if it stays. `kept` says which
 * process was left alone and why; with neither, there was nothing to end.
 */
export async function endServer(server: NonNullable<AgentState['server']>, ports: ProcessPorts = systemProcesses()): Promise<{ ended: boolean; kept?: string; running?: boolean }> {
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    const info = ports.inspect(server.pid);
    if (info === 'gone') return { ended: signal === 'SIGKILL' };
    // Where rein cannot look, the process is said, not passed over.
    if (info === 'unknown') return { ended: false, kept: `process ${server.pid} was not ended: rein cannot tell what it is`, running: true };
    // Looked at again before the kill: the pid can have changed hands while rein waited.
    const other = notTheServer(server, info, ports);
    if (other) return { ended: false, kept: `process ${server.pid} was not ended: ${other.why}`, running: other.running };
    try {
      ports.signal(server.pid, signal);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') return { ended: false, kept: `process ${server.pid} could not be ended: ${(err as Error).message}`, running: true };
    }
    if (await endedWithin(server, END_MS, ports)) return { ended: true };
  }
  return { ended: false, kept: `process ${server.pid} did not end`, running: true };
}
