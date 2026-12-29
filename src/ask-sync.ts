/**
 * A yes or no question in this terminal, answered before a session starts (ADR 0012, section 6). It is
 * synchronous because a team's start is: it waits for a line on the terminal. The default is no, and the end of the
 * input (Ctrl+D) is a cancel, not a no.
 */
import { readSync } from 'node:fs';
import type { Ask } from './project-connection.js';
import { InputClosed } from './errors.js';
import { logEvent } from './log.js';
import { visible } from './terminal.js';

/** One line from the terminal, without its line break; undefined when the input ends with nothing typed. */
function readLine(fd: number): string | undefined {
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
      if ((err as NodeJS.ErrnoException).code === 'EOF') return line.trim() || undefined;
      throw err;
    }
    if (n === 0) return line.trim() || undefined;
    if (byte[0] === 0x0a) break;
    line += String.fromCodePoint(byte[0]!);
  }
  return line.trim();
}

/** The question asked on the terminal, or undefined when there is none (input or output is not a terminal). */
export function terminalAsk(): Ask | undefined {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return undefined;
  return (question, hint, yes) => {
    // A hint that is a sentence goes on a line of its own.
    process.stdout.write(hint.includes(' ') ? `${visible(question)}\n  ${visible(hint)} ` : `${visible(question)} [${hint}] `);
    const asked = Date.now();
    const line = readLine(0);
    const given = yes.includes((line ?? '').toLowerCase());
    const closed = line === undefined && yes.length > 0;
    const said = given ? 'yes' : 'no';
    logEvent('question', { how: 'yesno', answer: closed ? 'closed' : said, ms: Date.now() - asked });
    // A question with no "yes" only waits for the person, and goes on.
    if (closed) throw new InputClosed();
    return given;
  };
}
