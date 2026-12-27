/** What a team that takes its context from its repository alone reads differently (ADR 0028). */
import { join } from 'node:path';
import { contextFolder } from '../context.js';
import { projectPaths } from '../project.js';
import { REIN_DIR } from '../storage.js';
import { withoutUserPersonas, type PersonaCatalog } from '../personas.js';
import type { TeamRun } from './registry.js';

/** The personas a run has: with `--repo-only`, rein's and the repository's. */
export const catalogFor = (run: Pick<TeamRun, 'options'>, catalog: PersonaCatalog): PersonaCatalog =>
  run.options.repoOnly ? withoutUserPersonas(catalog) : catalog;

/**
 * Whether the project of a run keeps its context where a session of `--repo-only` reads none of it: outside the repository.
 * rein then offers to write no context for the team, which could not read it.
 */
export function contextOutOfReach(run: Pick<TeamRun, 'options' | 'cwd'>, env: NodeJS.ProcessEnv): boolean {
  if (!run.options.repoOnly) return false;
  const paths = projectPaths(run.cwd, env, () => {});
  return paths.context !== contextFolder(join(paths.root, REIN_DIR));
}
