/**
 * Which of a project's teams are running, for `rein project store` (ADR 0007, section 7), and which of their members on
 * a provider, for `rein opencode logout` (ADR 0021). It lives here, not in project.ts, because the team modules import
 * project.ts.
 */
import { plain } from '../fs-util.js';
import { realRoot } from '../locations.js';
import { lookupProject } from '../project.js';
import { isStopped } from '../shared/quota.js';
import { openState } from './member-row.js';
import { isRunActive } from './run-state.js';
import { realPorts, type TeamPorts } from './ports.js';
import { activeMembers, sameProject } from './registry.js';

/** The ids of the teams of the project at `root` that are running: a team that died without a stop is not one. */
export function activeRuns(root: string, ports: TeamPorts = realPorts()): string[] {
  return ports.runs
    .list()
    .filter((run) => sameProject(run.cwd, root) || sameProject(realRoot(run.cwd), root))
    .filter((run) => isRunActive(run, ports))
    .map((run) => run.run);
}

/** The ids of the recorded teams of the project of `cwd`, running or not, started from any of its checkouts. */
export function projectRuns(cwd: string, ports: TeamPorts = realPorts()): string[] {
  const { key } = lookupProject(cwd, ports.env);
  const keys = new Map<string, string | undefined>();
  const keyOf = (folder: string): string | undefined => {
    if (!keys.has(folder)) {
      let found: string | undefined;
      try {
        found = lookupProject(folder, ports.env).key;
      } catch {
        found = undefined; // A folder that cannot be looked up is no part of this project.
      }
      keys.set(folder, found);
    }
    return keys.get(folder);
  };
  return ports.runs
    .list()
    .filter((run) => keyOf(run.cwd) === key)
    .map((run) => run.run);
}

/** Whether one of the teams `ids` runs and is stopped at its usage limit. A team that ended keeps the level it ended with. */
export function stoppedAtLimit(ids: readonly string[], ports: TeamPorts = realPorts()): boolean {
  return ids.some((id) => {
    try {
      const run = ports.runs.read(id);
      return isStopped(run.options, run.quotaState) && isRunActive(run, ports);
    } catch {
      return false; // A record that is gone stops nothing.
    }
  });
}

/** How many members of run `id` are active (not removed); none when its record is not in this state folder. */
export function activeMemberCount(id: string, ports: TeamPorts = realPorts()): number {
  try {
    return activeMembers(ports.runs.read(id)).length;
  } catch {
    return 0;
  }
}

/**
 * The open members of this project's teams that run on `provider` in another program, each as `name (run)`: what they keep
 * of that provider is in use. The project is the one rein keeps their files under, wherever its folder was typed from.
 */
export function openMembersOn(provider: string, cwd: string, ports: TeamPorts = realPorts()): string[] {
  const { key } = lookupProject(cwd, ports.env);
  // As a disk that takes either case for one name would have it.
  const on = `${provider}/`.toLowerCase();
  return ports.runs.list().flatMap((run) => {
    const open = run.members.filter((member) => member.program !== undefined && String(member.model).toLowerCase().startsWith(on) && openState(run, member, ports) !== undefined);
    return open.length > 0 && lookupProject(run.cwd, ports.env).key === key ? open.map((member) => `${plain(member.name)} (${plain(run.run)})`) : [];
  });
}
