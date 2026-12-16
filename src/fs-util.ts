import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Writes `data` as JSON through a temporary file and a rename, so readers never see half a file. */
export function writeJsonAtomic(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(tmp, path);
}

/** The most bytes `safeRead` takes by default: for files a session of a team can write. */
export const MAX_SAFE_READ_BYTES = 4096;

/** What a file was, when it could not be read. */
export type Unreadable = 'missing' | 'link' | 'not-a-file' | 'too-big';

/**
 * The text of a regular file of at most `max` bytes. Opened with `O_NOFOLLOW` and `O_NONBLOCK` and checked
 * with `fstat` on the descriptor, so a link or a named pipe put in its place is refused, not followed or waited on.
 */
export function safeRead(file: string, max: number = MAX_SAFE_READ_BYTES): { text: string } | { unreadable: Unreadable } {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { unreadable: 'missing' };
    // O_NOFOLLOW on a link: ELOOP (ENOTDIR on some systems, for a link to a folder).
    return { unreadable: code === 'ELOOP' ? 'link' : 'not-a-file' };
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { unreadable: 'not-a-file' };
    if (stat.size > max) return { unreadable: 'too-big' };
    const buffer = Buffer.alloc(stat.size);
    let read = 0;
    while (read < buffer.length) {
      const n = readSync(fd, buffer, read, buffer.length - read, read);
      if (n === 0) break;
      read += n;
    }
    return { text: buffer.subarray(0, read).toString('utf8') };
  } finally {
    closeSync(fd);
  }
}

/** A file name or text made safe to show: no control character and no Unicode direction control. */
export function plain(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '?');
}
