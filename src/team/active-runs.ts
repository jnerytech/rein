/**
 * Which of a project's teams are running, for `rein project store` (ADR 0007, section 7). It lives
 * here, not in project.ts, because the team modules import project.ts.
 */
import { realRoot } from '../locations.js';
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

/** How many members of run `id` are active (not removed); none when its record is not in this state folder. */
export function activeMemberCount(id: string, ports: TeamPorts = realPorts()): number {
  try {
    return activeMembers(ports.runs.read(id)).length;
  } catch {
    return 0;
  }
}
