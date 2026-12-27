/** How `rein team status` and a start say to open a session of a team: with rein's own command, not the session host's. */
import { RUN_ENV } from '../shared/run-record.js';
import { attachLine } from './member.js';
import { availableHost } from './member-row.js';
import type { TeamPorts } from './ports.js';
import { sameProject, type RunMember, type TeamRun } from './registry.js';
import { isRunActive, type LiveStates } from './run-state.js';

/**
 * `rein team attach <name>` for a session of `run`, with `--run` only where the short command, typed in `cwd`, would mean
 * another team or none: a folder of another project, another team running here, or a session of another team.
 */
export function attachCommands(run: TeamRun, ports: TeamPorts, states?: LiveStates, cwd: string = process.cwd()): (name: string) => string {
  const own = ports.env[RUN_ENV];
  const short =
    (!own || own === run.run) &&
    sameProject(run.cwd, cwd) &&
    !ports.runs.list().some((other) => other.run !== run.run && sameProject(other.cwd, cwd) && isRunActive(other, ports, states));
  const which = short ? '' : ` --run ${run.run}`;
  return (name) => `rein team attach ${name}${which}`;
}

/** How to open `member`: undefined when it has no session to open. A host this rein does not have is named instead. */
export function openMember(member: RunMember, command: (name: string) => string, ports: TeamPorts, lang?: string): string | undefined {
  const host = availableHost(member, ports);
  if (!host) return attachLine(member, ports.host, lang);
  return host.probe(member.host.id) === 'absent' ? undefined : command(member.name);
}
