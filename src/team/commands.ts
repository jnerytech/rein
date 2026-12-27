import { UsageError } from '../errors.js';
import { runFolderName } from '../place-rules.js';
import { heldByWindows, plain } from '../fs-util.js';
import { menuLanguage } from '../menu-language.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from '../menu-texts.js';
import { localDate, timeAgo } from '../session-name.js';
import { DEFAULT_TIER } from '../options.js';
import { tuningCell } from '../personas.js';
import { programName, waitingWords, type ProgramRow } from '../shared/program-row.js';
import { opencodeProgram } from './opencode/supervisor.js';
import type { MemberProgram } from './program.js';
import { effectiveTuning } from '../shared/member-state.js';
import { profileLabel } from '../shared/run-record.js';
import { findTeam, listedMember, listTeams } from './definition.js';
import { hostMissing } from './host.js';
import { attachLine } from './member.js';
import { availableHost, programMemberRow } from './member-row.js';
import { isDown, isLeadInTmux, isLeadUp, isOlder, isResumable, isRunActive, memberState, type LiveStates, shownState } from './run-state.js';
import { isLeadThere, leadSessionId } from './lead-place.js';
import { closeMemberSession } from './member-session.js';
import { RUN_ENV } from './session-args.js';
import { openLead } from './lead-open.js';
import { dropMail, failedNotices, keptMail, MEMBER_NAME_ENV } from './mail.js';
import { textsFor as opencodeTexts } from './opencode/texts.js';
import { quotaStatus } from './quota.js';
import { modelCallsLines } from './model-calls.js';
import { silentWatchers } from './quota-watch.js';
import { resolveRunName } from './run-name.js';
import { memberHost, realPorts, type RunStore, type TeamPorts } from './ports.js';
import { confirmDiscard, sweepRun } from './sweep.js';
import { placeState, runWorktreesDir, whyUnavailable } from './workspace.js';
import {
  activeMembers,
  fsRunStore,
  listRuns,
  refuseOlder,
  resolveResumableRun,
  resolveRun,
  runsHere,
  RunBusyError,
  type LockOptions,
  type RunMember,
  type TeamRun,
} from './registry.js';
import { saidIn, usage } from '../say.js';

const RESUMING: RunNaming = { command: 'rein team resume' };
const SHOWING: RunNaming = { command: 'rein team status' };
const LEFTOVER_POLL_MS = 200;
/** The stopped teams `rein team list` names, the newest first; the others are counted. */
const MAX_STOPPED = 5;

/** `waiting (rate limit · 40s)`: the state as a listing shows it. */
function programState(row: ProgramRow, now: number): string {
  if (row.state !== 'waiting') return row.state;
  const seconds = row.retryAt !== undefined ? Math.ceil((row.retryAt - now) / 1000) : 0;
  const left = seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)}m`;
  const next = seconds > 0 ? ` · ${left}` : '';
  return `waiting (${waitingWords(row.waitingFor)}${next})`;
}

/** This folder's teams that `rein team resume` could bring back without naming them, newest first. */
export function resumableHere(cwd: string = process.cwd()): TeamRun[] {
  return runsHere(cwd).filter((r) => !r.stoppedAt && isResumable(r));
}

/** This folder's teams that were stopped and can come back, newest first. A stop is meant, so only a person's choice reopens one: its name, or the menu. */
export function stoppedHere(cwd: string = process.cwd()): TeamRun[] {
  return runsHere(cwd).filter((r) => r.stoppedAt && isResumable(r));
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
  return resolveRun(fullRunName(id, cwd, naming, (r) => naming.stopped === true || isRunActive(r)), cwd, (r) => isRunActive(r), undefined, orLatest);
}

/** The run's folder of worktrees as `status` shows it, or why its record names none rein would use. */
function folderShown(run: TeamRun, ports: TeamPorts): string {
  try {
    return plain(runWorktreesDir(run, ports.env));
  } catch (err) {
    return (err as Error).message;
  }
}

/** The lines of the run's worktrees, when its members have them. */
function printWorktreeLines(run: TeamRun, ports: TeamPorts): void {
  if (!run.options.worktrees) return;
  const places = run.members.flatMap((m) => (m.worktree ? [{ name: m.name, ...placeState(run, m.worktree.root, ports) }] : []));
  const t = textsFor(run.options.lang).teamStatus;
  const worktrees = places.filter((p) => p.state === 'there').length;
  const shared = run.options.worktrees.newMembers === false ? t.newShare : '';
  const away = places.flatMap((p) => (p.state === 'unavailable' ? [`${p.name} (${whyUnavailable(p, t)})`] : []));
  const missing = away.length ? t.unavailable(away.join(', ')) : '';
  ports.out.info(`${t.worktrees(worktrees, run.options.worktrees.base)}${shared}${missing}`);
  ports.out.info(t.folder(folderShown(run, ports)));
}

/** What `status` says of the run as a whole, above its sessions. */
function printRunLines(run: TeamRun, ports: TeamPorts): void {
  const t = textsFor(run.options.lang).teamStatus;
  ports.out.info(t.head(run.run, run.cwd, run.stoppedAt && localDate(run.stoppedAt, run.options.lang)));
  const dynamic = run.options.dynamic ? t.dynamic(activeMembers(run).length, run.options.dynamic.max) : '';
  ports.out.info(`  tier ${run.options.tier ?? DEFAULT_TIER}${dynamic}`);
  const profileTexts = textsFor(run.options.lang).teamProfile;
  const teamProfile = profileLabel(run, run.options.gateway);
  if (teamProfile) ports.out.info(profileTexts.teamLine(teamProfile));
  printWorktreeLines(run, ports);
  ports.out.info(`  ${modelCallsLines(run, ports).join('\n  ')}`);
  const quota = quotaStatus(run, ports);
  if (quota) {
    ports.out.info(`  ${quota}`);
    for (const { who, seconds } of silentWatchers(run.run, ports.env, ports.now().getTime())) ports.out.info(textsFor(run.options.lang).quota.watcherSilent(who, seconds));
  }
  const failed = withMail(run, ports, () => failedNotices(run.run, ports.env));
  if (failed) ports.out.info(`  ${opencodeTexts(run.options.lang).failedNotices(failed.count, plain(failed.folder))}`);
}

export function printStatus(run: TeamRun, ports: TeamPorts = realPorts()): void {
  // Nothing else of an older record is read (ADR 0008).
  if (isOlder(run)) {
    // Its record says nothing of a language (ADR 0008): the command's own.
    ports.out.info(menuLanguage(undefined, ports.env).texts.teamErrors.olderRun(run.run, run.schemaVersion ?? 0));
    return;
  }
  const states = ports.claude.liveStates(); // One scan of the sessions for the whole command.
  const hosted = isLeadInTmux(run, ports);
  const lead = shownState(states.get(run.lead.session) ?? (hosted ? 'running' : 'not running'));
  printRunLines(run, ports);
  const width = Math.max('lead'.length, ...run.members.map((m) => m.name.length));
  const sessionWidth = Math.max(run.lead.session.length, ...run.members.map((m) => m.session.length));
  // Read once for each member on another program: its column, its account, its model and its state all come from one file.
  const others = new Map<TeamRun['lead'], ProgramRow>(run.members.filter((m) => m.program !== undefined).map((m) => [m, programMemberRow(run, m, ports)]));
  const tuning = (s: TeamRun['lead']) => tuningCell(others.get(s) ?? effectiveTuning(run, s));
  const tuningWidth = Math.max(tuning(run.lead).length, ...run.members.map((m) => tuning(m).length));
  // The profile column exists only while some session has one; a session without shows a dash.
  const profile = (s: TeamRun['lead']) => others.get(s)?.account ?? profileLabel(run, s.gateway) ?? '–';
  const anyProfile = others.size > 0 || [run.lead, ...run.members].some((s) => s.gateway !== undefined);
  // The program column exists only in a team with more than Claude Code.
  const programOf = (s: TeamRun['lead']) => ('program' in s && s.program !== undefined ? programName(s.program) : 'claude');
  const programWidth = others.size > 0 ? Math.max(...[run.lead, ...run.members].map((s) => programOf(s).length)) : 0;
  const program = (s: TeamRun['lead']) => (programWidth ? `  ${programOf(s).padEnd(programWidth)}` : '');
  const profileWidth = anyProfile ? Math.max(...[run.lead, ...run.members].map((s) => profile(s).length)) : 0;
  const account = (s: TeamRun['lead']) => (anyProfile ? `  ${profile(s).padEnd(profileWidth)}` : '');
  const cells = (name: string, s: TeamRun['lead']) =>
    `  ${name.padEnd(width)}  ${s.session.padEnd(sessionWidth)}${program(s)}  ${tuning(s).padEnd(tuningWidth)}${account(s)}`;
  // Only a session that is up: one that is down takes the current files when it comes back.
  const outOfDate = (session: string, isUp: boolean) =>
    isUp && ports.sessions.isContextOutOfDate(run.run, session) ? textsFor(run.options.lang).teamStatus.outOfDate : '';
  // Another program's state can say why it waits: the column grows to the longest, so what follows stays in line.
  const stateWidth = Math.max(8, ...[...others].filter(([m]) => !(m as RunMember).removedAt).map(([, row]) => programState(row, ports.now().getTime()).length));
  const leadState = hosted ? `${lead.padEnd(stateWidth)}  rein team attach lead --run ${run.run}` : lead;
  ports.out.info(`${cells('lead', run.lead)}  ${leadState}${outOfDate(run.lead.session, lead !== 'not running')}`);
  for (const m of run.members) {
    const other = others.get(m);
    const inTeam = () => (other ? programState(other, ports.now().getTime()) : shownState(memberState(m, ports, states)));
    const state = m.removedAt ? textsFor(run.options.lang).teamStatus.removed(timeAgo(new Date(m.removedAt), ports.now(), textsFor(run.options.lang).ago)) : inTeam();
    const attach = m.removedAt ? '' : `  ${attachLine(m, ports.host)}`;
    // The context a member on another program started with is not tracked.
    const note = heldBackNote(run, m, other) ?? outOfDate(m.session, !m.removedAt && !other && !isDown(state));
    ports.out.info(`${cells(m.name, m)}  ${state.padEnd(stateWidth)}${attach}${note}`.trimEnd());
  }
  for (const line of stuckLines(run, ports, states, others)) ports.out.info(line);
  if (run.stoppedAt || isResumable(run, ports, states)) ports.out.info(textsFor(run.options.lang).teamStatus.resume(run.run));
}

/** Why the automatic resume left a member on another program down, for as long as it is down. */
function heldBackNote(run: TeamRun, member: RunMember, row: ProgramRow | undefined): string | undefined {
  const why = !member.removedAt && row && isDown(row.state) ? member.program?.heldBack : undefined;
  return why === undefined ? undefined : textsFor(run.options.lang).teamStatus.heldBack(plain(why));
}

/** How to let each stuck session go on: a session host runs no shell to type `fg` in, so it takes a signal. */
function stuckLines(run: TeamRun, ports: TeamPorts, states: LiveStates, others: ReadonlyMap<TeamRun['lead'], ProgramRow>): string[] {
  const texts = textsFor(run.options.lang);
  const claude = [{ name: 'lead', session: run.lead.session }, ...activeMembers(run).filter((m) => m.program === undefined)].filter((s) => states.get(s.session) === 'stuck');
  const open = claude.length > 0 ? ports.claude.liveSessions() : [];
  const stuck = [
    ...claude.flatMap((s) => open.filter((one) => one.name === s.session).map((one) => ({ name: s.name, pid: one.pid }))),
    ...[...others].flatMap(([m, row]) => (row.stuckPid !== undefined ? [{ name: (m as RunMember).name, pid: row.stuckPid }] : [])),
  ];
  return stuck.map(({ name, pid }) => texts.teamStuck(name, pid));
}

/**
 * Ends the lead's tmux session, after the members: a lead nobody sees must not stay behind (ADR 0027, section 4).
 * Run from inside the team it stays, as what runs the command could end before it reports. A session of the lead's
 * name that runs something else is somebody else's: it stays, and that is said.
 */
function stopLead(run: TeamRun, ports: TeamPorts): void {
  const id = leadSessionId(run.run);
  const texts = textsFor(run.options.lang).leadTmux;
  const probe = ports.host.probe(id);
  if (probe === 'absent') return;
  if (!isLeadThere(run.run, ports.host)) ports.out.warn(`rein: ${texts.leftAlone(id)}`);
  else if (probe === 'running' && ports.env[RUN_ENV] === run.run) ports.out.info(texts.stillUp(run.run));
  else if (ports.host.stop(id)) ports.out.info(texts.stopped);
}

/**
 * Ends what members on another program left running (ADR 0021, section 1): a server whose keeper is gone. One whose
 * keeper still runs ends it with its session; `waitMs` gives it the time after a stop, and then says so if it goes on.
 */
export async function endLeftoverServers(
  run: TeamRun,
  members: readonly RunMember[],
  ports: TeamPorts = realPorts(),
  { waitMs = 0, program = opencodeProgram() }: { waitMs?: number; program?: Pick<MemberProgram, 'endLeftover'> } = {},
): Promise<void> {
  for (const member of members.filter((m) => m.program !== undefined)) {
    try {
      let left = await program.endLeftover(run, member, ports.env);
      for (let waited = 0; left.running && waited < waitMs; waited += LEFTOVER_POLL_MS) {
        ports.sleep(LEFTOVER_POLL_MS);
        left = await program.endLeftover(run, member, ports.env);
      }
      if (left.kept && (!left.running || waitMs > 0)) ports.out.warn(`rein: ${member.name}: ${left.kept}`);
    } catch (err) {
      // A stop and a removal must work.
      const texts = textsFor(run.options.lang);
      ports.out.warn(`rein: ${texts.removeMember.notLookedFor(member.name, saidIn(err, texts))}`);
    }
  }
}

/**
 * Marks the run stopped and stops its members' host sessions, then its lead's (`stopLead`); the count is the members'. A record written by a newer rein is
 * not changed (this rein cannot write it back), but its sessions are still killed: a stop must work.
 */
export function stopRun(run: TeamRun & { readonly newer?: true }, ports: TeamPorts = realPorts()): number {
  refuseOlder(run);
  let latest: TeamRun = run;
  if (run.newer) {
    ports.out.warn(`rein: ${textsFor(run.options.lang).stopTeam.newer(run.run)}`);
  } else {
    // Marked stopped under the lock first, so a concurrent add is either seen here or refused after.
    try {
      latest = ports.runs.update(run.run, (r) => {
        r.stoppedAt = ports.now().toISOString();
      }).run;
    } catch (err) {
      // A stop must work: with the lock stuck, or Windows still refusing it or the record, the sessions end and the record stays as it is.
      if (!(err instanceof RunBusyError) && !heldByWindows(err, ports.platform)) throw err;
      const texts = textsFor(run.options.lang);
      ports.out.warn(`rein: ${texts.stopTeam.notMarked(saidIn(err, texts).replace(/\.?$/, '.'), run.run)}`);
    }
  }
  let stopped = 0;
  for (const m of latest.members) {
    const host = availableHost(m, ports);
    if (!host) {
      ports.out.warn(`rein: ${textsFor(run.options.lang).removeMember.notStopped(m.name, hostMissing(m.host.kind))}`);
      continue;
    }
    const closed = closeMemberSession(latest.run, m.name, m.host.id, host);
    if (closed === 'closed') stopped++;
    else if (closed === 'other') ports.out.warn(`rein: ${textsFor(latest.options.lang).leadTmux.memberLeftAlone(m.name, m.host.id)}`);
  }
  stopLead(latest, ports);
  // Sessions first, worktrees after: a folder is not pulled from under a running session (ADR 0005, S5).
  if (!run.newer) sweepRun(run.run, ports, { leaving: true });
  return stopped;
}

/** What `rein team stop` ends with: how many sessions it stopped, and how to come back to a team this rein can open. */
export function stoppedLines(run: TeamRun & { readonly newer?: true }, stopped: number): string[] {
  const t = textsFor(run.options.lang).stopTeam;
  return [t.stopped(stopped, run.run), ...(run.newer ? [] : [t.comeBack(run.run)])];
}

/** Whether a stop has nothing to do: the team was stopped, and none of its sessions runs. Its worktrees were swept then; `rein team sweep` does it again. */
export function isAlreadyStopped(run: TeamRun & { readonly newer?: true }, ports: TeamPorts = realPorts()): boolean {
  return Boolean(run.stoppedAt) && !run.newer && !isOlder(run) && !isRunActive({ ...run, stoppedAt: null }, ports, ports.claude.liveStates());
}

/** What `rein team stop` says of a team that was already stopped. */
export function alreadyStoppedLines(run: TeamRun): string[] {
  const t = textsFor(run.options.lang).stopTeam;
  return [t.already(run.run), t.comeBack(run.run)];
}

function single<T>(items: T[]): T | undefined {
  return items.length === 1 ? items[0] : undefined;
}

/**
 * The member a command names: its exact name (removed ones included, so commands can say so), else
 * the only active member with that persona or base name (`rein team attach architect`).
 */
export function findMember(run: TeamRun, memberName: string): RunMember {
  const exact = run.members.find((m) => m.name === memberName);
  if (exact) return exact;
  const byPersona = activeMembers(run).filter((m) => m.name.replace(/-\d+$/, '') === memberName || m.persona === memberName);
  const member = single(byPersona);
  if (member) return member;
  if (byPersona.length > 1) {
    throw usage((t) => t.teamErrors.ambiguousMember(memberName, byPersona.map((m) => m.name).join(', ')));
  }
  if (/^lead(-\d+)?$/.test(memberName)) {
    throw usage((t) => t.teamErrors.leadNotMember(run.run));
  }
  const names = activeMembers(run).map((m) => m.name);
  throw usage((t) => t.teamErrors.noMemberAmong(run.run, memberName, names.join(', ')));
}

/** Whether a name given to a command means the lead: its session name, or `lead` when no member has that name. */
export function namesLead(run: TeamRun, name: string): boolean {
  return (name === run.lead.session || /^lead(-\d+)?$/.test(name)) && !run.members.some((m) => m.name === name);
}

/** `rein team attach lead`: only a lead in tmux can be opened from here (ADR 0027, sections 4 and 5). */
function attachLead(run: TeamRun, ports: TeamPorts): number {
  const id = leadSessionId(run.run);
  const texts = textsFor(run.options.lang).leadTmux;
  const probe = ports.host.probe(id);
  if (probe === 'absent') {
    const isOpen = ports.claude.liveState(run.lead.session) !== undefined;
    throw new UsageError(isOpen ? texts.inTerminal(run.run) : texts.noSession(run.run));
  }
  // A member can make a session of this name before rein does: attached to only when it runs the lead of this run.
  if (!isLeadThere(run.run, ports.host)) throw new UsageError(texts.notOurs(id));
  if (probe === 'exited') throw new UsageError(texts.ended(run.run));
  // As after a start: the terminal says whether the lead goes on, or how it ended.
  return openLead({ run: run.run, hostId: id, lang: run.options.lang }, ports);
}

export function attachMember(run: TeamRun, memberName: string, ports: TeamPorts = realPorts()): number {
  refuseOlder(run);
  if (namesLead(run, memberName)) return attachLead(run, ports);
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
      const t = textsFor(run.options.lang);
      if (!host) ports.out.warn(`rein: ${t.removeMember.notStopped(member.name, t.teamErrors.noHost(member.host.kind))}`);
      else if (closeMemberSession(run.run, member.name, id, host) === 'other') ports.out.warn(`rein: ${textsFor(run.options.lang).leadTmux.memberLeftAlone(member.name, id)}`);
    });
  // The record is read again right before the kill: a member brought back since is no longer the one removed here.
  if (runs.read(run.run).members.find((m) => m.name === member.name)?.removedAt !== member.removedAt) {
    ports.out.warn(`rein: ${textsFor(run.options.lang).removeMember.broughtBack(member.name)}`);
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
function withMail<T>(run: TeamRun, ports: TeamPorts, work: () => T): T | undefined {
  try {
    return work();
  } catch (err) {
    const texts = textsFor(run.options.lang);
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
  let member = discard && !leftRunning && found.removedAt && found.worktree ? found : undefined;
  if (!member) {
    member = removeMember(run, memberName, undefined, {}, undefined, ports);
    const t = textsFor(run.options.lang).removeMember;
    ports.out.info(leftRunning ? t.wasRunning(member.name, run.run) : t.removed(member.name, run.run));
  }
  // With the member as it was removed: one that `add` brought back since keeps its worktree.
  const asRead = { ...ports.runs.read(run.run), members: [member] };
  sweepRun(run.run, ports, { members: [member.name], leaving: true, discard, confirmed, asRead });
}

/** The team's default profile at the end of its line in `rein team list`; nothing for a team with none. */
function profileOf(run: TeamRun, texts: MenuTexts): string {
  const label = profileLabel(run, run.options.gateway);
  return label ? texts.teamProfile.listed(label) : '';
}

/** `rein team list`; teams that cannot start, checked against `personas`, say why. */
export function printList(personas?: ReadonlySet<string>, cwd: string = process.cwd(), ports: TeamPorts = realPorts(), texts: MenuTexts = MENU_TEXTS.en): void {
  const t = texts.teamList;
  const saved = listTeams(cwd, undefined, personas, texts.problems);
  ports.out.info(t.saved);
  if (saved.length === 0) ports.out.info(t.noSaved);
  for (const team of saved) {
    const head = `  ${team.name} (${t.source[team.source]})`;
    if (team.error) {
      ports.out.info(`${head}  ${t.invalid(team.error)}`);
      continue;
    }
    const members = team.def.members.map(listedMember).join(', ') || t.none;
    ports.out.info(`${head}  ${team.def.dynamic ? t.dynamic : ''}${t.members(members)}`);
  }
  const states = ports.claude.liveStates(); // One scan of the sessions for the whole command.
  const running = listRuns().filter((r) => isRunActive(r, ports, states));
  ports.out.info(t.running);
  if (running.length === 0) ports.out.info(t.noRunning);
  for (const run of running) {
    const lead = isLeadUp(run, ports, states) ? '' : t.leadDown;
    const members = activeMembers(run).map((m) => m.name).join(', ') || t.none;
    ports.out.info(`  ${run.run}  ${t.team(run.team)}  ${run.cwd}  ${t.members(members)}${profileOf(run, texts)}${lead}`);
  }
  // Not stopped, yet nothing is up (e.g. after a reboot): only resume can bring these back.
  const here = runsHere(cwd);
  const down = here.filter((r) => !r.stoppedAt && !isRunActive(r, ports, states));
  const resumable = down.filter((r) => !isOlder(r));
  if (resumable.length) {
    ports.out.info(t.resumable);
    for (const run of resumable) ports.out.info(comeBackLine(run, texts));
  }
  printStopped(here.filter((r) => r.stoppedAt && !isOlder(r) && !isRunActive(r, ports, states)), ports, texts);
  printOlder(cwd, ports, texts);
}

/** When a run started, as `rein team list` says it. */
const startedAgo = (run: TeamRun, texts: MenuTexts): string => texts.teamList.started(timeAgo(new Date(run.startedAt), new Date(), texts.ago));

/** A team that is down, and the command that brings it back. */
const comeBackLine = (run: TeamRun, texts: MenuTexts): string => `  ${run.run}  ${texts.teamList.team(run.team)}  ${startedAgo(run, texts)}  rein team resume ${run.run}`;

/** The teams stopped on purpose: only its name brings one back, so the names are here. */
function printStopped(stopped: TeamRun[], ports: TeamPorts, texts: MenuTexts): void {
  if (stopped.length === 0) return;
  ports.out.info(texts.teamList.stopped);
  for (const run of stopped.slice(0, MAX_STOPPED)) ports.out.info(comeBackLine(run, texts));
  if (stopped.length > MAX_STOPPED) ports.out.info(texts.teamList.moreStopped(stopped.length - MAX_STOPPED));
}

/** The runs of an older rein: stopped or not, all that is left to do with them is to prune them (ADR 0008). */
function printOlder(cwd: string, ports: TeamPorts, texts: MenuTexts): void {
  const older = runsHere(cwd).filter(isOlder);
  if (older.length === 0) return;
  ports.out.info(texts.teamList.older);
  for (const run of older) ports.out.info(`  ${run.run}  ${startedAgo(run, texts)}`);
}
