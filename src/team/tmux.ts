import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, fstatSync, mkdirSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { isatty } from 'node:tty';
import { ended, isOutOfTime, timeLeft } from '../deadline.js';
import { insideSession, isAccountVar, NETWORK_ENV } from '../connection.js';
import { plain, shellQuote } from '../fs-util.js';
import { home, reinStateDir } from '../locations.js';
import { terminalProfileNames } from '../profile-session.js';
import { programPath } from '../program-path.js';
import type { SessionView } from './host.js';
import { garbled, requirePassable } from './tmux-text.js';
import { errorOf, usage } from '../say.js';
import { FolderError, UsageError } from '../errors.js';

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
  if (program === undefined) throw usage((t) => t.commandErrors.tmuxNotInPath);
  return program;
}

/** Where the tmux client of a session in `cwd` runs: rein's state folder when tmux cannot open `cwd`, which `rein team member` then enters itself. */
export function startFolder(cwd: string): string {
  return garbled(cwd) ? reinStateDir() : cwd;
}

/** The socket of the tmux server the calls below ask; undefined: the one a plain `tmux` uses. Set only while `onServer` runs. */
let server: string | undefined;

/** Runs `work`, which does not wait for anything, with every tmux call of it asked of the server at `socket`. */
export function onServer<T>(socket: string | undefined, work: () => T): T {
  const before = server;
  server = socket;
  try {
    return work();
  } finally {
    server = before;
  }
}

/** What names the server at `socket` in a tmux command line. */
export const serverArgs = (socket: string | undefined): string[] => (socket === undefined ? [] : ['-S', socket]);

/** Whether `tmux <args>` ends well. No tmux is a no: asking about a session, or ending one, never stops a command of rein. */
function tmuxSays(args: string[]): boolean {
  const program = programPath('tmux');
  if (program === undefined) return false;
  const run = spawnSync(program, [...serverArgs(server), ...args], { stdio: 'ignore', timeout: timeLeft(), killSignal: 'SIGKILL' });
  // No answer in time says nothing of a session: it is not reported as gone.
  ended(run.error);
  if (isOutOfTime()) throw new Error('tmux did not answer in time');
  return run.status === 0;
}

/**
 * With `cwd`, the tmux client runs in that folder, which is where `new-session` without `-c` starts the session.
 * `from` is the environment that says which server to talk to.
 */
export function execTmux(args: string[], cwd?: string, from: NodeJS.ProcessEnv = process.env): string {
  const env = tmuxEnv(from);
  // `PWD` too: tmux takes it for the client's folder when both lead to the same one. A relative
  // `TMUX_TMPDIR` would name another socket folder from there than from the other calls.
  const socketDir = env.TMUX_TMPDIR ? { TMUX_TMPDIR: resolve(env.TMUX_TMPDIR) } : {};
  const where = cwd === undefined ? { env } : { cwd, env: { ...env, ...socketDir, PWD: cwd } };
  return execFileSync(tmuxProgram(env), [...serverArgs(server), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: timeLeft(), killSignal: 'SIGKILL', ...where });
}

export function hasTmux(): boolean {
  return tmuxSays(['-V']);
}

export function requireTmux(): void {
  if (!hasTmux()) {
    throw usage((t) => t.commandErrors.tmuxMissing);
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
  return text.endsWith(';') ? String.raw`${text.slice(0, -1)}\;` : text;
}

/**
 * The `tmux` arguments that start `command` in a new detached session (what `newDetachedSession` runs, in the
 * session's folder). The folder is not among them: tmux expands `-c` as a format, where `#(…)` runs a command.
 *
 * With a `view`, they are several tmux commands in one: the history limit counts only for a window made after it
 * is set, so the session opens on a placeholder, and `command` gets a window of its own in its place. The server
 * runs them together, and stops at the first that fails, a session that is already there included.
 */
export function newSessionArgs(name: string, command: string[], env: Record<string, string> = {}, view?: SessionView, mark?: string): string[] {
  // tmux expands a new session's name as a format too. rein makes no such name; a record can hold one.
  if (/[#;]/.test(name)) throw usage((t) => t.commandErrors.tmuxName(plain(name)));
  const envArgs = Object.entries(mark === undefined ? env : { ...env, [START_MARK]: mark }).flatMap(([key, value]) => ['-e', literalArg(`${key}=${value}`)]);
  const session = ['new-session', '-d', '-s', name, '-x', '200', '-y', '50', ...envArgs, '--'];
  if (!view) return [...session, ...command.map(literalArg)];
  const target = paneTarget(name);
  // A user who has a tmux configuration keeps their own settings.
  const own = hasOwnTmuxConfig();
  // `-q`: an option this tmux does not have is left out, not an error.
  const option = (scope: string, key: string, value: string): string[] =>
    own ? [] : [';', 'set-option', scope, ...(scope === '-qs' ? [] : ['-t', target]), key, literalArg(value)];
  return [
    ...session, ...keeperCommand().map(literalArg),
    ...option('-q', 'history-limit', String(view.history)),
    // `^` is the first window, whatever number the server gives it.
    ';', 'new-window', '-k', '-t', `${target}^`, '--', ...command.map(literalArg),
    ';', ...remainOnExitArgs(name),
    ...option('-q', 'mouse', view.mouse ? 'on' : 'off'),
    ...option('-q', 'status', 'on'),
    ...option('-q', 'status-left-length', '120'),
    ...option('-q', 'status-left', view.status),
    ...option('-qw', 'allow-passthrough', 'on'),
    // On the server, the one setting other sessions see: Shift+Enter then makes a new line.
    ...option('-qs', 'extended-keys', 'on'),
  ];
}

/**
 * The configuration files the tmux server names. In tmux 3.4 `#{config_files}` holds those it loaded; in 3.6, every
 * file it looks for, there or not. With no server up, as for `--print-cmd`, the ones a new server looks for.
 */
function tmuxConfigFiles(): string[] {
  try {
    // `-u`: without it, a terminal that is not UTF-8 gets `_` for each letter of a path that is not ASCII.
    return execTmux(['-u', 'display-message', '-p', '#{config_files}']).trim().split(',').filter(Boolean);
  } catch {
    const config = join(home(), '.config');
    return ['/etc/tmux.conf', join(home(), '.tmux.conf'), ...[process.env.XDG_CONFIG_HOME, config].flatMap((dir) => (dir ? [join(dir, 'tmux', 'tmux.conf')] : []))];
  }
}

/** A relative name is a file given with `-f`, or a piece of a path with a comma: both count as the user's own. */
const hasOwnTmuxConfig = (): boolean => tmuxConfigFiles().some((file) => !isAbsolute(file) || existsSync(file));

/** The `tmux` arguments that keep a session's pane open after its command exits. */
export function remainOnExitArgs(name: string): string[] {
  return ['set-option', '-t', paneTarget(name), 'remain-on-exit', 'on'];
}

const stderrOf = (err: unknown): string => String((err as { stderr?: string | Buffer }).stderr ?? '');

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
  if (!canEnter(cwd)) throw errorOf(FolderError, (t) => t.commandErrors.folderClosed(plain(cwd)));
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

/** The variable, of the session's own environment, that says which start made it. */
const START_MARK = 'REIN_SESSION_START';

/** `kill-session` of exactly `name`, as a command tmux parses itself. */
function killCommand(name: string): string {
  const exact = `=${name}`;
  return `kill-session -t ${tmuxCommandArg(exact)}`;
}

/** The `tmux` arguments that end the session of `name` only when the start marked `mark` made it. */
function killIfMarkedArgs(name: string, mark: string): string[] {
  return ['if-shell', '-F', '-t', paneTarget(name), `#{==:#{${START_MARK}},${mark}}`, killCommand(name)];
}

/** Ends what a failed start made, and nothing else: a session of that name may be a lead that is running. */
function killMarkedSession(name: string, mark: string): void {
  try {
    execTmux(killIfMarkedArgs(name, mark));
  } catch {
    // The failure of the start is the one to report.
  }
}

/**
 * Starts `command` in a new detached tmux session. The pane stays open after the command exits
 * (remain-on-exit), so a crash leaves its output visible. Returns false when a session with that
 * name already exists (e.g. another rein started it a moment ago): the name works as a lock.
 */
export function newDetachedSession(name: string, cwd: string, command: string[], env: Record<string, string> = {}, view?: SessionView): boolean {
  // A folder in PATH that arrives garbled is only not looked into; anything else would be read.
  requirePassable([...command, ...Object.entries(env).map(([key, value]) => (key === 'PATH' ? '' : value))]);
  const from = startFolder(cwd);
  // tmux would not say it: the session does not open there.
  if (from !== cwd) requireEnterable(cwd);
  // What this call writes in the session it makes, with the command that makes it.
  const mark = view === undefined ? undefined : randomUUID();
  try {
    if (from !== cwd) mkdirSync(from, { recursive: true });
    // Composed once a server is up: with a view it asks the server for its configuration.
    withServer(() => createSession(newSessionArgs(name, command, env, view, mark), from));
  } catch (err) {
    if (/duplicate session/.test(stderrOf(err))) return false;
    // A folder that cannot be entered fails as a missing program does.
    const code = (err as NodeJS.ErrnoException).code;
    // Both the folder and the name come from the record, which a member can write.
    if (code && !canEnter(cwd)) throw errorOf(FolderError, (t) => t.commandErrors.noSessionFolder(plain(cwd), code));
    // A later command of the several may have failed: the session with the placeholder is not left behind.
    if (mark !== undefined) killMarkedSession(name, mark);
    throw err;
  }
  // With a view it is among the commands that started the session.
  if (view) return true;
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
  const escaped = s.replaceAll(/[\\"$]/g, String.raw`\$&`);
  return `"${escaped}"`;
}

/**
 * The `tmux` arguments that end a session only if its pane is dead, in one tmux command, so a
 * session started again under the same name meanwhile is never killed. The other branch fails
 * (exit 1), as tmux does for a missing session: exit 0 means it was closed. It asks for a session
 * that cannot be there (tmux takes no dot in a name): a `run-shell` that fails would show its
 * failure over the pane, and leave a live one in view mode, where what is typed is lost.
 */
export function killIfDeadArgs(name: string): string[] {
  return ['if-shell', '-F', '-t', paneTarget(name), '#{pane_dead}', killCommand(name), 'has-session -t "=no.such.session:"'];
}

/** Ends the session if its pane is dead; says whether it did. */
export function killSessionIfDead(name: string): boolean {
  return tmuxSays(killIfDeadArgs(name));
}

export function killSession(name: string): boolean {
  return tmuxSays(killSessionArgs(name));
}

/**
 * The `list-panes` format `sessionPanes` reads. A space divides the fields, never a control character: to a
 * client whose locale is not UTF-8, tmux prints a tab (any control byte) as `_`, which would lose the divider
 * and empty the command. A session id is `$` and digits, so it has no space; the command is the rest of the line.
 */
export const SESSION_PANES_FORMAT = '#{session_id} #{pane_start_command}';

/**
 * The session id (`$n`) and start command of each pane of the session named `name`, read in one call.
 * `undefined` when the read says the session is not there: `list-panes` ran and exited non-zero (a gone
 * session gives 1), or there is no tmux to ask. `'unreadable'` when tmux is there but the read could not
 * run — the server could not be forked (a loaded machine) or it timed out — so the session may well be
 * there and a caller must not take it for one that is gone. `pane_start_command` is read with `list-panes`
 * on purpose: tmux leaves it empty in the `display-message`/`if-shell -F` context, so the identity cannot
 * be checked there.
 */
export function sessionPanes(name: string): { session: string; command: string }[] | 'unreadable' | undefined {
  try {
    return execTmux(['list-panes', '-s', '-t', paneTarget(name), '-F', SESSION_PANES_FORMAT])
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const space = line.indexOf(' ');
        return space < 0 ? { session: line, command: '' } : { session: line.slice(0, space), command: line.slice(space + 1) };
      });
  } catch (err) {
    // `list-panes` ran and exited with a code (a gone session gives 1): the session is not there.
    if (typeof (err as { status?: unknown }).status === 'number') return undefined;
    // No tmux at all (`tmuxProgram` throws): also "not there", as before — a caller reads it as absent.
    if (err instanceof UsageError) return undefined;
    // tmux is there but the process could not run or was killed: the read failed, the session may still be there.
    return 'unreadable';
  }
}

/**
 * Ends the session with this id (`$n`), not a name, so a different session that took the name is never
 * ended: a session id is never reused in a server, so a kill of a gone one fails without touching another.
 */
export function killSessionId(session: string): boolean {
  return tmuxSays(['kill-session', '-t', session]);
}

/** This process's terminal, as a device; undefined when its input is not one. */
export function terminalDevice(): number | undefined {
  return isatty(0) ? fstatSync(0).rdev : undefined;
}

/**
 * Whether the terminal with `device` is the pane that `$TMUX_PANE` names. `TMUX` alone does not say so: an editor
 * opened from tmux hands it to its own terminals. Native Windows has no device to compare, so `$TMUX_PANE` is taken
 * at its word there, unless `$TERM_PROGRAM` names another program: tmux (3.2 and later) sets it to `tmux` in its panes,
 * and an editor's terminal to its own name. A wrong yes would say that a lead outlives a terminal that ends it.
 */
export function isOwnPane(env: NodeJS.ProcessEnv, device: number | undefined, platform: NodeJS.Platform = process.platform): boolean {
  if (!env.TMUX || !env.TMUX_PANE) return false;
  if (platform === 'win32') return !env.TERM_PROGRAM || env.TERM_PROGRAM === 'tmux';
  if (device === undefined) return false;
  try {
    const tty = execTmux(['display-message', '-p', '-t', env.TMUX_PANE, '#{pane_tty}'], undefined, env).trim();
    return statSync(tty).rdev === device;
  } catch (err) {
    ended(err);
    if (isOutOfTime()) throw err;
    return false;
  }
}

/** Whether the terminal says it draws 24-bit colours. */
export const hasTrueColour = (env: NodeJS.ProcessEnv): boolean => /^(truecolor|24bit)$/.test(env.COLORTERM ?? '');

/** What tmux says when it cannot draw on a terminal whose `TERM` this machine does not know. */
const TERM_REFUSED = /missing or unsuitable terminal|can't find terminfo|unknown terminal|terminal does not support/i;

/**
 * Opens a session in this terminal: switch-client inside tmux, attach outside, or in a terminal that only inherited
 * `TMUX`. An attach keeps 24-bit colours where the terminal has them, and is tried again as `xterm-256color` when
 * tmux cannot use the terminal's `TERM`.
 */
export function attachSession(name: string, env: NodeJS.ProcessEnv = process.env, device = terminalDevice()): number {
  const program = tmuxProgram(env);
  const target = ['-t', `=${name}`];
  // With no terminal to compare, `TMUX` is taken at its word.
  if (server === undefined && env.TMUX && (device === undefined || isOwnPane(env, device))) return spawnSync(program, ['switch-client', ...target], { stdio: 'inherit', env }).status ?? 1;
  const { TMUX: inherited, ...outside } = env;
  delete outside.TMUX_PANE;
  // The same server still: `$TMUX` is the socket, then two numbers.
  const from = serverArgs(server ?? inherited?.replace(/,[^,]*,[^,]*$/, ''));
  let colours = hasTrueColour(env) ? ['-T', 'RGB'] : [];
  let client: NodeJS.ProcessEnv = outside;
  for (;;) {
    const run = spawnSync(program, [...from, ...colours, 'attach-session', ...target], { env: client, stdio: ['inherit', 'inherit', 'pipe'], encoding: 'utf8' });
    const said = run.stderr ?? '';
    // A tmux from before 3.2 has no `-T`.
    if (run.status !== 0 && colours.length && /unknown option|^usage:/m.test(said)) colours = [];
    else if (run.status !== 0 && TERM_REFUSED.test(said) && client.TERM !== 'xterm-256color') client = { ...client, TERM: 'xterm-256color' };
    else {
      process.stderr.write(said);
      return run.status ?? 1;
    }
  }
}

/**
 * Whether the session named `name` is there without the pane that `$TMUX` and `$TMUX_PANE` name. The server's pid is
 * asked with the pane's id, as a new server gives the same ids again. False when the session or tmux does not say.
 */
export function isWithoutPane(name: string, env: NodeJS.ProcessEnv): boolean {
  // `$TMUX` is the socket, the server's pid and a session number.
  const server = env.TMUX?.split(',').at(-2);
  if (!server || !env.TMUX_PANE) return false;
  let panes: string[];
  try {
    panes = execTmux(['list-panes', '-s', '-t', paneTarget(name), '-F', '#{pid} #{pane_id}'])
      .split('\n')
      .filter((line) => /^\d+ %\d+$/.test(line));
  } catch {
    return false;
  }
  return panes.length > 0 && !panes.includes(`${server} ${env.TMUX_PANE}`);
}

/** Sends each client of the session back to the session it came from, or detaches it: what a session does before it ends. */
export function releaseClients(name: string): void {
  let clients: string;
  try {
    clients = execTmux(['list-clients', '-t', `=${name}`, '-F', '#{client_name}']);
  } catch {
    return;
  }
  for (const client of clients.split('\n').filter(Boolean)) {
    // It has no session to go back to unless it came by switch-client.
    if (!tmuxSays(['switch-client', '-c', client, '-l'])) tmuxSays(['detach-client', '-t', client]);
  }
}

/** The last lines on the session's screen, with no control characters; none when it cannot be read. */
export function screenTail(name: string, count = 20): string[] {
  let screen: string;
  try {
    screen = execTmux(['capture-pane', '-p', '-J', '-S', '-200', '-t', paneTarget(name)]);
  } catch {
    return [];
  }
  const lines = screen.split('\n').map((line) => plain(line).trimEnd());
  // What tmux itself writes under a command that ended.
  return lines.filter((line) => line !== '' && !line.startsWith('Pane is dead (')).slice(-count);
}

/**
 * The start command of each pane of the session `name`: `[]` when tmux answered but a pane has none (a plain shell,
 * `tmux new -s <name>`, which is not rein's), and `undefined` when the read itself failed, so a caller can tell the
 * two apart (a doubtful read is not a nameless session). `.filter(Boolean)` drops the empty line tmux prints for a
 * pane with no command.
 */
export function paneStartCommands(name: string): string[] | undefined {
  try {
    return execTmux(['list-panes', '-s', '-t', paneTarget(name), '-F', '#{pane_start_command}']).split('\n').filter(Boolean);
  } catch {
    return undefined;
  }
}

export function attachCommand(name: string, socket?: string): string {
  return ['tmux', ...serverArgs(socket).map(shellQuote), 'attach', '-t', name].join(' ');
}
