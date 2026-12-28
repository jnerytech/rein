/**
 * `rein team status`. A module of its own: it is asked often, and loads no other command of `rein team`.
 */
import { takeLanguage } from '../args.js';
import { dropGitRepositoryEnv } from '../locations.js';
import { teamView } from '../mcp/view.js';
import { printOut } from '../terminal.js';
import { parseTeamArgs, type TeamArgs } from './args.js';
import { finishRemovals, naming, resolveActiveRun } from './commands.js';
import { printStatus } from './status-view.js';
import { realPorts } from './ports.js';
import { AmbiguousRunError, type TeamRun } from './registry.js';
import { RUN_ENV } from './session-args.js';

export function showStatus(args: Extract<TeamArgs, { kind: 'status' }>): void {
  const id = args.run ?? (process.env[RUN_ENV] || undefined);
  let runs: TeamRun[];
  try {
    runs = [resolveActiveRun(id, true, process.cwd(), naming('rein team status'))];
  } catch (err) {
    if (!(err instanceof AmbiguousRunError)) throw err;
    runs = err.runs;
  }
  if (args.json) {
    const ports = realPorts();
    // Not printOut, which wraps to the terminal's width: a line broken inside a string is no longer JSON.
    console.log(JSON.stringify({ teams: runs.map((run) => teamView(run, ports)) }, null, 2));
    return;
  }
  runs.forEach((run, i) => {
    if (i) printOut('');
    printStatus(run);
  });
}

/** `rein team status` as the entry runs it, with what every `rein team` command does first. False: the arguments ask something else. */
export function runStatus(argv: string[]): boolean {
  // The lines are in the team's language; `--pt` and `--lang` still words what is said when there is none to show.
  const args = parseTeamArgs(takeLanguage(argv, undefined).argv, process.env);
  if (args.kind !== 'status') return false;
  dropGitRepositoryEnv();
  finishRemovals();
  showStatus(args);
  return true;
}
