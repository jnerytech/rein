import { UsageError } from '../args.js';
import { formatCommand } from '../command.js';
import { claudeBin } from '../launch.js';
import type { PersonaCatalog } from '../personas.js';
import { projectTeamNotice, validateTeam, type TeamDef } from './definition.js';
import { attachLine } from './member.js';
import { realPorts, type TeamPorts } from './ports.js';
import { activeMembers, hostOf, type TeamRun } from './registry.js';
import { catalogTuning, claimNewRun, createRun } from './run-factory.js';
import { coordinatorArgs, forwardedEnv, memberArgs, memberCommand, RUN_ENV } from './session-args.js';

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

/** Starts members in the background, then turns this terminal into the coordinator. */
export function startTeam(def: TeamDef, team: string, catalog: PersonaCatalog, opts: StartOptions = {}, ports: TeamPorts = realPorts()): void {
  const { out } = ports;
  const cwd = opts.cwd ?? process.cwd();
  for (const warning of validateTeam(def, new Set(catalog.keys()))) out.warn(`rein: ${warning}`);
  if (opts.projectFile) out.warn(`rein: ${projectTeamNotice(opts.projectFile, def)}`);
  const bin = claudeBin(ports.env);

  const members = def.members.length > 0;
  const tuningOf = catalogTuning(catalog, ports);
  if (opts.printCmd) {
    const run = createRun(def, team, cwd, { tuningOf }, ports);
    for (const m of run.members) {
      out.info(`# ${m.name}: tmux session ${hostOf(m).id}`);
      out.info(formatCommand('tmux', ['new-session', '-d', '-s', hostOf(m).id, '-c', cwd, '--', ...memberCommand(run.run, m.name)]));
      out.info(`#   which runs: ${formatCommand(bin, memberArgs(run, m, catalog, undefined, undefined, ports), `${m.persona} persona + team preamble`)}`);
    }
    out.info('# coordinator, in this terminal:');
    out.info(formatCommand(bin, coordinatorArgs(run, catalog, undefined, undefined, ports)));
    return;
  }

  // A dynamic team may start with the coordinator alone; `rein team add` checks the host and trust later.
  if (members) {
    ports.host.check?.();
    requireTrusted(cwd, ports);
  }

  const run = claimNewRun(def, team, cwd, { tuningOf }, ports);
  const started: string[] = [];
  try {
    for (const m of run.members) {
      const spec = { cwd, argv: memberCommand(run.run, m.name), env: forwardedEnv(ports.env) };
      if (ports.host.start(hostOf(m).id, spec) === 'exists') {
        // Some other process took a session with this name since createRun checked.
        throw new UsageError(
          `A tmux session named ${hostOf(m).id} already exists, so team ${run.run} was not started. ` +
            `Close it (tmux kill-session -t ${hostOf(m).id}) and run the command again.`,
        );
      }
      started.push(hostOf(m).id);
    }
  } catch (err) {
    undoStart(run, started, ports);
    throw err;
  }

  const mode = run.options.permission === 'yolo' ? 'yolo' : `${run.options.permission} mode`;
  const dynamic = run.options.dynamic;
  if (members) {
    out.info(`\n◇  Team ${run.run}: ${run.members.length} member${run.members.length === 1 ? '' : 's'} started in the background (${mode}):\n`);
    printMembers(run, ports);
    out.info('\n   Open a member in another terminal with its attach command (detach: Ctrl+B then D).');
  } else {
    out.info(`\n◇  Team ${run.run}: no members yet (${mode}).\n`);
  }
  if (dynamic) out.info(`   Dynamic: the coordinator recruits and removes members, up to ${dynamic.max} active at once.`);
  out.info(`   Status: rein team status · Stop: rein team stop ${run.run}\n`);
  out.info('└  Starting the coordinator…\n');

  launchCoordinator(run, coordinatorArgs(run, catalog, undefined, undefined, ports), ports);
}

/**
 * Undoes a start that failed midway, so no record points at sessions that are not the members'.
 * The record goes under the run's lock (see `RunStore.remove`): a member started a moment ago may be
 * recording its session, and must not write after the record is gone.
 */
function undoStart(run: TeamRun, started: string[], ports: TeamPorts): void {
  for (const id of started) ports.host.stop(id);
  ports.runs.remove(run.run);
}

/** Runs the coordinator in this terminal, with the team's run id in its environment. */
export function launchCoordinator(run: TeamRun, args: string[], ports: TeamPorts = realPorts()): void {
  ports.sessions.record(run.run, run.coordinator.session);
  ports.exec(claudeBin(ports.env), args, {
    env: { [RUN_ENV]: run.run },
    onExit: () => {
      ports.out.info(`\nrein: team ${run.run} members are still running in the background.`);
      ports.out.info(`      See them with: rein team status ${run.run} · stop them with: rein team stop ${run.run}`);
    },
  });
}
