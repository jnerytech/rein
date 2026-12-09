import { UsageError } from '../args.js';
import { liveSessionState } from '../session-name.js';
import { listTeams } from './definition.js';
import { listRuns, resolveRun, writeRun, type TeamRun } from './registry.js';
import { attachCommand, attachSession, hasSession, isPaneDead, killSession } from './tmux.js';

/** A member's state: Claude's own session status when it is up, else what tmux says. */
export function memberState(tmuxName: string, session: string): string {
  const live = liveSessionState(session);
  if (live) return live;
  if (!hasSession(tmuxName)) return 'stopped';
  return isPaneDead(tmuxName) ? 'exited' : 'starting';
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
    console.log(`  ${run.run}  ${run.cwd}  members: ${run.members.map((m) => m.name).join(', ')}`);
  }
}
