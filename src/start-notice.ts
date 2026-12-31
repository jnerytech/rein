/**
 * What an isolated start says at a terminal (ADR 0036, note of 2026-12-30): only what the last start of the project did not say.
 * What was said is kept as hashes, beside the list of `rein bring`, where no session's file tool writes, and only once the start
 * went on: a start that is refused or cancelled says it all again, as does a file that cannot be believed.
 */
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bringDir } from './bring.js';
import { forwardsFlag } from './command.js';
import { safeRead, writeFileAtomic } from './fs-util.js';
import { onlyTheirs, outOfTheRepository } from './own-file.js';

/** Whether a start says little: somebody is at the terminal. With `-p` or `--print-cmd`, or without a terminal, it says it all. */
export const atTerminal = (passthrough: readonly string[], printCmd = false): boolean =>
  !printCmd && Boolean(process.stdin.isTTY && process.stderr.isTTY) && !forwardsFlag([...passthrough], '-p', '--print');

/** What a start of a project says, or could say. */
export interface Said {
  /** A fact a line, in English whatever the language of the start: another language is no news. */
  lines: readonly string[];
  /** The names of the person's guards that come into the sessions. */
  guards: readonly string[];
}

/** What the last start did not say, by position, the guards it had that this one does not, and those it did not have. */
export interface News {
  lines: boolean[];
  gone: string[];
  added: string[];
}

interface Kept {
  lines: string[];
  guards: string[];
}

const MOST_OF_A_FILE = 256 * 1024;
const hashOf = (line: string): string => createHash('sha256').update(line).digest('hex');
const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');
const saidFile = (cwd: string, env: NodeJS.ProcessEnv): string => join(bringDir(cwd, env), 'said.json');

function read(cwd: string, env: NodeJS.ProcessEnv): Kept | undefined {
  try {
    const file = saidFile(cwd, env);
    if (!outOfTheRepository(cwd, file) || !onlyTheirs(file)) return undefined;
    const found = safeRead(file, MOST_OF_A_FILE);
    const data = 'text' in found ? (JSON.parse(found.text) as Partial<Kept>) : {};
    return texts(data.lines) && texts(data.guards) ? { lines: data.lines, guards: data.guards } : undefined;
  } catch {
    return undefined;
  }
}

function write(cwd: string, env: NodeJS.ProcessEnv, kept: Kept): void {
  try {
    const file = saidFile(cwd, env);
    if (!outOfTheRepository(cwd, file)) return;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, `${JSON.stringify(kept)}\n`, 0o600);
  } catch {
    // What cannot be kept is said again at the next start.
  }
}

let pending: (() => void) | undefined;

/**
 * What of `said` is new since the last start of the project of `cwd`; undefined where rein has nothing to compare with, and then
 * it is all said. It is kept once `started` says that this start went on.
 */
export function newsOf(cwd: string, env: NodeJS.ProcessEnv, said: Said): News | undefined {
  const before = read(cwd, env);
  const lines = said.lines.map(hashOf);
  pending = () => write(cwd, env, { lines, guards: [...said.guards] });
  if (!before) return undefined;
  const without = (names: readonly string[], others: readonly string[]): string[] => names.filter((name) => !others.includes(name));
  return { lines: lines.map((line) => !before.lines.includes(line)), gone: without(before.guards, said.guards), added: without(said.guards, before.guards) };
}

/** The start whose lines were said went on: they count as said. */
export function started(): void {
  pending?.();
  pending = undefined;
}
