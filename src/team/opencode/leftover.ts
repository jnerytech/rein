/**
 * Ends what a member on opencode left running (ADR 0021, section 1): a server whose supervisor is gone, and a supervisor
 * that is stuck. Apart from the supervisor, so what only ends a member need not load what runs one.
 */
import type { AgentProcess, AgentState } from '../../shared/agent-state.js';
import { readAgentState, removeState, statePathOf } from './member-state.js';
import { endKeeper, endProcesses, endServer, isSameProcess, processesUnder, systemProcesses, type Ended, type ProcessPorts } from './process.js';

/** How long a supervisor is given to leave. */
const LEAVING_MS = 10_000;
const LOOK_MS = 100;

/** Whether the supervisor a state file names still runs, after giving one that is ending the time (`patience`) to end. */
async function stillKeeps(supervisor: AgentProcess, ports: ProcessPorts, patience = LEAVING_MS): Promise<boolean> {
  for (let waited = 0; ; waited += LOOK_MS) {
    if (supervisor.pid === process.pid || ports.inspect(supervisor.pid) === 'gone' || !isSameProcess(supervisor, ports)) return false;
    if (waited >= patience) return true;
    await ports.wait(LOOK_MS);
  }
}

/**
 * Ends a member that is stuck: its session is closed, and the process that keeps it neither ends nor ends its server. The
 * server goes first, with what runs under it, and then that process. One whose server has ended is not stuck for sure (it
 * may be bringing the member's commits over) and is left: undefined.
 */
async function endStuck({ server, supervisor }: AgentState, run: string, member: string, processes: ProcessPorts): Promise<Ended | undefined> {
  if (!server) return undefined;
  // Looked at before the server is asked to end: what it started is told by it only while it runs.
  const under = processesUnder(server.pid, processes);
  const done = await endServer(server, processes);
  if (!done.ended) return done.kept ? { ...done, running: true } : undefined;
  await endProcesses(under, processes);
  if (!(await stillKeeps(supervisor, processes))) return done;
  const keeper = await endKeeper(supervisor, run, member, processes);
  return keeper.kept ? { ...keeper, ended: true, running: true } : done;
}

/** `MemberProgram.endLeftover` of a member on opencode, by the state file it keeps. */
export async function endLeftover(run: string, member: string, env: NodeJS.ProcessEnv, { closed = false, open = false, processes = systemProcesses() }: { closed?: boolean; open?: boolean; processes?: ProcessPorts } = {}): Promise<Ended> {
  const state = readAgentState(run, member, env);
  if (!state) return { ended: false };
  let done: Ended;
  // A server whose supervisor still runs is not left behind, unless the supervisor is stuck: its session is closed.
  // One whose session runs is not on its way out: waiting for it would only hold up a stop of a healthy team.
  if (await stillKeeps(state.supervisor, processes, open ? 0 : LEAVING_MS)) {
    const stuck = closed ? await endStuck(state, run, member, processes) : undefined;
    if (!stuck) return { ended: false, kept: `process ${state.supervisor.pid} already keeps it`, running: true };
    done = stuck;
  } else done = state.server ? await endServer(state.server, processes) : { ended: false };
  // A file that names a process that may still run stays: it is all that names it.
  if (!done.running) removeState(statePathOf(run, member, env));
  return done;
}
