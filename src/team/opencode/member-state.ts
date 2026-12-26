/**
 * The state file of a member on another program (ADR 0021, section 1), in the run's `agents` folder, and the lock beside
 * it: who keeps the member now. The member can write the file, so it is read as data.
 */
import { existsSync, lstatSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RefusedError } from '../../errors.js';
import { isSessionAlive } from '../../claude-store.js';
import { safeRead, writeJsonAtomic } from '../../fs-util.js';
import { agentStatePath, MAX_AGENT_STATE_BYTES, parseAgentState, type AgentState } from '../../shared/agent-state.js';
import { MEMBER_NAME } from '../../shared/hub-status.js';
import { takeLock } from '../../file-lock.js';
import { stateDir } from '../../run-paths.js';
import { refused } from '../../say.js';

export const statePathOf = (run: string, member: string, env: NodeJS.ProcessEnv): string => agentStatePath(stateDir(env), run, member);

/** Whether the state file's folder is a folder, or not there: a link or a file in its place is not written or removed through. */
function isStateFolder(path: string): boolean {
  return lstatSync(dirname(path), { throwIfNoEntry: false })?.isDirectory() ?? true;
}

export function writeState(path: string, state: AgentState): void {
  if (!isStateFolder(path)) throw new Error(`${dirname(path)} is not a folder`);
  writeJsonAtomic(path, state);
}

export function removeState(path: string): void {
  if (isStateFolder(path)) rmSync(path, { force: true });
}

/** The state file a supervisor of this member left, when it is one. */
export function readAgentState(run: string, member: string, env: NodeJS.ProcessEnv): AgentState | undefined {
  if (!MEMBER_NAME.test(member)) return undefined;
  const read = safeRead(statePathOf(run, member, env), MAX_AGENT_STATE_BYTES);
  if ('unreadable' in read) return undefined;
  try {
    const state = parseAgentState(JSON.parse(read.text));
    return state?.run === run && state.member === member ? state : undefined;
  } catch {
    return undefined;
  }
}

/** Held while a process checks that no other keeps the member, and does what only one may. */
export function lockMember(path: string, member: string): () => void {
  if (!isStateFolder(path)) throw new Error(`${dirname(path)} is not a folder`);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // No waiting: the other one has the member.
  return takeLock(join(dirname(path), `${member}.lock`), () => refused((t) => t.teamErrors.startingElsewhere(member)), { timeoutMs: 0, staleMs: 5_000 });
}

/**
 * Whether a supervisor or a server the state file names still runs, this process aside. A file that is there and cannot
 * be read may name one, so it counts.
 */
export function memberProcessRuns(run: string, member: string, env: NodeJS.ProcessEnv): boolean {
  const state = readAgentState(run, member, env);
  if (!state) return MEMBER_NAME.test(member) && existsSync(statePathOf(run, member, env));
  return [state.supervisor, state.server].some((one) => one !== undefined && one.pid !== process.pid && isSessionAlive(one.pid, one.start));
}

/** Runs `work` under the member's lock, when no process of it runs and none is starting one; says whether it did. */
export function whileNotRunning(run: string, member: string, env: NodeJS.ProcessEnv, work: () => void): boolean {
  let release: () => void;
  try {
    release = lockMember(statePathOf(run, member, env), member);
  } catch (err) {
    if (err instanceof RefusedError) return false;
    throw err;
  }
  try {
    if (memberProcessRuns(run, member, env)) return false;
    work();
    return true;
  } finally {
    release();
  }
}
