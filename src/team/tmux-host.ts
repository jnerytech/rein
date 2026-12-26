import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { HostProbe } from '../shared/host-probe.js';
import type { HostCommand, HostSpec, SessionClose, SessionHost } from './host.js';
import {
  attachCommand,
  attachSession,
  hasSession,
  isOwnPane,
  isPaneDead,
  killSession,
  killSessionId,
  killSessionIfDead,
  killSessionArgs,
  newDetachedSession,
  newSessionArgs,
  paneStartCommands,
  sessionPanes,
  releaseClients,
  remainOnExitArgs,
  requireEnterable,
  requireTmux,
  screenTail,
  startFolder,
  terminalDevice,
} from './tmux.js';
import { sendText, type SendRefusal } from './tmux-send.js';
import { requirePassable } from './tmux-text.js';

/** Member sessions in detached tmux sessions; the tmux session name is the id. */
export class TmuxHost implements SessionHost {
  readonly kind = 'tmux';

  check(): void {
    requireTmux();
    // What every member's session receives, or finds its files by: refused before anything is created.
    const { XDG_STATE_HOME, XDG_CONFIG_HOME, REIN_CLAUDE_BIN } = process.env;
    requirePassable([homedir(), process.execPath, fileURLToPath(import.meta.url), XDG_STATE_HOME, XDG_CONFIG_HOME, REIN_CLAUDE_BIN]);
  }

  requireFolder(cwd: string): void {
    requireEnterable(cwd);
  }

  /** tmux refuses a second session with the same name ("duplicate session"): that is the lock. */
  start(id: string, spec: HostSpec): 'started' | 'exists' {
    return newDetachedSession(id, spec.cwd, spec.argv, spec.env, spec.view) ? 'started' : 'exists';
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

  /**
   * Reads the id's panes (id and start command together, `sessionPanes`), and ends the session by its own
   * id (`$n`) only when a pane runs a command `mine` accepts. A session of the name that no pane matches is
   * left (`'other'`): in a folder opened without permission prompts, a session of a member's name is not
   * proof it is the member. Ending by `$n` means a session started again under the name is never ended.
   */
  stopMine(id: string, mine: (command: string) => boolean): SessionClose {
    const panes = sessionPanes(id);
    // tmux is there but its panes could not be read (the server could not be forked, or it timed out): the session
    // may well be there, so leave it ('other') rather than report it gone.
    if (panes === 'unreadable') return 'other';
    // Otherwise the read says the session is not there, or there is no tmux at all: probe (has-session) tells a
    // session that is truly gone (→ 'absent') from one still there whose panes a glitch could not read (→ 'other').
    if (panes === undefined) return this.probe(id) === 'absent' ? 'absent' : 'other';
    if (panes.length === 0) return 'absent';
    const own = panes.find((pane) => mine(pane.command));
    if (!own) return 'other';
    return killSessionId(own.session) ? 'closed' : 'absent';
  }

  /** Types the text after the checks of `sendText` (an empty input box, an editor mode that is not vim). */
  send(id: string, text: string): 'sent' | SendRefusal {
    return sendText(id, text);
  }

  attach(id: string): number {
    return attachSession(id);
  }

  isThisPane(env: NodeJS.ProcessEnv, device = terminalDevice()): boolean {
    return isOwnPane(env, device);
  }

  release(id: string): void {
    releaseClients(id);
  }

  lastLines(id: string): string[] {
    return screenTail(id);
  }

  startCommands(id: string): string[] | undefined {
    return paneStartCommands(id);
  }

  attachHint(id: string): string {
    return attachCommand(id);
  }

  /**
   * The two commands of `newDetachedSession`: new-session, run in the session's folder, then remain-on-exit.
   * With a view, one command that holds both. With no tmux server up, it also starts one from rein's state folder first.
   */
  describeStart(id: string, spec: HostSpec): HostCommand[] {
    const session = { argv: ['tmux', ...newSessionArgs(id, spec.argv, spec.env, spec.view)], cwd: startFolder(spec.cwd) };
    return spec.view ? [session] : [session, { argv: ['tmux', ...remainOnExitArgs(id)] }];
  }

  describeStop(id: string): string[][] {
    return [['tmux', ...killSessionArgs(id)]];
  }
}
