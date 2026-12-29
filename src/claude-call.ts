/**
 * One question to a model with nothing around it: `claude` with no tools, none of the project's or the user's settings,
 * hooks, skills or servers, in an empty folder of its own, so that no `CLAUDE.md` reaches the question. The review of the
 * memory (ADR 0026, section 3) and the reading copies (ADR 0034, section 5) ask this way.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Where and as whom `claude` runs: the account and profile of the session or terminal that asks. */
export interface Caller {
  program: string;
  env: NodeJS.ProcessEnv;
  /** `--settings` that keep the connection of that session, as the user's own settings are not read. */
  settings?: object;
}

/** The arguments of such a call to `model`, with those that are the question's own. */
export function callArgs(caller: Caller, model: string, own: readonly string[]): string[] {
  return [
    '-p', '--model', model, '--no-session-persistence',
    '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands',
    ...own,
    ...(caller.settings ? ['--settings', JSON.stringify(caller.settings)] : []),
  ];
}

export interface Call {
  args: readonly string[];
  /** The question, given on standard input. */
  input: string;
  timeoutMs: number;
  /** An answer longer than this ends the call. */
  maxBytes: number;
  /** Ends the call at once. */
  stop?: AbortSignal;
}

/** What `claude` printed. It throws when it ended badly, late or with too much. */
export function callClaude(caller: Caller, { args, input, timeoutMs, maxBytes, stop }: Call): Promise<string> {
  const cwd = mkdtempSync(join(tmpdir(), 'rein-call-'));
  const done = new Promise<string>((resolve, reject) => {
    const child = spawn(caller.program, args, { cwd, env: caller.env, stdio: ['pipe', 'pipe', 'ignore'], timeout: timeoutMs, killSignal: 'SIGKILL', signal: stop });
    const chunks: Buffer[] = [];
    let bytes = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      bytes += chunk.length;
      if (bytes > maxBytes) child.kill('SIGKILL');
    });
    // A `claude` that ends before it has read the question: its exit says why.
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code !== 0) return reject(new Error(signal ? `claude did not answer in time, or said too much (${signal})` : `claude ended with ${code}`));
      // Whole, since a chunk can end inside a letter.
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    child.stdin.end(input);
  });
  return done.finally(() => rmSync(cwd, { recursive: true, force: true }));
}
