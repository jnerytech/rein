/** A run on record without a start: `createRun`, and its id reserved as the start reserves it. */
import type { TeamDef } from '../../src/team/definition.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fsRunStore, type TeamRun } from '../../src/team/registry.js';
import { createRun, type CreateRunOptions } from '../../src/team/run-factory.js';

/** When another run took the id meanwhile, moves on to the next number; the id that counts is the one reserved. */
export function claimNewRun(
  def: TeamDef,
  team: string,
  cwd: string,
  opts: Omit<CreateRunOptions, 'taken'> = {},
  ports: TeamPorts = realPorts(),
): TeamRun {
  const runs = opts.dir === undefined ? ports.runs : fsRunStore({ dir: opts.dir });
  const taken: string[] = [];
  for (;;) {
    const run = createRun(def, team, cwd, { ...opts, taken }, { ...ports, runs });
    if (runs.claim(run)) return run;
    taken.push(run.run);
  }
}
