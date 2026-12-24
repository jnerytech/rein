/** What a member's host and, for one on another program, its state file say of it (ADR 0021, section 3). */
import { join } from 'node:path';
import { UsageError } from '../args.js';
import { isProcessStopped, isSessionAlive } from '../claude-store.js';
import { safeRead } from '../fs-util.js';
import { memberProcessRuns } from './opencode/member-state.js';
import { MAX_AGENT_STATE_BYTES, parseAgentState, type AgentState } from '../shared/agent-state.js';
import { programRow, type ProgramRow } from '../shared/program-row.js';
import type { SessionHost } from './host.js';
import { memberHost, realPorts, type TeamPorts } from './ports.js';
import { hostOf, runDir, type RunMember, type TeamRun } from './registry.js';

/** The member's host, or undefined when it runs in a host this rein does not have (from a newer rein). */
export function availableHost(member: RunMember, ports: TeamPorts): SessionHost | undefined {
  try {
    return memberHost(member, ports);
  } catch (err) {
    if (err instanceof UsageError) return undefined;
    throw err;
  }
}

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
    isStopped: (process) => isSessionAlive(process.pid, process.start) && isProcessStopped(process.pid),
  });
}

/**
 * Whether the member is open, asked before anything of it is taken (its folder, its locks, its run), whatever its
 * program; undefined when it is not. A member on Claude Code is what Claude says of its session. One on another program,
 * of which Claude knows nothing, is open while its pane runs or a process its state file names does. What cannot be told
 * counts as open.
 */
export function openState(run: TeamRun, member: RunMember, ports: TeamPorts, live?: ReadonlyMap<string, string>): string | undefined {
  if (member.program === undefined) return live ? live.get(member.session) : ports.claude.liveState(member.session);
  const host = availableHost(member, ports);
  if (!host) return 'unknown';
  if (host.probe(hostOf(member).id) !== 'running') return memberProcessRuns(run.run, member.name, ports.env) ? 'unknown' : undefined;
  return programMemberRow(run, member, ports).state;
}
