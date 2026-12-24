import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { procStartTime } from '../../src/claude-store.js';

/** Where a process can be told to be stopped (ADR 0021): Linux. */
export const HAS_PROC = existsSync('/proc/self/stat');

const stateOf = (pid: number): string => readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)!.charAt(0);

/** A process of the test's own to freeze for real, and to let go on. The test ends it with `end`. */
export function sleeper() {
  const child = spawn('sleep', ['60'], { stdio: 'ignore' });
  const pid = child.pid!;
  const signal = (name: NodeJS.Signals, stopped: boolean) => {
    child.kill(name);
    // The signal is sent before the process has taken it.
    for (let i = 0; (stateOf(pid) === 'T') !== stopped; i++) {
      if (i > 1000) throw new Error(`process ${pid} did not take ${name}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  };
  return {
    pid,
    start: procStartTime(pid)!,
    freeze: () => signal('SIGSTOP', true),
    goOn: () => signal('SIGCONT', false),
    end: () => void child.kill('SIGKILL'),
  };
}
