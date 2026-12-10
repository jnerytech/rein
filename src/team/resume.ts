import { UsageError } from '../args.js';
import { formatCommand } from '../command.js';
import { claudeBin } from '../launch.js';
import type { PersonaCatalog } from '../personas.js';
import { isDown, memberState } from './commands.js';
import type { SessionHost } from './host.js';
import type { ResumeNote } from './member.js';
import { memberHost, realPorts, type TeamPorts } from './ports.js';
import { activeMembers, hostOf, type RunMember, type TeamRun } from './registry.js';
import { coordinatorArgs, forwardedEnv, memberArgs, memberCommand, sessionResumeId } from './session-args.js';
import { launchCoordinator, printMembers, requireTrusted } from './start.js';

/** What `rein team resume` does with a member: leave it, start it, or kill its dead pane and start it. */
export type MemberAction = 'keep' | 'start' | 'restart';

export interface ResumePlan {
  /** `alive`: the coordinator is open in another terminal, so it is not opened again. */
  coordinator: { action: 'open' | 'alive'; state?: string };
  members: { member: RunMember; state: string; action: MemberAction }[];
}

export interface SessionStates {
  member: (member: RunMember) => string;
  coordinator: (session: string) => string | undefined;
}

function liveStates(ports: TeamPorts): SessionStates {
  return {
    member: (m) => memberState(m, ports),
    coordinator: (session) => ports.claude.liveState(session),
  };
}

/**
 * Decides what to bring back. A member that is up, or still starting (its pane is alive), is kept so
 * that two processes never share a session; a stopped one is started; an exited one is restarted.
 */
export function planResume(run: TeamRun, states?: SessionStates, ports: TeamPorts = realPorts()): ResumePlan {
  const { member: stateOf, coordinator } = states ?? liveStates(ports);
  const coordinatorState = coordinator(run.coordinator.session);
  return {
    coordinator: coordinatorState ? { action: 'alive', state: coordinatorState } : { action: 'open' },
    members: activeMembers(run).map((member) => {
      const state = stateOf(member);
      const action: MemberAction = !isDown(state) ? 'keep' : state === 'exited' ? 'restart' : 'start';
      return { member, state, action };
    }),
  };
}

export function checkPersonas(run: TeamRun, catalog: PersonaCatalog): void {
  for (const persona of [run.coordinator.persona, ...activeMembers(run).map((m) => m.persona)]) {
    if (!catalog.has(persona)) {
      throw new UsageError(`Team ${run.run} uses the persona "${persona}", which no longer exists. Available: ${[...catalog.keys()].join(', ')}.`);
    }
  }
}

export interface ResumeOptions {
  printCmd?: boolean;
  now?: Date;
  /** Whether this terminal can host the coordinator (default: stdin and stdout are TTYs). */
  interactive?: boolean;
}

/**
 * What to do with the coordinator once members are back: leave it (`alive`, open elsewhere), open
 * it here, or, without a terminal (e.g. a member running resume through its Bash tool, where
 * claude would hang the tool), say how to open it.
 */
export function coordinatorStep(alive: boolean, interactive: boolean): 'alive' | 'open' | 'tell' {
  if (alive) return 'alive';
  return interactive ? 'open' : 'tell';
}

export interface PaneProbe {
  hasSession: (name: string) => boolean;
  isPaneDead: (name: string) => boolean;
}

/** `PaneProbe` over a session host: a pane is dead unless its command runs. */
function hostPanes(host: SessionHost): PaneProbe {
  return {
    hasSession: (id) => host.probe(id) !== 'absent',
    isPaneDead: (id) => host.probe(id) !== 'running',
  };
}

function livePanes(host: SessionHost, ports: TeamPorts): PaneProbe & { live: (session: string) => boolean } {
  return { ...hostPanes(host), live: (session) => ports.claude.liveState(session) !== undefined };
}

/**
 * Checked again right before killing an exited member's session: another `rein team resume` may
 * have restarted it since the plan was made, and its live pane must not be killed.
 */
export function stillExited(hostId: string, probe?: PaneProbe, host?: SessionHost): boolean {
  const panes = probe ?? hostPanes(host ?? realPorts().host);
  return !panes.hasSession(hostId) || panes.isPaneDead(hostId);
}

/** Whether a member's session is up: Claude reports it live, or its pane is running. */
export function alreadyUp(
  member: RunMember,
  probe?: PaneProbe & { live: (session: string) => boolean },
  ports?: TeamPorts,
): boolean {
  const p = ports ?? realPorts();
  const panes = probe ?? livePanes(memberHost(member, p), p);
  return panes.live(member.session) || !stillExited(hostOf(member).id, panes);
}

function revivedList(resumed: string[], fresh: string[]): string {
  const parts = [resumed.length ? `resumed: ${resumed.join(', ')}` : '', fresh.length ? `started fresh: ${fresh.join(', ')}` : ''];
  return parts.filter(Boolean).join(' · ') || 'no member needed reviving';
}

/** `rein team resume`: brings back the members that are down, then reopens the coordinator here. */
export function resumeTeam(run: TeamRun, catalog: PersonaCatalog, opts: ResumeOptions = {}, ports: TeamPorts = realPorts()): void {
  const { out } = ports;
  checkPersonas(run, catalog);
  const plan = planResume(run, undefined, ports);
  const revive = plan.members.filter((p) => p.action !== 'keep');
  const resumeIds = new Map(revive.map((p) => [p.member.name, sessionResumeId(run, p.member.session, ports)]));
  const coordinatorId = plan.coordinator.action === 'open' ? sessionResumeId(run, run.coordinator.session, ports) : undefined;
  const bin = claudeBin(ports.env);

  if (opts.printCmd) {
    for (const { member, state, action } of plan.members) {
      if (action === 'keep') {
        out.info(`# ${member.name}: keep (${state})`);
        continue;
      }
      const id = resumeIds.get(member.name);
      out.info(`# ${member.name}: ${action} (${state}), ${id ? `resuming session ${id}` : 'as a new session'}`);
      if (action === 'restart') out.info(formatCommand('tmux', ['kill-session', '-t', `=${hostOf(member).id}`]));
      out.info(formatCommand('tmux', ['new-session', '-d', '-s', hostOf(member).id, '-c', run.cwd, '--', ...memberCommand(run.run, member.name)]));
      out.info(`#   which runs: ${formatCommand(bin, memberArgs(run, member, catalog, id, undefined, ports), `${member.persona} persona + team preamble`)}`);
    }
    if (plan.coordinator.action === 'alive') {
      out.info(`# coordinator: already open (${plan.coordinator.state}); not opened again`);
    } else {
      out.info(`# coordinator, in this terminal (cd ${run.cwd}):`);
      out.info(formatCommand(bin, coordinatorArgs(run, catalog, coordinatorId, undefined, ports), `${run.coordinator.persona} persona + team`));
    }
    return;
  }

  if (revive.length) {
    ports.host.check?.();
    requireTrusted(run.cwd, ports);
  }
  const resumedAt = (opts.now ?? ports.now()).toISOString();
  run = ports.runs.update(run.run, (latest) => {
    latest.stoppedAt = null;
    latest.resumedAt = resumedAt;
  }).run;
  // A member removed since the plan was made stays down.
  const stillActive = new Set(activeMembers(run).map((m) => m.name));

  const kept = plan.members.filter((p) => p.action === 'keep').map((p) => p.member.name);
  const resumed: string[] = [];
  const fresh: string[] = [];
  for (const { member, action } of revive.filter((p) => stillActive.has(p.member.name))) {
    const host = memberHost(member, ports);
    const hostId = hostOf(member).id;
    if (action === 'restart') {
      if (!stillExited(hostId, undefined, host)) {
        kept.push(member.name);
        continue;
      }
      host.stop(hostId);
    }
    // The member process makes the same resume-or-new choice itself (sessionResumeId).
    const spec = { cwd: run.cwd, argv: memberCommand(run.run, member.name), env: forwardedEnv(ports.env) };
    if (host.start(hostId, spec) === 'exists') {
      kept.push(member.name); // Another rein brought it up a moment ago.
      continue;
    }
    (resumeIds.get(member.name) ? resumed : fresh).push(member.name);
  }

  const summary = [
    kept.length ? `kept ${kept.join(', ')}` : '',
    resumed.length ? `resumed ${resumed.join(', ')}` : '',
    fresh.length ? `started fresh ${fresh.join(', ')}` : '',
  ].filter(Boolean);
  out.info(`\n◇  Team ${run.run}: ${summary.join(' · ') || 'no members'}\n`);
  if (activeMembers(run).length) printMembers(run, ports);

  // Checked again right before opening: another terminal may have reopened it meanwhile.
  const coordinatorState = ports.claude.liveState(run.coordinator.session);
  const interactive = opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const step = coordinatorStep(coordinatorState !== undefined, interactive);
  if (step === 'alive') {
    out.info(`\nCoordinator ${run.coordinator.session} is already open (${coordinatorState}); ${revivedList(resumed, fresh)}.`);
    return;
  }
  if (step === 'tell') {
    out.info(`\nThe coordinator ${run.coordinator.session} is not open, and this is not a terminal (${revivedList(resumed, fresh)}).`);
    out.info(`Open it in a terminal with: rein team resume ${run.run}`);
    return;
  }
  out.info(`\n└  ${coordinatorId ? 'Resuming' : 'Starting'} the coordinator…\n`);
  ports.chdir(run.cwd);
  const note: ResumeNote = { at: new Date(resumedAt), restarted: resumed, fresh };
  launchCoordinator(run, coordinatorArgs(run, catalog, coordinatorId, note, ports), ports);
}
