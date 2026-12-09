import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
}

/** Claude Code stores a project's transcripts under its cwd with every non-alphanumeric char turned into `-`. */
export function encodeProjectDir(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

export function sessionBase(cwd: string, persona: string): string {
  const folder = basename(cwd) || 'root';
  return `${folder}-${persona}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function basePattern(base: string): RegExp {
  return new RegExp(`^${escapeRegExp(base)}-(\\d+)$`);
}

/** `<base>-NN` where NN is one past the highest number already used for that base. */
export function nextSessionName(base: string, existingNames: Iterable<string>): string {
  const pattern = basePattern(base);
  let highest = 0;
  for (const name of existingNames) {
    const match = pattern.exec(name);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `${base}-${String(highest + 1).padStart(2, '0')}`;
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

export interface SavedSession {
  /** Session id, usable with `claude --resume <id>`. */
  id: string;
  name: string;
  /** Last time the transcript changed. */
  updatedAt: Date;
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
 * Finds sessions of `cwd` whose name contains `needle`: open ones (`sessions/*.json`, only when
 * their process is still alive) and saved ones (last `custom-title` in `projects/<cwd>/*.jsonl`).
 * Claude only saves a transcript once the first message is sent, so an empty session leaves no trace.
 * Read-only and best effort: anything unreadable is skipped.
 */
export function scanSessions(
  claudeDir: string,
  cwd: string,
  needle: string,
  alive: (pid: number) => boolean = isProcessAlive,
): SessionScan {
  const names = new Set<string>();
  const openIds = new Set<string>();
  const saved: SavedSession[] = [];

  const sessionsDir = join(claudeDir, 'sessions');
  for (const file of safeList(sessionsDir)) {
    if (!file.endsWith('.json')) continue;
    const text = safeRead(join(sessionsDir, file));
    if (!text?.includes(needle)) continue;
    try {
      const data = JSON.parse(text) as { pid?: unknown; sessionId?: unknown; cwd?: unknown; name?: unknown };
      if (data.cwd !== cwd || typeof data.name !== 'string') continue;
      // A session killed without a clean exit leaves its file behind.
      const pid = typeof data.pid === 'number' ? data.pid : Number.parseInt(file, 10);
      if (!alive(pid)) continue;
      names.add(data.name);
      if (typeof data.sessionId === 'string') openIds.add(data.sessionId);
    } catch {
      // Not JSON we understand; ignore.
    }
  }

  const projectDir = join(claudeDir, 'projects', encodeProjectDir(cwd));
  for (const file of safeList(projectDir)) {
    if (!file.endsWith('.jsonl')) continue;
    const path = join(projectDir, file);
    const text = safeRead(path);
    if (!text?.includes(needle)) continue;
    let title: string | undefined;
    for (const line of text.split('\n')) {
      if (!line.includes('"custom-title"')) continue;
      try {
        const entry = JSON.parse(line) as { type?: unknown; customTitle?: unknown };
        if (entry.type === 'custom-title' && typeof entry.customTitle === 'string') {
          names.add(entry.customTitle);
          title = entry.customTitle; // A later /rename wins.
        }
      } catch {
        // Partial line; ignore.
      }
    }
    if (title?.includes(needle)) {
      let updatedAt = new Date(0);
      try {
        updatedAt = statSync(path).mtime;
      } catch {
        // Keep the epoch; it only affects ordering.
      }
      saved.push({ id: file.slice(0, -'.jsonl'.length), name: title, updatedAt });
    }
  }

  return { names, openIds, saved };
}

export function suggestSessionName(
  cwd: string,
  persona: string,
  claudeDir: string = claudeConfigDir(),
  alive?: (pid: number) => boolean,
): string {
  const base = sessionBase(cwd, persona);
  return nextSessionName(base, scanSessions(claudeDir, cwd, base, alive).names);
}

/** Saved `<folder>-<persona>-NN` sessions of this folder that are not open, newest first. */
export function resumableSessions(
  cwd: string,
  persona: string,
  claudeDir: string = claudeConfigDir(),
  alive?: (pid: number) => boolean,
): SavedSession[] {
  const base = sessionBase(cwd, persona);
  const pattern = basePattern(base);
  const { openIds, saved } = scanSessions(claudeDir, cwd, base, alive);
  return saved
    .filter((s) => pattern.test(s.name) && !openIds.has(s.id))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/** "just now", "5 min ago", "3 h ago", "2 d ago". */
export function timeAgo(date: Date, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

/**
 * State of the open Claude Code session with this name (`idle`, `busy`...), from `sessions/*.json`;
 * undefined when no live process carries that name.
 */
export function liveSessionState(
  name: string,
  claudeDir: string = claudeConfigDir(),
  alive: (pid: number) => boolean = isProcessAlive,
): string | undefined {
  const sessionsDir = join(claudeDir, 'sessions');
  for (const file of safeList(sessionsDir)) {
    if (!file.endsWith('.json')) continue;
    const text = safeRead(join(sessionsDir, file));
    if (!text?.includes(name)) continue;
    try {
      const data = JSON.parse(text) as { pid?: unknown; name?: unknown; status?: unknown };
      const pid = typeof data.pid === 'number' ? data.pid : Number.parseInt(file, 10);
      if (data.name === name && alive(pid)) return typeof data.status === 'string' ? data.status : 'running';
    } catch {
      // Not JSON we understand; ignore.
    }
  }
  return undefined;
}
