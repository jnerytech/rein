import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants, mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { FolderError, LocalizedError, UsageError } from '../args.js';
import { ended, isOutOfTime, timeLeft } from '../deadline.js';
import { insideSession, isAccountVar, NETWORK_ENV } from '../connection.js';
import { plain } from '../fs-util.js';
import { reinStateDir } from '../locations.js';
import { terminalProfileNames } from '../profile-session.js';
import { programPath } from '../program-path.js';

/**
 * The environment tmux runs with. A tmux server keeps the environment of the command that opened it, and
 * a member's window inherits it, so rein leaves out of it the mark of a session (`CLAUDECODE`) and every account
 * variable: a server that rein starts never holds a key or an address. Inside a session it also leaves out the proxies and
 * certificates, which may be the project's: a server opened there would pass for the user's terminal (ADR 0012, section 10, T63).
 */
export function tmuxEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const inside = insideSession(env);
  // A key of a profile (`REIN_<NAME>_GATEWAY_KEY`) that the terminal has is no source, and no tmux server holds it (ADR 0018, item 5).
  const profileNames = new Set(terminalProfileNames(env));
  return Object.fromEntries(Object.entries(env).filter(([name]) => name !== 'CLAUDECODE' && !isAccountVar(name) && !profileNames.has(name) && !(inside && NETWORK_ENV.includes(name))));
}

/** The `tmux` to run with `env`, from a folder that `PATH` names in full (program-path.ts). Throws when there is none. */
export function tmuxProgram(env: NodeJS.ProcessEnv = process.env): string {
  const program = programPath('tmux', env);
  if (program === undefined) throw new UsageError('rein found no tmux in a folder that PATH names in full; add the folder of tmux to PATH.');
  return program;
}

/**
 * tmux on Windows garbles what is not plain ASCII (measured with arndawg.tmux-windows 3.6a): it cannot open a
 * session in such a folder, and the command and the environment of a session arrive changed.
 */
const garbled = (text: string): boolean => process.platform === 'win32' && /[^\x00-\x7f]/.test(text);

/** Where the tmux client of a session in `cwd` runs: rein's state folder when tmux cannot open `cwd`, which `rein team member` then enters itself. */
export function startFolder(cwd: string): string {
  return garbled(cwd) ? reinStateDir() : cwd;
}

/** Refuses what a member's session would not receive whole. */
export function requirePassable(values: readonly (string | undefined)[]): void {
  const value = values.find((v) => v !== undefined && garbled(v));
  if (value === undefined) return;
  const shown = plain(value);
  throw new LocalizedError(`tmux on Windows garbles accented and other non-ASCII letters, so a member cannot start with ${shown}.`, (t) => t.place.garbled(shown));
}

/** Whether `tmux <args>` ends well. No tmux is a no: asking about a session, or ending one, never stops a command of rein. */
function tmuxSays(args: string[]): boolean {
  const program = programPath('tmux');
  if (program === undefined) return false;
  const run = spawnSync(program, args, { stdio: 'ignore', timeout: timeLeft(), killSignal: 'SIGKILL' });
  // No answer in time says nothing of a session: it is not reported as gone.
  ended(run.error);
  if (isOutOfTime()) throw new Error('tmux did not answer in time');
  return run.status === 0;
}

/** With `cwd`, the tmux client runs in that folder, which is where `new-session` without `-c` starts the session. */
export function execTmux(args: string[], cwd?: string): string {
  const env = tmuxEnv();
  // `PWD` too: tmux takes it for the client's folder when both lead to the same one. A relative
  // `TMUX_TMPDIR` would name another socket folder from there than from the other calls.
  const socketDir = env.TMUX_TMPDIR ? { TMUX_TMPDIR: resolve(env.TMUX_TMPDIR) } : {};
  const from = cwd === undefined ? { env } : { cwd, env: { ...env, ...socketDir, PWD: cwd } };
  return execFileSync(tmuxProgram(env), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: timeLeft(), killSignal: 'SIGKILL', ...from });
}

export function hasTmux(): boolean {
  return tmuxSays(['-V']);
}

export function requireTmux(): void {
  if (!hasTmux()) {
    throw new UsageError('rein teams run members in tmux, which is not installed. Install it (e.g. sudo apt install tmux).');
  }
}

/**
 * Target for window and pane commands in the session named exactly `name`. A bare `=name` is read
 * as a window name there and fails ("no such window"); the trailing colon makes it a session.
 */
export function paneTarget(name: string): string {
  return `=${name}:`;
}

export function hasSession(name: string): boolean {
  return tmuxSays(['has-session', '-t', `=${name}`]);
}

/**
 * `text` as an argument of a command line tmux splits itself: an argument that ends in a semicolon is where
 * one tmux command ends and the next begins, and `\;` is a literal one.
 */
export function literalArg(text: string): string {
  return text.endsWith(';') ? `${text.slice(0, -1)}\\;` : text;
}

/**
 * The `tmux` arguments that start `command` in a new detached session (what `newDetachedSession` runs, in the
 * session's folder). The folder is not among them: tmux expands `-c` as a format, where `#(…)` runs a command.
 */
export function newSessionArgs(name: string, command: string[], env: Record<string, string> = {}): string[] {
  // tmux expands a new session's name as a format too. rein makes no such name; a record can hold one.
  if (/[#;]/.test(name)) throw new UsageError(`rein does not start a tmux session named ${plain(name)}: tmux reads "#" and ";" in a name as commands.`);
  const envArgs = Object.entries(env).flatMap(([key, value]) => ['-e', literalArg(`${key}=${value}`)]);
  return ['new-session', '-d', '-s', name, '-x', '200', '-y', '50', ...envArgs, '--', ...command.map(literalArg)];
}

/** The `tmux` arguments that keep a session's pane open after its command exits. */
export function remainOnExitArgs(name: string): string[] {
  return ['set-option', '-t', paneTarget(name), 'remain-on-exit', 'on'];
}

const stderrOf = (err: unknown): string => String((err as { stderr?: unknown }).stderr ?? '');

function canEnter(folder: string): boolean {
  try {
    accessSync(folder, constants.X_OK);
    return statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

/** Throws when a session could not start in `cwd`. */
export function requireEnterable(cwd: string): void {
  if (!canEnter(cwd)) throw new FolderError(`the folder ${plain(cwd)} cannot be opened`);
}

/** What the session that opens the server runs until it is ended. Windows has no `/bin/sh`, so node waits there. */
export function keeperCommand(platform: NodeJS.Platform = process.platform): string[] {
  return platform === 'win32' ? [process.execPath, '-e', 'setTimeout(()=>{},6e4)'] : ['/bin/sh', '-c', 'read x'];
}

/**
 * A tmux server keeps the folder of the client that started it until it ends, which keeps that folder's disk
 * busy, also after the team stopped (ADR 0005, section 9). So with no server up, `start` runs with one that was
 * started from rein's state folder, by a session that ends once `start` has made its own.
 */
function withServer(start: () => void): void {
  if (tmuxSays(['list-sessions'])) return start();
  const keeper = `rein-server-${process.pid}`;
  try {
    const dir = reinStateDir();
    mkdirSync(dir, { recursive: true });
    createSession(newSessionArgs(keeper, keeperCommand()), dir);
  } catch {
    // The server then starts with the session, from its folder.
  }
  try {
    start();
  } finally {
    killSession(keeper);
  }
}

/**
 * Runs `tmux new-session`, once more when the server it reached was on its way out. A server that
 * lost its last session still listens while it exits: a client that connects then is never accepted
 * and fails with "server exited unexpectedly". Its command did not run, and the next one starts a
 * new server.
 */
function createSession(args: string[], cwd: string): void {
  try {
    execTmux(args, cwd);
  } catch (err) {
    if (!/server exited unexpectedly/.test(stderrOf(err))) throw err;
    execTmux(args, cwd);
  }
}

/**
 * Starts `command` in a new detached tmux session. The pane stays open after the command exits
 * (remain-on-exit), so a crash leaves its output visible. Returns false when a session with that
 * name already exists (e.g. another rein started it a moment ago): the name works as a lock.
 */
export function newDetachedSession(name: string, cwd: string, command: string[], env: Record<string, string> = {}): boolean {
  // A folder in PATH that arrives garbled is only not looked into; anything else would be read.
  requirePassable([...command, ...Object.entries(env).map(([key, value]) => (key === 'PATH' ? '' : value))]);
  const from = startFolder(cwd);
  // tmux would not say it: the session does not open there.
  if (from !== cwd) requireEnterable(cwd);
  try {
    const args = newSessionArgs(name, command, env);
    if (from !== cwd) mkdirSync(from, { recursive: true });
    withServer(() => createSession(args, from));
  } catch (err) {
    if (/duplicate session/.test(stderrOf(err))) return false;
    // A folder that cannot be entered fails as a missing program does.
    const code = (err as NodeJS.ErrnoException).code;
    // Both the folder and the name come from the record, which a member can write.
    if (code && !canEnter(cwd)) throw new FolderError(`No session was started: the folder ${plain(cwd)} cannot be opened (${code}).`);
    throw err;
  }
  try {
    execTmux(remainOnExitArgs(name));
  } catch {
    // The command may already have exited; the session is gone and status will say so.
  }
  return true;
}

/** True when the session's pane has exited (kept only because of remain-on-exit). */
export function isPaneDead(name: string): boolean {
  try {
    return execTmux(['display-message', '-p', '-t', paneTarget(name), '#{pane_dead}']).trim() === '1';
  } catch (err) {
    ended(err);
    if (isOutOfTime()) throw err;
    return true;
  }
}

/** The `tmux` arguments that end a session (what `killSession` runs). */
export function killSessionArgs(name: string): string[] {
  return ['kill-session', '-t', `=${name}`];
}

/** `s` as one argument of a command tmux parses itself (if-shell's commands): double-quoted. */
function tmuxCommandArg(s: string): string {
  return `"${s.replace(/[\\"$]/g, '\\$&')}"`;
}

/**
 * The `tmux` arguments that end a session only if its pane is dead, in one tmux command, so a
 * session started again under the same name meanwhile is never killed. The other branch fails
 * (exit 1), as tmux does for a missing session: exit 0 means it was closed.
 */
export function killIfDeadArgs(name: string): string[] {
  return ['if-shell', '-F', '-t', paneTarget(name), '#{pane_dead}', `kill-session -t ${tmuxCommandArg(`=${name}`)}`, 'run-shell "exit 1"'];
}

/** Ends the session if its pane is dead; says whether it did. */
export function killSessionIfDead(name: string): boolean {
  return tmuxSays(killIfDeadArgs(name));
}

export function killSession(name: string): boolean {
  return tmuxSays(killSessionArgs(name));
}

/** Opens a session in this terminal: switch-client inside tmux, attach outside. */
export function attachSession(name: string, env: NodeJS.ProcessEnv = process.env): number {
  const args = env.TMUX ? ['switch-client', '-t', `=${name}`] : ['attach-session', '-t', `=${name}`];
  return spawnSync(tmuxProgram(env), args, { stdio: 'inherit' }).status ?? 1;
}

export function attachCommand(name: string): string {
  return `tmux attach -t ${name}`;
}
