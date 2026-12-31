import { UsageError } from '../errors.js';
import { logSession } from './session-log.js';
import { runFolderName } from '../place-rules.js';
import { heldByWindows } from '../fs-util.js';
import { menuLanguage, recordedTexts, recordedLang } from '../menu-language.js';
import { MENU_TEXTS, type MenuTexts } from '../menu-texts.js';
import { timeAgo } from '../session-name.js';
import { findTeam } from './definition.js';
import { hostMissing } from './host.js';
import { availableHost } from './member-row.js';
import { isDown, isLeadUp, isOlder, isOpenInClaude, isResumable, isRunActive, memberState } from './run-state.js';
import { isLeadThere, leadSessionId } from './lead-place.js';
import { closeMemberSession } from './member-session.js';
import { RUN_ENV } from './session-args.js';
import { openLead } from './lead-open.js';
import { takeRestartRequest } from './lead-wait.js';
import { dropMail, keptMail, MEMBER_NAME_ENV } from './mail.js';
import { resolveRunName } from './run-name.js';
import { memberHost, realPorts, type RunStore, type TeamPorts } from './ports.js';
import type { Message } from '../message.js';
import { showSwept, swept } from './sweep-view.js';
import { confirmDiscard, sweepRun, type SweepEntry } from './sweep.js';
import {
  activeMembers,
  findMember,
  fsRunStore,
  listRuns,
  namesLead,
  refuseOlder,
  resolveResumableRun,
  resolveRun,
  runsHere,
  sameProject,
  RunBusyError,
  type LockOptions,
  type RunMember,
  type TeamRun,
} from './registry.js';
import { drawnError, drawnRefusal, saidIn, usage } from '../say.js';
import { attachCommands } from './open-command.js';

const RESUMING: RunNaming = { command: 'rein team resume' };
const SHOWING: RunNaming = { command: 'rein team status' };

/** This folder's teams that `rein team resume` could bring back without naming them, newest first. */
export function resumableHere(cwd: string = process.cwd()): TeamRun[] {
  return runsHere(cwd).filter((r) => !r.stoppedAt && isResumable(r));
}

/** This folder's teams that were stopped and can come back, newest first. A stop is meant, so only a person's choice reopens one: its name, or the menu. */
export function stoppedHere(cwd: string = process.cwd()): TeamRun[] {
  return runsHere(cwd).filter((r) => r.stoppedAt && isResumable(r));
}

/** This folder's teams that are running, newest first: what the menus offer to go back to. With a listing that fails, none. */
export function runningHere(cwd: string = process.cwd(), ports: TeamPorts = realPorts()): TeamRun[] {
  try {
    const here = ports.runs.list().filter((run) => sameProject(run.cwd, cwd));
    if (here.length === 0) return [];
    const states = ports.claude.liveStates();
    return here.filter((r) => isRunActive(r, ports, states));
  } catch {
    return [];
  }
}

/** A run id without its folder: `review-01` for `online-store-backend-review-01`. The id itself stays what commands take. */
export function shortRunName(run: TeamRun): string {
  const prefix = `${runFolderName(run.cwd)}-`;
  return run.run.startsWith(prefix) && run.run.length > prefix.length ? run.run.slice(prefix.length) : run.run;
}

/**
 * The profiles a run's sessions use, as names only ("profile a", "profiles a, b +1"); nothing when none has one. The `+N` counts profile
 * names that are not shown, not members. Names are cleaned as the hub's label is.
 */
export function runProfiles(run: TeamRun, texts: MenuTexts = MENU_TEXTS.en): string {
  const names = [...new Set([run.lead, ...activeMembers(run)].flatMap((s) => (s.gateway === undefined ? [] : [s.gateway.replaceAll(/[^A-Za-z0-9._:[\]-]/g, '')])))].filter(Boolean);
  if (names.length === 0) return '';
  if (names.length === 1) return texts.resume.profileOne(names[0]!);
  return texts.resume.profileMany(names.slice(0, 2).join(', '), names.length - 2);
}

/**
 * How the runs of one list are named: the short name and its profiles. Two runs of folders that have the same short name (a project and
 * a subfolder of it, each with its `review-01`) keep their whole id, so the list never shows two equal lines.
 */
export function runLabels(runs: readonly TeamRun[], texts: MenuTexts = MENU_TEXTS.en): string[] {
  const counts = new Map<string, number>();
  for (const run of runs) counts.set(shortRunName(run), (counts.get(shortRunName(run)) ?? 0) + 1);
  return runs.map((run) => {
    const name = (counts.get(shortRunName(run)) ?? 0) > 1 ? run.run : shortRunName(run);
    const profiles = runProfiles(run, texts);
    return profiles ? `${name} · ${profiles}` : name;
  });
}

/** "lead not running · 2/3 members down · 3 h ago", or "stopped · 3 h ago", for the menu and the run picker. */
export function resumeHint(
  run: TeamRun,
  now: Date = new Date(),
  ports: TeamPorts = realPorts(),
  texts: MenuTexts = MENU_TEXTS.en,
): string {
  if (run.stoppedAt) return `${texts.resume.stopped} · ${timeAgo(new Date(run.stoppedAt), now, texts.ago)}`;
  const parts: string[] = [];
  if (!isLeadUp(run, ports)) parts.push(texts.resume.leadDown);
  const active = activeMembers(run);
  const down = active.filter((m) => isDown(memberState(m, ports))).length;
  if (down) parts.push(texts.resume.membersDown(down, active.length));
  parts.push(timeAgo(new Date(run.startedAt), now, texts.ago));
  return parts.join(' · ');
}

/** How a command says what a run name did not match: the command, to print the ready ones, and the words. */
export interface RunNaming {
  command: string;
  texts?: MenuTexts['runName'];
  /** The command acts on a stopped run as well (sweep): a name is not narrowed to the active runs. */
  stopped?: boolean;
}

/** How a command words a run name that matches no run, or several, in the menu's language. */
export const naming = (command: string, stopped = false): RunNaming => ({ command, texts: menuLanguage().texts.runName, stopped });

/** The run id a name on the command line means (see `resolveRunName`); `undefined` stays so. */
export function fullRunName(
  id: string | undefined,
  cwd: string,
  naming: RunNaming,
  candidate: (run: TeamRun) => boolean = () => true,
  runs: readonly TeamRun[] = listRuns(),
): string | undefined {
  if (!id) return undefined;
  return resolveRunName(id, runs, cwd, naming.command, naming.texts ?? MENU_TEXTS.en.runName, (team) => findTeam(team, cwd) !== undefined, candidate);
}

/** The run `rein team resume` means (see `resolveResumableRun`). */
export function resolveResumable(
  id: string | undefined,
  fromEnv: string | undefined,
  cwd: string = process.cwd(),
  naming: RunNaming = RESUMING,
): TeamRun {
  return resolveResumableRun(fullRunName(id, cwd, naming, (r) => !r.stoppedAt && isResumable(r)), cwd, (r) => isResumable(r), undefined, fromEnv);
}

/** The run a subcommand means; `orLatest` falls back to this folder's latest run (for status). */
export function resolveActiveRun(id: string | undefined, orLatest = false, cwd: string = process.cwd(), naming: RunNaming = SHOWING): TeamRun {
  return resolveRun(fullRunName(id, cwd, naming, (r) => naming.stopped === true || isRunActive(r)), cwd, (r) => isRunActive(r), undefined, orLatest, naming.stopped ? naming.command : undefined);
}

/**
 * Ends the lead's tmux session, after the members: a lead nobody sees must not stay behind (ADR 0027, section 4).
 * Run from inside the team it stays, as what runs the command could end before it reports. A session of the lead's
 * name that runs something else is somebody else's: it stays, and that is said. A lead that runs in no session of
 * rein's, in a terminal or a pane of the person's own, is not closed: `open`.
 */
function stopLead(run: TeamRun, ports: TeamPorts): 'stopped' | 'up' | 'open' | 'none' {
  const id = leadSessionId(run.run);
  const probe = ports.host.probe(id);
  const elsewhere = (): 'open' | 'none' => (isOpenInClaude(run, run.lead.session, ports) ? 'open' : 'none');
  if (probe === 'absent') return elsewhere();
  if (!isLeadThere(run.run, ports.host)) {
    ports.out.warn(`rein: ${recordedTexts(run.options).leadTmux.leftAlone(id)}`);
    return elsewhere();
  }
  if (probe === 'running' && ports.env[RUN_ENV] === run.run) return 'up';
  if (!ports.host.stop(id)) return 'none';
  logSession(run, undefined, 'stop', 'tmux', ports.env);
  return 'stopped';
}

/** What `stopRun` did to the sessions of a team; `left` when a member's session was left running. */
interface Stopped {
  stopped: number;
  lead: ReturnType<typeof stopLead>;
  left: boolean;
  /** The members whose sessions run where this terminal does not find them: the team is not stopped. */
  elsewhere: readonly string[];
}

/** A process that is ending is still there for a moment. */
const ENDING_MS = 2000;
const ENDING_POLL_MS = 200;

/** Whether the session of `member`, which no tmux server that rein asked has, runs all the same. Claude Code knows nothing of another program, whose processes `endLeftoverServers` ends. */
function runsElsewhere(run: TeamRun, member: RunMember, ports: TeamPorts): boolean {
  if (member.program !== undefined) return false;
  for (let slept = 0; slept < ENDING_MS; slept += ENDING_POLL_MS) {
    if (!isOpenInClaude(run, member.session, ports)) return false;
    ports.sleep(ENDING_POLL_MS);
  }
  return isOpenInClaude(run, member.session, ports);
}

/** The team goes on as running: some of its sessions do, and only `rein team stop` where they are can end them. */
function goesOn(run: TeamRun, ports: TeamPorts): void {
  if ((run as { newer?: true }).newer) return;
  try {
    ports.runs.update(run.run, (r) => {
      r.stoppedAt = null;
    });
  } catch (err) {
    if (!(err instanceof RunBusyError) && !heldByWindows(err, ports.platform)) throw err;
  }
}

/** The command that brings a stopped team back, unless its record is of a newer rein, which this one cannot open. */
const resumeNext = (run: TeamRun & { readonly newer?: true }) => (run.newer ? [] : [{ say: recordedTexts(run.options).stopTeam.resume, commands: [`rein team resume ${run.run}`] }]);

/** The result of a stop: the sessions, then what became of the folders (spec output-texts, screen 1). */
function showStopped(run: TeamRun, { stopped, lead, left, elsewhere }: Stopped, entries: readonly SweepEntry[], ports: TeamPorts): void {
  const texts = recordedTexts(run.options);
  const t = texts.stopTeam;
  const said = swept(entries, texts);
  if (elsewhere.length > 0) {
    // A lead that is open where rein does not find it is one more that goes on.
    const names = [...(lead === 'open' ? ['lead'] : []), ...elsewhere];
    const ended = stopped > 0 ? [t.stopped(stopped, run.run)] : [];
    const text = [...ended, ...(lead === 'stopped' ? [t.leadStopped] : []), t.elsewhere(run.cwd)];
    ports.out.show({ mark: 'attention', title: t.goesOn(run.run, names.join(', ')), text, next: [{ say: t.stopThere, commands: [`rein team stop ${run.run}`] }] });
    return;
  }
  if (lead === 'open') {
    // With a member left running, the team is not stopped but for its lead: only what was stopped is said.
    const title = left ? t.stopped(stopped, run.run) : t.butLead(run.run, stopped);
    const open = { mark: 'attention' as const, title, text: [t.leadOpen(run.cwd)], next: [{ say: t.leadClose, commands: ['/exit'] }] };
    showSwept(ports, open, said, resumeNext(run));
    return;
  }
  const all = lead !== 'up' && !left;
  const up = lead === 'up' ? [{ say: t.leadStillUp, commands: [`rein team stop ${run.run}`] }] : [];
  const title = all ? t.all(run.run, lead === 'stopped', stopped) : t.stopped(stopped, run.run);
  showSwept(ports, { mark: 'done', title, next: up }, said, resumeNext(run));
}

/** Closes the members' sessions: how many, whether one was left alone, and those that run where rein does not find them. */
function closeMembers(run: TeamRun, ports: TeamPorts): Omit<Stopped, 'lead'> {
  let stopped = 0;
  let left = false;
  const elsewhere: string[] = [];
  for (const m of run.members) {
    const host = availableHost(m, ports);
    if (!host) {
      ports.out.warn(`rein: ${recordedTexts(run.options).removeMember.notStopped(m.name, hostMissing(m.host.kind))}`);
      left = true;
      continue;
    }
    const closed = closeMemberSession(run.run, m.name, m.host.id, host);
    if (closed === 'closed') {
      stopped++;
      logSession(run, m, 'stop', 'tmux', ports.env);
    } else if (closed === 'other') {
      ports.out.warn(`rein: ${recordedTexts(run.options).leadTmux.memberLeftAlone(m.name, m.host.id)}`);
      left = true;
    } else if (runsElsewhere(run, m, ports)) elsewhere.push(m.name);
  }
  return { stopped, left, elsewhere };
}

/**
 * Marks the run stopped and stops its members' host sessions, then its lead's (`stopLead`); the count is the members'. A record written by a newer rein is
 * not changed (this rein cannot write it back), but its sessions are still killed: a stop must work. A team with a member that runs
 * where rein does not find it is not marked: it goes on, and that is said.
 */
export function stopRun(run: TeamRun & { readonly newer?: true }, ports: TeamPorts = realPorts()): number {
  return stopSessions(run, ports).stopped;
}

/** As `stopRun`; the answer also names the members that go on where rein does not find them. */
export function stopSessions(run: TeamRun & { readonly newer?: true }, ports: TeamPorts = realPorts()): Pick<Stopped, 'stopped' | 'elsewhere'> {
  refuseOlder(run);
  let latest: TeamRun = run;
  if (run.newer) {
    ports.out.warn(`rein: ${recordedTexts(run.options).stopTeam.newer(run.run)}`);
  } else {
    // Marked stopped under the lock first, so a concurrent add is either seen here or refused after.
    try {
      latest = ports.runs.update(run.run, (r) => {
        r.stoppedAt = ports.now().toISOString();
      }).run;
    } catch (err) {
      // A stop must work: with the lock stuck, or Windows still refusing it or the record, the sessions end and the record stays as it is.
      if (!(err instanceof RunBusyError) && !heldByWindows(err, ports.platform)) throw err;
      const texts = recordedTexts(run.options);
      ports.out.warn(`rein: ${texts.stopTeam.notMarked(saidIn(err, texts).replace(/\.?$/, '.'), run.run)}`);
    }
  }
  const { stopped, left, elsewhere } = closeMembers(latest, ports);
  const lead = stopLead(latest, ports);
  if (elsewhere.length > 0) goesOn(latest, ports);
  let entries: SweepEntry[] = [];
  try {
    // Sessions first, worktrees after: a folder is not pulled from under a running session (ADR 0005, S5).
    if (!run.newer && elsewhere.length === 0) entries = sweepRun(run.run, ports, { leaving: true, quiet: true });
  } finally {
    // What was stopped is said also when the folders could not be looked at.
    showStopped(run, { stopped, lead, left, elsewhere }, entries, ports);
  }
  return { stopped, elsewhere };
}

/** Whether a stop has nothing to do: the team was stopped, and none of its sessions runs. Its worktrees were swept then; `rein team sweep` does it again. */
export function isAlreadyStopped(run: TeamRun & { readonly newer?: true }, ports: TeamPorts = realPorts()): boolean {
  return Boolean(run.stoppedAt) && !run.newer && !isOlder(run) && !isRunActive({ ...run, stoppedAt: null }, ports, ports.claude.liveStates());
}

/** What `rein team stop` says of a team that was already stopped. */
export function alreadyStopped(run: TeamRun): Message {
  return { mark: 'done', title: recordedTexts(run.options).stopTeam.already(run.run), next: resumeNext(run) };
}

/** A lead that is closed: the command that starts it again, which rein leaves to the person (a resume may ask about the account and starts sessions). */
const leadClosed = (run: TeamRun): UsageError =>
  drawnError(
    () => recordedTexts(run.options).leadTmux.closed(run.run),
    () => recordedTexts(run.options).leadTmux.closedShown(run.run),
  );

/** `rein team attach [lead]`: only a lead in tmux can be opened from here (ADR 0027, sections 4 and 5). */
function attachLead(run: TeamRun, ports: TeamPorts, isTerminal: boolean): number {
  const id = leadSessionId(run.run);
  const texts = recordedTexts(run.options).leadTmux;
  const probe = ports.host.probe(id);
  if (probe === 'absent') {
    if (ports.claude.liveState(run.lead.session) !== undefined) throw drawnRefusal(texts.inTerminal(run.run), () => texts.inTerminalShown(run.run));
    throw leadClosed(run);
  }
  // A member can make a session of this name before rein does: attached to only when it runs the lead of this run.
  if (!isLeadThere(run.run, ports.host)) throw drawnRefusal(texts.notOurs(id), () => ({ mark: 'failed', title: texts.notOurs(id) }));
  if (probe === 'exited') throw leadClosed(run);
  // A pipe or an agent's shell has no terminal to give the lead, and from a session inside tmux a switch would move the person's screen.
  if (!isTerminal) {
    const t = recordedTexts(run.options).teamStart;
    ports.out.show({ mark: 'attention', title: t.leadInTmux, next: [{ say: t.openLead, commands: [attachCommands(run, ports)('lead')] }] });
    return 1;
  }
  // What waits for a yes is asked before the terminal is the lead's (ADR 0033, section 5). A `/restart` typed while no
  // terminal waited is not acted on.
  takeRestartRequest(run.run, ports.env);
  if (ports.waits(run.run, 'all')) {
    ports.restart({ run: run.run, hostId: id, occasion: 'attach' });
    return 0;
  }
  // As after a start: the terminal says whether the lead goes on, or how it ended.
  return openLead({ run: run.run, hostId: id, lang: recordedLang(run.options) }, ports);
}

/** `rein team attach`; `isTerminal` says whether there is a terminal for the lead. */
export function attachMember(run: TeamRun, memberName: string, ports: TeamPorts = realPorts(), isTerminal = true): number {
  refuseOlder(run);
  if (namesLead(run, memberName)) return attachLead(run, ports, isTerminal);
  const member = findMember(run, memberName);
  if (member.removedAt) throw usage((t) => t.teamErrors.memberRemoved(member.name, run.run));
  const host = memberHost(member, ports);
  const { kind, id } = member.host;
  if (host.probe(id) === 'absent') {
    throw usage((t) => t.teamErrors.notRunning(memberName, kind, id));
  }
  return host.attach(id);
}

/** A removed member whose session runs all the same: its removal died, or failed, before it stopped it. */
function isLeftRunning(member: RunMember, ports: TeamPorts): boolean {
  return member.removedAt !== undefined && availableHost(member, ports)?.probe(member.host.id) === 'running';
}

/**
 * `rein team remove`: drops a member from the team. The record is written before its session is
 * killed, since a member removing itself dies with its session. A member brought back in between keeps
 * its session.
 */
export function removeMember(
  run: TeamRun,
  memberName: string,
  kill?: (hostId: string) => unknown,
  opts: LockOptions = {},
  now?: Date,
  ports: TeamPorts = realPorts(),
): RunMember {
  // A registry folder of its own (tests); otherwise the ports' one.
  const runs: RunStore = opts.dir !== undefined ? fsRunStore(opts) : ports.runs;
  const removedAt = (now ?? ports.now()).toISOString();
  const { result: member } = runs.update(run.run, (latest) => {
    const found = findMember(latest, memberName);
    if (found.removedAt) {
      if (!isLeftRunning(found, ports)) throw usage((t) => t.teamErrors.alreadyRemoved(found.name, run.run));
      // This one finishes that removal: what the record says of it stays.
      return found;
    }
    found.removedAt = removedAt;
    found.mailCountOwed = true;
    // Listed with the removal, in one write: whoever delivers sends a removed member's message only if it is on the list.
    const kept = withMail(run, ports, () => keptMail(run.run, found.name, ports.env)) ?? [];
    // Whatever the record held, a list that was not made here lets nothing through.
    if (kept.length > 0) found.lastMail = kept;
    else delete found.lastMail;
    return found;
  });
  const drop = (): void => countRemovedMail(runs, run.run, member.name, ports);
  const stop =
    kill ??
    ((id: string) => {
      const host = availableHost(member, ports);
      const t = recordedTexts(run.options);
      if (!host) ports.out.warn(`rein: ${t.removeMember.notStopped(member.name, t.teamErrors.noHost(member.host.kind))}`);
      else {
        const closed = closeMemberSession(run.run, member.name, id, host);
        if (closed === 'other') ports.out.warn(`rein: ${t.leadTmux.memberLeftAlone(member.name, id)}`);
        else if (closed === 'absent' && runsElsewhere(run, member, ports)) ports.out.warn(`rein: ${t.removeMember.elsewhere(member.name)}`);
      }
    });
  // The record is read again right before the kill: a member brought back since is no longer the one removed here.
  if (runs.read(run.run).members.find((m) => m.name === member.name)?.removedAt !== member.removedAt) {
    ports.out.warn(`rein: ${recordedTexts(run.options).removeMember.broughtBack(member.name)}`);
    return member;
  }
  // What it left is counted once it is stopped, so that what it was sending is counted too. One that removes itself dies
  // with its session: it is counted before.
  const isSelf = ports.env[MEMBER_NAME_ENV] === member.name || isSessionOf(member, ports);
  if (isSelf) drop();
  try {
    stop(member.host.id);
  } finally {
    if (!isSelf) drop();
  }
  return member;
}

function isSessionOf(member: RunMember, ports: TeamPorts): boolean {
  const own = ports.env.CLAUDE_CODE_SESSION_ID;
  return own !== undefined && ports.claude.liveSessions().some((s) => s.id === own && s.name === member.session);
}

/**
 * Tells the lead what of a removed member's mail is not delivered, under the run's lock, so that no two tell the same.
 * The record stops saying the count is owed only once it is made.
 */
function countRemovedMail(runs: RunStore, runId: string, memberName: string, ports: TeamPorts): void {
  runs.update(runId, (latest) => {
    const member = latest.members.find((m) => m.name === memberName);
    if (!member?.removedAt) return;
    withMail(latest, ports, () => {
      dropMail(runId, member.name, member.lastMail ?? [], ports.env);
      delete member.mailCountOwed;
    });
  });
}

/** Makes the counts that a `rein team remove` which died still owes. Every `rein team` command does this first. */
export function finishRemovals(ports: TeamPorts = realPorts()): void {
  for (const run of ports.runs.list()) {
    for (const member of run.members.filter((m) => m.removedAt && m.mailCountOwed)) {
      try {
        countRemovedMail(ports.runs, run.run, member.name, ports);
      } catch {
        // A run that is busy, gone or of another rein: it is looked at again next time.
      }
    }
  }
}

/** A mail folder that cannot be used does not stop a removal: it is said, and the step is left out. */
export function withMail<T>(run: TeamRun, ports: TeamPorts, work: () => T): T | undefined {
  try {
    return work();
  } catch (err) {
    const texts = recordedTexts(run.options);
    ports.out.warn(`rein: ${texts.removeMember.messagesLeft(saidIn(err, texts))}`);
    return undefined;
  }
}

/**
 * `rein team remove`: the member leaves (`removeMember`), then its worktree goes or is kept with the work
 * in it, its session stopped first (ADR 0005, S5). With `discard`, a member removed before whose worktree
 * was kept goes straight to the sweep: that is the way out the kept worktree was told.
 */
export function removeCommand(run: TeamRun, memberName: string, discard: boolean | undefined, ports: TeamPorts = realPorts()): void {
  const found = findMember(ports.runs.read(run.run), memberName);
  const leftRunning = isLeftRunning(found, ports);
  // Asked before anything changes.
  const confirmed = discard ? confirmDiscard(run.run, ports, [found.name]) : undefined;
  const texts = recordedTexts(run.options);
  const t = texts.removeMember;
  let member = discard && !leftRunning && found.removedAt && found.worktree ? found : undefined;
  let title = member ? t.alreadyRemoved(member.name, run.run) : '';
  if (!member) {
    member = removeMember(run, memberName, undefined, {}, undefined, ports);
    title = leftRunning ? t.wasRunning(member.name, run.run) : t.removed(member.name, run.run);
  }
  let entries: SweepEntry[] = [];
  try {
    // With the member as it was removed: one that `add` brought back since keeps its worktree.
    const asRead = { ...ports.runs.read(run.run), members: [member] };
    entries = sweepRun(run.run, ports, { members: [member.name], leaving: true, discard, confirmed, asRead, quiet: true });
  } finally {
    showSwept(ports, { mark: 'done', title }, swept(entries, texts));
  }
}
