/**
 * A yes or no question in this terminal, answered before a session starts (ADR 0012, section 6). It is
 * synchronous because a team's start is: it waits for a line on the terminal. The default is no.
 */
import { readSync } from 'node:fs';
import type { Ask } from './project-connection.js';

/** One line from the terminal, without its line break; empty at the end of input. */
function readLine(fd: number): string {
  const byte = Buffer.alloc(1);
  let line = '';
  for (;;) {
    let n: number;
    try {
      n = readSync(fd, byte, 0, 1, null);
    } catch (err) {
      // No input yet (the terminal reads without blocking): wait a little, not in a busy loop.
      if ((err as NodeJS.ErrnoException).code === 'EAGAIN') {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        continue;
      }
      if ((err as NodeJS.ErrnoException).code === 'EOF') break;
      throw err;
    }
    if (n === 0 || byte[0] === 0x0a) break;
    line += String.fromCodePoint(byte[0]!);
  }
  return line.trim();
}

/** The question asked on the terminal, or undefined when there is none (input or output is not a terminal). */
export function terminalAsk(): Ask | undefined {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return undefined;
  return (question, hint, yes) => {
    process.stdout.write(`${question} [${hint}] `);
    return yes.includes(readLine(0).toLowerCase());
  };
}
