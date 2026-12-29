/**
 * rein's own log (ADR 0035): one line of JSON for each event, in `logs/<day>/rein.jsonl` of the project's `.rein/`
 * (`log-place.ts` says where), or of rein's state folder where there is no project. A line holds only the fields of
 * `EVENTS`, each with a check of its own, and never a free text. The log is written by `cli.ts` and the hooks that
 * refuse; nothing here stops, slows or changes a command, and nothing of it is ever sent.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, readdirSync, rmdirSync, writeSync } from 'node:fs';
import { constants } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { openPlain, readPlain, removeFile, writeNewFile } from './fs-util.js';
import { findProjectRoot, ignoresAll, reinConfigDir, reinStateDir, runGit } from './locations.js';
import { version } from './version.js';

export const KEPT_DAYS = 14;
/** The most one day's file takes of any line, and of errors and failed ends, which go on past it. */
export const DAY_BYTES = 1024 * 1024;
export const DAY_BYTES_FAILED = DAY_BYTES + 250 * 1024;
export const ALL_BYTES = 5 * 1024 * 1024;

/** A day's folder, and the file of rein's log in it. */
export const DAY_FOLDER = /^\d{4}-\d{2}-\d{2}$/;
export const LOG_FILE = 'rein.jsonl';

/** What a field may hold: the value to write, or undefined to leave the field out. */
export type Check = (value: unknown) => unknown;

const word = (...words: readonly string[]): Check => {
  const set = new Set(words);
  return (value) => (typeof value === 'string' && set.has(value) ? value : undefined);
};
const match = (pattern: RegExp): Check => (value) => (typeof value === 'string' && pattern.test(value) ? value : undefined);
const int = (max: number): Check => (value) => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max ? value : undefined);
const bool: Check = (value) => (typeof value === 'boolean' ? value : undefined);
/** A list of at most `most` values that pass `item`; those that do not are dropped. */
const list = (item: Check, most: number): Check => (value) =>
  Array.isArray(value) ? value.map(item).filter((one) => one !== undefined).slice(0, most) : undefined;

/** The words a command line of rein may be told apart by. A test keeps it in step with `COMMANDS` of args.ts. */
export const COMMAND_WORDS: readonly string[] = [
  'add', 'allow', 'attach', 'bring', 'calls', 'config', 'context', 'copy', 'curate', 'decline', 'edit', 'facts', 'help', 'import', 'install', 'key',
  'launch', 'link', 'list', 'log', 'login', 'logout', 'mcp', 'memory', 'new', 'note', 'off', 'on', 'opencode', 'other', 'persona',
  'profile', 'project', 'promote', 'prune', 'quota', 'read', 'refresh', 'remove', 'report', 'resume', 'review', 'run', 'save',
  'secret', 'set', 'setup', 'show', 'status', 'stop', 'store', 'sweep', 'team', 'tell', 'test', 'undo', 'uninstall', 'use', 'version',
];

/** The options of rein whose names are kept, never their values. A test keeps it in step with the files that read them. */
export const OPTION_NAMES: readonly string[] = [
  '--all', '--allow', '--append-system-prompt', '--autocompact', '--claude', '--client', '--context', '--continue', '--dangerously-skip-permissions', '--days', '--everyone',
  '--delete', '--discard', '--dry-run', '--dynamic', '--effort', '--files', '--first', '--for', '--force', '--fresh', '--help',
  '--interactive', '--json', '--lang', '--last', '--limit', '--list', '--margins', '--max', '--max-model-calls',
  '--max-resumes', '--max-wait-hours', '--members', '--mode', '--model', '--name', '--new', '--no-env',
  '--no-worktrees', '--off', '--only', '--permission-mode', '--persona', '--plain', '--plugin-url', '--print',
  '--print-cmd', '--profile', '--profiles', '--program', '--project', '--pt', '--quota', '--quota-margins',
  '--quota-resume', '--recruit-autocompact', '--recruit-effort', '--recruit-model', '--refreshed',
  '--restarted', '--resume', '--resumed', '--revived', '--run', '--safe', '--save', '--setting-sources', '--settings',
  '--system-prompt', '--tier', '--user', '--version', '--with-my-setup', '--worktrees', '--yes', '--translate', '--no-translate',
];

/** A name from rein's catalogue of texts, such as `contextErrors.link`; `say.ts` makes sure it is one. */
const textName = match(/^[a-z][A-Za-z]{0,30}\.[a-z][A-Za-z0-9]{0,40}$/);
// No free words in a suffix: a line may be forged by anything with a shell.
const semver = match(/^\d{1,4}\.\d{1,4}\.\d{1,4}(-(alpha|beta|rc)\.\d{1,3})?$/);
const nodeVersion = match(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
/** The system's error codes, and those of Node that rein may meet. */
const CODES = word(...Object.keys(constants.errno), 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', 'ERR_INVALID_ARG_TYPE', 'ERR_INVALID_ARG_VALUE', 'ERR_MODULE_NOT_FOUND', 'ERR_OUT_OF_RANGE', 'ERR_STREAM_DESTROYED', 'ERR_USE_AFTER_CLOSE', 'ERR_OTHER');
const count = int(1_000_000_000);

/** Every event and its fields. A field that is not here is never written. */
export const EVENTS: Readonly<Record<string, Readonly<Record<string, Check>>>> = {
  start: {
    cmd: list(word(...COMMAND_WORDS), 3),
    opts: list(word(...OPTION_NAMES), 20),
    node: nodeVersion,
    os: word('linux', 'darwin', 'win32', 'other'),
    arch: word('x64', 'arm64', 'other'),
    tmux: bool,
    term: word('xterm', 'xterm-256color', 'screen', 'screen-256color', 'tmux', 'tmux-256color', 'vt100', 'dumb', 'vscode', 'Apple_Terminal', 'iTerm.app', 'WezTerm', 'ghostty', 'mintty', 'WindowsTerminal', 'other'),
    cols: int(10_000),
    rows: int(10_000),
    tty: bool,
    lang: word('en', 'pt-BR', 'other'),
  },
  end: { code: int(255), ms: count },
  error: {
    text: textName,
    kind: word('UsageError', 'RefusedError', 'FolderError', 'LocalizedError', 'StartRefused', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'other'),
    code: CODES,
    at: list(match(/^[a-z0-9-]{1,40}(\/[a-z0-9-]{1,40}){0,3}\.js:\d{1,6}$/), 5),
  },
  session: {
    do: word('start', 'restart', 'stop'),
    role: word('lead', 'member'),
    tier: word('low', 'medium', 'high', 'max'),
    mode: word('yolo', 'default', 'acceptEdits', 'auto', 'plan'),
    own: bool,
    conn: word('account', 'key', 'gateway', 'provider'),
    host: word('tmux', 'terminal'),
    ok: bool,
  },
  question: {
    how: word('select', 'multiselect', 'confirm', 'text', 'password', 'yesno', 'screen'),
    q: word('preference', 'fact', 'judge', 'review', 'setup', 'restart', 'translate', 'claude', 'bring'),
    answer: word('yes', 'no', 'choice', 'left', 'cancel', 'closed'),
    ms: count,
  },
  hook: {
    hook: word('model-calls', 'quota'),
    why: word('limit', 'stopped'),
  },
};

/** The fields every line starts with. */
export const COMMON: Readonly<Record<string, Check>> = {
  t: match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
  v: semver,
  id: match(/^[0-9a-f]{6}$/),
  pr: match(/^[0-9a-f]{8}$/),
  e: word(...Object.keys(EVENTS)),
};

/** `value` with only the fields of its event that pass their checks, or undefined when it is no line of the log. */
export function checkedLine(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const given = value as Record<string, unknown>;
  const event = COMMON.e!(given.e) as string | undefined;
  if (event === undefined || COMMON.t!(given.t) === undefined) return undefined;
  const checks = { ...COMMON, ...EVENTS[event] };
  const line: Record<string, unknown> = {};
  for (const [name, check] of Object.entries(checks)) {
    const kept = Object.hasOwn(given, name) ? check(given[name]) : undefined;
    if (kept !== undefined) line[name] = kept;
  }
  return line;
}

/** The folder of rein's state for the log: of runs with no project, and of the number projects are told apart with. */
export const stateLogsDir = (env: NodeJS.ProcessEnv = process.env): string => join(reinStateDir(env), 'logs');

let findPlace: (() => string | undefined) | undefined;
let found: string | undefined;

/** How this process finds its project's folder of logs. Asked at each line until there is one. */
export function useLogPlace(find: (() => string | undefined) | undefined): void {
  findPlace = find;
  found = undefined;
}

/** The folder a team's session was told to log in: only a `logs` of a `.rein/` or of a project's private folder. */
function toldPlace(env: NodeJS.ProcessEnv): string | undefined {
  const dir = env.REIN_LOG_DIR;
  // As written: a `..` in it would lead out of where it seems to be.
  if (!dir || !isAbsolute(dir) || resolve(dir) !== dir || basename(dir) !== 'logs' || !existsSync(dirname(dir))) return undefined;
  return basename(dirname(dir)) === '.rein' || dir.startsWith(`${reinConfigDir(env)}${sep}`) ? dir : undefined;
}

export function logsDir(env: NodeJS.ProcessEnv = process.env): string {
  found ??= findPlace?.();
  return found ?? toldPlace(env) ?? stateLogsDir(env);
}

/**
 * Whether one of the two logs is on: not turned off in rein's `config.json` (`"log": false`, `"claudeLog": false`) nor by
 * `REIN_LOG=0`. A configuration that cannot be read turns both off: rein cannot tell what the person asked for.
 */
function switchOn(env: NodeJS.ProcessEnv, key: 'log' | 'claudeLog'): boolean {
  if (env.REIN_LOG === '0') return false;
  let text: string;
  try {
    text = readPlain(join(reinConfigDir(env), 'config.json'), 64 * 1024).toString('utf8');
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT';
  }
  try {
    const config = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown> | null;
    return typeof config === 'object' && config !== null && !Array.isArray(config) && config[key] !== false;
  } catch {
    return false;
  }
}

/** rein's own log. */
export const logOn = (env: NodeJS.ProcessEnv = process.env): boolean => switchOn(env, 'log');

/** Claude Code's debug log. `REIN_LOG=0` for this run of rein turns it off too, whatever environment the session gets. */
export const claudeLogOn = (env: NodeJS.ProcessEnv = process.env): boolean => process.env.REIN_LOG !== '0' && switchOn(env, 'claudeLog');

/** Why rein keeps no log in a project's folder. */
export type LogProblem = 'link' | 'tracked' | 'rules';

/** Whether what is at `path` is a folder of its own, not a link to one; made for its owner alone when nothing is there. */
export function ownDir(path: string): boolean {
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
  return lstatSync(path).isDirectory();
}

/** Whether the `.gitignore` of `dir` leaves out all that is in it: rein writes its own where there is none. */
function keptOut(dir: string): boolean {
  const file = join(dir, '.gitignore');
  try {
    writeNewFile(file, '# Written by rein: git does not see the logs.\n*\n', 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
  return ignoresAll(readPlain(file, 4096).toString('utf8'));
}

/** What git was found to track, by folder: asked once in a process. */
const tracked = new Map<string, boolean>();

function isTracked(dir: string): boolean {
  let is = tracked.get(dir);
  if (is === undefined) {
    const run = runGit(dirname(dirname(dir)), ['ls-files', '--', '.rein/logs'], { timeout: 5_000 });
    is = run.ok && run.out.trim() !== '';
    tracked.set(dir, is);
  }
  return is;
}

/**
 * Makes `dir` ready for a line, or says why not. In a `.rein/`, which rein never makes for the log, neither folder is a
 * link, git tracks nothing of it and its own `.gitignore` leaves all of it out, looked at before each line: a repository
 * may track `.rein/`, and one `git add` would publish the log.
 */
export function prepareLogs(dir: string): LogProblem | undefined {
  if (basename(dirname(dir)) !== '.rein') {
    mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
    return ownDir(dir) ? undefined : 'link';
  }
  if (!lstatSync(dirname(dir)).isDirectory() || !ownDir(dir)) return 'link';
  if (isTracked(dir)) return 'tracked';
  return keptOut(dir) ? undefined : 'rules';
}

/** The number of this machine that a project's folder is hashed with, so its code says nothing of its path. */
function machineKey(env: NodeJS.ProcessEnv): Buffer {
  const dir = stateLogsDir(env);
  if (prepareLogs(dir) !== undefined) throw new Error('no folder for the key');
  const file = join(dir, 'key');
  try {
    writeNewFile(file, randomBytes(32).toString('hex'), 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
  return readPlain(file, 128);
}

export const projectCode = (env: NodeJS.ProcessEnv, cwd: string): string => createHmac('sha256', machineKey(env)).update(findProjectRoot(cwd)).digest('hex').slice(0, 8);

/** The files of rein's log in `dir`, one for each day that has one, the oldest first. A day that is a link has none. */
export function logFiles(dir: string): { day: string; file: string; size: number }[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => DAY_FOLDER.test(name)).sort((a, b) => (a < b ? -1 : 1));
  } catch {
    return [];
  }
  return names.flatMap((day) => {
    const folder = join(dir, day);
    const file = join(folder, LOG_FILE);
    try {
      if (!lstatSync(folder).isDirectory()) return [];
      const stat = lstatSync(file);
      return stat.isFile() ? [{ day, file, size: stat.size }] : [];
    } catch {
      return [];
    }
  });
}

/** Removes the days past `KEPT_DAYS`, then the oldest ones until today's file has room under `ALL_BYTES`. */
function rotate(dir: string, today: string): void {
  const oldest = new Date(Date.parse(today) - (KEPT_DAYS - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let total = 0;
  for (const { day, file, size } of logFiles(dir).reverse()) {
    total += size;
    if (day >= oldest && total <= ALL_BYTES - DAY_BYTES_FAILED) continue;
    removeFile(file);
    try {
      // Only when it is empty: a day's folder may hold what rein did not put there.
      rmdirSync(dirname(file));
    } catch {
      // It stays.
    }
  }
}

const processId = randomBytes(3).toString('hex');

export const CLAUDE_DAYS = 3;
export const CLAUDE_BYTES = 200 * 1024 * 1024;
/** A session writes to its debug log about once a minute, so one written this lately is of a session that is alive. */
const LIVE_MS = 10 * 60_000;
export const DEBUG_FILE = /^[a-z0-9-]{1,80}\.debug\.log$/;

/** Claude Code's debug logs in `dir`, one for each session and day. */
export function debugFiles(dir: string): { day: string; file: string; size: number; written: number }[] {
  let days: string[];
  try {
    days = readdirSync(dir).filter((name) => DAY_FOLDER.test(name));
  } catch {
    return [];
  }
  return days.flatMap((day) => {
    const folder = join(dir, day);
    try {
      if (!lstatSync(folder).isDirectory()) return [];
      return readdirSync(folder)
        .filter((name) => DEBUG_FILE.test(name))
        .flatMap((name) => {
          const file = join(folder, name);
          const stat = lstatSync(file, { throwIfNoEntry: false });
          return stat?.isFile() ? [{ day, file, size: stat.size, written: stat.mtimeMs }] : [];
        });
    } catch {
      // Removed meanwhile by another session, or not rein's to read: the other days still count.
      return [];
    }
  });
}

/** Removes debug logs older than `CLAUDE_DAYS` and the oldest ones past `CLAUDE_BYTES`, never one of a live session. */
export function cleanClaudeLogs(dir: string, now = Date.now()): void {
  const oldest = now - CLAUDE_DAYS * 24 * 60 * 60 * 1000;
  let total = 0;
  for (const { file, size, written } of debugFiles(dir).sort((a, b) => b.written - a.written)) {
    total += size;
    if (now - written < LIVE_MS || (written >= oldest && total <= CLAUDE_BYTES)) continue;
    try {
      removeFile(file);
    } catch {
      // Another session removed it, or it is not rein's to remove.
    }
  }
  removeEmptyDays(dir, new Date(now).toISOString().slice(0, 10));
}

/** Removes the folders of days before `today` with nothing left in them but the `latest` link Claude Code makes. */
function removeEmptyDays(dir: string, today: string): void {
  let days: string[];
  try {
    days = readdirSync(dir).filter((name) => DAY_FOLDER.test(name) && name < today);
  } catch {
    return;
  }
  for (const day of days) {
    try {
      const folder = join(dir, day);
      if (!lstatSync(folder).isDirectory()) continue;
      const link = join(folder, 'latest');
      if (readdirSync(folder).join() === 'latest' && lstatSync(link).isSymbolicLink()) removeFile(link);
      rmdirSync(folder);
    } catch {
      // Not empty, or gone.
    }
  }
}

/**
 * `cleanClaudeLogs` of a folder that is there and that rein may write in (not through a link, not one git tracks). It
 * also runs on a timer, where nothing that fails may end the process.
 */
export function tidyClaudeLogs(dir: string, now = Date.now()): void {
  try {
    if (existsSync(dir) && prepareLogs(dir) === undefined) cleanClaudeLogs(dir, now);
  } catch {
    // Old logs stay until the next time.
  }
}

/** Writes one line of the log. Never throws and never says anything: a command goes on as with the log off. */
export function logEvent(e: keyof typeof EVENTS, fields: Readonly<Record<string, unknown>>, env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): void {
  try {
    if (!logOn(env)) return;
    const dir = logsDir(env);
    if (prepareLogs(dir) !== undefined) return;
    const t = `${now.toISOString().slice(0, 19)}Z`;
    const line = checkedLine({ ...fields, t, v: version(), id: processId, pr: projectCode(env, process.cwd()), e });
    if (line === undefined) return;
    const file = join(dir, t.slice(0, 10), LOG_FILE);
    if (!lstatSync(file, { throwIfNoEntry: false })) rotate(dir, t.slice(0, 10));
    if (!ownDir(dirname(file))) return;
    const failed = e === 'error' || (e === 'end' && line.code !== 0);
    const fd = openPlain(file, 'append', 0o600);
    try {
      const stat = fstatSync(fd);
      if (stat.isFile() && stat.size < (failed ? DAY_BYTES_FAILED : DAY_BYTES)) writeSync(fd, `${JSON.stringify(line)}\n`);
    } finally {
      closeSync(fd);
    }
  } catch {
    // The log is a help, never a condition of the command.
  }
}

/** The commands that have words of their own after them. */
const WITH_WORDS: ReadonlySet<string> = new Set(['context', 'log', 'mcp', 'memory', 'opencode', 'persona', 'profile', 'project', 'secret', 'setup', 'team']);
/** The first words that name a command of rein. Any other first word is a prompt or a persona: kept as `other`. */
const FIRST_WORDS: ReadonlySet<string> = new Set([...WITH_WORDS, 'help', 'note', 'read', 'report', 'version']);
const LANGUAGE_FLAG = /^--(pt|lang(=.*)?)$/;

/** The known words that say which command `argv` is, never a word of the person's. */
export function commandWords(argv: readonly string[]): string[] {
  let i = 0;
  while (LANGUAGE_FLAG.test(argv[i] ?? '')) i += argv[i] === '--lang' ? 2 : 1;
  const first = argv[i];
  if (first === undefined || first.startsWith('-')) return ['launch'];
  if (!FIRST_WORDS.has(first)) return ['other'];
  const second = argv[i + 1];
  return WITH_WORDS.has(first) && second !== undefined && COMMAND_WORDS.includes(second) ? [first, second] : [first];
}

function language(argv: readonly string[], env: NodeJS.ProcessEnv): string | undefined {
  const at = argv.indexOf('--lang');
  const joined = argv.find((arg) => arg.startsWith('--lang='))?.slice(7);
  const apart = at < 0 ? env.REIN_LANG : argv[at + 1];
  const named = argv.includes('--pt') ? 'pt' : (joined ?? apart);
  if (!named) return undefined;
  if (/^pt/i.test(named)) return 'pt-BR';
  return /^en/i.test(named) ? 'en' : 'other';
}

function terminalName(env: NodeJS.ProcessEnv): unknown {
  const term = EVENTS.start!.term!;
  return term(env.TERM_PROGRAM) ?? (env.WT_SESSION ? 'WindowsTerminal' : (term(env.TERM) ?? 'other'));
}

/** The fields of a `start` line: the command, and the machine and terminal it runs in. */
export function startFields(argv: readonly string[], env: NodeJS.ProcessEnv): Record<string, unknown> {
  const end = argv.indexOf('--');
  const before = end < 0 ? argv : argv.slice(0, end);
  return {
    cmd: commandWords(before),
    opts: before.filter((arg) => arg.startsWith('--')).map((arg) => arg.split('=')[0]),
    node: process.versions.node,
    os: EVENTS.start!.os!(process.platform) ?? 'other',
    arch: EVENTS.start!.arch!(process.arch) ?? 'other',
    tmux: Boolean(env.TMUX),
    term: terminalName(env),
    cols: process.stdout.columns ?? process.stderr.columns,
    rows: process.stdout.rows ?? process.stderr.rows,
    tty: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    lang: language(before, env),
  };
}

/** Writes the `start` of this run of `rein`, and its `end` as the process leaves. */
export function logRun(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): void {
  const started = Date.now();
  logEvent('start', startFields(argv, env), env);
  process.on('exit', (code) => logEvent('end', { code, ms: Date.now() - started }, env));
}

/** Logs how a question of a menu was answered, once it is, and gives the answer on. */
export async function logQuestion<T>(how: string, asked: Promise<T>, left: (answer: unknown) => boolean): Promise<T> {
  const since = Date.now();
  const answer = await asked;
  let said = 'choice';
  if (left(answer)) said = 'cancel';
  else if (typeof answer === 'boolean') said = answer ? 'yes' : 'no';
  logEvent('question', { how, answer: said, ms: Date.now() - since });
  return answer;
}

/** Where rein's own files are loaded from. */
const OWN_FILES = new URL('.', import.meta.url).href;

/**
 * The fields of an `error` line: its class and its system code, and for a fault of the program the lines of rein's own
 * files. Never its message, which has paths and names in it.
 */
export function errorFields(err: unknown, fault: boolean): Record<string, unknown> {
  const error = err instanceof Error ? (err as NodeJS.ErrnoException) : undefined;
  const at = (error?.stack ?? '').split('\n').flatMap((line) => {
    const i = line.indexOf(OWN_FILES);
    const found = i < 0 ? null : /^([a-z0-9/-]+\.js:\d+)/.exec(line.slice(i + OWN_FILES.length));
    return found ? [found[1]] : [];
  });
  return {
    kind: EVENTS.error!.kind!(error?.constructor.name) ?? 'other',
    code: error?.code === undefined ? undefined : (CODES(error.code) ?? 'ERR_OTHER'),
    ...(fault ? { at } : {}),
  };
}
