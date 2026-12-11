import { execFileSync, spawnSync } from 'node:child_process';
import { UsageError } from '../args.js';
function tmux(args) {
    return execFileSync('tmux', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
export function hasTmux() {
    return spawnSync('tmux', ['-V'], { stdio: 'ignore' }).status === 0;
}
export function requireTmux() {
    if (!hasTmux()) {
        throw new UsageError('rein teams run members in tmux, which is not installed. Install it (e.g. sudo apt install tmux).');
    }
}
/**
 * Target for window and pane commands in the session named exactly `name`. A bare `=name` is read
 * as a window name there and fails ("no such window"); the trailing colon makes it a session.
 */
function paneTarget(name) {
    return `=${name}:`;
}
export function hasSession(name) {
    return spawnSync('tmux', ['has-session', '-t', `=${name}`], { stdio: 'ignore' }).status === 0;
}
/** The `tmux` arguments that start `command` in a new detached session (what `newDetachedSession` runs). */
export function newSessionArgs(name, cwd, command, env = {}) {
    const envArgs = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
    return ['new-session', '-d', '-s', name, '-c', cwd, '-x', '200', '-y', '50', ...envArgs, '--', ...command];
}
/** The `tmux` arguments that keep a session's pane open after its command exits. */
export function remainOnExitArgs(name) {
    return ['set-option', '-t', paneTarget(name), 'remain-on-exit', 'on'];
}
/**
 * Starts `command` in a new detached tmux session. The pane stays open after the command exits
 * (remain-on-exit), so a crash leaves its output visible. Returns false when a session with that
 * name already exists (e.g. another rein started it a moment ago): the name works as a lock.
 */
export function newDetachedSession(name, cwd, command, env = {}) {
    try {
        tmux(newSessionArgs(name, cwd, command, env));
    }
    catch (err) {
        if (/duplicate session/.test(String(err.stderr ?? '')))
            return false;
        throw err;
    }
    try {
        tmux(remainOnExitArgs(name));
    }
    catch {
        // The command may already have exited; the session is gone and status will say so.
    }
    return true;
}
/** True when the session's pane has exited (kept only because of remain-on-exit). */
export function isPaneDead(name) {
    try {
        return tmux(['display-message', '-p', '-t', paneTarget(name), '#{pane_dead}']).trim() === '1';
    }
    catch {
        return true;
    }
}
/** The `tmux` arguments that end a session (what `killSession` runs). */
export function killSessionArgs(name) {
    return ['kill-session', '-t', `=${name}`];
}
/** `s` as one argument of a command tmux parses itself (if-shell's commands): double-quoted. */
function tmuxCommandArg(s) {
    return `"${s.replace(/[\\"$]/g, '\\$&')}"`;
}
/**
 * The `tmux` arguments that end a session only if its pane is dead, in one tmux command, so a
 * session started again under the same name meanwhile is never killed. The other branch fails
 * (exit 1), as tmux does for a missing session: exit 0 means it was closed.
 */
export function killIfDeadArgs(name) {
    return ['if-shell', '-F', '-t', paneTarget(name), '#{pane_dead}', `kill-session -t ${tmuxCommandArg(`=${name}`)}`, 'run-shell "exit 1"'];
}
/** Ends the session if its pane is dead; says whether it did. */
export function killSessionIfDead(name) {
    return spawnSync('tmux', killIfDeadArgs(name), { stdio: 'ignore' }).status === 0;
}
export function killSession(name) {
    return spawnSync('tmux', killSessionArgs(name), { stdio: 'ignore' }).status === 0;
}
/** Opens a session in this terminal: switch-client inside tmux, attach outside. */
export function attachSession(name, env = process.env) {
    const args = env.TMUX ? ['switch-client', '-t', `=${name}`] : ['attach-session', '-t', `=${name}`];
    return spawnSync('tmux', args, { stdio: 'inherit' }).status ?? 1;
}
export function attachCommand(name) {
    return `tmux attach -t ${name}`;
}
