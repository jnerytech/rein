import type { SendRefusal } from '../../src/team/tmux-send.js';
import type { HostCommand, HostProbe, HostSpec, SessionClose, SessionHost } from '../../src/team/host.js';

/** A member session's start command, as the host records it: what `isMemberSession` looks for when a session is told from a look-alike. */
export const fakeMemberArgv = (run: string, member: string): string[] => ['/usr/bin/node', '/opt/rein/cli.js', 'team', 'member', run, member];

/**
 * In-memory `SessionHost` for tests: keeps the same exclusivity contract as tmux. Its kind is 'tmux'
 * by default, the only kind a run record can name today (see `hostFields` in run-factory.ts).
 */
export class FakeHost implements SessionHost {
  constructor(readonly kind: string = 'tmux') {}

  readonly sessions = new Map<string, { spec: HostSpec; state: 'running' | 'exited' }>();
  /** Every start call, in order, including those that answered 'exists' or threw. */
  readonly starts: { id: string; spec: HostSpec }[] = [];
  readonly attached: string[] = [];
  /** Every `send` call, in order, with whether it was let through. */
  readonly sent: { id: string; text: string; sent: boolean }[] = [];
  /** Ids whose `send` is refused, as a screen with a draft on it would. */
  readonly refuseSend = new Map<string, SendRefusal>();
  /** Ids whose `startCommands` read fails (returns undefined), as a tmux read that errored would: doubtful, not a nameless session. */
  readonly blindRead = new Set<string>();
  /**
   * Whether the terminal that asks is one of this host's panes. By default it is, so a lead runs in place, where the
   * tests of everything else look for it; a test of a lead in tmux sets it false.
   */
  inThisPane = true;
  /** Every `release` call. */
  readonly released: string[] = [];
  /** What `lastLines` answers, per id. */
  readonly screens = new Map<string, string[]>();
  /** Set to make `check()` throw it (e.g. a UsageError for "tmux is not installed"). */
  checkError: Error | undefined;
  private nextStartError: Error | undefined;

  check(): void {
    if (this.checkError) throw this.checkError;
  }

  /** The next `start` throws `err` without starting anything. */
  failNextStart(err: Error): void {
    this.nextStartError = err;
  }

  start(id: string, spec: HostSpec): 'started' | 'exists' {
    this.starts.push({ id, spec });
    const err = this.nextStartError;
    if (err) {
      this.nextStartError = undefined;
      throw err;
    }
    if (this.sessions.has(id)) return 'exists';
    this.sessions.set(id, { spec, state: 'running' });
    return 'started';
  }

  probe(id: string): HostProbe {
    return this.sessions.get(id)?.state ?? 'absent';
  }

  stop(id: string): boolean {
    return this.sessions.delete(id);
  }

  stopIfExited(id: string): boolean {
    return this.sessions.get(id)?.state === 'exited' && this.sessions.delete(id);
  }

  /** Like tmux: ends the session only when a pane's command is `mine`, by its identity; a session of the name that is not is left. Ends it through `stop`, so a test that watches `stop` sees it. */
  stopMine(id: string, mine: (command: string) => boolean): SessionClose {
    const session = this.sessions.get(id);
    if (!session) return 'absent';
    if (!mine(session.spec.argv.join(' '))) return 'other';
    return this.stop(id) ? 'closed' : 'absent';
  }

  send(id: string, text: string): 'sent' | SendRefusal {
    const result = this.sessions.get(id)?.state === 'running' ? (this.refuseSend.get(id) ?? 'sent') : 'dead';
    this.sent.push({ id, text, sent: result === 'sent' });
    return result;
  }

  attach(id: string): number {
    this.attached.push(id);
    return this.sessions.has(id) ? 0 : 1;
  }

  isThisPane(): boolean {
    return this.inThisPane;
  }

  release(id: string): void {
    this.released.push(id);
  }

  /** Set by a test: the session of this name was opened again, so it is not the caller's any more. */
  replaced = false;

  isReplaced(): boolean {
    return this.replaced;
  }

  lastLines(id: string): string[] {
    return this.screens.get(id) ?? [];
  }

  startCommands(id: string): string[] | undefined {
    if (this.blindRead.has(id)) return undefined; // the read failed
    const argv = this.sessions.get(id)?.spec.argv;
    if (argv === undefined) return undefined; // no session to read
    const command = argv.join(' ');
    return command.trim() === '' ? [] : [command]; // a session opened with no command (a plain shell)
  }

  attachHint(id: string): string {
    return `fake attach ${id}`;
  }

  describeStart(id: string, spec: HostSpec): HostCommand[] {
    return [{ argv: ['fake', 'start', id, '--', ...spec.argv] }];
  }

  describeStop(id: string): string[][] {
    return [['fake', 'stop', id]];
  }

  /** Test helper: the session's command ended (it stays, like tmux remain-on-exit). */
  exit(id: string): void {
    const session = this.sessions.get(id);
    if (session) session.state = 'exited';
  }
}
