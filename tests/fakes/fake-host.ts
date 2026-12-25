import type { SendRefusal } from '../../src/team/tmux-send.js';
import type { HostCommand, HostProbe, HostSpec, SessionHost } from '../../src/team/host.js';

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

  lastLines(id: string): string[] {
    return this.screens.get(id) ?? [];
  }

  startCommands(id: string): string[] {
    const argv = this.sessions.get(id)?.spec.argv;
    return argv ? [argv.join(' ')] : [];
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
