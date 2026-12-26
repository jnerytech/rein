/**
 * Says that a newer rein is out, in the menu and at the start of a single session. What is said comes from the answer the
 * npm registry gave before, kept in rein's state folder: the start never waits for the network. The registry is asked at
 * most once a day, by a small program that runs beside the command (`update-check.ts`). rein never updates itself.
 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { updateNoticeEnabled } from './command.js';
import { insideSession } from './connection.js';
import { safeRead, writeJsonAtomic } from './fs-util.js';
import { reinStateDir } from './locations.js';

const ADDRESS = 'https://registry.npmjs.org/-/package/@jnerytech/rein/dist-tags';
const DAY_MS = 24 * 60 * 60_000;

/** When the registry was last asked, and when the user was last told. */
interface Times {
  askedAt?: number;
  shownAt?: number;
}

export interface UpdatePorts {
  env: NodeJS.ProcessEnv;
  now: number;
  /** Starts the question to the registry, whose answer goes in `file`. */
  ask: (file: string) => void;
}

/** The three numbers of a plain version; undefined for anything else, a version for testing included. */
function numbersOf(version: string): number[] | undefined {
  return /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version) ? version.split('.').map(Number) : undefined;
}

export function isNewer(latest: string, installed: string): boolean {
  const [a, b] = [numbersOf(latest), numbersOf(installed)];
  if (!a || !b) return false;
  const at = a.findIndex((part, i) => part !== b[i]);
  return at !== -1 && a[at]! > b[at]!;
}

/** Whether a day has passed since `at`. A time that is missing or still to come counts as long ago. */
const isDue = (at: unknown, now: number): boolean => typeof at !== 'number' || at > now || now - at >= DAY_MS;

function textOf(file: string): string | undefined {
  const read = safeRead(file);
  return 'text' in read ? read.text : undefined;
}

function timesOf(file: string): Times {
  try {
    const value: unknown = JSON.parse(textOf(file) ?? '{}');
    return typeof value === 'object' && value !== null ? (value as Times) : {};
  } catch {
    return {};
  }
}

/** Starts the program that asks. It has no variable of the terminal's, holds no terminal, and outlives a command that ends first. */
function askBeside(file: string): void {
  // Windows opens no connection without this one.
  const env = process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
  const child = spawn(process.execPath, [fileURLToPath(new URL('./update-check.js', import.meta.url)), file, ADDRESS], { cwd: dirname(file), detached: true, env, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

/**
 * The newer version to tell the user of, at most once a day, or undefined. Asks the registry when a day has passed since
 * the last time. Nothing is asked or told with `REIN_UPDATE_NOTICE=off`, in an agent's session or a CI, and nothing here
 * stops a start: without a folder to write in, it is as if there were no news.
 */
export function newerVersion(installed: string, { env = process.env, now = Date.now(), ask = askBeside }: Partial<UpdatePorts> = {}): string | undefined {
  if (!updateNoticeEnabled(env) || insideSession(env) || env.CI) return undefined;
  const dir = join(reinStateDir(env), 'update');
  const timesFile = join(dir, 'times.json');
  const latestFile = join(dir, 'latest');
  try {
    let times = timesOf(timesFile);
    const latest = textOf(latestFile);
    if (isDue(times.askedAt, now)) {
      // Before it asks: a day passes after a failure too.
      times = { ...times, askedAt: now };
      writeJsonAtomic(timesFile, times);
      ask(latestFile);
    }
    if (latest === undefined || !isNewer(latest, installed) || !isDue(times.shownAt, now)) return undefined;
    writeJsonAtomic(timesFile, { ...times, shownAt: now });
    return latest;
  } catch {
    return undefined;
  }
}
