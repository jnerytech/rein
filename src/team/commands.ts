import { UsageError } from '../args.js';
import { liveSessionState, timeAgo } from '../session-name.js';
import { tuningCell } from '../personas.js';
import { listTeams } from './definition.js';
import {
  activeMembers,
  listRuns,
  resolveResumableRun,
  resolveRun,
  runsHere,
  updateRun,
  type LockOptions,
  type RunMember,
  type TeamRun,
} from './registry.js';
import { attachCommand, attachSession, hasSession, isPaneDead, killSession } from './tmux.js';

/** A member's state: `removed`, else Claude's own session status when it is up, else what tmux says. */
export function memberState(member: RunMember): string {
  if (member.removedAt) return 'removed';
  const live = liveSessionState(member.session);
  if (live) return live;
  if (!hasSession(member.tmux)) return 'stopped';
  return isPaneDead(member.tmux) ? 'exited' : 'starting';
}

/** A member in one of these states is down: `rein team resume` brings it back. */
export function isDown(state: string): boolean {
  return state === 'stopped' || state === 'exited';
}

/** Something to bring back: the coordinator is not open, or a member is down. */
export function isResumable(run: TeamRun): boolean {
  return (
    liveSessionState(run.coordinator.session) === undefined ||
    activeMembers(run).some((m) => isDown(memberState(m)))
  );
}

/** This folder's teams that `rein team resume` could bring back without naming them, newest first. */
export function resumableHere(cwd: string = process.cwd()): TeamRun[] {
  return runsHere(cwd).filter((r) => !r.stoppedAt && isResumable(r));
}

/** "coordinator not running · 2/3 members down · 3 h ago", for the menu and the run picker. */
export function resumeHint(run: TeamRun, now: Date = new Date()): string {
  const parts: string[] = [];
  if (liveSessionState(run.coordinator.session) === undefined) parts.push('coordinator not running');
  const active = activeMembers(run);
  const down = active.filter((m) => isDown(memberState(m))).length;
  if (down) parts.push(`${down}/${active.length} member${active.length === 1 ? '' : 's'} down`);
  parts.push(timeAgo(new Date(run.startedAt), now));
  return parts.join(' · ');
}

/** The run `rein team resume` means (see `resolveResumableRun`). */
export function resolveResumable(
  id: string | undefined,
  fromEnv: string | undefined,
  cwd: string = process.cwd(),
): TeamRun {
  return resolveResumableRun(id, cwd, isResumable, undefined, fromEnv);
}

/** A run counts as active until stopped, while its coordinator or any member is still up. */
export function isRunActive(run: TeamRun): boolean {
  if (run.stoppedAt) return false;
  return liveSessionState(run.coordinator.session) !== undefined || activeMembers(run).some((m) => hasSession(m.tmux));
}

/** The run a subcommand means; `orLatest` falls back to this folder's latest run (for status). */
export function resolveActiveRun(id: string | undefined, orLatest = false, cwd: string = process.cwd()): TeamRun {
  return resolveRun(id, cwd, isRunActive, undefined, orLatest);
}

export function printStatus(run: TeamRun): void {
  const coordinator = liveSessionState(run.coordinator.session) ?? 'not running';
  console.log(`Team ${run.run} in ${run.cwd}${run.stoppedAt ? ` (stopped ${run.stoppedAt})` : ''}`);
  if (run.options.dynamic) console.log(`  dynamic · ${activeMembers(run).length}/${run.options.dynamic.max} active members`);
  const width = Math.max('coordinator'.length, ...run.members.map((m) => m.name.length));
  const sessionWidth = Math.max(run.coordinator.session.length, ...run.members.map((m) => m.session.length));
  // What each session runs with, by the launch rule (memberLaunchOptions): its recorded values, else
  // the team's (runs from before persona defaults recorded nothing per session).
  const tuning = (s: { model?: string; effort?: string }) =>
    tuningCell({ model: s.model ?? run.options.model, effort: s.effort ?? run.options.effort });
  const tuningWidth = Math.max(tuning(run.coordinator).length, ...run.members.map((m) => tuning(m).length));
  const cells = (name: string, s: { session: string; model?: string; effort?: string }) =>
    `  ${name.padEnd(width)}  ${s.session.padEnd(sessionWidth)}  ${tuning(s).padEnd(tuningWidth)}`;
  console.log(`${cells('coordinator', run.coordinator)}  ${coordinator}`);
  for (const m of run.members) {
    const state = m.removedAt ? `removed ${timeAgo(new Date(m.removedAt))}` : memberState(m);
    const attach = m.removedAt ? '' : `  ${attachCommand(m.tmux)}`;
    console.log(`${cells(m.name, m)}  ${state.padEnd(8)}${attach}`.trimEnd());
  }
  if (run.stoppedAt || isResumable(run)) console.log(`Resume with: rein team resume ${run.run}`);
}

/**
 * Marks the run stopped and kills its members' tmux sessions. A record written by a newer rein is
 * not changed (this rein cannot write it back), but its sessions are still killed: a stop must work.
 */
export function stopRun(run: TeamRun & { readonly newer?: true }): number {
  let latest: TeamRun = run;
  if (run.newer) {
    console.error(`rein: run ${run.run} was written by a newer rein; stopped its sessions without updating the record`);
  } else {
    // Marked stopped under the lock first, so a concurrent add is either seen here or refused after.
    latest = updateRun(run.run, (r) => {
      r.stoppedAt = new Date().toISOString();
    }).run;
  }
  let stopped = 0;
  for (const m of latest.members) if (killSession(m.tmux)) stopped++;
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
  if (/^coordinator(-\d+)?$/.test(memberName)) {
    throw new UsageError(`The coordinator is not a member; stop the whole team with rein team stop ${run.run}.`);
  }
  const names = activeMembers(run).map((m) => m.name);
  throw new UsageError(`Team ${run.run} has no member "${memberName}". Members: ${names.join(', ') || '(none)'}.`);
}

export function attachMember(run: TeamRun, memberName: string): number {
  const member = findMember(run, memberName);
  if (member.removedAt) throw new UsageError(`${member.name} was removed from team ${run.run}.`);
  if (!hasSession(member.tmux)) throw new UsageError(`${memberName} is not running (tmux session ${member.tmux} is gone).`);
  return attachSession(member.tmux);
}

/**
 * `rein team remove`: drops a member from the team. The record is written before its session is
 * killed, since a member removing itself dies with its session.
 */
export function removeMember(
  run: TeamRun,
  memberName: string,
  kill: (tmux: string) => unknown = killSession,
  opts: LockOptions = {},
  now: Date = new Date(),
): RunMember {
  const { result: member } = updateRun(
    run.run,
    (latest) => {
      const found = findMember(latest, memberName);
      if (found.removedAt) throw new UsageError(`${found.name} was already removed from team ${run.run}.`);
      found.removedAt = now.toISOString();
      return found;
    },
    opts,
  );
  kill(member.tmux);
  return member;
}

/** `rein team list`; teams that cannot start, checked against `personas`, say why. */
export function printList(personas?: ReadonlySet<string>, cwd: string = process.cwd()): void {
  const saved = listTeams(cwd, undefined, personas);
  console.log('Saved teams:');
  if (saved.length === 0) console.log('  (none) — create one with rein team, or --save <name>');
  for (const team of saved) {
    if (team.error) {
      console.log(`  ${team.name} (${team.source})  invalid: ${team.error}`);
      continue;
    }
    const members = team.def.members.map((m) => m.name).join(', ') || '(none)';
    console.log(`  ${team.name} (${team.source})  ${team.def.dynamic ? 'dynamic  ' : ''}members: ${members}`);
  }
  const running = listRuns().filter(isRunActive);
  console.log('\nRunning teams:');
  if (running.length === 0) console.log('  (none)');
  for (const run of running) {
    const coordinator = liveSessionState(run.coordinator.session) ? '' : '  (coordinator not running)';
    console.log(`  ${run.run}  ${run.cwd}  members: ${activeMembers(run).map((m) => m.name).join(', ') || '(none)'}${coordinator}`);
  }
  // Not stopped, yet nothing is up (e.g. after a reboot): only resume can bring these back.
  const resumable = runsHere(cwd).filter((r) => !r.stoppedAt && !isRunActive(r));
  if (resumable.length) {
    console.log('\nResumable here:');
    for (const run of resumable) {
      console.log(`  ${run.run}  started ${timeAgo(new Date(run.startedAt))}  rein team resume ${run.run}`);
    }
  }
}
