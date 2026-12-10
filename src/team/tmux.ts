import { execFileSync, spawnSync } from 'node:child_process';
import { UsageError } from '../args.js';

function tmux(args: string[]): string {
  return execFileSync('tmux', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function hasTmux(): boolean {
  return spawnSync('tmux', ['-V'], { stdio: 'ignore' }).status === 0;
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
function paneTarget(name: string): string {
  return `=${name}:`;
}

export function hasSession(name: string): boolean {
  return spawnSync('tmux', ['has-session', '-t', `=${name}`], { stdio: 'ignore' }).status === 0;
}

/** The `tmux` arguments that start `command` in a new detached session (what `newDetachedSession` runs). */
export function newSessionArgs(name: string, cwd: string, command: string[], env: Record<string, string> = {}): string[] {
  const envArgs = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  return ['new-session', '-d', '-s', name, '-c', cwd, '-x', '200', '-y', '50', ...envArgs, '--', ...command];
}

/** The `tmux` arguments that keep a session's pane open after its command exits. */
export function remainOnExitArgs(name: string): string[] {
  return ['set-option', '-t', paneTarget(name), 'remain-on-exit', 'on'];
}

/**
 * Starts `command` in a new detached tmux session. The pane stays open after the command exits
 * (remain-on-exit), so a crash leaves its output visible. Returns false when a session with that
 * name already exists (e.g. another rein started it a moment ago): the name works as a lock.
 */
export function newDetachedSession(name: string, cwd: string, command: string[], env: Record<string, string> = {}): boolean {
  try {
    tmux(newSessionArgs(name, cwd, command, env));
  } catch (err) {
    if (/duplicate session/.test(String((err as { stderr?: unknown }).stderr ?? ''))) return false;
    throw err;
  }
  try {
    tmux(remainOnExitArgs(name));
  } catch {
    // The command may already have exited; the session is gone and status will say so.
  }
  return true;
}

/** True when the session's pane has exited (kept only because of remain-on-exit). */
export function isPaneDead(name: string): boolean {
  try {
    return tmux(['display-message', '-p', '-t', paneTarget(name), '#{pane_dead}']).trim() === '1';
  } catch {
    return true;
  }
}

/** The `tmux` arguments that end a session (what `killSession` runs). */
export function killSessionArgs(name: string): string[] {
  return ['kill-session', '-t', `=${name}`];
}

export function killSession(name: string): boolean {
  return spawnSync('tmux', killSessionArgs(name), { stdio: 'ignore' }).status === 0;
}

/** Opens a session in this terminal: switch-client inside tmux, attach outside. */
export function attachSession(name: string, env: NodeJS.ProcessEnv = process.env): number {
  const args = env.TMUX ? ['switch-client', '-t', `=${name}`] : ['attach-session', '-t', `=${name}`];
  return spawnSync('tmux', args, { stdio: 'inherit' }).status ?? 1;
}

export function attachCommand(name: string): string {
  return `tmux attach -t ${name}`;
}
