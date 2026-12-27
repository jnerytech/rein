import { basename } from 'node:path';
import { claudeConfigDir, CONVERSATION_ID, newestConversation, originSessions, recordedModes, scanSessions, type SavedSession, type SessionAlive } from './claude-store.js';
import { normalizeLang } from './lang.js';
import { strictestMode, type PermissionMode } from './options.js';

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
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function basePattern(base: string): RegExp {
  return new RegExp(String.raw`^${escapeRegExp(base)}-(\d+)$`);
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

/** The other saved conversations with the name of `id`. */
function sameName(claudeDir: string, cwd: string, id: string): string[] {
  const { saved } = scanSessions(claudeDir, cwd, '');
  const name = saved.find((one) => one.id === id)?.name;
  return saved.filter((one) => one.name === name && one.id !== id).map((one) => one.id);
}

/**
 * The saved conversation `id` and every session it came from, through any number of `/clear`s and forks. One where nothing
 * was said yet records neither a mode nor where it came from: only the name it kept ties it to the one it replaced.
 */
export function lineage(cwd: string, id: string, claudeDir: string = claudeConfigDir()): string[] {
  const ids = new Set([id]);
  for (const one of ids) {
    const origins = originSessions(claudeDir, cwd, one);
    const silent = origins.length === 0 && recordedModes(claudeDir, cwd, one).length === 0;
    for (const origin of silent ? sameName(claudeDir, cwd, one) : origins) ids.add(origin);
  }
  return [...ids];
}

/** The mode the saved conversation `id` of `cwd` resumes in; undefined where rein does not know it. */
export function resumeMode(cwd: string, id: string, claudeDir: string = claudeConfigDir()): PermissionMode | undefined {
  return strictestMode(lineage(cwd, id, claudeDir).flatMap((one) => recordedModes(claudeDir, cwd, one)));
}

/** A flag of claude's that goes on with a saved conversation: `-c` is also written together with `-p`. */
const RESUMING = /^(?:--(?:continue|resume|from-pr)(?:=.*)?|-r|-p?cp?)$/;

/**
 * The saved conversation that claude's own flags in `args` resume, with its id where rein can tell which: the one named by
 * its id, or the newest one for `--continue`. With no `id`, claude asks which. Undefined where nothing is resumed.
 */
export function resumedByClaude(args: readonly string[], cwd: string, claudeDir: string = claudeConfigDir()): { id?: string } | undefined {
  const end = args.indexOf('--');
  const forwarded = end === -1 ? args : args.slice(0, end);
  const at = forwarded.findIndex((arg) => RESUMING.test(arg));
  if (at === -1) return undefined;
  const [flag, joined] = forwarded[at]!.split('=', 2);
  if (flag === '--from-pr') return {};
  if (flag === '--resume' || flag === '-r') {
    const value = joined ?? forwarded[at + 1] ?? '';
    return CONVERSATION_ID.test(value) ? { id: value } : {};
  }
  const id = newestConversation(claudeDir, cwd);
  return id === undefined ? undefined : { id };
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

/** A recorded time as a person reads it: in this machine's time zone and the form of `lang`. One that is no time stays as written. */
export function localDate(recorded: string, lang: string): string {
  const at = new Date(recorded);
  return Number.isNaN(at.getTime()) ? recorded : at.toLocaleString(normalizeLang(lang));
}

/** "just now", "5 min ago", "3 h ago", "2 d ago". */
export function timeAgo(date: Date, now: Date = new Date(), words: AgoWords = AGO_EN): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return words.now;
  if (minutes < 60) return words.minutes(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return words.hours(hours);
  return words.days(Math.floor(hours / 24));
}
