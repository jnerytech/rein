import { attachCommand, attachSession, hasSession, isPaneDead, killSession, killSessionIfDead, killSessionArgs, newDetachedSession, newSessionArgs, remainOnExitArgs, requireTmux, } from './tmux.js';
/** Member sessions in detached tmux sessions; the tmux session name is the id. */
export class TmuxHost {
    kind = 'tmux';
    check() {
        requireTmux();
    }
    /** tmux refuses a second session with the same name ("duplicate session"): that is the lock. */
    start(id, spec) {
        return newDetachedSession(id, spec.cwd, spec.argv, spec.env) ? 'started' : 'exists';
    }
    probe(id) {
        if (!hasSession(id))
            return 'absent';
        return isPaneDead(id) ? 'exited' : 'running';
    }
    stop(id) {
        return killSession(id);
    }
    /** One tmux command: kill-session only while `#{pane_dead}` (see `killIfDeadArgs`). */
    stopIfExited(id) {
        return killSessionIfDead(id);
    }
    attach(id) {
        return attachSession(id);
    }
    attachHint(id) {
        return attachCommand(id);
    }
    /** The two commands `newDetachedSession` runs: new-session, then remain-on-exit. */
    describeStart(id, spec) {
        return [
            ['tmux', ...newSessionArgs(id, spec.cwd, spec.argv, spec.env)],
            ['tmux', ...remainOnExitArgs(id)],
        ];
    }
    describeStop(id) {
        return [['tmux', ...killSessionArgs(id)]];
    }
}
