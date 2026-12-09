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

export function hasSession(name: string): boolean {
  return spawnSync('tmux', ['has-session', '-t', `=${name}`], { stdio: 'ignore' }).status === 0;
}

/**
 * Starts `command` in a new detached tmux session. The pane stays open after the command exits
 * (remain-on-exit), so a crash leaves its output visible.
 */
export function newDetachedSession(name: string, cwd: string, command: string[], env: Record<string, string> = {}): void {
  const envArgs = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  tmux(['new-session', '-d', '-s', name, '-c', cwd, '-x', '200', '-y', '50', ...envArgs, '--', ...command]);
  try {
    tmux(['set-option', '-t', `=${name}`, 'remain-on-exit', 'on']);
  } catch {
    // The command may already have exited; the session is gone and status will say so.
  }
}

/** True when the session's pane has exited (kept only because of remain-on-exit). */
export function isPaneDead(name: string): boolean {
  try {
    return tmux(['display-message', '-p', '-t', `=${name}`, '#{pane_dead}']).trim() === '1';
  } catch {
    return true;
  }
}

export function killSession(name: string): boolean {
  return spawnSync('tmux', ['kill-session', '-t', `=${name}`], { stdio: 'ignore' }).status === 0;
}

/** Opens a session in this terminal: switch-client inside tmux, attach outside. */
export function attachSession(name: string, env: NodeJS.ProcessEnv = process.env): number {
  const args = env.TMUX ? ['switch-client', '-t', `=${name}`] : ['attach-session', '-t', `=${name}`];
  return spawnSync('tmux', args, { stdio: 'inherit' }).status ?? 1;
}

export function attachCommand(name: string): string {
  return `tmux attach -t ${name}`;
}
