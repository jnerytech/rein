/**
 * Which tmux server each session of a team is on (ADR 0002, note of 2026-12-29). tmux keeps one apart for each `-L`, `-S` or `TMUX_TMPDIR`, and
 * a command typed in another terminal would ask its own and find no session. `TmuxHost` writes the socket down when it
 * starts a session, one small file for each in rein's state folder, and asks that one from then on.
 */
import { lstatSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { safeRead, writeFileAtomic } from '../fs-util.js';
import { physical, reinStateDir } from '../locations.js';

/** A Unix socket's path has about a hundred bytes at most. */
const MOST_BYTES = 256;

/** The socket that a plain `tmux` uses with `env`, as tmux itself finds it; undefined on Windows, which has none. */
function currentServer(env: NodeJS.ProcessEnv): string | undefined {
  const uid = process.getuid?.();
  if (uid === undefined) return undefined;
  // An empty variable is one that is not set, as for tmux.
  const [inside = ''] = (env.TMUX ?? '').split(',');
  if (inside !== '') return inside;
  const { TMUX_TMPDIR: folder = '' } = env;
  return join(physical(resolve(folder === '' ? '/tmp' : folder)), `tmux-${uid}`, 'default');
}

/** Where the server of session `id` is written; undefined for a name that is no plain file name. */
const fileOf = (id: string, env: NodeJS.ProcessEnv): string | undefined => (/^[\w-][\w.-]{0,250}$/.test(id) ? join(reinStateDir(env), 'tmux', id) : undefined);

/** Only a socket, and only the user's own: nothing is sent to anything else, whatever the file says. */
function isOwnSocket(path: string): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return stat !== undefined && stat.isSocket() && stat.uid === process.getuid?.();
}

/** The socket of the server that session `id` was started on, when it is not the one a plain `tmux` uses here; undefined also when it is gone or not known. */
export function serverOf(id: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const file = fileOf(id, env);
  const read = file === undefined ? undefined : safeRead(file, MOST_BYTES);
  if (read === undefined || !('text' in read)) return undefined;
  const socket = read.text.trim();
  if (!/^\/\P{C}+$/u.test(socket) || !isOwnSocket(socket)) return undefined;
  const current = currentServer(env);
  return current !== undefined && physical(current) === physical(socket) ? undefined : socket;
}

/** Writes down where session `id` was just started: `server`, or the one a plain `tmux` uses. Best effort: the session runs all the same. */
export function noteServer(id: string, server: string | undefined, env: NodeJS.ProcessEnv = process.env): void {
  const file = fileOf(id, env);
  const socket = server ?? currentServer(env);
  if (file === undefined || socket === undefined) return;
  try {
    if (!isOwnSocket(socket)) return;
    mkdirSync(join(reinStateDir(env), 'tmux'), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, `${socket}\n`, 0o600);
  } catch {
    // Not known then: a command from another terminal says that it did not find the session.
  }
}

/** Deletes what was written of session `id`: its team is being deleted. */
export function forgetServer(id: string, env: NodeJS.ProcessEnv = process.env): void {
  const file = fileOf(id, env);
  if (file !== undefined) rmSync(file, { force: true });
}
