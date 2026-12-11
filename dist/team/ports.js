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
/**
 * Session records on disk (`<dir>/<run>/sessions/<session>.json`), with the auto-compact window the
 * run gives the session (a run that gives none: that of `env`) and the project context of its persona
 * in the run's folder. Only for a run that exists; and best effort, since the hub falls back to the
 * run record.
 */
export function fsSessionRecords(dir, env) {
    return {
        record(run, session) {
            try {
                const { cwd, lead, members, options } = readRun(run, dir);
                const found = [lead, ...members].find((s) => s.session === session);
                const autocompact = found?.autocompact ?? options.autocompact ?? autocompactWindow(env) ?? 'off';
                const context = found === undefined ? undefined : sessionContext(cwd, found.persona, env);
                writeSessionRecord(run, session, { autocompact, context }, dir);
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
