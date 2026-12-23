import { join } from 'node:path';
import { UsageError } from '../args.js';
import { isSessionAlive } from '../claude-store.js';
import { heldByWindows, plain, safeRead } from '../fs-util.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from '../menu-texts.js';
import { timeAgo } from '../session-name.js';
import { DEFAULT_TIER } from '../options.js';
import { tuningCell } from '../personas.js';
import { MAX_AGENT_STATE_BYTES, parseAgentState, type AgentState } from '../shared/agent-state.js';
import { programName, programRow, waitingWords, type ProgramRow } from '../shared/program-row.js';
import { opencodeProgram } from './opencode/supervisor.js';
import type { MemberProgram } from './program.js';
import { deriveMemberState, effectiveTuning } from '../shared/member-state.js';
import { profileLabel } from '../shared/run-record.js';
import { findTeam, listTeams } from './definition.js';
import { hostMissing, type SessionHost } from './host.js';
import { attachLine } from './member.js';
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
  hostOf,
  listRuns,
  refuseOlder,
  resolveResumableRun,
  resolveRun,
  runDir,
  runFolderName,
  runsHere,
  RunBusyError,
  type LockOptions,
  type ReadRun,
  type RunMember,
  type TeamRun,
} from './registry.js';

/** The member's host, or undefined when it runs in a host this rein does not have (from a newer rein). */
function availableHost(member: RunMember, ports: TeamPorts): SessionHost | undefined {
  try {
    return memberHost(member, ports);
  } catch (err) {
    if (err instanceof UsageError) return undefined;
    throw err;
  }
}

/** What a command that asks about many sessions read once (`ClaudeStore.liveStates`): session name to Claude's status. */
export type LiveStates = ReadonlyMap<string, string>;

/** Claude's status for `session`: from `live` when the command read the sessions once, else asked now. */
function liveOf(ports: TeamPorts, session: string, live?: LiveStates): string | undefined {
  return live ? live.get(session) : ports.claude.liveState(session);
}

/**
 * A member's state: `removed`, else Claude's own session status when it is up, else what its host
 * says (`unknown` when this rein does not have that host).
 */
export function memberState(member: RunMember, ports: TeamPorts = realPorts(), states?: LiveStates): string {
  if (member.removedAt) return 'removed';
  // Asked in this order so a live session costs no host call.
  const live = liveOf(ports, member.session, states);
  if (live) return live;
  const host = availableHost(member, ports);
  if (!host) return 'unknown';
  return deriveMemberState({ removed: false, probe: host.probe(hostOf(member).id) });
}

const LEFTOVER_POLL_MS = 200;

/** A member on another program, as its state file and its host tell it (ADR 0021, section 3): Claude Code knows nothing of it. */
export function programMemberRow(run: TeamRun, member: RunMember, ports: TeamPorts = realPorts()): ProgramRow {
  const read = safeRead(join(runDir(run.run, ports.env), 'agents', `${member.name}.json`), MAX_AGENT_STATE_BYTES);
  let file: AgentState | undefined;
  try {
    file = 'text' in read ? parseAgentState(JSON.parse(read.text)) : undefined;
  } catch {
    // Not JSON: the member can write this file.
  }
  return programRow({
    run: run.run,
    member,
    file,
    probe: member.removedAt ? 'absent' : (availableHost(member, ports)?.probe(hostOf(member).id) ?? 'running'),
    startedAt: Math.max(Date.parse(member.revivedAt ?? member.addedAt), run.resumedAt ? Date.parse(run.resumedAt) : 0),
    now: ports.now().getTime(),
    isAlive: (process) => isSessionAlive(process.pid, process.start),
  });
}

/** `waiting (rate limit · 40s)`: the state as a listing shows it. */
function programState(row: ProgramRow, now: number): string {
  if (row.state !== 'waiting') return row.state;
  const seconds = row.retryAt !== undefined ? Math.ceil((row.retryAt - now) / 1000) : 0;
  const next = seconds > 0 ? ` · ${seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)}m`}` : '';
  return `waiting (${waitingWords(row.waitingFor)}${next})`;
}

/** A run from before record version 2 (ADR 0004): listed and stopped, never resumed. */
function isOlder(run: TeamRun): boolean {
  return (run as ReadRun).older === true;
}

/** How listings show a run from before record version 2. */
const OLDER_NOTE = '(from an older rein; start a new team)';

/** A member in one of these states is down: `rein team resume` brings it back. */
export function isDown(state: string): boolean {
  return state === 'stopped' || state === 'exited';
}

/** Something to bring back: the lead is not open, or a member is down. */
export function isResumable(run: TeamRun, ports: TeamPorts = realPorts(), states?: LiveStates): boolean {
  if (isOlder(run)) return false;
  return (
    liveOf(ports, run.lead.session, states) === undefined ||
    activeMembers(run).some((m) => isDown(memberState(m, ports, states)))
  );
}

/** This folder's teams that `rein team resume` could bring back without naming them, newest first. */
export function resumableHere(cwd: string = process.cwd()): TeamRun[] {
  return runsHere(cwd).filter((r) => !r.stoppedAt && isResumable(r));
}

/** A run id without its folder: `docgen-01` for `agent-runtime-code-doc-generator-docgen-01`. The id itself stays what commands take. */
export function shortRunName(run: TeamRun): string {
  const prefix = `${runFolderName(run.cwd)}-`;
  return run.run.startsWith(prefix) && run.run.length > prefix.length ? run.run.slice(prefix.length) : run.run;
}

/**
 * The profiles a run's sessions use, as names only ("profile a", "profiles a, b +1"); nothing when none has one. The `+N` counts profile
 * names that are not shown, not members. Names are cleaned as the hub's label is.
 */
export function runProfiles(run: TeamRun, texts: MenuTexts = MENU_TEXTS.en): string {
  const names = [...new Set([run.lead, ...activeMembers(run)].flatMap((s) => (s.gateway === undefined ? [] : [s.gateway.replace(/[^A-Za-z0-9._:\[\]-]/g, '')])))].filter(Boolean);
  if (names.length === 0) return '';
  if (names.length === 1) return texts.resume.profileOne(names[0]!);
  return texts.resume.profileMany(names.slice(0, 2).join(', '), names.length - 2);
}

/**
 * How the runs of one list are named: the short name and its profiles. Two runs of folders that have the same short name (a project and
 * a subfolder of it, each with its `docgen-01`) keep their whole id, so the list never shows two equal lines.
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

/** "lead not running · 2/3 members down · 3 h ago", for the menu and the run picker. */
export function resumeHint(
  run: TeamRun,
  now: Date = new Date(),
  ports: TeamPorts = realPorts(),
  texts: MenuTexts = MENU_TEXTS.en,
): string {
  const parts: string[] = [];
  if (ports.claude.liveState(run.lead.session) === undefined) parts.push(texts.resume.leadDown);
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
  naming: RunNaming = { command: 'rein team resume' },
): TeamRun {
  return resolveResumableRun(fullRunName(id, cwd, naming, (r) => !r.stoppedAt && isResumable(r)), cwd, (r) => isResumable(r), undefined, fromEnv);
}

/** A run counts as active until stopped, while its lead or any member is still up. */
export function isRunActive(run: TeamRun, ports: TeamPorts = realPorts(), states?: LiveStates): boolean {
  if (run.stoppedAt) return false;
  return (
    liveOf(ports, run.lead.session, states) !== undefined ||
    // A member in a host this rein cannot ask counts as up: it may well be.
    activeMembers(run).some((m) => availableHost(m, ports)?.probe(hostOf(m).id) !== 'absent')
  );
}

/** The run a subcommand means; `orLatest` falls back to this folder's latest run (for status). */
export function resolveActiveRun(id: string | undefined, orLatest = false, cwd: string = process.cwd(), naming: RunNaming = { command: 'rein team status' }): TeamRun {
  return resolveRun(fullRunName(id, cwd, naming, (r) => naming.stopped || isRunActive(r)), cwd, (r) => isRunActive(r), undefined, orLatest);
}

/** The run's folder of worktrees as `status` shows it, or why its record names none rein would use. */
function folderShown(run: TeamRun, ports: TeamPorts): string {
  try {
    return plain(runWorktreesDir(run, ports.env));
  } catch (err) {
    return (err as Error).message;
  }
}

export function printStatus(run: TeamRun, ports: TeamPorts = realPorts()): void {
  const states = ports.claude.liveStates(); // One scan of the sessions for the whole command.
  const lead = states.get(run.lead.session) ?? 'not running';
  ports.out.info(`Team ${run.run} in ${run.cwd}${run.stoppedAt ? ` (stopped ${run.stoppedAt})` : ''}`);
  const dynamic = run.options.dynamic ? ` · dynamic · ${activeMembers(run).length}/${run.options.dynamic.max} active members` : '';
  ports.out.info(`  tier ${run.options.tier ?? DEFAULT_TIER}${dynamic}`);
  const profileTexts = textsFor(run.options.lang).teamProfile;
  const teamProfile = profileLabel(run, run.options.gateway);
  if (teamProfile) ports.out.info(profileTexts.teamLine(teamProfile));
  if (run.options.worktrees) {
    const places = run.members.flatMap((m) => (m.worktree ? [{ name: m.name, ...placeState(run, m.worktree.root, ports) }] : []));
    const worktrees = places.filter((p) => p.state === 'there').length;
    const shared = run.options.worktrees.newMembers === false ? ' · new members share the folder' : '';
    const away = places.flatMap((p) => (p.state === 'unavailable' ? [`${p.name} (${whyUnavailable(p)})`] : []));
    ports.out.info(`  worktrees: ${worktrees} (base ${run.options.worktrees.base})${shared}${away.length ? ` · not available: ${away.join(', ')}` : ''}`);
    ports.out.info(`  worktrees folder: ${folderShown(run, ports)}`);
  }
  ports.out.info(`  ${modelCallsLines(run, ports).join('\n  ')}`);
  const quota = quotaStatus(run, ports);
  if (quota) {
    ports.out.info(`  ${quota}`);
    for (const { who, seconds } of silentWatchers(run.run, ports.env, ports.now().getTime())) ports.out.info(textsFor(run.options.lang).quota.watcherSilent(who, seconds));
  }
  const failed = withMail(ports, () => failedNotices(run.run, ports.env));
  if (failed) ports.out.info(`  ${opencodeTexts(run.options.lang).failedNotices(failed.count, plain(failed.folder))}`);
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
  const programs = [run.lead, ...run.members].map((s) => ('program' in s && s.program !== undefined ? programName(s.program) : 'claude'));
  const programWidth = others.size > 0 ? Math.max(...programs.map((p) => p.length)) : 0;
  const program = (s: TeamRun['lead']) => (programWidth ? `  ${('program' in s && s.program !== undefined ? programName(s.program) : 'claude').padEnd(programWidth)}` : '');
  const profileWidth = anyProfile ? Math.max(...[run.lead, ...run.members].map((s) => profile(s).length)) : 0;
  const cells = (name: string, s: TeamRun['lead']) =>
    `  ${name.padEnd(width)}  ${s.session.padEnd(sessionWidth)}${program(s)}  ${tuning(s).padEnd(tuningWidth)}${anyProfile ? `  ${profile(s).padEnd(profileWidth)}` : ''}`;
  // Only a session that is up: one that is down takes the current files when it comes back.
  const outOfDate = (session: string, isUp: boolean) =>
    isUp && ports.sessions.isContextOutOfDate(run.run, session) ? '  (context out of date)' : '';
  ports.out.info(`${cells('lead', run.lead)}  ${lead}${outOfDate(run.lead.session, lead !== 'not running')}`);
  // Another program's state can say why it waits: the column grows to the longest, so what follows stays in line.
  const stateWidth = Math.max(8, ...[...others].filter(([m]) => !(m as RunMember).removedAt).map(([, row]) => programState(row, ports.now().getTime()).length));
  for (const m of run.members) {
    const other = others.get(m);
    const state = m.removedAt ? `removed ${timeAgo(new Date(m.removedAt))}` : other ? programState(other, ports.now().getTime()) : memberState(m, ports, states);
    const attach = m.removedAt ? '' : `  ${attachLine(m, ports.host)}`;
    // The context a member on another program started with is not tracked.
    const note = outOfDate(m.session, !m.removedAt && !other && !isDown(state));
    ports.out.info(`${cells(m.name, m)}  ${state.padEnd(stateWidth)}${attach}${note}`.trimEnd());
  }
  if (isOlder(run)) ports.out.info(OLDER_NOTE);
  else if (run.stoppedAt || isResumable(run, ports, states)) ports.out.info(`Resume with: rein team resume ${run.run}`);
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
      ports.out.warn(`rein: ${member.name}: what it may have left running was not looked for: ${(err as Error).message}`);
    }
  }
}

/**
 * Marks the run stopped and stops its members' host sessions. A record written by a newer rein is
 * not changed (this rein cannot write it back), but its sessions are still killed: a stop must work.
 */
export function stopRun(run: TeamRun & { readonly newer?: true; readonly older?: true }, ports: TeamPorts = realPorts()): number {
  let latest: TeamRun = run;
  if (run.newer || run.older) {
    ports.out.warn(`rein: run ${run.run} was written by ${run.newer ? 'a newer' : 'an older'} rein; stopped its sessions without updating the record`);
  } else {
    // Marked stopped under the lock first, so a concurrent add is either seen here or refused after.
    try {
      latest = ports.runs.update(run.run, (r) => {
        r.stoppedAt = ports.now().toISOString();
      }).run;
    } catch (err) {
      // A stop must work: with the lock stuck, or Windows still refusing it or the record, the sessions end and the record stays as it is.
      if (!(err instanceof RunBusyError) && !heldByWindows(err, ports.platform)) throw err;
      ports.out.warn(`rein: ${(err as Error).message.replace(/\.?$/, '.')} The sessions are stopped, but ${run.run} is not marked stopped.`);
    }
  }
  let stopped = 0;
  for (const m of latest.members) {
    const host = availableHost(m, ports);
    if (!host) {
      ports.out.warn(`rein: ${m.name} was not stopped: ${hostMissing(hostOf(m).kind)}`);
      continue;
    }
    if (host.stop(hostOf(m).id)) stopped++;
  }
  // Sessions first, worktrees after: a folder is not pulled from under a running session (ADR 0005, S5).
  if (!run.newer && !run.older) sweepRun(run.run, ports, { leaving: true });
  return stopped;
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
    throw new UsageError(`"${memberName}" matches ${byPersona.map((m) => m.name).join(', ')}; pick one.`);
  }
  if (/^lead(-\d+)?$/.test(memberName)) {
    throw new UsageError(`The lead is not a member; stop the whole team with rein team stop ${run.run}.`);
  }
  const names = activeMembers(run).map((m) => m.name);
  throw new UsageError(`Team ${run.run} has no member "${memberName}". Members: ${names.join(', ') || '(none)'}.`);
}

export function attachMember(run: TeamRun, memberName: string, ports: TeamPorts = realPorts()): number {
  refuseOlder(run);
  const member = findMember(run, memberName);
  if (member.removedAt) throw new UsageError(`${member.name} was removed from team ${run.run}.`);
  const host = memberHost(member, ports);
  const { kind, id } = hostOf(member);
  if (host.probe(id) === 'absent') {
    throw new UsageError(`${memberName} is not running (${kind} session ${id} is gone).`);
  }
  return host.attach(id);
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
    if (found.removedAt) throw new UsageError(`${found.name} was already removed from team ${run.run}.`);
    found.removedAt = removedAt;
    found.mailCountOwed = true;
    // Listed with the removal, in one write: whoever delivers sends a removed member's message only if it is on the list.
    const kept = withMail(ports, () => keptMail(run.run, found.name, ports.env)) ?? [];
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
      if (host) host.stop(id);
      else ports.out.warn(`rein: ${member.name} was not stopped: ${hostMissing(hostOf(member).kind)}`);
    });
  // The record is read again right before the kill: a member brought back since is no longer the one removed here.
  if (runs.read(run.run).members.find((m) => m.name === member.name)?.removedAt !== removedAt) {
    ports.out.warn(`rein: ${member.name} was brought back meanwhile, so its session was not stopped.`);
    return member;
  }
  // What it left is counted once it is stopped, so that what it was sending is counted too. One that removes itself dies
  // with its session: it is counted before.
  const isSelf = ports.env[MEMBER_NAME_ENV] === member.name || isSessionOf(member, ports);
  if (isSelf) drop();
  try {
    stop(hostOf(member).id);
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
    withMail(ports, () => {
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
function withMail<T>(ports: TeamPorts, work: () => T): T | undefined {
  try {
    return work();
  } catch (err) {
    ports.out.warn(`rein: the team's messages were left as they are: ${(err as Error).message}`);
    return undefined;
  }
}

/**
 * `rein team remove`: the member leaves (`removeMember`), then its worktree goes or is kept with the work
 * in it, its session stopped first (ADR 0005, S5). With `discard`, a member removed before whose worktree
 * was kept goes straight to the sweep: that is the way out the kept worktree was told.
 */
export function removeCommand(run: TeamRun, memberName: string, discard: boolean | undefined, ports: TeamPorts = realPorts()): void {
  const found = discard ? findMember(ports.runs.read(run.run), memberName) : undefined;
  // Asked before anything changes.
  const confirmed = found ? confirmDiscard(run.run, ports, [found.name]) : undefined;
  let member = found?.removedAt && found.worktree ? found : undefined;
  if (!member) {
    member = removeMember(run, memberName, undefined, {}, undefined, ports);
    ports.out.info(`Removed ${member.name} from team ${run.run}.`);
  }
  sweepRun(run.run, ports, { members: [member.name], leaving: true, discard, confirmed });
}

/** The team's default profile at the end of its line in `rein team list`; nothing for a team with none. */
function profileOf(run: TeamRun): string {
  const label = profileLabel(run, run.options.gateway);
  return label ? textsFor(run.options.lang).teamProfile.listed(label) : '';
}

/** `rein team list`; teams that cannot start, checked against `personas`, say why. */
export function printList(personas?: ReadonlySet<string>, cwd: string = process.cwd(), ports: TeamPorts = realPorts()): void {
  const saved = listTeams(cwd, undefined, personas);
  ports.out.info('Saved teams:');
  if (saved.length === 0) ports.out.info('  (none) — create one with rein team, or --save <name>');
  for (const team of saved) {
    if (team.error) {
      ports.out.info(`  ${team.name} (${team.source})  invalid: ${team.error}`);
      continue;
    }
    const members = team.def.members.map((m) => m.name).join(', ') || '(none)';
    ports.out.info(`  ${team.name} (${team.source})  ${team.def.dynamic ? 'dynamic  ' : ''}members: ${members}`);
  }
  const states = ports.claude.liveStates(); // One scan of the sessions for the whole command.
  const running = listRuns().filter((r) => isRunActive(r, ports, states));
  ports.out.info('\nRunning teams:');
  if (running.length === 0) ports.out.info('  (none)');
  for (const run of running) {
    const lead = isOlder(run) ? `  ${OLDER_NOTE}` : states.get(run.lead.session) ? '' : '  (lead not running)';
    ports.out.info(`  ${run.run}  (team: ${run.team})  ${run.cwd}  members: ${activeMembers(run).map((m) => m.name).join(', ') || '(none)'}${profileOf(run)}${lead}`);
  }
  // Not stopped, yet nothing is up (e.g. after a reboot): only resume can bring these back.
  const down = runsHere(cwd).filter((r) => !r.stoppedAt && !isRunActive(r, ports, states));
  const resumable = down.filter((r) => !isOlder(r));
  if (resumable.length) {
    ports.out.info('\nResumable here:');
    for (const run of resumable) ports.out.info(`  ${run.run}  (team: ${run.team})  started ${timeAgo(new Date(run.startedAt))}  rein team resume ${run.run}`);
  }
  // Resume refuses these (ADR 0004), so they are not listed as resumable.
  const older = down.filter(isOlder);
  if (older.length) {
    ports.out.info('\nFrom an older rein here (resume refuses them; start a new team, and rein team prune deletes them):');
    for (const run of older) ports.out.info(`  ${run.run}  started ${timeAgo(new Date(run.startedAt))}`);
  }
}
