/**
 * The status line of a team's session while a quota limit is on (ADR 0013, decision 2). Claude Code pipes
 * it a JSON with the account's usage windows; it keeps the numbers in `<run>/quota/<member>.json` and
 * prints the line the person sees: the output of the status line command in the team's Claude Code folder,
 * when it has one (2 seconds to answer), else `quota 5h 62/80 · 7d 31/60`. A project's own status line is
 * never run: it comes from a repository, outside Claude Code's trust check.
 *
 * Standalone, run from `dist/hooks/quota-meter.js` with the run's quota folder, the member's name, the limits,
 * the Claude Code folder, the samples file, for a team with a ceiling in dollars whether the session's price is known,
 * and the team's language when it is Portuguese, as arguments (no environment variable, which a project could set). It never prints its input or an error:
 * the text it prints is its own.
 */
import { spawn } from 'node:child_process';
import { closeSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPlain, replaceFile, safeRead, writeNewFile } from '../fs-util.js';
import { programPath } from '../program-path.js';
import { updateSpend } from '../spend-file.js';
import { addClaudeReading, MAX_READING_AGE_MS, parseLimits, parseReading, QUOTA_WINDOWS, readingFromStatusLine, type QuotaOptions, type QuotaReading, type QuotaWindow } from '../shared/quota.js';
import { noteAmount } from '../quota-marks.js';

/** How long the user's own status line command may take. */
const CHAIN_MS = 2000;
/** The most of its output that is shown. */
const CHAIN_MAX_BYTES = 4096;
/** The samples file stops growing here. */
const SAMPLES_MAX_BYTES = 5 * 1024 * 1024;
const MEMBER = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** The words of the line, here and not in `src/texts`: it is drawn every few seconds, so it loads little. `none` is for a JSON with nothing to keep. */
export const LINE_WORDS = {
  en: { quota: 'quota', none: 'quota: no reading yet' },
  'pt-BR': { quota: 'cota', none: 'cota: ainda sem leitura' },
} as const;
type LineLang = keyof typeof LINE_WORDS;

const READING_KEY = { '5h': 'fiveHour', '7d': 'sevenDay' } as const;

export interface MeterArgs {
  dir: string;
  member: string;
  limits: QuotaOptions['limits'];
  /** The team's Claude Code folder, whose `settings.json` may have a status line of the person's own. */
  profile?: string;
  samples?: string;
  /** Given only for a team with a ceiling in dollars: `unpriced` where the price of the session's model is not known. */
  spend?: 'usd' | 'unpriced';
  lang: LineLang;
}

const lineLang = (lang: string | undefined): LineLang => (lang === 'pt-BR' ? 'pt-BR' : 'en');

/** `argv` after the script: quota folder, member, limits (`5h=80,7d=60`), Claude Code folder, samples file (empty: none), `usd` or `unpriced` (empty: neither), and `pt-BR` for a line in Portuguese. */
export function meterArgs(argv: string[]): MeterArgs | undefined {
  // `-` stands for no value: on Windows the status line has no empty word (team/quota.ts).
  const [dir, member, limits = '', profile = '', samples = '', spend = '', lang = ''] = argv.map((word) => (word === '-' ? '' : word));
  if (!dir || !isAbsolute(dir) || !member || !MEMBER.test(member)) return undefined;
  let parsed: QuotaOptions['limits'] = {};
  try {
    for (const [window, limit] of Object.entries(parseLimits(limits))) if (limit !== null && limit !== undefined) parsed[window as QuotaWindow] = limit;
  } catch {
    parsed = {};
  }
  return { dir, member, limits: parsed, ...(profile ? { profile } : {}), ...(samples ? { samples } : {}), ...(spend === 'usd' || spend === 'unpriced' ? { spend } : {}), lang: lineLang(lang) };
}

/** Writes the reading through a temporary file and a rename, so no reader sees half of it. False when it could not. */
export function writeReading(dir: string, member: string, reading: QuotaReading): boolean {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat === undefined) mkdirSync(dir, { recursive: true, mode: 0o700 });
  else if (!stat.isDirectory()) return false;
  const tmp = join(dir, `.${member}.${process.pid}.tmp`);
  try {
    // A link put at the temporary name is removed first, and `writeNewFile` refuses to follow one made since.
    rmSync(tmp, { force: true });
    writeNewFile(tmp, JSON.stringify(reading), 0o600);
    replaceFile(tmp, join(dir, `${member}.json`));
    return true;
  } catch {
    rmSync(tmp, { force: true });
    return false;
  }
}

/** The reading a member's file holds, or undefined. */
export function readReading(dir: string, member: string): QuotaReading | undefined {
  const read = safeRead(join(dir, `${member}.json`));
  return 'text' in read ? parseReading(read.text) : undefined;
}

/** The dollars the team spent as the files show: the highest `costUsd` of each session id, summed. */
function teamCost(dir: string, own: QuotaReading, member: string): number {
  const bySession = new Map<string, number>();
  const add = (key: string, cost: number | undefined): void => {
    if (cost !== undefined) bySession.set(key, Math.max(bySession.get(key) ?? 0, cost));
  };
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.json') && name !== `${member}.json`);
  } catch {
    // No other file.
  }
  for (const name of names) {
    const read = safeRead(join(dir, name));
    const reading = 'text' in read ? parseReading(read.text) : undefined;
    if (reading) add(reading.session ?? `file:${name}`, reading.costUsd);
  }
  add(own.session ?? `file:${member}.json`, own.costUsd);
  return [...bySession.values()].reduce((sum, cost) => sum + cost, 0);
}

/**
 * Adds a line to the samples file for each window whose share changed since this member's last reading:
 * time, window, share, reset and the team's dollars. Numbers only, for fitting the margins to real use;
 * it stops growing at 5 MB.
 */
export function recordSamples(samples: string, dir: string, member: string, before: QuotaReading | undefined, now: QuotaReading): void {
  try {
    if ((statSync(samples, { throwIfNoEntry: false })?.size ?? 0) >= SAMPLES_MAX_BYTES) return;
    const lines: string[] = [];
    for (const window of QUOTA_WINDOWS) {
      const seen = now[READING_KEY[window]];
      if (!seen || before?.[READING_KEY[window]]?.pct === seen.pct) continue;
      lines.push(JSON.stringify({ t: now.at, window, pct: seen.pct, resetsAt: seen.resetsAt, usd: Math.round(teamCost(dir, now, member) * 100) / 100 }));
    }
    if (lines.length) {
      const fd = openPlain(samples, 'append', 0o600);
      try {
        writeSync(fd, `${lines.join('\n')}\n`);
      } finally {
        closeSync(fd);
      }
    }
  } catch {
    // Calibration data is best effort.
  }
}

/** The short line: each window with a limit, its share and its limit. */
export function shortLine(reading: QuotaReading, limits: QuotaOptions['limits'], lang: LineLang = 'en'): string {
  const parts = QUOTA_WINDOWS.filter((window) => limits[window] !== undefined).map((window) => {
    const seen = reading[READING_KEY[window]];
    return `${window} ${seen ? Math.round(seen.pct) : '–'}/${limits[window]}`;
  });
  return parts.length ? `${LINE_WORDS[lang].quota} ${parts.join(' · ')}` : LINE_WORDS[lang].none;
}

/** The command of the status line in the team's Claude Code folder, or undefined. Only the `command` type counts. */
export function userStatusLine(profile: string | undefined): string | undefined {
  if (!profile) return undefined;
  const read = safeRead(join(profile, 'settings.json'), 256 * 1024);
  if (!('text' in read)) return undefined;
  try {
    const line = (JSON.parse(read.text.replace(/^\uFEFF/, '')) as { statusLine?: { type?: unknown; command?: unknown } } | null)?.statusLine;
    return line?.type === 'command' && typeof line.command === 'string' && line.command.trim() ? line.command : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Runs the person's own status line with the same input, in a group of its own so that a command that does
 * not end in `ms` (`CHAIN_MS`; a test gives more on a slow machine) is killed with what it started. Its output,
 * or undefined when it failed or was empty.
 */
export function chain(command: string, input: string, ms = CHAIN_MS): Promise<string | undefined> {
  return new Promise((done) => {
    // Never a `sh` of the session's folder. Node's own shell is this one on Linux and macOS.
    const shell = process.platform === 'win32' ? programPath('sh') : '/bin/sh';
    if (shell === undefined) return done(undefined);
    const child = spawn(shell, ['-c', command], { stdio: ['pipe', 'pipe', 'ignore'], detached: true });
    let out = '';
    let finished = false;
    const finish = (text: string | undefined): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done(text?.trim() ? text.replace(/(?<!\n)\n+$/, '') : undefined);
    };
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        // Already gone.
      }
      finish(undefined);
    }, ms);
    child.stdout.on('data', (chunk: Buffer) => {
      if (out.length < CHAIN_MAX_BYTES) out += chunk.toString('utf8');
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('error', () => finish(undefined));
    child.on('close', (code) => finish(code === 0 ? out.slice(0, CHAIN_MAX_BYTES) : undefined));
  });
}

/** Keeps what this session has cost, for a team with a ceiling in dollars. Best effort, as the reading is. */
function keepSpend({ dir, member, spend }: MeterArgs, { session, costUsd, fiveHour, sevenDay }: QuotaReading): void {
  if (!spend || session === undefined || costUsd === undefined) return;
  try {
    const saved = updateSpend(dir, member, (sessions) => addClaudeReading(sessions, session, costUsd, { window: Boolean(fiveHour ?? sevenDay), priced: spend === 'usd' }));
    if (saved) noteAmount(dir, member, session, Date.now());
  } catch {
    // The line is still printed.
  }
}

/** The status line for `input` (the JSON Claude Code pipes in): keeps the reading and returns the text to print. */
export async function meter(argv: string[], input: string, chainMs = CHAIN_MS): Promise<string> {
  const args = meterArgs(argv);
  let reading: QuotaReading | undefined;
  try {
    reading = readingFromStatusLine(JSON.parse(input), Date.now());
  } catch {
    reading = undefined;
  }
  // With a ceiling in dollars alone there is no window to show: the person's own line, or nothing.
  const none = args?.spend !== undefined && Object.keys(args.limits).length === 0;
  if (!args || !reading) return none ? '' : LINE_WORDS[args?.lang ?? 'en'].none;
  keepSpend(args, reading);
  try {
    const before = readReading(args.dir, args.member);
    // The first render of a session has no `rate_limits`. The file of a reading that is under ten minutes old
    // stays as it is, with its own time: a reading never gets the time of now, so it cannot look fresh for long.
    const keeps = !reading.fiveHour && !reading.sevenDay && before && (before.fiveHour || before.sevenDay) && reading.at - before.at <= MAX_READING_AGE_MS && before.at <= reading.at;
    if (keeps && before) reading = before;
    else if (writeReading(args.dir, args.member, reading) && args.samples) recordSamples(args.samples, args.dir, args.member, before, reading);
  } catch {
    // The line is still printed.
  }
  const own = userStatusLine(args.profile);
  return (own ? await chain(own, input, chainMs) : undefined) ?? (none ? '' : shortLine(reading, args.limits, args.lang));
}

async function main(): Promise<void> {
  // Runs alone, so it says it itself (src/program-lookup.ts): on Windows, a program's name is looked up in PATH only.
  if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath ??= '1';
  const chunks: Buffer[] = [];
  let size = 0;
  await new Promise<void>((done) => {
    process.stdin.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= 1024 * 1024) chunks.push(chunk);
    });
    process.stdin.on('end', () => done());
    process.stdin.on('error', () => done());
  });
  process.stdout.write(`${await meter(process.argv.slice(2), Buffer.concat(chunks).toString('utf8'))}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
  process.exit(0);
}
