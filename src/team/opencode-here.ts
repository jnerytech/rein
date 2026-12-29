/** Whether a team of a project has a member on opencode (ADR 0021), whose provider then reads the texts of its sessions. */
import { listTeams } from './definition.js';
import { listRuns, sameProject } from './registry.js';

/** A saved team, or a run of the project of `cwd` that may be resumed. */
export function hasOpencodeMember(cwd: string): boolean {
  // A definition names the program; a run's record keeps its name beside its session.
  const saved = listTeams(cwd).some((team) => team.def.members?.some((member) => member.program === 'opencode'));
  return saved || listRuns().some((run) => sameProject(run.cwd, cwd) && run.members.some((member) => member.program?.name === 'opencode'));
}
