/**
 * What `rein team status`, `rein mcp` and the rein hub show of a member on another program (ADR 0021, section 3): its state
 * file read against the run record. A figure the file does not give stays absent, never made up. Pure: no Node or DOM
 * imports, only `./x.js` siblings, so the rein hub uses a copy (ADR 0001).
 */

import { isAgentStateCurrent, isShownProgramModel, type AgentProcess, type AgentState, type AgentStateName, type WaitingReason } from './agent-state.js';
import { EFFORT_NAME } from './hub-status.js';
import type { HostProbe } from './host-probe.js';
import { deriveMemberState } from './member-state.js';

/** The program a member runs on, for display: the record can be written by a member, so no other text of it is shown. */
export function programName(program: unknown): 'opencode' | 'another program' {
  return (program as { name?: unknown } | null | undefined)?.name === 'opencode' ? 'opencode' : 'another program';
}

export interface ProgramRow {
  state: AgentStateName | 'removed' | 'stopped' | 'exited' | 'stuck';
  /** The stopped process, with the state `stuck`. */
  stuckPid?: number;
  /** Epoch milliseconds the state began. */
  stateSince?: number;
  waitingFor?: WaitingReason;
  /** Epoch milliseconds the provider is tried again. */
  retryAt?: number;
  /** `opencode: nvidia`: the program and the provider of its model. */
  account: string;
  model?: string;
  effort?: string;
  contextTokens?: number;
  contextLimit?: number;
  outTokens?: number;
  costUsd?: number;
  /** Tokens were used and the program has no cost for them: the team's total leaves this member out. */
  costLeftOut?: true;
  turns?: number;
  tools?: number;
  lastTool?: string;
  lastToolAt?: number;
  sessionStartedAt?: number;
}

export interface ProgramRowInput {
  run: string;
  /** Its own model and effort are shown until the file says what runs. The team's are Claude Code's, never its own. */
  member: { name: string; program?: unknown; model?: unknown; effort?: unknown; removedAt?: string };
  /** The member's state file as `parseAgentState` read it, when there is one. */
  file: AgentState | undefined;
  /** What the member's host says, or what a reader without a host assumes (`probeWithoutHost`). */
  probe: HostProbe;
  /** Epoch milliseconds this life of the member began: added, revived or the team resumed, whichever is latest. */
  startedAt: number;
  now: number;
  isAlive(process: AgentProcess): boolean;
  /** Whether this very process is stopped by a signal; false where the reader cannot tell. */
  isStopped(process: AgentProcess): boolean;
}

/** The state of a member, not removed, whose file says nothing current: the host decides, and a file once written means it ended. */
function stateWithoutFile(probe: HostProbe, wasTold: boolean): ProgramRow['state'] {
  if (probe === 'absent') return 'stopped';
  return wasTold ? 'exited' : (deriveMemberState({ removed: false, probe }) as 'starting' | 'exited');
}

export function programRow(input: ProgramRowInput): ProgramRow {
  const { member, probe, startedAt, now } = input;
  const file = input.file?.run === input.run && input.file.member === member.name ? input.file : undefined;
  const alive = file !== undefined && input.isAlive(file.supervisor);
  // A file left by an earlier life of the member says nothing of how this one is.
  const told = file !== undefined && (alive || !(file.at < startedAt)) ? file : undefined;
  // Once the host is gone, only a process that still runs is believed, however fresh its file is.
  const current = told !== undefined && (alive || (probe !== 'absent' && isAgentStateCurrent(told, now, () => false))) ? told : undefined;
  const removed = member.removedAt !== undefined;
  // A stopped supervisor goes on looking alive, and the file keeps what it last said; a stopped server answers nothing.
  const frozen = removed || current === undefined ? undefined : [current.supervisor, ...(current.server ? [current.server] : [])].find((one) => input.isStopped(one));
  let state: ProgramRow['state'];
  if (removed) state = 'removed';
  else if (frozen) state = 'stuck';
  else state = current?.state ?? stateWithoutFile(probe, told !== undefined);
  // What the file says of a frozen member is from before: since when, and why it waits, no longer hold.
  const live = removed || frozen ? undefined : current;

  const model = file?.model ?? (isShownProgramModel(member.model) ? member.model : undefined);
  // A file that names its model and no effort runs without one.
  const asked = !file?.model && typeof member.effort === 'string' && member.effort !== 'default' && EFFORT_NAME.test(member.effort) ? member.effort : undefined;
  const effort = file?.effort ?? asked;
  const slash = model?.indexOf('/') ?? -1;
  const program = programName(member.program);
  const used = (file?.outTokens ?? 0) > 0 || (file?.contextTokens ?? 0) > 0;
  // A subscription, a local model and a missing price all look like zero.
  const cost = file?.costUsd === 0 && used ? undefined : file?.costUsd;

  const figures: Partial<ProgramRow> = {
    model,
    effort,
    contextTokens: file?.contextTokens,
    // A window of no tokens is no window: nothing is measured against it.
    contextLimit: file?.contextLimit || undefined,
    outTokens: file?.outTokens,
    costUsd: cost,
    turns: file?.turns,
    tools: file?.tools,
    lastTool: file?.lastTool,
    lastToolAt: file?.lastToolAt,
    sessionStartedAt: file?.sessionStartedAt,
    stateSince: live?.stateSince,
    waitingFor: live?.waitingFor,
    retryAt: live?.retryAt,
    costLeftOut: cost === undefined && used ? true : undefined,
    stuckPid: frozen?.pid,
  };
  return {
    state,
    account: slash > 0 ? `${program}: ${model!.slice(0, slash)}` : program,
    ...(Object.fromEntries(Object.entries(figures).filter(([, value]) => value !== undefined)) as Partial<ProgramRow>),
  };
}

const WAITING_WORDS: Record<WaitingReason, string> = { person: 'asks a person', 'rate-limit': 'rate limit', provider: 'provider' };

/** Why a `waiting` member waits, in a few words. */
export const waitingWords = (reason: WaitingReason | undefined): string => (reason ? WAITING_WORDS[reason] : 'waiting');
