/** Whether a team of a project has a member on opencode (ADR 0021), whose provider then reads the texts of its sessions. */
import { listTeams } from './definition.js';
import { listRuns, sameProject } from './registry.js';

/** A saved team, or a run of the project of `cwd` that may be resumed. */
export function hasOpencodeMember(cwd: string): boolean {
  const members = [...listTeams(cwd).flatMap((team) => team.def.members ?? []), ...listRuns().filter((run) => sameProject(run.cwd, cwd)).flatMap((run) => run.members)];
  return members.some((member) => member.program === 'opencode');
}
