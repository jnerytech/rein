/**
 * Whether a member or a run is up: what Claude Code says of its session, else what its host says (ADR 0002). Read by
 * the commands, the plans of a start and a resume, and the agent tools.
 */
import type { HostProbe } from '../shared/host-probe.js';
import { claudeConfigDir, fsClaudeStore } from '../claude-store.js';
import { physical } from '../locations.js';
import { deriveMemberState } from '../shared/member-state.js';
import { folderEnv } from './account.js';
import { isLeadSession, leadSessionId } from './lead-place.js';
import { readsAsOwn } from './member-session.js';
import { availableHost } from './member-row.js';
import { realPorts, type TeamPorts } from './ports.js';
import { activeMembers, type ReadRun, type RunMember, type TeamRun } from './registry.js';

/** What a command that asks about many sessions read once (`ClaudeStore.liveStates`): session name to Claude's status. */
export type LiveStates = ReadonlyMap<string, string>;

/**
 * Whether Claude Code has `session` of `run` open, whatever tmux says: asked in this terminal's Claude Code folder, and in the
 * team's where that is another one.
 */
export function isOpenInClaude(run: TeamRun, session: string, ports: TeamPorts, states?: LiveStates): boolean {
  if (liveOf(ports, session, states) !== undefined) return true;
  const { profile } = run.options;
  return profile !== undefined && physical(profile.dir) !== physical(claudeConfigDir(ports.env)) && fsClaudeStore(folderEnv(ports.env, profile)).liveState(session) !== undefined;
}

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
  return deriveMemberState({ removed: false, probe: host.probe(member.host.id) });
}

/**
 * A state as a person reads it. Claude Code says `shell` of a session whose turn ended while a command of its own still
 * runs: it is idle, as the hub shows it. rein decides by the state as it is, never by this.
 */
export const shownState = (state: string): string => (state === 'shell' ? 'idle' : state);

/**
 * Whether the run's lead has its tmux session and runs in it. A session of its name that runs something else is not the
 * lead: anyone can make one (ADR 0027, section 5). `probed` is what the host said of that session, when the caller asked.
 */
export function isLeadInTmux(run: TeamRun, ports: TeamPorts, probed?: HostProbe): boolean {
  // A doubtful read (no command) counts as the lead, so a blip never makes a running lead look gone; only a command
  // that was read and is not the lead's is a look-alike (readsAsOwn, as prune's probes).
  return (probed ?? ports.host.probe(leadSessionId(run.run))) === 'running' && readsAsOwn(ports.host, leadSessionId(run.run), (commands) => isLeadSession(run.run, commands));
}

/**
 * Whether the run's lead is up: Claude Code says so of its session, or its session in tmux runs, which holds whatever
 * account folder the caller has (ADR 0027, section 4).
 */
export function isLeadUp(run: TeamRun, ports: TeamPorts, states?: LiveStates, probed?: HostProbe): boolean {
  return isOpenInClaude(run, run.lead.session, ports, states) || isLeadInTmux(run, ports, probed);
}

/** A run from an older rein (ADR 0008): listed and pruned, and no other command takes it. */
export function isOlder(run: TeamRun): boolean {
  return (run as ReadRun).older === true;
}

/** A member in one of these states is down: `rein team resume` brings it back. */
export function isDown(state: string): boolean {
  return state === 'stopped' || state === 'exited';
}

/** Something to bring back: the lead is not open, or a member is down. */
export function isResumable(run: TeamRun, ports: TeamPorts = realPorts(), states?: LiveStates): boolean {
  if (isOlder(run)) return false;
  return (
    !isLeadUp(run, ports, states) ||
    activeMembers(run).some((m) => isDown(memberState(m, ports, states)))
  );
}

/**
 * Whether anyone of the run is up, asked before a change that must reach the whole team at once (ADR 0036, "Teams from before").
 * Unlike `isRunActive`, the record's stop is not believed, and a session whose program ended is down. One in a host this rein
 * cannot ask counts as up.
 */
export function isAnyoneUp(run: TeamRun, ports: TeamPorts = realPorts()): boolean {
  return isLeadUp(run, ports) || activeMembers(run).some((m) => isOpenInClaude(run, m.session, ports) || !isDown(memberState(m, ports)));
}

/** A run counts as active until stopped, while its lead or any member is still up. */
export function isRunActive(run: TeamRun, ports: TeamPorts = realPorts(), states?: LiveStates): boolean {
  if (run.stoppedAt || isOlder(run)) return false;
  return (
    isLeadUp(run, ports, states) ||
    // A member in a host this rein cannot ask counts as up: it may well be.
    activeMembers(run).some((m) => availableHost(m, ports)?.probe(m.host.id) !== 'absent') ||
    // One on a tmux server that this terminal does not find is up all the same.
    activeMembers(run).some((m) => isOpenInClaude(run, m.session, ports, states))
  );
}
