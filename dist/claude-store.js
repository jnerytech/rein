import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { customTitles, encodeProjectDir, parseProcStart } from './shared/claude-paths.js';
export function claudeConfigDir(env = process.env) {
    return env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
}
/** Claude Code's global config, where folder trust is recorded. */
export function claudeGlobalConfigPath(env = process.env) {
    return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(homedir(), '.claude.json');
}
function safeRead(path) {
    try {
        return readFileSync(path, 'utf8');
    }
    catch {
        return undefined;
    }
}
function safeList(dir) {
    try {
        return existsSync(dir) ? readdirSync(dir) : [];
    }
    catch {
        return [];
    }
}
/** True if a process with this pid exists (EPERM still means it exists). */
export function isProcessAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0)
        return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (err) {
        return err.code === 'EPERM';
    }
}
/**
 * Start time of a process in clock ticks since boot, from `/proc/<pid>/stat`.
 * Undefined where there is no /proc (macOS) or the process is gone.
 */
export function procStartTime(pid) {
    try {
        return parseProcStart(readFileSync(`/proc/${pid}/stat`, 'utf8'));
    }
    catch {
        return undefined;
    }
}
/**
 * A session file's process is alive when its pid exists and, where both are known, it started when
 * the file says (`procStart`). After a crash or reboot a stale file's pid may belong to another process.
 */
export function isSessionAlive(pid, procStart, readStart = procStartTime) {
    if (!isProcessAlive(pid))
        return false;
    if (procStart === undefined)
        return true;
    const actual = readStart(pid);
    return actual === undefined || actual === procStart;
}
/**
 * The `sessions/*.json` files whose text contains `needle` (a cheap filter before parsing). A session
 * killed without a clean exit leaves its file behind, so callers check `alive`.
 */
function readSessionFiles(claudeDir, needle = '') {
    const sessionsDir = join(claudeDir, 'sessions');
    const files = [];
    for (const file of safeList(sessionsDir)) {
        if (!file.endsWith('.json'))
            continue;
        const text = safeRead(join(sessionsDir, file));
        if (!text?.includes(needle))
            continue;
        try {
            const data = JSON.parse(text);
            const pid = typeof data.pid === 'number' ? data.pid : Number.parseInt(file, 10);
            const procStart = typeof data.procStart === 'string' || typeof data.procStart === 'number' ? String(data.procStart) : undefined;
            files.push({ ...data, pid, procStart });
        }
        catch {
            // Not JSON we understand; ignore.
        }
    }
    return files;
}
/**
 * The transcripts (`projects/<cwd>/*.jsonl`) of `cwd` whose text contains `needle`. Claude only saves
 * a transcript once the first message is sent, so an empty session leaves no trace.
 */
function readTranscripts(claudeDir, cwd, needle = '"custom-title"') {
    const projectDir = join(claudeDir, 'projects', encodeProjectDir(cwd));
    const transcripts = [];
    for (const file of safeList(projectDir)) {
        if (!file.endsWith('.jsonl'))
            continue;
        const path = join(projectDir, file);
        const text = safeRead(path);
        if (!text?.includes(needle))
            continue;
        let updatedAt = new Date(0);
        try {
            updatedAt = statSync(path).mtime;
        }
        catch {
            // Keep the epoch; it only affects ordering.
        }
        transcripts.push({ id: file.slice(0, -'.jsonl'.length), titles: customTitles(text), updatedAt });
    }
    return transcripts;
}
/**
 * Finds sessions of `cwd` whose name contains `needle`: open ones (only when their process is still
 * alive) and saved ones (last custom-title of a transcript). Read-only and best effort: anything
 * unreadable is skipped.
 */
export function scanSessions(claudeDir, cwd, needle, alive = isSessionAlive) {
    const names = new Set();
    const openIds = new Set();
    const saved = [];
    for (const data of readSessionFiles(claudeDir, needle)) {
        if (data.cwd !== cwd || typeof data.name !== 'string')
            continue;
        if (!alive(data.pid, data.procStart))
            continue;
        names.add(data.name);
        if (typeof data.sessionId === 'string')
            openIds.add(data.sessionId);
    }
    for (const transcript of readTranscripts(claudeDir, cwd, needle)) {
        for (const title of transcript.titles)
            names.add(title);
        const title = transcript.titles.at(-1);
        if (title?.includes(needle))
            saved.push({ id: transcript.id, name: title, updatedAt: transcript.updatedAt });
    }
    return { names, openIds, saved };
}
function newestFirst(a, b) {
    return b.updatedAt.getTime() - a.updatedAt.getTime();
}
/** The real store, over Claude Code's files on disk. */
export function fsClaudeStore(env = process.env, options = {}) {
    const claudeDir = options.claudeDir ?? claudeConfigDir(env);
    const configPath = options.configPath ?? claudeGlobalConfigPath(env);
    const alive = options.alive ?? isSessionAlive;
    return {
        liveSessions() {
            const live = [];
            for (const data of readSessionFiles(claudeDir)) {
                if (typeof data.sessionId !== 'string' || typeof data.cwd !== 'string')
                    continue;
                if (!alive(data.pid, data.procStart))
                    continue;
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
            const saved = [];
            for (const transcript of readTranscripts(claudeDir, cwd)) {
                const name = transcript.titles.at(-1);
                if (name !== undefined)
                    saved.push({ id: transcript.id, name, updatedAt: transcript.updatedAt });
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
            let projects;
            try {
                projects = JSON.parse(readFileSync(configPath, 'utf8')).projects ?? {};
            }
            catch {
                return true;
            }
            for (let dir = cwd;; dir = dirname(dir)) {
                if (projects[dir]?.hasTrustDialogAccepted)
                    return true;
                if (dirname(dir) === dir)
                    return false;
            }
        },
    };
}
