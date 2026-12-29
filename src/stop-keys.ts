/** The keys that stop a work under way in this terminal: Esc, Ctrl+C, and the end of the input (ADR 0034, section 3). */
import { stopReading } from './typed-input.js';

export interface StopKeys {
  signal: AbortSignal;
  /** Leaves the terminal as it was. */
  end(): Promise<void>;
}

/** Watches the terminal until `end`. Other keys do nothing; an arrow, which starts as Esc does, is one of them. Esc pressed fast comes several at once. */
export function watchStopKeys(): StopKeys {
  const input = process.stdin;
  const stop = new AbortController();
  const leave = (): void => stop.abort();
  const typed = (chunk: Buffer | string): void => {
    const keys = String(chunk);
    if (/^\u001b+$|[\u0003\u0004]/.test(keys)) leave();
  };
  if (typeof input.setRawMode === 'function') input.setRawMode(true);
  input.on('data', typed).once('end', leave);
  input.resume();
  return {
    signal: stop.signal,
    end: async () => {
      input.off('data', typed).off('end', leave);
      await stopReading();
    },
  };
}
