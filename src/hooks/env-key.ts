/**
 * The `apiKeyHelper` of a profile that comes from `.env` files (ADR 0018, section 5): prints the profile's key and nothing
 * else. The command that runs it names the files, the origin the session started with and the profile, never the key.
 * It reads the files again at each call (Claude Code calls the helper after five minutes and on a 401), takes the origin
 * and the key from that one read, and gives no key when a file is gone, became a link, is now tracked by git (a key there
 * goes to everybody who clones), is not the user's own, sets another origin than the one the session started with, or has
 * a broken line. It says why on standard error, in plain words, never a value. A helper that fails is safe: the request
 * leaves with an empty `Authorization: Bearer` and no login's token is sent (ADR 0018, Context).
 * Runs standalone from `dist/hooks/env-key.js`, so it imports only node: its reading of the files repeats
 * `src/shared/dotenv.ts`, `src/dotenv-file.ts` and the checks of `src/env-profile.ts`, and a test keeps them equal.
 */
import { spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readSync, statSync, type BigIntStats } from 'node:fs';
import { basename, delimiter, dirname, join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BYTES = 64 * 1024;
/** A time limit for each `git`: this blocks `claude` while it runs. */
const GIT_TIMEOUT_MS = 3000;
/** The names of the project's files: only these are checked against git (the user's own file is outside the repository). */
const PROJECT_FILES = new Set(['.env', '.env.local']);
// The same list as GIT_REPOSITORY_ENV in locations.ts (this file imports only `node:`).
const GIT_REPOSITORY_ENV = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_DIR',
  'GIT_GRAFT_FILE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_OBJECT_DIRECTORY',
  'GIT_PREFIX',
  'GIT_REPLACE_REF_BASE',
  'GIT_SHALLOW_FILE',
  'GIT_WORK_TREE',
];

export type ProfileKey = { key: string } | { refused: string };

interface Entry {
  name: string;
  value: string;
}

/** The `NAME=value` lines of `text`, as `parseDotenv` reads them; `broken` is the number of a line of rein's (`REIN_`) that does not parse. */
function entriesOf(text: string): { entries: Entry[]; broken?: number } {
  const entries: Entry[] = [];
  let broken: number | undefined;
  text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .forEach((raw, index) => {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const body = trimmed.replace(/^export\s+/, '');
      const fail = (): void => {
        if (body.startsWith('REIN_') && broken === undefined) broken = index + 1;
      };
      const eq = body.indexOf('=');
      if (eq < 0) return fail();
      const name = body.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return fail();
      let value = body.slice(eq + 1).trim();
      const quote = value[0];
      if (quote === '"' || quote === "'") {
        if (value.length < 2 || !value.endsWith(quote)) return fail();
        value = value.slice(1, -1);
      }
      if (value.includes('\0')) return fail();
      entries.push({ name, value });
    });
  return { entries, broken };
}

/** The origin (`scheme://host:port`) of a gateway address as `originOf` of `src/env-profile.ts` has it; undefined for one that rein does not accept. */
function originText(value: string): string | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\\]/.test(value)) return undefined;
  if (value.includes('?') || value.includes('#')) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.username || url.password || !url.hostname) return undefined;
  const scheme = url.protocol === 'https:' ? 'https' : url.protocol === 'http:' ? 'http' : undefined;
  if (!scheme || (scheme === 'http' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return undefined;
  return `${scheme}://${url.hostname}:${url.port ? Number(url.port) : scheme === 'https' ? 443 : 80}`;
}

/** The key names of `profile` (`REIN_COMPANY_A_GATEWAY_URL`; the profile `env` has none in the middle). */
function names(profile: string): { url: string; key: string } {
  const middle = profile === 'env' ? '' : `${profile.toUpperCase().replaceAll('-', '_')}_`;
  return { url: `REIN_${middle}GATEWAY_URL`, key: `REIN_${middle}GATEWAY_KEY` };
}

type Opened = { text: string; uid: number; mode: number } | { refused: string };

/** Whether the file that opened is the one that was looked at. A file system that gives no number leaves nothing to compare. */
function isSame(fd: number, seen: BigIntStats): boolean {
  const opened = fstatSync(fd, { bigint: true });
  return opened.ino !== 0n && opened.dev === seen.dev && opened.ino === seen.ino;
}

function readText(fd: number, size: number): string {
  const buffer = Buffer.alloc(size);
  let read = 0;
  while (read < buffer.length) {
    const n = readSync(fd, buffer, read, buffer.length - read, read);
    if (n === 0) break;
    read += n;
  }
  return buffer.subarray(0, read).toString('utf8');
}

/** `file` opened as `readDotenvFile` does: no link followed, no pipe waited on, `fstat` on the descriptor that is read. */
function open(file: string): Opened {
  // Native Windows has neither flag: a link is looked for before the open, and what opens must be what was looked at.
  const windows = process.platform === 'win32';
  const link = { refused: `${file} is now a symbolic link, so no key is given.` };
  let seen: BigIntStats | undefined;
  let fd: number;
  try {
    if (windows) {
      seen = lstatSync(file, { bigint: true });
      if (seen.isSymbolicLink()) return link;
    }
    fd = openSync(file, windows ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { refused: `${file} is gone, so no key is given.` };
    if (code === 'ELOOP') return link;
    return { refused: `${file} cannot be read, so no key is given.` };
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { refused: `${file} is not a regular file, so no key is given.` };
    if (seen && !isSame(fd, seen)) return { refused: `${file} changed while it was read, so no key is given.` };
    if (stat.size > MAX_BYTES) return { refused: `${file} is over 64 KB, so no key is given.` };
    return { text: readText(fd, stat.size), uid: stat.uid, mode: stat.mode };
  } catch {
    return { refused: `${file} cannot be read, so no key is given.` };
  } finally {
    closeSync(fd);
  }
}

/** The same flags as `GIT_NO_PROGRAMS` in src/locations.ts (this file imports only `node:`): no file-system monitor, no submodule stepped into on its own, no signature handed to a program. */
const GIT_NO_PROGRAMS = ['-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', '-c', 'log.showSignature=false', '-c', 'merge.verifySignatures=false'];
/** `GIT_NO_FETCH` of src/locations.ts, repeated here: nothing is fetched, as a partial clone would, running a program its config names. */
const GIT_NO_FETCH = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };

/** The platform this process really runs on, read from `node:path` as `OS_PLATFORM` in src/locations.ts is: a test may fake `process.platform`, but PATH is split and resolved by the real OS. */
const OS_PLATFORM: NodeJS.Platform = delimiter === ';' ? 'win32' : 'linux';

/** `pathNamedInFull` of src/locations.ts, repeated here (this file imports only `node:`): `path` with only the folders it names in full, so no program named by a bare word is resolved from the folder git works in. */
export function pathNamedInFull(path: string, platform: NodeJS.Platform = OS_PLATFORM): string {
  if (platform === 'win32') {
    const entries = path.match(/(?:"[^"]*"|[^;"])+/g) ?? [];
    return entries
      .map((entry) => entry.replaceAll('"', ''))
      .filter((entry) => /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/]+[^\\/])/.test(entry))
      .map((entry) => (entry.includes(';') ? `"${entry}"` : entry))
      .join(';');
  }
  return path
    .split(':')
    .filter((entry) => entry !== '' && posix.isAbsolute(entry))
    .join(':');
}

/** `programPath('git', env)` of src/program-path.ts, repeated here: the `git` of a folder `PATH` names in full, never one of the project. */
export function gitProgram(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string | undefined {
  const runs = (file: string): boolean => {
    try {
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch {
      return false;
    }
  };
  if (platform === 'win32') {
    const variable = Object.keys(env)
      .filter((key) => key.toUpperCase() === 'PATH')
      .sort((a, b) => (a < b ? -1 : 1))[0];
    const entries = ((variable === undefined ? '' : (env[variable] ?? '')).match(/(?:"[^"]*"|[^;"])+/g) ?? []).map((entry) => entry.replaceAll('"', ''));
    if (entries.every((entry) => win32.isAbsolute(entry))) return 'git';
    const full = entries.filter((entry) => /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/]+[^\\/])/.test(entry));
    return full.flatMap((folder) => [win32.join(folder, 'git.com'), win32.join(folder, 'git.exe')]).find(runs);
  }
  const folders = (env.PATH ?? '/usr/bin:/bin').split(':').filter((entry) => posix.isAbsolute(entry));
  return folders.map((folder) => posix.join(folder, 'git')).find(runs);
}

function hasGitDir(dir: string): boolean {
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return true;
    if (dirname(at) === at) return false;
  }
}

/** Why git says `file` goes to whoever clones, or that git cannot tell; undefined when it is not tracked. Fails closed, as `checkProjectFile` does. */
function gitProblem(file: string, env: NodeJS.ProcessEnv): string | undefined {
  const dir = dirname(file);
  if (!hasGitDir(dir)) return undefined;
  const clean = { ...env };
  for (const name of GIT_REPOSITORY_ENV) delete clean[name];
  for (const key of Object.keys(clean)) if (key.toUpperCase() === 'PATH' && clean[key] !== undefined) clean[key] = pathNamedInFull(clean[key]);
  const unknown = `git cannot say whether ${file} is tracked, so no key is given.`;
  const git = gitProgram(clean);
  if (git === undefined) return unknown;
  const ask = (...args: string[]) => {
    const run = spawnSync(git, [...GIT_NO_PROGRAMS, '-C', dir, ...args], { encoding: 'utf8', env: { ...clean, ...GIT_NO_FETCH }, timeout: GIT_TIMEOUT_MS });
    return { status: run.status, out: run.stdout ?? '' };
  };
  const tracked = `${file} is now tracked by git, so no key is given.`;
  const name = basename(file);
  const listed = ask('ls-files', '--error-unmatch', '--', name);
  if (listed.status === 0) return tracked;
  if (listed.status !== 1) return unknown;
  const head = ask('rev-parse', '--verify', '--quiet', 'HEAD');
  if (head.status === 0) {
    const inHead = ask('ls-tree', '--name-only', 'HEAD', '--', name);
    if (inHead.status !== 0) return unknown;
    if (inHead.out.trim()) return tracked;
  } else if (head.status !== 1) {
    return unknown;
  }
  return undefined;
}

/** The lines of a profile file that may still give a key: it is looked at again, as it was when the session started. */
function believedEntries(file: string, env: NodeJS.ProcessEnv): { entries: ReturnType<typeof entriesOf>['entries'] } | { refused: string } {
  const opened = open(file);
  if ('refused' in opened) return opened;
  if (typeof process.getuid === 'function' && opened.uid !== process.getuid()) return { refused: `${file} belongs to another user now, so no key is given.` };
  // Windows makes the mode up.
  if (process.platform !== 'win32' && opened.mode & 0o022) return { refused: `${file} can be written by other users now, so no key is given.` };
  if (PROJECT_FILES.has(basename(file))) {
    const problem = gitProblem(file, env);
    if (problem) return { refused: problem };
  }
  const { entries, broken } = entriesOf(opened.text);
  if (broken !== undefined) return { refused: `Line ${broken} of ${file} is not a NAME=value line, so no key is given.` };
  return { entries };
}

/**
 * The key of `profile`, or why there is none. `files` are the profile files the session started with, in reading order
 * (the user's file, `.env`, `.env.local`); the profile comes whole from the last one that sets its address, as at the
 * start, and its origin must be `origin`. One read gives both.
 */
export function readProfileKey(files: string[], origin: string, profile: string, env: NodeJS.ProcessEnv = process.env): ProfileKey {
  const { url: urlName, key: keyName } = names(profile);
  let winner: { url: string; key?: string } | undefined;
  for (const file of files) {
    const believed = believedEntries(file, env);
    if ('refused' in believed) return believed;
    // A name set twice: the last counts.
    const last = (name: string): string | undefined => believed.entries.findLast((e) => e.name === name)?.value;
    const url = last(urlName);
    if (url) winner = { url, key: last(keyName) };
  }
  if (!winner) return { refused: `Profile ${profile} no longer sets an address in its files, so no key is given.` };
  if (originText(winner.url) !== origin) return { refused: `The address of profile ${profile} changed since this session started, so no key is given. Open the session again.` };
  if (!winner.key) return { refused: `Profile ${profile} has no key in the file that sets its address, so no key is given.` };
  // The check of `valueProblem` for a key: a value that is no key is never printed.
  if (!/^[\x21-\x7e]{1,4096}$/.test(winner.key)) return { refused: `The key of profile ${profile} is not printable ASCII with no space, up to 4096 characters, so no key is given.` };
  return { key: winner.key };
}

function main(): void {
  // Runs alone, so it says it itself (src/program-lookup.ts): on Windows, a program's name is looked up in PATH only.
  if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath ??= '1';
  const args = process.argv.slice(2);
  const [origin, profile] = args.slice(-2);
  const files = args.slice(0, -2);
  if (!origin || !profile || files.length === 0) {
    process.stderr.write('rein: the key helper needs the files, the origin and the profile.\n');
    process.exit(1);
  }
  const found = readProfileKey(files, origin, profile);
  if ('refused' in found) {
    process.stderr.write(`rein: ${found.refused}\n`);
    process.exit(1);
  }
  process.stdout.write(`${found.key}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
