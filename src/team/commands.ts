import { UsageError } from '../args.js';
import { liveSessionState, timeAgo } from '../session-name.js';
import { listTeams } from './definition.js';
import { listRuns, resolveResumableRun, resolveRun, runsHere, writeRun, type TeamRun } from './registry.js';
import { attachCommand, attachSession, hasSession, isPaneDead, killSession } from './tmux.js';

/** A member's state: Claude's own session status when it is up, else what tmux says. */
export function memberState(tmuxName: string, session: string): string {
  const live = liveSessionState(session);
  if (live) return live;
  if (!hasSession(tmuxName)) return 'stopped';
  return isPaneDead(tmuxName) ? 'exited' : 'starting';
}

/** A member in one of these states is down: `rein team resume` brings it back. */
export function isDown(state: string): boolean {
  return state === 'stopped' || state === 'exited';
}

/** Something to bring back: the coordinator is not open, or a member is down. */
export function isResumable(run: TeamRun): boolean {
  return (
    liveSessionState(run.coordinator.session) === undefined ||
    run.members.some((m) => isDown(memberState(m.tmux, m.session)))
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
  const down = run.members.filter((m) => isDown(memberState(m.tmux, m.session))).length;
  if (down) parts.push(`${down}/${run.members.length} member${run.members.length === 1 ? '' : 's'} down`);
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
  return liveSessionState(run.coordinator.session) !== undefined || run.members.some((m) => hasSession(m.tmux));
}

/** The run a subcommand means; `orLatest` falls back to this folder's latest run (for status). */
export function resolveActiveRun(id: string | undefined, orLatest = false, cwd: string = process.cwd()): TeamRun {
  return resolveRun(id, cwd, isRunActive, undefined, orLatest);
}

export function printStatus(run: TeamRun): void {
  const coordinator = liveSessionState(run.coordinator.session) ?? 'not running';
  console.log(`Team ${run.run} in ${run.cwd}${run.stoppedAt ? ` (stopped ${run.stoppedAt})` : ''}`);
  const width = Math.max('coordinator'.length, ...run.members.map((m) => m.name.length));
  const sessionWidth = Math.max(run.coordinator.session.length, ...run.members.map((m) => m.session.length));
  console.log(`  ${'coordinator'.padEnd(width)}  ${run.coordinator.session.padEnd(sessionWidth)}  ${coordinator}`);
  for (const m of run.members) {
    const state = memberState(m.tmux, m.session);
    console.log(`  ${m.name.padEnd(width)}  ${m.session.padEnd(sessionWidth)}  ${state.padEnd(8)}  ${attachCommand(m.tmux)}`);
  }
  if (run.stoppedAt || isResumable(run)) console.log(`Resume with: rein team resume ${run.run}`);
}

export function stopRun(run: TeamRun): number {
  let stopped = 0;
  for (const m of run.members) if (killSession(m.tmux)) stopped++;
  run.stoppedAt = new Date().toISOString();
  writeRun(run);
  return stopped;
}

function single<T>(items: T[]): T | undefined {
  return items.length === 1 ? items[0] : undefined;
}

export function attachMember(run: TeamRun, memberName: string): number {
  const byPersona = run.members.filter((m) => m.name.replace(/-\d+$/, '') === memberName || m.persona === memberName);
  const member = run.members.find((m) => m.name === memberName) ?? single(byPersona);
  if (!member && byPersona.length > 1) {
    throw new UsageError(`"${memberName}" matches ${byPersona.map((m) => m.name).join(', ')}; pick one.`);
  }
  if (!member) {
    throw new UsageError(`Team ${run.run} has no member "${memberName}". Members: ${run.members.map((m) => m.name).join(', ')}.`);
  }
  if (!hasSession(member.tmux)) throw new UsageError(`${memberName} is not running (tmux session ${member.tmux} is gone).`);
  return attachSession(member.tmux);
}

export function printList(cwd: string = process.cwd()): void {
  const saved = listTeams(cwd);
  console.log('Saved teams:');
  if (saved.length === 0) console.log('  (none) — create one with rein team, or --save <name>');
  for (const team of saved) {
    const members = team.def.members.map((m) => m.name).join(', ');
    console.log(`  ${team.name} (${team.source})  members: ${members}`);
  }
  const running = listRuns().filter(isRunActive);
  console.log('\nRunning teams:');
  if (running.length === 0) console.log('  (none)');
  for (const run of running) {
    const coordinator = liveSessionState(run.coordinator.session) ? '' : '  (coordinator not running)';
    console.log(`  ${run.run}  ${run.cwd}  members: ${run.members.map((m) => m.name).join(', ')}${coordinator}`);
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
