import { basename } from 'node:path';
import { claudeConfigDir, fsClaudeStore, scanSessions, type SavedSession, type SessionAlive } from './claude-store.js';

// Reading Claude Code's files lives in claude-store.ts; these re-exports keep the old entry points.
export {
  claudeConfigDir,
  isProcessAlive,
  isSessionAlive,
  procStartTime,
  scanSessions,
  type SavedSession,
  type SessionAlive,
  type SessionScan,
} from './claude-store.js';
export { encodeProjectDir, parseProcStart } from './shared/claude-paths.js';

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

/** The name a new session of `persona` takes in `cwd`; `taken` are names that something else of rein's holds. */
export function suggestSessionName(
  cwd: string,
  persona: string,
  claudeDir: string = claudeConfigDir(),
  alive?: SessionAlive,
  taken: readonly string[] = [],
): string {
  const base = sessionBase(cwd, persona);
  return nextSessionName(base, [...scanSessions(claudeDir, cwd, base, alive).names, ...taken]);
}

/** Saved `<folder>-<persona>-NN` sessions of this folder that are not open, newest first. */
export function resumableSessions(
  cwd: string,
  persona: string,
  claudeDir: string = claudeConfigDir(),
  alive?: SessionAlive,
): SavedSession[] {
  const base = sessionBase(cwd, persona);
  const pattern = basePattern(base);
  const { openIds, saved } = scanSessions(claudeDir, cwd, base, alive);
  return saved
    .filter((s) => pattern.test(s.name) && !openIds.has(s.id))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/**
 * What `--last` needs from one scan of the folder: the newest saved session of the persona that is
 * not open (if any) and the name a new one would take.
 */
export function latestOrNewSession(
  cwd: string,
  persona: string,
  claudeDir: string = claudeConfigDir(),
  alive?: SessionAlive,
  taken: readonly string[] = [],
): { latest?: SavedSession; nextName: string } {
  const base = sessionBase(cwd, persona);
  const pattern = basePattern(base);
  const { names, openIds, saved } = scanSessions(claudeDir, cwd, base, alive);
  const [latest] = saved
    .filter((s) => pattern.test(s.name) && !openIds.has(s.id))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  return { latest, nextName: nextSessionName(base, [...names, ...taken]) };
}

/**
 * The saved session named exactly `name` in `cwd` that is not open right now, changed at or after
 * `since` (so a transcript of an older run with the same name is ignored); the newest one wins.
 */
export function findSavedSession(
  cwd: string,
  name: string,
  since?: Date,
  claudeDir: string = claudeConfigDir(),
  alive?: SessionAlive,
): SavedSession | undefined {
  return fsClaudeStore(process.env, { claudeDir, alive }).findSaved(cwd, name, since);
}

/** The words `timeAgo` is written with; the menu has them in its other languages. */
export interface AgoWords {
  now: string;
  minutes: (n: number) => string;
  hours: (n: number) => string;
  days: (n: number) => string;
}

export const AGO_EN: AgoWords = {
  now: 'just now',
  minutes: (n) => `${n} min ago`,
  hours: (n) => `${n} h ago`,
  days: (n) => `${n} d ago`,
};

/** "just now", "5 min ago", "3 h ago", "2 d ago". */
export function timeAgo(date: Date, now: Date = new Date(), words: AgoWords = AGO_EN): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return words.now;
  if (minutes < 60) return words.minutes(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return words.hours(hours);
  return words.days(Math.floor(hours / 24));
}

/** State of the open Claude Code session with this name (`idle`, `busy`...); undefined when no live process carries it. */
export function liveSessionState(
  name: string,
  claudeDir: string = claudeConfigDir(),
  alive?: SessionAlive,
): string | undefined {
  return fsClaudeStore(process.env, { claudeDir, alive }).liveState(name);
}
