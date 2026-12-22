import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, type BigIntStats } from 'node:fs';

/** A bigger file is no profile file. */
export const MAX_DOTENV_BYTES = 64 * 1024;

/** Why a file gave no text. */
export type DotenvUnreadable = 'missing' | 'link' | 'not-file' | 'too-big' | 'unreadable';

export interface DotenvFile {
  text: string;
  /** From `fstat` on the descriptor that was read, so a swap after the check is of no use. */
  uid: number;
  mode: number;
  /** Which file it was, to know later that the path still leads to it. */
  dev: number;
  ino: number;
}

/**
 * The text of a regular file of at most 64 KB. Opened with `O_NOFOLLOW` and `O_NONBLOCK` and checked with `fstat`
 * on the same descriptor: a link or a named pipe put in its place is refused, never followed or waited on.
 * Native Windows has neither flag: a link is looked for before the open, and what opens must be what was looked at.
 */
export function readDotenvFile(path: string): DotenvFile | { unreadable: DotenvUnreadable } {
  const windows = process.platform === 'win32';
  let seen: BigIntStats | undefined;
  let fd: number;
  try {
    if (windows) {
      // As big integers: a file's number on NTFS does not fit a double.
      seen = lstatSync(path, { bigint: true });
      if (seen.isSymbolicLink()) return { unreadable: 'link' };
    }
    fd = openSync(path, windows ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { unreadable: 'missing' };
    // O_NOFOLLOW on a link gives ELOOP (ENOTDIR for a link to a folder, on some systems).
    if (code === 'ELOOP') return { unreadable: 'link' };
    return { unreadable: code === 'ENOTDIR' || code === 'EISDIR' ? 'not-file' : 'unreadable' };
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { unreadable: 'not-file' };
    if (seen) {
      const opened = fstatSync(fd, { bigint: true });
      if (opened.dev !== seen.dev || opened.ino !== seen.ino) return { unreadable: 'unreadable' };
    }
    if (stat.size > MAX_DOTENV_BYTES) return { unreadable: 'too-big' };
    const buffer = Buffer.alloc(stat.size);
    let read = 0;
    while (read < buffer.length) {
      const n = readSync(fd, buffer, read, buffer.length - read, read);
      if (n === 0) break;
      read += n;
    }
    return { text: buffer.subarray(0, read).toString('utf8'), uid: stat.uid, mode: stat.mode, dev: stat.dev, ino: stat.ino };
  } catch {
    return { unreadable: 'unreadable' };
  } finally {
    closeSync(fd);
  }
}
