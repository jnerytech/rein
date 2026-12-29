/**
 * `rein report` and `rein log` (ADR 0035). The report is one text file in the current folder, made of the versions in use
 * and of the log's lines, each checked again against what rein writes: a session with a shell may have written anything.
 * Nothing is sent.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import { claudeBin } from './claude-bin.js';
import { claudeVersion } from './claude-cli.js';
import { plain, readPlain, writeNewFile } from './fs-util.js';
import { claudeLines } from './report-claude.js';
import { ALL_BYTES, checkedLine, CLAUDE_BYTES, CLAUDE_DAYS, claudeLogOn, KEPT_DAYS, logFiles, logOn, logsDir, prepareLogs, startFields, stateLogsDir } from './log.js';
import { logState, projectLogsDir, setLogSwitch } from './log-place.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { programPath } from './program-path.js';
import { version } from './version.js';

export const REPORT_DAYS = 3;

export interface ReportContext {
  cwd: string;
  env: NodeJS.ProcessEnv;
  texts: MenuTexts['log'];
  out(line: string): void;
  now?: Date;
}

/** The version number in what `name` prints, and nothing else of it. */
function versionOf(name: string, flag: string, env: NodeJS.ProcessEnv): string {
  const program = programPath(name, env);
  if (program === undefined) return 'not found';
  const run = spawnSync(program, [flag], { encoding: 'utf8', timeout: 5_000 });
  // Not from the middle of a number, which would take quadratic time on a long one.
  return /(?<!\d)\d+\.\d+(\.\d+)?[a-z]?/.exec(run.stdout ?? '')?.[0] ?? 'unknown';
}

/** A side of the terminal, as the log's start line has it. */
const size = (value: unknown): string => (typeof value === 'number' ? String(value) : '?');

function header(context: ReportContext, now: Date): string[] {
  const { env } = context;
  const terminal = startFields([], env);
  return [
    'rein report',
    `made: ${now.toISOString().slice(0, 19)}Z`,
    `rein: ${version()}`,
    `claude code: ${claudeVersion(claudeBin(), 10_000) ?? 'unknown'}`,
    `node: ${process.versions.node}`,
    `git: ${versionOf('git', '--version', env)}`,
    `tmux: ${versionOf('tmux', '-V', env)}`,
    `system: ${process.platform} ${process.arch} ${/^[\d.]+/.exec(release())?.[0] ?? ''}`.trimEnd(),
    `terminal: ${String(terminal.term)}, ${size(terminal.cols)}x${size(terminal.rows)}, in tmux: ${terminal.tmux ? 'yes' : 'no'}`,
  ];
}

/** Whether `at` names a line of a file rein has: beside this one, built or not. */
const isOwnFile = (at: unknown): boolean => ['.js', '.ts'].some((ending) => existsSync(new URL(String(at).replace(/\.js:\d+$/, ending), import.meta.url)));

/** A name of the catalogue that is there and files that rein has: any other word in their place is dropped. */
function known(given: Record<string, unknown>): Record<string, unknown> {
  const line = Array.isArray(given.at) ? { ...given, at: given.at.filter(isOwnFile) } : given;
  if (typeof line.text !== 'string') return line;
  const [group = '', entry = ''] = line.text.split('.');
  const texts = MENU_TEXTS.en as unknown as Record<string, object>;
  if (Object.hasOwn(texts, group) && Object.hasOwn(texts[group]!, entry)) return line;
  const rest = { ...line };
  delete rest.text;
  return rest;
}

interface Read {
  lines: string[];
  kinds: Map<string, number>;
  dropped: number;
  days: string[];
}

/** The folder of logs of the project of `cwd`, asked here too: with the log off, the run did not look for it. */
const placeOf = (cwd: string, env: NodeJS.ProcessEnv): string => projectLogsDir(cwd, env) ?? logsDir(env);

/** Where the lines of a report come from: the project's folder, and the state folder's runs with no project. */
function places(cwd: string, env: NodeJS.ProcessEnv): string[] {
  return [...new Set([placeOf(cwd, env), stateLogsDir(env)])].filter((dir) => lstatSync(dir, { throwIfNoEntry: false })?.isDirectory());
}

/** The lines of a day's file that are lines of the log; the others are counted. */
function addLines(read: Read, text: string): void {
  for (const raw of text.split('\n')) {
    if (!raw) continue;
    let line: Record<string, unknown> | undefined;
    try {
      line = checkedLine(JSON.parse(raw));
    } catch {
      line = undefined;
    }
    if (line === undefined) {
      read.dropped++;
      continue;
    }
    const e = String(line.e);
    read.kinds.set(e, (read.kinds.get(e) ?? 0) + 1);
    read.lines.push(JSON.stringify(known(line)));
  }
}

/** The log's lines of the last `days` days, checked one by one. */
function readLog(cwd: string, env: NodeJS.ProcessEnv, days: number, now: Date): Read {
  const read: Read = { lines: [], kinds: new Map(), dropped: 0, days: [] };
  const oldest = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const files = places(cwd, env)
    .flatMap((dir) => logFiles(dir))
    .filter(({ day }) => day >= oldest)
    .sort((a, b) => a.day.localeCompare(b.day));
  for (const { day, file } of files) {
    let text: string;
    try {
      text = readPlain(file, ALL_BYTES).toString('utf8');
    } catch {
      continue;
    }
    if (!read.days.includes(day)) read.days.push(day);
    addLines(read, text);
  }
  // Each line starts with its time, so this is the order they happened in, whichever folder they are of.
  read.lines.sort((a, b) => (a < b ? -1 : 1));
  return read;
}

/** Writes the report of the last `days` days in the current folder, never over a file, and says what is in it. */
export function runReport(days: number, context: ReportContext, withClaude = false): void {
  const { texts, out, env } = context;
  const now = context.now ?? new Date();
  const kept = Math.min(Math.max(days, 1), KEPT_DAYS);
  const log = readLog(context.cwd, env, kept, now);
  const oldest = new Date(now.getTime() - (kept - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const claude = withClaude ? claudeLines(placeOf(context.cwd, env), oldest) : undefined;
  const file = join(context.cwd, `rein-report-${now.toISOString().slice(0, 19).replaceAll(/[-:]/g, '').replace('T', '-')}.txt`);
  const body = [...header(context, now), `log: ${logOn(env) ? 'on' : 'off'}`, `claude code log: ${claudeLogOn(env) ? 'on' : 'off'}`, `lines left out: ${log.dropped}`, '', ...log.lines, '', ...(claude ? ['claude code, lines of known kinds only:', ...claude.lines, ''] : [])].join('\n');
  writeNewFile(file, body, 0o600);
  const kinds = [...log.kinds].map(([kind, count]) => `${kind} ${count}`).join(', ');
  out(texts.written);
  out(`  ${plain(file)}`);
  if (log.days.length) out(texts.days(log.days.join(', ')));
  out(texts.lines(log.lines.length, kinds));
  if (log.dropped) out(texts.dropped(log.dropped));
  if (claude) out(texts.claudeTaken(claude.count, claude.sessions));
  out(texts.holds);
  out(texts.read);
  out(texts.public);
}

/** Kilobytes of `bytes`, at least one for a file that is there. */
const kilobytes = (bytes: number): number => Math.ceil(bytes / 1024);

/** `rein log` with `on` or `off` for both logs or one of them: the choice is kept in rein's `config.json`, for every project. */
export function runLog(word: 'on' | 'off' | 'status', context: ReportContext, which?: 'rein' | 'claude'): void {
  const { texts, out, env } = context;
  if (word !== 'status') setLogSwitch(env, word === 'on', which);
  if (env.REIN_LOG === '0') return out(texts.offByVariable);
  const { dir, rein, claude } = logState(context.cwd, env);
  const why = prepareLogs(dir);
  // Nothing more is said of a log that is not kept. `cli.ts` leaves this line to here for `rein log`.
  if (why) return out(texts.notKept[why]);
  out(rein.on ? texts.on(plain(dir)) : texts.off);
  out(`  ${texts.size(kilobytes(rein.bytes))} ${texts.kept(KEPT_DAYS, ALL_BYTES / (1024 * 1024))}`);
  out(`  ${texts.holds}`);
  out(claude.on ? texts.claudeOn(plain(dir)) : texts.claudeOff);
  out(`  ${texts.size(kilobytes(claude.bytes))} ${texts.kept(CLAUDE_DAYS, CLAUDE_BYTES / (1024 * 1024))}`);
  out(`  ${texts.claudeHolds}`);
}
