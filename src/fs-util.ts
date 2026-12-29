import { randomBytes } from 'node:crypto';
import { closeSync, constants, copyFileSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, unlinkSync, writeFileSync, type BigIntStats } from 'node:fs';
import { dirname } from 'node:path';

/** A file that by its name may hold a secret. */
export const SECRET_NAME = /^(\.env.*|.*\.pem|.*\.key|id_.*)$/i;

/**
 * The forms of key rein knows by their shape: what keeps a key out of notes (ADR 0023) and out of rein's messages. It finds
 * known forms only: the rule that notes hold no key stays.
 */
export const KEYS: readonly RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{8}/,
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32}/,
  /\bgh[pousr]_[A-Za-z0-9]{20}/,
  /\bgithub_pat_\w{20}/,
  /\bglpat-[A-Za-z0-9_-]{20}/,
  /\bnpm_[A-Za-z0-9]{36}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10}/,
  // Model providers: NVIDIA, Groq, Hugging Face, xAI.
  /\bnvapi-[A-Za-z0-9_-]{20}/,
  /\bgsk_[A-Za-z0-9]{20}/,
  /\bhf_[A-Za-z0-9]{20}/,
  /\bxai-[A-Za-z0-9]{20}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10}/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/,
  // Stripe keys, a password in a URL (scheme://user:pass@host), a Bearer token, an AWS secret, a password set by name.
  // The scheme length and the value length are bound so a long line cannot take quadratic time (keyLine runs per line).
  /\b[rs]k_(?:live|test)_[A-Za-z0-9]{10,}/,
  /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^/\s:@]*:[^/\s@]+@/i,
  /\bBearer\s+(?=[^\s]{0,127}[0-9])[A-Za-z0-9._~+/-]{20,}=*/i,
  /aws_secret_access_key["']?\s*[:=]\s*["']?[A-Za-z0-9/+]{40}/i,
  // The value must look like a secret: 8-128 non-space characters with a letter and a digit, not a $ < { placeholder
  // or a process./os. reference. A caller drops the whole text on a match, so a plain `password: word` must not fire.
  /pass(?:word|wd)["']?\s*[:=]\s*["']?(?![$<{]|process\.|os\.)(?=[^\s"']{0,127}[A-Za-z])(?=[^\s"']{0,127}[0-9])[^\s"']{8,128}(?=$|[\s"'])/i,
];

/** What a test replaces: the platform, and the open itself, to change the file between the look and the open. */
export interface OpenPorts {
  platform?: NodeJS.Platform;
  open?: typeof openSync;
}

/**
 * How `openPlain` opens: `read` an existing file; `append` to one, creating it when there is none; `create` a new one,
 * refusing whatever is there.
 */
export type OpenMode = 'read' | 'append' | 'create';

const FLAGS: Record<OpenMode, number> = {
  read: constants.O_RDONLY,
  append: constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT,
  create: constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
};

/** How many times `openPlain` looks again when the file is replaced between the look and the open. */
const LOOKS = 5;

/** An error as `openSync` throws it, so a caller reads one code whatever refused the file. */
function refused(code: string, file: string, why = 'rein does not open'): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: ${why} ${file}`), { code, path: file });
}

/** The entry at `file` itself (a link is not followed), or undefined when there is none. */
const entryAt = (file: string): BigIntStats | undefined => lstatSync(file, { bigint: true, throwIfNoEntry: false });

/**
 * Opens `file` without following a link and without waiting on a named pipe. Throws as `openSync` does: `ELOOP` for a
 * link, `ENOENT`, `EEXIST` for `create` over anything, and on Windows also `EISDIR` (not a regular file), `ECHANGED`
 * and `ENOFILEID` (the file system numbers no file).
 * The descriptor of `read` and `append` may still be a folder or a pipe elsewhere: callers check it with `fstat`.
 *
 * Linux and macOS: `O_NOFOLLOW` and `O_NONBLOCK`, and `O_EXCL` refuses a link. Native Windows has neither of the first
 * two, and its exclusive creation follows a link to nothing and creates the target. So the name is looked at before
 * the open, and what opened must still be what the name holds: then nothing is read from or written to a link's target,
 * though a creation that loses that race leaves an empty file there. Junctions are links to `lstat`.
 */
export function openPlain(file: string, mode: OpenMode, permissions?: number, ports: OpenPorts = {}): number {
  const { platform = process.platform, open = openSync } = ports;
  if (platform !== 'win32') return open(file, mode === 'create' ? FLAGS.create : FLAGS[mode] | constants.O_NOFOLLOW | constants.O_NONBLOCK, permissions);
  for (let look = 1; ; look++) {
    const seen = entryAt(file);
    refuseEntry(seen, mode, file);
    // Without O_CREAT when the file is there, so that a link put in its place creates nothing at its target.
    const flags = seen ? FLAGS[mode] & ~constants.O_CREAT : FLAGS[mode] | constants.O_EXCL;
    const fd = openUnlessMoved(open, [file, flags, permissions], mode === 'append' && look < LOOKS);
    if (fd === undefined) continue;
    if (isStillAt(fd, file, seen)) return fd;
    closeSync(fd);
    if (mode === 'create') throw refused('EEXIST', file);
    // Another writer renamed a new file into place: look again. A link put there is refused by that look.
    if (look >= LOOKS) throw refused('ECHANGED', file);
  }
}

/**
 * Opens as the look found the name. `undefined` when it appeared or went away since, for a caller that may look again:
 * only an appender does.
 */
function openUnlessMoved(open: typeof openSync, args: Parameters<typeof openSync>, mayLookAgain: boolean): number | undefined {
  try {
    return open(...args);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (mayLookAgain && (code === 'EEXIST' || code === 'ENOENT')) return undefined;
    throw err;
  }
}

/** Refuses what the name holds, or that it holds nothing, when `mode` cannot open it. */
function refuseEntry(seen: BigIntStats | undefined, mode: OpenMode, file: string): void {
  if (!seen) {
    if (mode === 'read') throw refused('ENOENT', file);
    return;
  }
  if (mode === 'create') throw refused('EEXIST', file);
  if (seen.isSymbolicLink()) throw refused('ELOOP', file);
  if (!seen.isFile()) throw refused('EISDIR', file);
}

/**
 * Whether what opened is a file and still what the name holds. Closes `fd`, and throws, when that cannot be told:
 * `seen` is what the name held before the open.
 */
function isStillAt(fd: number, file: string, seen: BigIntStats | undefined): boolean {
  // As big integers: a file's number on NTFS does not fit a double.
  let opened: BigIntStats;
  let now: BigIntStats | undefined;
  try {
    opened = fstatSync(fd, { bigint: true });
    // With no number there is nothing to compare, and looking again would not help.
    if (opened.ino === 0n) throw refused('ENOFILEID', file, 'the file system gives no file number to tell a link by:');
    now = seen ?? entryAt(file);
  } catch (err) {
    closeSync(fd);
    // What this call made does not stay empty: a lock would be held by nobody.
    if (!seen) rmSync(file, { force: true });
    throw err;
  }
  return opened.isFile() && now?.isFile() === true && now.dev === opened.dev && now.ino === opened.ino;
}

/** Writes `data` to a new file: whatever is at `path`, a link included, is refused with `EEXIST`, as the flag `wx` does on Linux. */
export function writeNewFile(path: string, data: string | Buffer, permissions?: number, ports?: OpenPorts): void {
  const fd = openPlain(path, 'create', permissions, ports);
  try {
    writeFileSync(fd, data);
  } finally {
    closeSync(fd);
  }
}

/** Copies the file `from` to a new file `to`, refusing whatever is at `to`, a link included (`EEXIST`). A copy that fails leaves no `to`. */
export function copyNewFile(from: string, to: string, ports: OpenPorts = {}): void {
  if ((ports.platform ?? process.platform) !== 'win32') return copyFileSync(from, to, constants.COPYFILE_EXCL);
  // `copyFileSync` cannot be kept from following a link on Windows, so the bytes are moved here.
  const source = openSync(from, 'r');
  try {
    const target = openPlain(to, 'create', undefined, ports);
    try {
      try {
        const chunk = Buffer.alloc(64 * 1024);
        for (let n = readSync(source, chunk); n > 0; n = readSync(source, chunk)) writeFileSync(target, chunk.subarray(0, n));
      } finally {
        closeSync(target);
      }
    } catch (err) {
      // Half a file would pass for the file; this one is this call's own.
      rmSync(to, { force: true });
      throw err;
    }
  } finally {
    closeSync(source);
  }
}

/** A temporary name beside `path` that nobody can predict, so a link put there beforehand is never the file written. */
export function tempPathOf(path: string): string {
  return `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
}

/** Blocks this thread for `ms`: rein's commands and hooks are synchronous. */
export function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * Whether `err` is what Windows answers while another process has the file open, or while a file just removed
 * is still going away. It passes, so the caller may try again. Never elsewhere.
 */
export function heldByWindows(err: unknown, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' && HELD.has((err as NodeJS.ErrnoException).code ?? '');
}

/** How long a replacement or a removal is tried again on Windows: far under the time limit of a hook. */
export const REPLACE_WAIT_MS = 1000;

/** Runs `op`, and on Windows again, with longer waits, while it is refused as held, for up to `REPLACE_WAIT_MS`. */
function whenFree(op: () => void, platform: NodeJS.Platform): void {
  const until = performance.now() + REPLACE_WAIT_MS;
  for (let wait = 1; ; wait = Math.min(wait * 2, 50)) {
    try {
      op();
      return;
    } catch (err) {
      if (!heldByWindows(err, platform) || performance.now() >= until) throw err;
      sleepSync(wait);
    }
  }
}

/**
 * Renames `from` over `to`. Windows refuses while another process (a reader such as the hub, a virus scanner)
 * has `to` open, so there the rename is tried again (`whenFree`). Any other error, and the last one after that
 * time, is thrown, with `to` as it was.
 */
export function replaceFile(from: string, to: string, ports: { platform?: NodeJS.Platform; rename?: typeof renameSync } = {}): void {
  const { platform = process.platform, rename = renameSync } = ports;
  whenFree(() => rename(from, to), platform);
}

/** Removes the file `path`, trying again on Windows while another process holds it, as `replaceFile` does. */
export function removeFile(path: string, ports: { platform?: NodeJS.Platform; unlink?: typeof unlinkSync } = {}): void {
  const { platform = process.platform, unlink = unlinkSync } = ports;
  whenFree(() => unlink(path), platform);
}

/**
 * Writes `data` through a temporary file and a rename, so readers never see half a file. The temporary file is
 * created exclusively (`writeNewFile`: never through a link) under a random name, and goes away when anything fails. The
 * rename replaces what is at `path`, even a link, and does not follow it. `mode` is the file's permissions (the umask
 * still applies); absent, the default.
 */
export function writeFileAtomic(path: string, data: string | Buffer, mode?: number): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = tempPathOf(path);
  try {
    writeNewFile(tmp, data, mode);
    replaceFile(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Writes `data` as JSON through a temporary file and a rename, so readers never see half a file. */
export function writeJsonAtomic(path: string, data: unknown): void {
  writeFileAtomic(path, `${JSON.stringify(data, null, 2)}\n`);
}

/** The most bytes `safeRead` takes by default: for files a session of a team can write. */
export const MAX_SAFE_READ_BYTES = 4096;

/** What a file was, when it could not be read. */
export type Unreadable = 'missing' | 'link' | 'not-a-file' | 'too-big';

/**
 * The text of a regular file of at most `max` bytes. Opened by `openPlain` and checked with `fstat` on the
 * descriptor, so a link or a named pipe put in its place is refused, not followed or waited on.
 */
export function safeRead(file: string, max: number = MAX_SAFE_READ_BYTES, ports?: OpenPorts): { text: string } | { unreadable: Unreadable } {
  let fd: number;
  try {
    fd = openPlain(file, 'read', undefined, ports);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { unreadable: 'missing' };
    // A link: ELOOP (ENOTDIR on some systems, for a link to a folder).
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

/**
 * The bytes of a regular file of at most `max`, opened by `openPlain`: never through a link, nor waiting on a named pipe.
 * Throws the system's error, so a caller tells a file that is missing or held from one rein does not read: `ELOOP` for a
 * link, `EISDIR` for a folder, `EFTYPE` for anything else that is not a regular file or is larger than `max`.
 */
export function readPlain(file: string, max: number, ports?: OpenPorts): Buffer {
  const fd = openPlain(file, 'read', undefined, ports);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > max) throw refused(stat.isDirectory() ? 'EISDIR' : 'EFTYPE', file);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Far above any configuration, record or session file that `readRegular` reads. */
const MAX_REGULAR_BYTES = 16 * 1024 * 1024;

/**
 * As `readFileSync`, for a regular file alone, through links as before. A plain read of a named pipe put in a file's place
 * waits for a writer for ever, so the file is opened with `O_NONBLOCK` and checked on its descriptor. Throws as
 * `readFileSync` does (`ENOENT`...), and `EFTYPE` for what is not a regular file or is larger than `max` (pass `Infinity`
 * for a file that grows without end, as a conversation).
 */
export function readRegular(file: string, max: number = MAX_REGULAR_BYTES): Buffer {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > max) throw Object.assign(new Error(`${file} is not a file that rein reads`), { code: stat.isDirectory() ? 'EISDIR' : 'EFTYPE' });
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** A file name or text made safe to show: no control character and no Unicode direction control. */
export function plain(text: string): string {
  return text.replaceAll(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '?');
}

/** What stands for a quote inside single quotes, for a POSIX shell. */
const ESCAPED_QUOTE = String.raw`'\''`;

/** What a terminal obeys or does not show, line breaks and tabs included: a command that is printed has it written out. */
export const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const EACH_HIDDEN = new RegExp(HIDDEN, 'g');

/** `char` as the bytes `$'…'` reads back. */
const inBytes = (char: string): string => [...Buffer.from(char, 'utf8')].map((byte) => `\\${byte.toString(8).padStart(3, '0')}`).join('');

/**
 * A word of a command, for a person to paste. One with a hidden character goes in `$'…'` (bash, zsh, ksh), which gives the
 * same value back: as it is, it would change the terminal, and its line break would end a `#` comment and run what follows.
 */
export function shellQuote(arg: string): string {
  if (/^[\w@%+=:,./-]+$/.test(arg)) return arg;
  if (HIDDEN.test(arg)) return `$'${arg.replaceAll(/[\\']/g, String.raw`\$&`).replaceAll(EACH_HIDDEN, inBytes)}'`;
  return `'${arg.replaceAll("'", ESCAPED_QUOTE)}'`;
}
