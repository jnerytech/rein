import { closeSync, existsSync, fstatSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, sep, win32 } from 'node:path';
import { openPlain, readRegular, safeRead as readPlain } from './fs-util.js';
import { home, realRoot, repositoryRoot, comparable } from './locations.js';
import { customTitles, encodeProjectDir, isStoppedStat, parseProcStart } from './shared/claude-paths.js';

// The one place that reads Claude Code's internal files. If Claude Code changes a format, the fix goes here.

/** A Claude Code session that is open right now. */
export interface LiveSession {
  id: string;
  name?: string;
  /** Who gave the name: `user`, or Claude Code on its own (`derived`, `auto`), which may give another later. */
  nameSource?: string;
  pid: number;
  cwd: string;
  status?: string;
}

/** A saved transcript that carries a name. */
export interface SavedSession {
  /** Session id, usable with `claude --resume <id>`. */
  id: string;
  name: string;
  /** Last time the transcript changed. */
  updatedAt: Date;
}

export interface ClaudeStore {
  /** Sessions open right now (process alive, procStart checked). */
  liveSessions(): LiveSession[];
  /** Saved transcripts of `cwd` that carry a name (last custom-title). */
  savedSessions(cwd: string): SavedSession[];
  /**
   * The saved session named exactly `name` in `cwd` that is not open right now, changed at or after
   * `since` (so a transcript of an older run with the same name is ignored); the newest one wins.
   */
  findSaved(cwd: string, name: string, since?: Date): SavedSession | undefined;
  /**
   * State of the open session with this name (`idle`, `busy`...); undefined when no live process carries it. `stuck` when
   * its process is stopped, whatever its file says: a stopped process cannot write that it changed. A session of the name
   * that runs comes before a stopped one.
   */
  liveState(name: string): string | undefined;
  /**
   * `liveState` of every open session that has a name, from one read of the session files: for a
   * command that asks about many sessions. A name is absent when no live process carries it.
   */
  liveStates(): Map<string, string>;
  /**
   * Whether Claude Code would start in `cwd` without its trust prompt: in a git repository (a
   * worktree included) the repository's root must have accepted it, wherever `cwd` is; outside git,
   * `cwd` or a parent folder. With no config file nobody accepted anything yet. One that cannot be read counts as
   * trusted: the member's pane shows the trust prompt anyway.
   */
  isTrusted(cwd: string): boolean;
}

/** Tells whether the process that wrote a session file still runs. */
export type SessionAlive = (pid: number, procStart?: string) => boolean;

export interface FsClaudeStoreOptions {
  /** Defaults to `CLAUDE_CONFIG_DIR` or `~/.claude`. */
  claudeDir?: string;
  /** Defaults to `claudeGlobalConfigPath(env)`. */
  configPath?: string;
  alive?: SessionAlive;
}

export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR || join(home(), '.claude');
}

/**
 * Claude Code's persistent memory of the project `cwd` is in: `projects/<root>/memory`. The root is
 * the main worktree's, so every worktree of a repository shares it; outside git it is `cwd`.
 */
export function claudeMemoryDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(claudeConfigDir(env), 'projects', encodeProjectDir(repositoryRoot(cwd) ?? realRoot(cwd)), 'memory');
}

/**
 * `path` as Claude Code writes a folder on Windows (probed with 2.1.357): a junction followed, each name in the capitals
 * the disk has, and the rest as the folder was opened: the drive letter (a junction's target's has its own), a short name
 * (`LONGNA~1`), and a `subst` or mapped drive, which Claude Code does not follow and `realpathSync.native` would.
 * Elsewhere, and for a folder that cannot be read, `path` as it is.
 */
export function claudeFolder(path: string): string {
  if (process.platform !== 'win32') return path;
  try {
    const opened = realpathSync(path);
    const names = opened.split(sep);
    const found = realpathSync.native(opened).split(sep);
    // Another number of names is another place: a drive of the user's own making.
    if (found.length !== names.length) return opened;
    return names.map((name, i) => (i > 0 && found[i]!.toLowerCase() === name.toLowerCase() ? found[i]! : name)).join(sep);
  } catch {
    return path;
  }
}

/** A repository's root with the drive letter the folder was opened with, when it is on that drive: a worktree's comes from git. */
function onDriveOf(root: string, opened: string): string {
  const sameDrive = process.platform === 'win32' && root[1] === ':' && root[0]!.toLowerCase() === opened[0]!.toLowerCase();
  return sameDrive ? opened[0] + root.slice(1) : root;
}

/**
 * The key of a folder's trust in `.claude.json`. On Windows it is written with `/`, and Claude Code (probed with 2.1.357)
 * reads that key alone: one with `\`, or with another drive letter's case, does not count, whatever it says.
 */
function trustKey(folder: string): string {
  return process.platform === 'win32' ? folder.replaceAll(win32.sep, '/') : folder;
}

/** Claude Code's global config, where folder trust is recorded. */
export function claudeGlobalConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(home(), '.claude.json');
}

/** The global file of Claude Code also keeps a history, and can be large. */
const MAX_CONFIG_BYTES = 32 * 1024 * 1024;

/** What that file says of who is signed in; empty when rein cannot read it. */
export function claudeAccount(env: NodeJS.ProcessEnv): { oauthAccount?: Record<string, unknown>; primaryApiKey?: unknown } {
  const read = readPlain(claudeGlobalConfigPath(env), MAX_CONFIG_BYTES);
  return JSON.parse('text' in read ? read.text : '{}') as ReturnType<typeof claudeAccount>;
}

function safeRead(path: string): string | undefined {
  try {
    return readRegular(path).toString('utf8');
  } catch {
    return undefined;
  }
}

/** A conversation: regular files only, of any size, since one grows without end. */
function safeReadBytes(path: string): Buffer | undefined {
  try {
    return readRegular(path, Infinity);
  } catch {
    return undefined;
  }
}

function safeList(dir: string): string[] {
  try {
    return existsSync(dir) ? readdirSync(dir) : [];
  } catch {
    return [];
  }
}

/** True if a process with this pid exists (EPERM still means it exists). */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Start time of a process in clock ticks since boot, from `/proc/<pid>/stat`.
 * Undefined where there is no /proc (macOS) or the process is gone.
 */
export function procStartTime(pid: number): string | undefined {
  try {
    return parseProcStart(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Whether the process is stopped by a signal; false where there is no /proc to tell (macOS, native Windows). */
export function isProcessStopped(pid: number): boolean {
  try {
    return isStoppedStat(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * A session file's process is alive when its pid exists and, where both are known, it started when
 * the file says (`procStart`). After a crash or reboot a stale file's pid may belong to another process.
 */
export function isSessionAlive(
  pid: number,
  procStart?: string,
  readStart: (pid: number) => string | undefined = procStartTime,
): boolean {
  if (!isProcessAlive(pid)) return false;
  if (procStart === undefined) return true;
  const actual = readStart(pid);
  return actual === undefined || actual === procStart;
}

interface SessionFile {
  pid: number;
  procStart?: string;
  sessionId?: unknown;
  cwd?: unknown;
  name?: unknown;
  nameSource?: unknown;
  status?: unknown;
}

/**
 * The `sessions/*.json` files whose text contains `needle` (a cheap filter before parsing). A session
 * killed without a clean exit leaves its file behind, so callers check `alive`.
 */
function readSessionFiles(claudeDir: string, needle = ''): SessionFile[] {
  const sessionsDir = join(claudeDir, 'sessions');
  const files: SessionFile[] = [];
  for (const file of safeList(sessionsDir)) {
    if (!file.endsWith('.json')) continue;
    const text = safeRead(join(sessionsDir, file));
    if (!text?.includes(needle)) continue;
    try {
      const data = JSON.parse(text) as Omit<SessionFile, 'pid' | 'procStart'> & { pid?: unknown; procStart?: unknown };
      const pid = typeof data.pid === 'number' ? data.pid : Number.parseInt(file, 10);
      const procStart =
        typeof data.procStart === 'string' || typeof data.procStart === 'number' ? String(data.procStart) : undefined;
      files.push({ ...data, pid, procStart });
    } catch {
      // Not JSON we understand; ignore.
    }
  }
  return files;
}

interface Transcript {
  id: string;
  /** Every custom-title, in order; the last one is the name. */
  titles: string[];
  updatedAt: Date;
}

const CUSTOM_TITLE = Buffer.from('"custom-title"');

/**
 * Every `custom-title` of a transcript, in order, like `customTitles`, but decoding only the lines
 * that carry one: a transcript is mostly conversation, megabytes of text that never need decoding.
 */
function customTitlesOf(buf: Buffer): string[] {
  const lines: string[] = [];
  for (let at = buf.indexOf(CUSTOM_TITLE); at !== -1; ) {
    const start = buf.lastIndexOf(0x0a, at) + 1;
    const newline = buf.indexOf(0x0a, at);
    const end = newline === -1 ? buf.length : newline;
    lines.push(buf.toString('utf8', start, end));
    at = newline === -1 ? -1 : buf.indexOf(CUSTOM_TITLE, newline);
  }
  return customTitles(lines.join('\n'));
}

/**
 * The transcripts (`projects/<cwd>/*.jsonl`) of `cwd` whose bytes contain `needle`, changed at or
 * after `since` when given (older ones are not even read). A transcript is searched as bytes, not
 * decoded: that is what keeps a folder with hundreds of megabytes of conversation fast. Claude only
 * saves a transcript once the first message is sent, so an empty session leaves no trace.
 */
function readTranscripts(claudeDir: string, cwd: string, needle = '"custom-title"', since?: Date): Transcript[] {
  const projectDir = join(claudeDir, 'projects', encodeProjectDir(claudeFolder(cwd)));
  const needleBytes = Buffer.from(needle);
  const transcripts: Transcript[] = [];
  for (const file of safeList(projectDir)) {
    if (!file.endsWith('.jsonl')) continue;
    const path = join(projectDir, file);
    let updatedAt = new Date(0);
    try {
      updatedAt = statSync(path).mtime;
    } catch {
      // Keep the epoch; it only affects ordering.
    }
    if (since && updatedAt < since) continue;
    const bytes = safeReadBytes(path);
    if (!bytes?.includes(needleBytes)) continue;
    transcripts.push({ id: file.slice(0, -'.jsonl'.length), titles: customTitlesOf(bytes), updatedAt });
  }
  return transcripts;
}

const PERMISSION_KEY = Buffer.from('"permissionMode":"');

/** How much of a transcript is read at once: its start names the mode it began in, its end the one it was left in. */
const PART = 256 * 1024;

/** The permission mode a line of a transcript records: on a turn of the person's, or on the entry claude keeps of the mode. */
function modeOfLine(line: string): string | undefined {
  let entry: { type?: unknown; permissionMode?: unknown; isSidechain?: unknown };
  try {
    entry = (JSON.parse(line) as typeof entry | null) ?? {};
  } catch {
    return undefined;
  }
  const own = entry.type === 'permission-mode' || (entry.type === 'user' && entry.isSidechain !== true);
  return own && typeof entry.permissionMode === 'string' ? entry.permissionMode : undefined;
}

/** The first `length` bytes of a file, or the last, and whether that is all of it; undefined where it cannot be read. */
function readPart(path: string, from: 'start' | 'end', length: number): { bytes: Buffer; whole: boolean } | undefined {
  try {
    const fd = openPlain(path, 'read');
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) return undefined;
      const bytes = Buffer.alloc(Math.min(length, stat.size));
      const read = readSync(fd, bytes, 0, bytes.length, from === 'start' ? 0 : stat.size - bytes.length);
      return { bytes: bytes.subarray(0, read), whole: bytes.length === stat.size };
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

type Part = NonNullable<ReturnType<typeof readPart>>;

/** The mode of the line around `found`; undefined too where the part holds only a piece of that line. */
function modeAt({ bytes, whole }: Part, from: 'start' | 'end', found: number): string | undefined {
  const start = bytes.lastIndexOf(0x0a, found) + 1;
  const newline = bytes.indexOf(0x0a, found);
  // A part that is not the whole file ends, or begins, in the middle of a line.
  if (!whole && (from === 'start' ? newline === -1 : start === 0)) return undefined;
  return modeOfLine(bytes.toString('utf8', start, newline === -1 ? bytes.length : newline));
}

/** Where the mode's key is in `bytes` after the place `found`, going from the start or from the end. */
function nextKey(bytes: Buffer, from: 'start' | 'end', found: number): number {
  if (from === 'start') return bytes.indexOf(PERMISSION_KEY, found + 1);
  return found > 0 ? bytes.lastIndexOf(PERMISSION_KEY, found - 1) : -1;
}

/** The first mode in a part of a transcript, going from the start or from the end. */
function modeIn(part: Part, from: 'start' | 'end'): string | undefined {
  let found = from === 'start' ? part.bytes.indexOf(PERMISSION_KEY) : part.bytes.lastIndexOf(PERMISSION_KEY);
  while (found !== -1) {
    const mode = modeAt(part, from, found);
    if (mode !== undefined) return mode;
    found = nextKey(part.bytes, from, found);
  }
  return undefined;
}

/** The mode recorded nearest the start of a transcript, or the end; more of it is read only until one is found. */
function modeNear(path: string, from: 'start' | 'end'): string | undefined {
  for (let length = PART; ; length *= 8) {
    const part = readPart(path, from, length);
    if (!part) return undefined;
    const mode = modeIn(part, from);
    if (mode !== undefined || part.whole) return mode;
  }
}

/** The id of a conversation, which names its transcript. */
export const CONVERSATION_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** The folder claude keeps the transcripts of `cwd` in. */
export const transcriptFolder = (claudeDir: string, cwd: string): string => join(claudeDir, 'projects', encodeProjectDir(claudeFolder(cwd)));

/**
 * Every transcript of the conversation `id`, in whichever folder: claude resumes one by its id from another worktree of the
 * repository too. A repository cannot write them: they are in Claude Code's own folder.
 */
export function transcriptFiles(claudeDir: string, id: string): string[] {
  const projects = join(claudeDir, 'projects');
  return safeList(projects)
    .map((folder) => join(projects, folder, `${id}.jsonl`))
    .filter((path) => existsSync(path));
}

/** The first and the last permission mode each transcript of `id` records, as claude names them; none where none does. */
export function recordedModes(claudeDir: string, id: string): string[] {
  return transcriptFiles(claudeDir, id).flatMap((path) => {
    const first = modeNear(path, 'start');
    const last = first === undefined ? undefined : modeNear(path, 'end');
    return first === undefined || last === undefined ? [] : [first, last];
  });
}

/** The ids the start of a transcript names for the session that was running; only the start is read. */
function namedSessions(path: string): string[] {
  for (const length of [PART, 8 * PART]) {
    const part = readPart(path, 'start', length);
    if (!part) return [];
    const named = [...part.bytes.toString('utf8').matchAll(/"session_id":"([0-9a-f-]{36})"/g)].map((match) => match[1]!);
    if (named.length > 0 || part.whole) return named;
  }
  return [];
}

/**
 * The sessions the saved conversation `id` came from: `/clear` and a fork start a transcript whose entries still name the
 * session that was running.
 */
export function originSessions(claudeDir: string, id: string): string[] {
  return [...new Set(transcriptFiles(claudeDir, id).flatMap(namedSessions))].filter((other) => other !== id);
}

const ENTRYPOINT_KEY = Buffer.from('"entrypoint":"');

/**
 * The first letters of the entry point a conversation began with, which each of its messages names; undefined where it
 * holds no message. More of the file is read only until one is found.
 */
function beganAt(path: string): string | undefined {
  for (let length = PART; ; length *= 8) {
    const part = readPart(path, 'start', length);
    if (!part) return undefined;
    const at = part.bytes.indexOf(ENTRYPOINT_KEY);
    if (at !== -1) return part.bytes.toString('utf8', at + ENTRYPOINT_KEY.length, at + ENTRYPOINT_KEY.length + 3);
    if (part.whole) return undefined;
  }
}

/**
 * The conversation `claude --continue` takes in `cwd`: the last changed one that holds a message. Without `print`, claude
 * passes over those that began in `claude -p` or the SDK, however they were used since.
 */
export function continuedConversation(claudeDir: string, cwd: string, print: boolean): string | undefined {
  const folder = transcriptFolder(claudeDir, cwd);
  const saved = safeList(folder)
    .filter((file) => file.endsWith('.jsonl') && CONVERSATION_ID.test(file.slice(0, -'.jsonl'.length)))
    .map((file) => ({ file, at: statSync(join(folder, file), { throwIfNoEntry: false })?.mtimeMs ?? 0 }))
    .sort((a, b) => b.at - a.at);
  const taken = saved.find(({ file }) => {
    const began = beganAt(join(folder, file));
    return began !== undefined && (print || began !== 'sdk');
  });
  return taken?.file.slice(0, -'.jsonl'.length);
}

export interface SessionScan {
  /** Every name in use: open sessions plus saved transcripts. */
  names: Set<string>;
  /** Ids of sessions that are open right now. */
  openIds: Set<string>;
  /** Saved transcripts that carry a name. */
  saved: SavedSession[];
}

/**
 * Finds sessions of `cwd` whose name contains `needle`: open ones (only when their process is still
 * alive) and saved ones (last custom-title of a transcript). Read-only and best effort: anything
 * unreadable is skipped. With `since`, transcripts changed before it are not read, so they add
 * neither names nor saved sessions.
 */
export function scanSessions(
  claudeDir: string,
  cwd: string,
  needle: string,
  alive: SessionAlive = isSessionAlive,
  since?: Date,
): SessionScan {
  const names = new Set<string>();
  const openIds = new Set<string>();
  const saved: SavedSession[] = [];

  const folder = claudeFolder(cwd);
  for (const data of readSessionFiles(claudeDir, needle)) {
    if (typeof data.cwd !== 'string' || comparable(data.cwd) !== comparable(folder) || typeof data.name !== 'string') continue;
    if (!alive(data.pid, data.procStart)) continue;
    names.add(data.name);
    if (typeof data.sessionId === 'string') openIds.add(data.sessionId);
  }

  for (const transcript of readTranscripts(claudeDir, cwd, needle, since)) {
    for (const title of transcript.titles) names.add(title);
    const title = transcript.titles.at(-1);
    if (title?.includes(needle)) saved.push({ id: transcript.id, name: title, updatedAt: transcript.updatedAt });
  }

  return { names, openIds, saved };
}

function newestFirst(a: SavedSession, b: SavedSession): number {
  return b.updatedAt.getTime() - a.updatedAt.getTime();
}

/** The real store, over Claude Code's files on disk. */
export function fsClaudeStore(env: NodeJS.ProcessEnv = process.env, options: FsClaudeStoreOptions = {}): ClaudeStore {
  const claudeDir = options.claudeDir ?? claudeConfigDir(env);
  const configPath = options.configPath ?? claudeGlobalConfigPath(env);
  const alive = options.alive ?? isSessionAlive;
  const stateOf = (data: SessionFile): string => {
    if (isProcessStopped(data.pid)) return 'stuck';
    return typeof data.status === 'string' ? data.status : 'running';
  };

  return {
    liveSessions() {
      const live: LiveSession[] = [];
      for (const data of readSessionFiles(claudeDir)) {
        if (typeof data.sessionId !== 'string' || typeof data.cwd !== 'string') continue;
        if (!alive(data.pid, data.procStart)) continue;
        live.push({
          id: data.sessionId,
          pid: data.pid,
          cwd: data.cwd,
          ...(typeof data.name === 'string' ? { name: data.name } : {}),
          ...(typeof data.nameSource === 'string' ? { nameSource: data.nameSource } : {}),
          ...(typeof data.status === 'string' ? { status: data.status } : {}),
        });
      }
      return live;
    },

    savedSessions(cwd) {
      const saved: SavedSession[] = [];
      for (const transcript of readTranscripts(claudeDir, cwd)) {
        const name = transcript.titles.at(-1);
        if (name !== undefined) saved.push({ id: transcript.id, name, updatedAt: transcript.updatedAt });
      }
      return saved.sort(newestFirst);
    },

    findSaved(cwd, name, since) {
      const { openIds, saved } = scanSessions(claudeDir, cwd, name, alive, since);
      return saved
        .filter((s) => s.name === name && !openIds.has(s.id))
        .sort(newestFirst)[0];
    },

    liveState(name) {
      let state: string | undefined;
      for (const data of readSessionFiles(claudeDir, name)) {
        if (data.name !== name || !alive(data.pid, data.procStart)) continue;
        state = stateOf(data);
        if (state !== 'stuck') break;
      }
      return state;
    },

    liveStates() {
      const states = new Map<string, string>();
      for (const data of readSessionFiles(claudeDir)) {
        if (typeof data.name !== 'string' || !alive(data.pid, data.procStart)) continue;
        const known = states.get(data.name);
        if (known !== undefined && known !== 'stuck') continue;
        states.set(data.name, stateOf(data));
      }
      return states;
    },

    isTrusted(cwd) {
      let projects: Record<string, { hasTrustDialogAccepted?: boolean }>;
      try {
        projects = (JSON.parse(readFileSync(configPath, 'utf8')) as { projects?: typeof projects }).projects ?? {};
      } catch (err) {
        return (err as NodeJS.ErrnoException).code !== 'ENOENT';
      }
      // Claude Code (2.1.345, probed) asks again in a repository whose root has no entry of its own, even
      // under a trusted parent folder, and trusts a worktree through its repository's root. Only a
      // folder outside git inherits from its parents.
      const root = repositoryRoot(cwd);
      const opened = claudeFolder(cwd);
      if (root !== undefined) return projects[trustKey(onDriveOf(claudeFolder(root), opened))]?.hasTrustDialogAccepted === true;
      for (let dir = opened; ; dir = dirname(dir)) {
        if (projects[trustKey(dir)]?.hasTrustDialogAccepted) return true;
        if (dirname(dir) === dir) return false;
      }
    },
  };
}

/** An entry of a conversation with words in it: the person's, or the model's. */
export interface Turn {
  by: 'person' | 'model';
  text: string;
  at: number;
  /** Where its line starts, in bytes. */
  start: number;
}

export interface Turns {
  turns: Turn[];
  /** The byte after the last whole line: one still being written is not read. */
  end: number;
  size: number;
  /** Some entry says who wrote it. Without that nobody's words are told apart. */
  marked: boolean;
}

const CHUNK = 1024 * 1024;
/** A longer line is an image or the output of a tool. */
const MAX_LINE = 8 * CHUNK;
/** What a line holds to be read at all: the rest is tool output and the like. */
const TURN_MARKS = ['"type":"user"', '"type":"assistant"', '"queued_command"'];

/** The whole lines of the open file from byte `from`, which may be inside one: that one is passed over. */
function* wholeLines(fd: number, from: number): Generator<{ line: Buffer; start: number; end: number }> {
  const chunk = Buffer.alloc(CHUNK);
  let held: Buffer[] = [];
  let length = 0;
  let start = from;
  let passing = from > 0;
  for (let pos = from, read = 0; (read = readSync(fd, chunk, 0, CHUNK, pos)) > 0; pos += read) {
    const bytes = chunk.subarray(0, read);
    let at = 0;
    for (let newline = bytes.indexOf(0x0a); newline !== -1; newline = bytes.indexOf(0x0a, at)) {
      const end = pos + newline + 1;
      // One that is passed over is given as empty, so that what was read still counts.
      yield { line: passing ? Buffer.alloc(0) : Buffer.concat([...held, bytes.subarray(at, newline)]), start, end };
      held = [];
      length = 0;
      passing = false;
      start = end;
      at = newline + 1;
    }
    length += read - at;
    if (length > MAX_LINE) passing = true;
    // Copied: the chunk is read into again.
    if (passing) held = [];
    else held.push(Buffer.from(bytes.subarray(at)));
  }
}

interface Entry {
  type?: unknown;
  timestamp?: unknown;
  isMeta?: unknown;
  isSidechain?: unknown;
  isCompactSummary?: unknown;
  origin?: { kind?: unknown };
  message?: { content?: unknown };
  attachment?: { type?: unknown; commandMode?: unknown; prompt?: unknown; origin?: { kind?: unknown } };
}

/** The text of a content that is a string or a list of blocks; images, thinking and tool blocks hold none. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.flatMap((block: { type?: unknown; text?: unknown } | null) => (block?.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n');
}

/**
 * Who said what in an entry, or nothing. The person's words are a `user` line marked as a person's, or, for a message typed
 * while a tool ran, an attachment with the same mark (2.1.358).
 */
function wordsOf(entry: Entry): { by: Turn['by']; text: string } | undefined {
  if (entry.isSidechain || entry.isMeta || entry.isCompactSummary) return undefined;
  if (entry.type === 'assistant') return { by: 'model', text: textOf(entry.message?.content) };
  if (entry.type === 'user') return entry.origin?.kind === 'human' ? { by: 'person', text: textOf(entry.message?.content) } : undefined;
  const { type, commandMode, prompt, origin } = entry.attachment ?? {};
  return type === 'queued_command' && commandMode === 'prompt' && origin?.kind === 'human' ? { by: 'person', text: textOf(prompt) } : undefined;
}

/** The words of the conversation in `file` from byte `from` on; undefined for what is not a regular file of rein's to read. */
export function conversationTurns(file: string, from = 0): Turns | undefined {
  let fd: number;
  try {
    fd = openPlain(file, 'read');
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return undefined;
    const found: Turns = { turns: [], end: from, size: stat.size, marked: false };
    for (const { line, start, end } of wholeLines(fd, from)) {
      found.end = end;
      if (!TURN_MARKS.some((mark) => line.includes(mark))) continue;
      let entry: Entry;
      try {
        entry = JSON.parse(line.toString('utf8')) as Entry;
      } catch {
        continue;
      }
      found.marked ||= typeof (entry.origin ?? entry.attachment?.origin)?.kind === 'string';
      const words = wordsOf(entry);
      const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN;
      if (words?.text && !Number.isNaN(at)) found.turns.push({ ...words, at, start });
    }
    return found;
  } finally {
    closeSync(fd);
  }
}
