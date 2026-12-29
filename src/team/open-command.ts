/** How `rein team status`, a start and the lead's closing notice say to open a session of a team: with rein's own command, not the session host's. */
import { RUN_ENV } from '../shared/run-record.js';
import { attachLine } from './member.js';
import { availableHost } from './member-row.js';
import type { TeamPorts } from './ports.js';
import { namesLead, sameProject, type RunMember, type TeamRun } from './registry.js';
import { isRunActive, type LiveStates } from './run-state.js';

/**
 * `rein team attach <name>` for a session of `run`, with `--run` only where the short command, typed in `cwd`, would mean
 * another team or none: a folder of another project, another team running here, or a session of another team. The short
 * command names no lead: `rein team attach` alone opens it.
 */
export function attachCommands(run: TeamRun, ports: TeamPorts, states?: LiveStates, cwd: string = ports.typedIn): (name: string) => string {
  const own = ports.env[RUN_ENV];
  const short =
    (!own || own === run.run) &&
    sameProject(run.cwd, cwd) &&
    !ports.runs.list().some((other) => other.run !== run.run && sameProject(other.cwd, cwd) && isRunActive(other, ports, states));
  if (!short) return (name) => `rein team attach ${name} --run ${run.run}`;
  return (name) => (namesLead(run, name) ? 'rein team attach' : `rein team attach ${name}`);
}

/** How to open `member`: undefined when it has no session to open. A host this rein does not have is named instead. */
export function openMember(member: RunMember, command: (name: string) => string, ports: TeamPorts, lang?: string): string | undefined {
  if (availableHost(member, ports)?.probe(member.host.id) === 'absent') return undefined;
  return attachLine(member, command(member.name), ports.host, lang);
}
