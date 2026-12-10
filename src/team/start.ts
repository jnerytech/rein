import { UsageError } from '../args.js';
import { claudeBin } from '../launch.js';
import type { PersonaCatalog } from '../personas.js';
import { projectTeamNotice, validateTeam, type TeamDef } from './definition.js';
import { attachLine } from './member.js';
import { realPorts, type TeamPorts } from './ports.js';
import { activeMembers, hostOf, type TeamRun } from './registry.js';
import { ClaimTakenError, coordinatorExec, describePlan, runPlan, type Plan, type Step } from './plan.js';
import { catalogTuning, createRun } from './run-factory.js';
import { coordinatorArgs, forwardedEnv, memberArgs, memberCommand } from './session-args.js';

export interface StartOptions {
  printCmd?: boolean;
  cwd?: string;
  /** The definition's file when it is a project team (`.rein/teams`), which the repository chose. */
  projectFile?: string;
}

/** Background members can not answer Claude Code's trust prompt, so their folder must be trusted. */
export function requireTrusted(cwd: string, ports: TeamPorts = realPorts()): void {
  if (!ports.claude.isTrusted(cwd)) {
    throw new UsageError(
      `Claude Code has not trusted ${cwd} yet, and background members cannot answer its trust prompt. ` +
        'Run "rein --plain" here once, accept the prompt, exit, and run the command again.',
    );
  }
}

export function printMembers(run: TeamRun, ports: TeamPorts = realPorts()): void {
  const members = activeMembers(run);
  const nameWidth = Math.max(...members.map((m) => m.name.length));
  const sessionWidth = Math.max(...members.map((m) => m.session.length));
  for (const m of members) {
    ports.out.info(`   ${m.name.padEnd(nameWidth)}   session ${m.session.padEnd(sessionWidth)}   ${attachLine(m, ports.host)}`);
  }
}

/**
 * What `rein team` does for `run` once its id is chosen: claim it, start each member, tell the
 * person, then turn this terminal into the coordinator.
 */
export function planStart(run: TeamRun, catalog: PersonaCatalog, ports: TeamPorts = realPorts()): Plan {
  const bin = claudeBin(ports.env);
  const sessions: Step[] = run.members.map((m) => ({
    kind: 'start-session',
    member: m,
    hostId: hostOf(m).id,
    spec: { cwd: run.cwd, argv: memberCommand(run.run, m.name), env: forwardedEnv(ports.env) },
    // Some other process took a session with this name since createRun checked.
    ifExists: `team ${run.run} was not started`,
    shows: () => ({ bin, args: memberArgs(run, m, catalog, undefined, undefined, ports), label: `${m.persona} persona + team preamble` }),
  }));
  return {
    steps: [
      { kind: 'claim', run },
      ...sessions,
      { kind: 'say', lines: startSummary(run, ports) },
      coordinatorExec(run, bin, coordinatorArgs(run, catalog, undefined, undefined, ports), `${run.coordinator.persona} persona + team`),
    ],
  };
}

function startSummary(run: TeamRun, ports: TeamPorts): string[] {
  const lines: string[] = [];
  const info = { ...ports, out: { ...ports.out, info: (line: string) => lines.push(line) } };
  const mode = run.options.permission === 'yolo' ? 'yolo' : `${run.options.permission} mode`;
  const dynamic = run.options.dynamic;
  if (run.members.length) {
    lines.push(`\n◇  Team ${run.run}: ${run.members.length} member${run.members.length === 1 ? '' : 's'} started in the background (${mode}):\n`);
    printMembers(run, info);
    lines.push('\n   Open a member in another terminal with its attach command (detach: Ctrl+B then D).');
  } else {
    lines.push(`\n◇  Team ${run.run}: no members yet (${mode}).\n`);
  }
  if (dynamic) lines.push(`   Dynamic: the coordinator recruits and removes members, up to ${dynamic.max} active at once.`);
  lines.push(`   Status: rein team status · Stop: rein team stop ${run.run}\n`);
  lines.push('└  Starting the coordinator…\n');
  return lines;
}

/**
 * Starts members in the background, then turns this terminal into the coordinator. When another
 * `rein team` claims the chosen run id meanwhile, plans again with the next one. A member session
 * taken meanwhile undoes the whole start (see `runPlan`).
 */
export function startTeam(def: TeamDef, team: string, catalog: PersonaCatalog, opts: StartOptions = {}, ports: TeamPorts = realPorts()): void {
  const { out } = ports;
  const cwd = opts.cwd ?? process.cwd();
  for (const warning of validateTeam(def, new Set(catalog.keys()))) out.warn(`rein: ${warning}`);
  if (opts.projectFile) out.warn(`rein: ${projectTeamNotice(opts.projectFile, def)}`);
  const tuningOf = catalogTuning(catalog, ports);

  if (opts.printCmd) {
    const run = createRun(def, team, cwd, { tuningOf }, ports);
    for (const line of describePlan(planStart(run, catalog, ports), ports)) out.info(line);
    return;
  }

  // A dynamic team may start with the coordinator alone; `rein team add` checks the host and trust later.
  if (def.members.length > 0) {
    ports.host.check?.();
    requireTrusted(cwd, ports);
  }

  const taken: string[] = [];
  for (;;) {
    const run = createRun(def, team, cwd, { tuningOf, taken }, ports);
    try {
      runPlan(planStart(run, catalog, ports), ports);
      return;
    } catch (err) {
      if (!(err instanceof ClaimTakenError)) throw err;
      taken.push(err.run);
    }
  }
}

/** Runs the coordinator in this terminal, with the team's run id in its environment. */
export function launchCoordinator(run: TeamRun, args: string[], ports: TeamPorts = realPorts()): void {
  runPlan({ steps: [coordinatorExec(run, claudeBin(ports.env), args)] }, ports);
}
