/** A run on record without a start: `createRun`, its folder's account kept and its id reserved, as the start does both. */
import { existsSync } from 'node:fs';
import { checkFolder, teamFolder } from '../../src/team/account.js';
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
  // A test with no folder on disk has no account to keep.
  const folder = teamFolder(ports.env);
  const mark = existsSync(folder.dir) ? checkFolder(folder, undefined).mark : undefined;
  for (;;) {
    const run = createRun(def, team, cwd, { mark, ...opts, taken }, { ...ports, runs });
    if (runs.claim(run)) return run;
    taken.push(run.run);
  }
}
