/** The keys a terminal holds, around a question: read, thrown away, and the terminal left as it was. */

/** Whether a person can answer on this terminal. */
export const atTerminal = (): boolean => !!process.stdin.isTTY && !!process.stdout.isTTY;

/**
 * Stops reading the terminal, and only then leaves raw mode. On Windows, a mode changed while a read runs starts a line
 * read, which libuv ends by pressing Enter itself and putting the cursor back: the next question was typed over.
 */
export async function stopReading(): Promise<void> {
  const input = process.stdin;
  input.pause();
  // Node stops the read on the next tick.
  await new Promise((done) => setImmediate(done));
  if (typeof input.setRawMode === 'function') input.setRawMode(false);
}

/** Throws away what the terminal holds unread (keys typed during the session), so a stray `y` cannot answer the question. */
export async function dropTypedInput(): Promise<void> {
  const input = process.stdin;
  if (typeof input.setRawMode === 'function') input.setRawMode(true);
  const discard = (): void => {};
  input.on('data', discard);
  input.resume();
  await new Promise((done) => setTimeout(done, 100));
  input.off('data', discard);
  await stopReading();
}
