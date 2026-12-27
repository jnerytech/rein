/** Where a run's files are: its folder next to its record, its task board and its specs (ADR 0007). */
import { dirname, join } from 'node:path';
import { reinStateDir } from './locations.js';
import type { ReadRun, TeamRun } from './shared/run-record.js';

/** The folder of the team runs: `teams/` in rein's state folder (`reinStateDir`). */
export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(reinStateDir(env), 'teams');
}

/** A run's folder, next to its record: its session records live there, and its task board unless the run recorded another `workDir`. */
export function runDir(run: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), run);
}

/** A run's work folder: the one it recorded at its start (ADR 0007). An older record is not read for it (ADR 0008): its folder is `runDir`. */
export function runWorkDir(run: Pick<TeamRun, 'run' | 'options'>, env: NodeJS.ProcessEnv = process.env): string {
  return (run as Partial<ReadRun>).older ? runDir(run.run, env) : run.options.workDir;
}

/** `<run>/quota`, next to the run's record: the meter's files, the flag the hooks read and what the sessions cost (ADR 0013). */
export function quotaDir(run: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(runDir(run, env), 'quota');
}

/** `<run>/turns`: the model calls of each session's turn, and their limit (ADR 0014). Not in `quota`, whose `*.json` are meter files. */
export const turnsDir = (run: string, env: NodeJS.ProcessEnv = process.env): string => join(runDir(run, env), 'turns');

/** The run's task board, kept by its pm, read by its lead (ADR 0004). */
export function boardPath(run: Pick<TeamRun, 'run' | 'options'>, env: NodeJS.ProcessEnv = process.env): string {
  return run.options.board ?? join(runWorkDir(run, env), 'board.md');
}

/** The folder of the short specs: the project's, as the run recorded it (ADR 0011), else `specs/` beside `board`. */
export function specsPath(run: Pick<TeamRun, 'options'>, board: string): string {
  return run.options.specs ?? join(dirname(board), 'specs');
}
