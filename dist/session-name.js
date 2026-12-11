import { basename } from 'node:path';
import { claudeConfigDir, fsClaudeStore, scanSessions } from './claude-store.js';
// Reading Claude Code's files lives in claude-store.ts; these re-exports keep the old entry points.
export { claudeConfigDir, isProcessAlive, isSessionAlive, procStartTime, scanSessions, } from './claude-store.js';
export { encodeProjectDir, parseProcStart } from './shared/claude-paths.js';
export function sessionBase(cwd, persona) {
    const folder = basename(cwd) || 'root';
    return `${folder}-${persona}`;
}
function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function basePattern(base) {
    return new RegExp(`^${escapeRegExp(base)}-(\\d+)$`);
}
/** `<base>-NN` where NN is one past the highest number already used for that base. */
export function nextSessionName(base, existingNames) {
    const pattern = basePattern(base);
    let highest = 0;
    for (const name of existingNames) {
        const match = pattern.exec(name);
        if (match)
            highest = Math.max(highest, Number(match[1]));
    }
    return `${base}-${String(highest + 1).padStart(2, '0')}`;
}
export function suggestSessionName(cwd, persona, claudeDir = claudeConfigDir(), alive) {
    const base = sessionBase(cwd, persona);
    return nextSessionName(base, scanSessions(claudeDir, cwd, base, alive).names);
}
/** Saved `<folder>-<persona>-NN` sessions of this folder that are not open, newest first. */
export function resumableSessions(cwd, persona, claudeDir = claudeConfigDir(), alive) {
    const base = sessionBase(cwd, persona);
    const pattern = basePattern(base);
    const { openIds, saved } = scanSessions(claudeDir, cwd, base, alive);
    return saved
        .filter((s) => pattern.test(s.name) && !openIds.has(s.id))
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}
/**
 * The saved session named exactly `name` in `cwd` that is not open right now, changed at or after
 * `since` (so a transcript of an older run with the same name is ignored); the newest one wins.
 */
export function findSavedSession(cwd, name, since, claudeDir = claudeConfigDir(), alive) {
    return fsClaudeStore(process.env, { claudeDir, alive }).findSaved(cwd, name, since);
}
export const AGO_EN = {
    now: 'just now',
    minutes: (n) => `${n} min ago`,
    hours: (n) => `${n} h ago`,
    days: (n) => `${n} d ago`,
};
/** "just now", "5 min ago", "3 h ago", "2 d ago". */
export function timeAgo(date, now = new Date(), words = AGO_EN) {
    const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
    if (minutes < 1)
        return words.now;
    if (minutes < 60)
        return words.minutes(minutes);
    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return words.hours(hours);
    return words.days(Math.floor(hours / 24));
}
/** State of the open Claude Code session with this name (`idle`, `busy`...); undefined when no live process carries it. */
export function liveSessionState(name, claudeDir = claudeConfigDir(), alive) {
    return fsClaudeStore(process.env, { claudeDir, alive }).liveState(name);
}
