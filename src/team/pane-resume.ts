/**
 * Brings back a member's Claude Code that Ctrl+Z suspended in its tmux pane (ADR 0005). No shell is there to type
 * `fg` in, and the kernel discards the stop: Claude Code gives the terminal back in line mode and waits for a
 * SIGCONT that nobody sends. rein, its parent there, reads the mode of the pane's terminal and sends it.
 * In a shell, Ctrl+Z stops rein with Claude Code, so nothing here runs until the person brings both back.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { programPath } from '../program-path.js';

/** Between two looks at the terminal. */
export const CHECK_MS = 5_000;
/** After a SIGCONT, to see Claude Code take the terminal again before it can be suspended once more. */
export const AFTER_MS = 1_000;

export type TerminalMode = 'raw' | 'line';

/**
 * The mode of the terminal on rein's standard input, by `stty`; undefined where that cannot be told. rein works in the
 * member's worktree, so `stty` is taken only from a folder `PATH` names in full.
 */
export function readTerminalMode(env: NodeJS.ProcessEnv = process.env): Promise<TerminalMode | undefined> {
  const program = programPath('stty', env);
  if (program === undefined) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const stty = spawn(program, ['-a'], { env, stdio: ['inherit', 'pipe', 'ignore'], timeout: CHECK_MS });
    let out = '';
    stty.stdout?.on('data', (chunk) => (out += String(chunk)));
    stty.on('error', () => resolve(undefined));
    stty.on('close', (code) => resolve(code === 0 ? modeOf(out) : undefined));
  });
}

export function modeOf(stty: string): TerminalMode | undefined {
  const flag = /(?:^|\s)(-?)icanon(?=\s|;|$)/.exec(stty);
  if (!flag) return undefined;
  return flag[1] ? 'raw' : 'line';
}

/**
 * Watches the terminal while `claude` runs, and returns what stops the watch. SIGCONT goes to that process alone,
 * after two looks in a row find line mode, once for each time: a claude that never took the terminal is still
 * starting, and one that is ending has left before the second look. A terminal that cannot be read ends the watch.
 */
export function resumeSuspended(claude: Pick<ChildProcess, 'kill'>, read: () => Promise<TerminalMode | undefined> = () => readTerminalMode()): () => void {
  let timer: NodeJS.Timeout;
  let over = false;
  let taken = false;
  let inLineMode = 0;
  const look = async (): Promise<void> => {
    const mode = await read();
    if (over || mode === undefined) return;
    if (mode === 'raw') {
      taken = true;
      inLineMode = 0;
    } else if (taken && ++inLineMode === 2) {
      claude.kill('SIGCONT');
      taken = false;
      inLineMode = 0;
      return next(AFTER_MS);
    }
    next(CHECK_MS);
  };
  const next = (ms: number): void => {
    timer = setTimeout(() => void look(), ms);
    timer.unref();
  };
  next(CHECK_MS);
  return () => {
    over = true;
    clearTimeout(timer);
  };
}
