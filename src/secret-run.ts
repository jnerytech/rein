/**
 * Runs the command of `rein secret run` with the values in its environment and takes them out of what it prints
 * (ADR 0037). No shell reads the words. Standard input is the command's; its output and errors are pipes. On Windows a
 * batch file such as `npm.cmd` needs `cmd.exe`, which gets the words as variables, so none of them is a command.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { constants } from 'node:os';
import { win32 } from 'node:path';
import type { Readable } from 'node:stream';
import { findProgram, system32 } from './editor-command.js';
import { isFull, programPath } from './program-path.js';
import { masker, type Hidden } from './secret-mask.js';

export interface Start {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  windowsVerbatimArguments?: boolean;
}

/** `missing`: there is no such program; `argument`: a batch file cannot be given one of the words. */
export type StartProblem = 'missing' | 'argument';

/** `word` with the backslashes at its end doubled: before the closing quote, one would take the quote with it. */
function beforeQuote(word: string): string {
  let start = word.length;
  // 0x5c is the backslash.
  while (word.codePointAt(start - 1) === 0x5c) start--;
  return word + word.slice(start);
}

const onDisk = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** The words as `cmd.exe` runs a batch file: each in a variable of its own, put in once and between quotes. */
function batch(program: string, args: readonly string[], env: NodeJS.ProcessEnv): Start | StartProblem {
  if (args.some((arg) => /["\p{Cc}]/u.test(arg))) return 'argument';
  const child = { ...env };
  for (const key of Object.keys(child)) if (/^REIN_RUN_\d+$/i.test(key)) delete child[key];
  const words = [program, ...args].map((word, i) => {
    // A variable set to nothing is no variable.
    if (!word) return '""';
    child[`REIN_RUN_${i}`] = beforeQuote(word);
    return `"%REIN_RUN_${i}%"`;
  });
  return { command: win32.join(system32(env), 'cmd.exe'), args: ['/d', '/v:off', '/s', '/c', `"${words.join(' ')}"`], env: child, windowsVerbatimArguments: true };
}

/**
 * What to start for `words` with `env`, which holds the values. The program is looked up with `own`, rein's own
 * environment, so a `PATH` of a `.env` chooses none.
 */
export function startOf(
  [name = '', ...args]: readonly string[],
  env: NodeJS.ProcessEnv,
  own: NodeJS.ProcessEnv,
  cwd: string,
  platform: NodeJS.Platform = process.platform,
  isFile: (path: string) => boolean = onDisk,
): Start | StartProblem {
  if (platform !== 'win32') {
    const command = name.includes('/') ? name : programPath(name, own, platform);
    return command === undefined ? 'missing' : { command, args, env };
  }
  const asked = /[\\/]/.test(name) && !isFull(name) ? win32.resolve(cwd, name) : name;
  const program = findProgram(asked, own, isFile);
  if (program === undefined) return 'missing';
  return /\.(bat|cmd)$/i.test(program) ? batch(program, args, env) : { command: program, args, env };
}

export interface Ports {
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
}

/** `from` to `to` without the values, no faster than `to` takes it. */
function pass(from: Readable, to: NodeJS.WritableStream, hidden: readonly Hidden[]): void {
  const mask = masker(hidden);
  const write = (bytes: Buffer): void => {
    if (!bytes.length || to.write(bytes)) return;
    from.pause();
    to.once('drain', () => from.resume());
  };
  from.on('data', (piece: Buffer) => write(mask.push(piece)));
  from.on('end', () => write(mask.end()));
  // Whoever read the output is gone, as with `| head`: the command finds its pipe closed, as it would without rein.
  to.on('error', () => from.destroy());
}

/** How the command ended: its exit code, or the signal that ended it. */
export interface Ended {
  code: number;
  signal?: NodeJS.Signals;
  /** The system's code when the program could not be started. */
  error?: string;
}

const PASSED_ON = ['SIGINT', 'SIGQUIT', 'SIGTERM', 'SIGHUP'] as const;

/** The exit code a shell gives for a command a signal ended. */
export const codeOf = (signal: NodeJS.Signals): number => 128 + (constants.signals[signal] ?? 0);

export function runHidden({ command, args, env, windowsVerbatimArguments }: Start, hidden: readonly Hidden[], ports: Ports = process): Promise<Ended> {
  return new Promise((resolve) => {
    const failed = (code = 'ERR'): void => resolve({ code: code === 'ENOENT' ? 127 : 126, error: code });
    let child: ChildProcess;
    try {
      child = spawn(command, args, { env, stdio: ['inherit', 'pipe', 'pipe'], windowsVerbatimArguments });
    } catch (err) {
      // The code only: Node's message of a refused start may repeat what is in the environment.
      return failed((err as NodeJS.ErrnoException).code);
    }
    pass(child.stdout!, ports.stdout, hidden);
    pass(child.stderr!, ports.stderr, hidden);
    const forward = (signal: NodeJS.Signals): void => {
      // The command ended and something it started still holds the pipes: a second signal stops the wait.
      if (child.exitCode !== null || child.signalCode !== null) {
        child.stdout!.destroy();
        child.stderr!.destroy();
        return;
      }
      // A key pressed in a terminal reaches the command too: passed on, it would get it twice.
      const typed = (signal === 'SIGINT' || signal === 'SIGQUIT') && Boolean(process.stdin.isTTY);
      if (!typed) child.kill(signal);
    };
    const over = (ended: Ended): void => {
      for (const signal of PASSED_ON) process.off(signal, forward);
      resolve(ended);
    };
    for (const signal of PASSED_ON) process.on(signal, forward);
    child.on('error', (err: NodeJS.ErrnoException) => {
      for (const signal of PASSED_ON) process.off(signal, forward);
      failed(err.code);
    });
    child.on('close', (code, signal) => over(signal ? { code: codeOf(signal), signal } : { code: code ?? 1 }));
  });
}
