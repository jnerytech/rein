/**
 * `<stateDir>/<run>/agents/<member>.json`: what the process that keeps a member on another program writes of it (ADR 0021,
 * sections 1 and 3), for `rein team status`, `rein mcp` and the rein hub. A member can write this file, so reading it checks
 * the type and range of every field and the pattern of every name, and leaves out what fails. Pure: no Node or DOM imports,
 * only `./x.js` siblings, so the rein hub uses a copy (ADR 0001).
 */

import { EFFORT_NAME, MEMBER_NAME, RUN_NAME } from './hub-status.js';

/** Raised only for a change an older reader would misread. */
export const AGENT_STATE_VERSION = 1;

/** A file larger than this is not read. */
export const MAX_AGENT_STATE_BYTES = 16 * 1024;

/** The file is written on each change and at least this often. */
export const AGENT_STATE_BEAT_MS = 5_000;

/** A file older than this says nothing by itself: its process must be alive. */
export const AGENT_STATE_FRESH_MS = 15_000;

/** `waiting`: it cannot go on by itself now (see `waitingFor`). `error`: its last turn failed. `unknown`: its server does not answer. */
export const AGENT_STATES = ['starting', 'busy', 'idle', 'waiting', 'error', 'unknown'] as const;

export type AgentStateName = (typeof AGENT_STATES)[number];

/** Why it waits: it asks a person something; its provider refuses for too many requests; or refuses for another passing fault. */
export const WAITING_REASONS = ['person', 'rate-limit', 'provider'] as const;

export type WaitingReason = (typeof WAITING_REASONS)[number];

/** A process by its pid and, where the system tells it, when it started: a pid alone can be another process by now. */
export interface AgentProcess {
  pid: number;
  start?: string;
}

export interface AgentState {
  version: number;
  run: string;
  member: string;
  /** Epoch milliseconds of this write. */
  at: number;
  state: AgentStateName;
  /** Epoch milliseconds the state began. */
  stateSince?: number;
  /** Only with the state `waiting`. */
  waitingFor?: WaitingReason;
  /** Epoch milliseconds the provider is tried again, while it refuses. */
  retryAt?: number;
  /** The process that writes this file. */
  supervisor: AgentProcess;
  /** The program's server, to end one a killed supervisor left behind. Never enough by itself to end a process. */
  server?: AgentProcess & { port: number };
  /** `provider/model`, and its variant. */
  model?: string;
  effort?: string;
  /** Epoch milliseconds the session was created. */
  sessionStartedAt?: number;
  /** Tokens in the context window at the last step, and the window's size. */
  contextTokens?: number;
  contextLimit?: number;
  /** Tokens written since the session began. */
  outTokens?: number;
  /** The program's own figure for the session; absent when it has none, never 0 for unknown. */
  costUsd?: number;
  /** How many sessions its server runs now, helpers' too. */
  sessionsRunning?: number;
  /** Since the session began. */
  turns?: number;
  tools?: number;
  /** The last tool called, and when. */
  lastTool?: string;
  lastToolAt?: number;
}

export function agentStatePath(stateDir: string, run: string, member: string): string {
  return `${stateDir}/${run}/agents/${member}.json`;
}

const MAX_TIME = Date.parse('2100-01-01T00:00:00Z');
const MAX_TOKENS = 1_000_000_000_000;
const MAX_COUNT = 1_000_000_000;
const MAX_COST_USD = 1_000_000;
const MAX_PID = 2 ** 31 - 1;

const TOOL_NAME = /^\w[\w.:-]{0,63}$/;
const PROCESS_START = /^[A-Za-z0-9 :.-]{1,64}$/;

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const named = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const within = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
const count = (value: unknown, max: number): value is number => within(value, max) && Number.isInteger(value);

/** A pid of 0 or 1 is never one of rein's: signalling it would reach a whole group, or the system. */
function parseProcess(input: unknown): AgentProcess | undefined {
  if (!isObject(input) || !count(input.pid, MAX_PID) || input.pid <= 1) return undefined;
  return { pid: input.pid, ...(named(input.start, PROCESS_START) ? { start: input.start } : {}) };
}

/**
 * A model of another program is `provider/model`, the model's part as each company or local server writes it (`@`, `:`,
 * dots, more `/`). It goes into JSON, never into a command line or a path; still, no part starts with a dash or is `.` or
 * `..`, and there is no space, control character or `*` (which opencode's rules read as any).
 */
const PROGRAM_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9@_.~][A-Za-z0-9._:@+~-]*)+$/;
export const MAX_PROGRAM_MODEL = 200;

export type ModelFault = 'long' | 'space' | 'noProvider' | 'dash' | 'emptyPart' | 'character';

/** What each fault of a model's name says in English. */
export const MODEL_PROBLEMS: Record<ModelFault, string> = {
  long: `it is longer than ${MAX_PROGRAM_MODEL} characters`,
  space: 'it has a space or a control character',
  noProvider: 'it names no provider (provider/model)',
  dash: 'a part of it starts with a dash',
  emptyPart: 'a part of it is empty, "." or ".."',
  character: 'it has a character rein does not take',
};

/** Why rein does not take `model` as the model of a member on another program; undefined when it does. */
export function programModelFault(model: string): ModelFault | undefined {
  if (model.length > MAX_PROGRAM_MODEL) return 'long';
  if (/[\s\p{Cc}\p{Cf}]/u.test(model)) return 'space';
  if (!model.includes('/')) return 'noProvider';
  if (model.split('/').some((part) => part.startsWith('-'))) return 'dash';
  if (model.split('/').some((part) => part === '' || part === '.' || part === '..')) return 'emptyPart';
  return PROGRAM_MODEL.test(model) ? undefined : 'character';
}

/** Why rein does not take `model`, in English; undefined when it does. */
export const programModelProblem = (model: string): string | undefined => {
  const fault = programModelFault(model);
  return fault && MODEL_PROBLEMS[fault];
};

/** A number as long as an account's: a name that holds one starts a member, but is not shown. */
const ACCOUNT_NUMBER = /\d{9}/;
export const isShownProgramModel = (model: unknown): model is string => typeof model === 'string' && programModelProblem(model) === undefined && !ACCOUNT_NUMBER.test(model);

function parseServer(input: unknown): AgentState['server'] {
  const process = parseProcess(input);
  if (!process || !isObject(input) || !count(input.port, 65_535) || input.port === 0) return undefined;
  return { ...process, port: input.port };
}

/** What the file counts of the member's session: each figure only when it is one. */
function sessionFigures(input: Record<string, unknown>): Partial<AgentState> {
  return {
    ...(within(input.sessionStartedAt, MAX_TIME) ? { sessionStartedAt: input.sessionStartedAt } : {}),
    ...(count(input.contextTokens, MAX_TOKENS) ? { contextTokens: input.contextTokens } : {}),
    ...(count(input.contextLimit, MAX_TOKENS) ? { contextLimit: input.contextLimit } : {}),
    ...(count(input.outTokens, MAX_TOKENS) ? { outTokens: input.outTokens } : {}),
    ...(within(input.costUsd, MAX_COST_USD) ? { costUsd: input.costUsd } : {}),
    ...(count(input.sessionsRunning, MAX_COUNT) ? { sessionsRunning: input.sessionsRunning } : {}),
    ...(count(input.turns, MAX_COUNT) ? { turns: input.turns } : {}),
    ...(count(input.tools, MAX_COUNT) ? { tools: input.tools } : {}),
    ...(named(input.lastTool, TOOL_NAME) ? { lastTool: input.lastTool } : {}),
    ...(within(input.lastToolAt, MAX_TIME) ? { lastToolAt: input.lastToolAt } : {}),
  };
}

/** What a state file holds that can be shown; undefined when it is not a state file of this version. */
export function parseAgentState(input: unknown): AgentState | undefined {
  if (!isObject(input) || input.version !== AGENT_STATE_VERSION) return undefined;
  if (!named(input.run, RUN_NAME) || !named(input.member, MEMBER_NAME) || !within(input.at, MAX_TIME)) return undefined;
  const state = AGENT_STATES.find((one) => one === input.state);
  const supervisor = parseProcess(input.supervisor);
  if (state === undefined || supervisor === undefined) return undefined;
  const server = parseServer(input.server);
  const waitingFor = state === 'waiting' ? WAITING_REASONS.find((one) => one === input.waitingFor) : undefined;
  return {
    version: AGENT_STATE_VERSION,
    run: input.run,
    member: input.member,
    at: input.at,
    state,
    supervisor,
    ...(server ? { server } : {}),
    ...(within(input.stateSince, MAX_TIME) ? { stateSince: input.stateSince } : {}),
    ...(waitingFor ? { waitingFor } : {}),
    ...(waitingFor !== undefined && waitingFor !== 'person' && within(input.retryAt, MAX_TIME) ? { retryAt: input.retryAt } : {}),
    ...(isShownProgramModel(input.model) ? { model: input.model } : {}),
    ...(named(input.effort, EFFORT_NAME) ? { effort: input.effort } : {}),
    ...sessionFigures(input),
  };
}

/**
 * Whether the state can be believed (ADR 0021, section 3): the file is fresh, or the process that writes it is alive.
 * Otherwise the member is `exited`. A time in the future is not fresh.
 */
export function isAgentStateCurrent(state: AgentState, now: number, isAlive: (process: AgentProcess) => boolean): boolean {
  const age = now - state.at;
  return (age >= -AGENT_STATE_BEAT_MS && age < AGENT_STATE_FRESH_MS) || isAlive(state.supervisor);
}
