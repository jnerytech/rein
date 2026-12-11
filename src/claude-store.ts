import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { repositoryRoot } from './context.js';
import { customTitles, encodeProjectDir, parseProcStart } from './shared/claude-paths.js';

// The one place that reads Claude Code's internal files. If Claude Code changes a format, the fix goes here.

/** A Claude Code session that is open right now. */
export interface LiveSession {
  id: string;
  name?: string;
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
  /** State of the open session with this name (`idle`, `busy`...); undefined when no live process carries it. */
  liveState(name: string): string | undefined;
  /**
   * Whether Claude Code would start in `cwd` without its trust prompt: in a git repository (a
   * worktree included) the repository's root must have accepted it, wherever `cwd` is; outside git,
   * `cwd` or a parent folder. Unreadable or missing config counts as trusted: the member's pane shows
   * the trust prompt anyway.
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
  return env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
}

/** Claude Code's global config, where folder trust is recorded. */
export function claudeGlobalConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(homedir(), '.claude.json');
}

function safeRead(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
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

/**
 * The transcripts (`projects/<cwd>/*.jsonl`) of `cwd` whose text contains `needle`. Claude only saves
 * a transcript once the first message is sent, so an empty session leaves no trace.
 */
function readTranscripts(claudeDir: string, cwd: string, needle = '"custom-title"'): Transcript[] {
  const projectDir = join(claudeDir, 'projects', encodeProjectDir(cwd));
  const transcripts: Transcript[] = [];
  for (const file of safeList(projectDir)) {
    if (!file.endsWith('.jsonl')) continue;
    const path = join(projectDir, file);
    const text = safeRead(path);
    if (!text?.includes(needle)) continue;
    let updatedAt = new Date(0);
    try {
      updatedAt = statSync(path).mtime;
    } catch {
      // Keep the epoch; it only affects ordering.
    }
    transcripts.push({ id: file.slice(0, -'.jsonl'.length), titles: customTitles(text), updatedAt });
  }
  return transcripts;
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
 * unreadable is skipped.
 */
export function scanSessions(
  claudeDir: string,
  cwd: string,
  needle: string,
  alive: SessionAlive = isSessionAlive,
): SessionScan {
  const names = new Set<string>();
  const openIds = new Set<string>();
  const saved: SavedSession[] = [];

  for (const data of readSessionFiles(claudeDir, needle)) {
    if (data.cwd !== cwd || typeof data.name !== 'string') continue;
    if (!alive(data.pid, data.procStart)) continue;
    names.add(data.name);
    if (typeof data.sessionId === 'string') openIds.add(data.sessionId);
  }

  for (const transcript of readTranscripts(claudeDir, cwd, needle)) {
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
      const { openIds, saved } = scanSessions(claudeDir, cwd, name, alive);
      return saved
        .filter((s) => s.name === name && !openIds.has(s.id) && (!since || s.updatedAt >= since))
        .sort(newestFirst)[0];
    },

    liveState(name) {
      for (const data of readSessionFiles(claudeDir, name)) {
        if (data.name === name && alive(data.pid, data.procStart)) {
          return typeof data.status === 'string' ? data.status : 'running';
        }
      }
      return undefined;
    },

    isTrusted(cwd) {
      let projects: Record<string, { hasTrustDialogAccepted?: boolean }>;
      try {
        projects = (JSON.parse(readFileSync(configPath, 'utf8')) as { projects?: typeof projects }).projects ?? {};
      } catch {
        return true;
      }
      // Claude Code (2.1.345, probed) asks again in a repository whose root has no entry of its own, even
      // under a trusted parent folder, and trusts a worktree through its repository's root. Only a
      // folder outside git inherits from its parents.
      const root = repositoryRoot(cwd);
      if (root !== undefined) return projects[root]?.hasTrustDialogAccepted === true;
      for (let dir = cwd; ; dir = dirname(dir)) {
        if (projects[dir]?.hasTrustDialogAccepted) return true;
        if (dirname(dir) === dir) return false;
      }
    },
  };
}
