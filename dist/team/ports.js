import { mkdirSync } from 'node:fs';
import { fsClaudeStore } from '../claude-store.js';
import { autocompactWindow } from '../command.js';
import { claudeBin, launch } from '../launch.js';
import { claudeSupports } from '../claude-cli.js';
import { hostForMember } from './host.js';
import { fsRunStore, readRun, sleepSync, stateDir } from './registry.js';
import { isContextOutOfDate, readSessionRecord, sessionContext, writeSessionRecord } from './session-record.js';
import { TmuxHost } from './tmux-host.js';
/** The host a member's session runs in (see `hostForMember`); a host this rein lacks is a UsageError. */
export function memberHost(member, ports) {
    return hostForMember(member, ports.host);
}
/** The run's `autocompact` option: the window sessions start with now, or 'off' when rein sets none. */
export function withAutocompact(env = process.env) {
    return { autocompact: autocompactWindow(env) ?? 'off' };
}
/**
 * Session records on disk (`<dir>/<run>/sessions/<session>.json`), with the auto-compact window of
 * `env` and the project context of the session's persona in the run's folder. Only for a run that
 * exists; and best effort, since the hub falls back to the run record.
 */
export function fsSessionRecords(dir, env) {
    return {
        record(run, session) {
            try {
                const { cwd, lead, members } = readRun(run, dir);
                const persona = [lead, ...members].find((s) => s.session === session)?.persona;
                const context = persona === undefined ? undefined : sessionContext(cwd, persona, env);
                writeSessionRecord(run, session, { ...withAutocompact(env), context }, dir);
            }
            catch {
                // The hub falls back to the run record's fields.
            }
        },
        isContextOutOfDate: (run, session) => isContextOutOfDate(readSessionRecord(run, session, dir)?.context),
    };
}
/** The real ports, read from `env` when called (tests change XDG_STATE_HOME and CLAUDE_CONFIG_DIR). */
export function realPorts(env = process.env) {
    const dir = stateDir(env);
    return {
        runs: fsRunStore({ dir }),
        claude: fsClaudeStore(env),
        host: new TmuxHost(),
        sessions: fsSessionRecords(dir, env),
        exec: (bin, args, hooks) => launch(bin, args, hooks),
        chdir: (to) => process.chdir(to),
        mkdir: (dir) => mkdirSync(dir, { recursive: true }),
        // Looked up on each call, so a spy on console sees it.
        out: { info: (line) => console.log(line), warn: (line) => console.error(line) },
        claudeSupports: (flag) => claudeSupports(claudeBin(env), flag),
        now: () => new Date(),
        sleep: sleepSync,
        env,
    };
}
