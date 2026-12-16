import type { HostProbe } from '../shared/host-probe.js';
import type { HostSpec, SessionHost } from './host.js';
import {
  attachCommand,
  attachSession,
  hasSession,
  isPaneDead,
  killSession,
  killSessionIfDead,
  killSessionArgs,
  newDetachedSession,
  newSessionArgs,
  remainOnExitArgs,
  requireTmux,
} from './tmux.js';
import { sendText, type SendRefusal } from './tmux-send.js';

/** Member sessions in detached tmux sessions; the tmux session name is the id. */
export class TmuxHost implements SessionHost {
  readonly kind = 'tmux';

  check(): void {
    requireTmux();
  }

  /** tmux refuses a second session with the same name ("duplicate session"): that is the lock. */
  start(id: string, spec: HostSpec): 'started' | 'exists' {
    return newDetachedSession(id, spec.cwd, spec.argv, spec.env) ? 'started' : 'exists';
  }

  probe(id: string): HostProbe {
    if (!hasSession(id)) return 'absent';
    return isPaneDead(id) ? 'exited' : 'running';
  }

  stop(id: string): boolean {
    return killSession(id);
  }

  /** One tmux command: kill-session only while `#{pane_dead}` (see `killIfDeadArgs`). */
  stopIfExited(id: string): boolean {
    return killSessionIfDead(id);
  }

  /** Types the text after the checks of `sendText` (an empty input box, an editor mode that is not vim). */
  send(id: string, text: string): 'sent' | SendRefusal {
    return sendText(id, text);
  }

  attach(id: string): number {
    return attachSession(id);
  }

  attachHint(id: string): string {
    return attachCommand(id);
  }

  /** The two commands `newDetachedSession` runs: new-session, then remain-on-exit. */
  describeStart(id: string, spec: HostSpec): string[][] {
    return [
      ['tmux', ...newSessionArgs(id, spec.cwd, spec.argv, spec.env)],
      ['tmux', ...remainOnExitArgs(id)],
    ];
  }

  describeStop(id: string): string[][] {
    return [['tmux', ...killSessionArgs(id)]];
  }
}
