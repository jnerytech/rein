import type { SendRefusal } from './tmux-send.js';
import type { HostProbe } from '../shared/host-probe.js';
import type { RunMember } from '../shared/run-record.js';
import { teamText } from './texts.js';
import { TmuxHost } from './tmux-host.js';
import { usage } from '../say.js';

export type { HostProbe } from '../shared/host-probe.js';

/** What to run in a member's session. */
export interface HostSpec {
  cwd: string;
  argv: string[];
  env: Record<string, string>;
  /** How the session looks to a person who attaches. Applied only where the host has no configuration of the user's. */
  view?: SessionView;
}

export interface SessionView {
  /** Lines of history kept. */
  history: number;
  mouse: boolean;
  /** The status line, a tmux format of rein's own. Never text of a record: tmux runs a `#(command)` written there. */
  status: string;
}

/** One command `start` runs; `cwd` when it takes the session's folder from the one it runs in. */
export interface HostCommand {
  argv: string[];
  cwd?: string;
}

/**
 * What `stopMine` did. `'closed'`: the session was the caller's and was ended. `'absent'`: no session of
 * the id. `'other'`: a session of the id runs something else, or its command could not be read, so it was left as it is.
 */
export type SessionClose = 'closed' | 'absent' | 'other';

/** Where member sessions run (ADR 0002). `TmuxHost` is the only one today. */
export interface SessionHost {
  readonly kind: string;
  /** Fails with a clear message when the host cannot run here (e.g. tmux is not installed). */
  check?(): void;
  /** Throws `FolderError` when `start` could not enter `cwd`: asked before a running session is stopped. */
  requireFolder?(cwd: string): void;
  /**
   * Starts argv detached. 'exists' when a session with this id is already there: never a second one.
   * Must be atomic per id; concurrent `add` and `resume` rely on it. Throws `FolderError` when
   * `spec.cwd` cannot be entered.
   */
  start(id: string, spec: HostSpec): 'started' | 'exists';
  /**
   * `running`: the session is there and its command runs. `exited`: the command ended but the session
   * is kept so its output stays visible. `absent`: no session with this id.
   */
  probe(id: string): HostProbe;
  /** Ends the session, running or exited. False when there was none to end. */
  stop(id: string): boolean;
  /**
   * Ends the session only if its command has exited, checked and ended in one step: a session
   * started again under the same id meanwhile is never ended. True when it ended one.
   */
  stopIfExited?(id: string): boolean;
  /**
   * Ends the session of this id only when one of its panes runs a command that `mine` accepts, read and
   * ended in one pass by the session's own identity so a session started again under the same id between
   * the read and the end is not ended. A session of the id that no pane matches is left (`'other'`). A host
   * that cannot read what its sessions were started with leaves this out; the caller then falls back to
   * `startCommands` and `stop`.
   */
  stopMine?(id: string, mine: (command: string) => boolean): SessionClose;
  /**
   * Types `text` and Enter into the session's input, so an idle member starts a turn (ADR 0013, decision 6).
   * `'sent'` only when the text was sent; else why a check of the host failed (a draft or a question on the
   * screen, an editor mode that is vim, a session that is not there): nothing is typed then. The caller has
   * checked that the member is idle and that the call comes from the member's own process. A host that
   * cannot type leaves the method out.
   */
  send?(id: string, text: string): 'sent' | SendRefusal;
  /** Opens the session in this terminal; returns the exit code. */
  attach(id: string): number;
  /** Whether this terminal is one of the host's own panes, which already outlives the terminal it is seen in. */
  isThisPane?(env: NodeJS.ProcessEnv): boolean;
  /** Sends each client attached to the session back where it came from, or detaches it. */
  release?(id: string): void;
  /**
   * For the process in a session's pane, as it ends: whether the session of its name is now one without that pane,
   * opened again meanwhile. `env` is the process's own, as the host started it.
   */
  isReplaced?(id: string, env: NodeJS.ProcessEnv): boolean;
  /** The last lines on the session's screen, fit to print; none when it cannot be read. */
  lastLines?(id: string): string[];
  /**
   * What the panes of the session were started with, as the host writes it: `[]` when the host answered but a pane
   * has no command (a session opened with none, which is not rein's), and `undefined` when the read failed, so a
   * caller can tell a nameless session from a doubtful read.
   */
  startCommands?(id: string): string[] | undefined;
  /** Deletes what the host keeps of a session outside of it, once its team is deleted. */
  forget?(id: string): void;
  /** One line telling a person (or the lead) how to open it, e.g. `tmux attach -t rein-x`. */
  attachHint(id: string): string;
  /** The commands `start` runs, for --print-cmd. Must be exactly what start executes. */
  describeStart(id: string, spec: HostSpec): HostCommand[];
  /** The commands `stop` runs, likewise: for --print-cmd and for telling a person how to end a session. */
  describeStop(id: string): string[][];
}

/** What rein says of a session host it does not have, wherever it comes up. */
export function hostMissing(kind: string): string {
  return teamText('team-host-missing', { KIND: kind });
}

/** The host of a kind; a kind this rein does not have (e.g. from a newer rein) is a UsageError. */
export function hostFor(kind: string): SessionHost {
  if (kind === 'tmux') return new TmuxHost();
  throw usage((t) => t.teamErrors.noHost(kind));
}

/**
 * The host a member's session runs in: `preferred` (the ports' host) when the record names no host
 * (older records) or the same kind, else `hostFor` its kind.
 */
export function hostForMember(member: RunMember, preferred?: SessionHost): SessionHost {
  const kind = member.host?.kind;
  if (preferred && (kind === undefined || kind === preferred.kind)) return preferred;
  return hostFor(kind ?? 'tmux');
}
