/**
 * A member that runs on a program other than Claude Code (ADR 0021, section 1): what such a program does for rein, and what
 * the process that keeps the member is given. The rest of rein reads only the member's state file and message folders, so
 * another program later is another `MemberProgram`. No plugin system.
 */
import { randomBytes } from 'node:crypto';
import type { Api } from './opencode/api.js';
import type { Isolation } from './opencode/member-view.js';
import type { RunMember, TeamRun } from './registry.js';

/** What `rein team add --program` asked for: the model, as `provider/model`, and its variant. */
export interface ProgramChoice {
  model: string;
  effort?: string;
}

/** Built-in personas that drive Claude Code sessions and ask the person with its tools: a member on another program cannot have them. A built-in's name is taken by no other persona. */
const CLAUDE_CODE_ONLY = new Set(['lead', 'persona-creator']);

export const needsClaudeCode = (persona: string): boolean => CLAUDE_CODE_ONLY.has(persona);

/** Makes a new member one on opencode: its own model and session there, and nothing that is Claude Code's (ADR 0021, section 6). */
export function onOpencode(member: RunMember, choice: ProgramChoice, ownRepository: boolean): void {
  member.program = { name: 'opencode', session: `ses_${randomBytes(12).toString('hex')}` };
  member.model = choice.model;
  if (choice.effort === undefined) delete member.effort;
  else member.effort = choice.effort as RunMember['effort'];
  delete member.pinned;
  member.autocompact = 'off';
  delete member.gateway;
  // Isolated, it is not given a worktree of the project: its folder has a repository of its own.
  if (ownRepository && member.worktree) member.worktree.own = true;
}

/** One rule of the program's permissions: the last one that matches wins. */
export interface PermissionRule {
  action: string;
  resource: string;
  effect: 'allow' | 'deny' | 'ask';
}

/** What the guards give the program to run with (ADR 0021, sections 5 and 6). */
export interface GuardedSettings {
  /**
   * The whole environment of the program's server and screen, built from a list of what is allowed: nothing of the
   * supervisor's own environment is added. It holds the program's database and settings folder. The supervisor adds only
   * the server's password and the settings below.
   */
  env: NodeJS.ProcessEnv;
  /** The folder the program's screen starts in: opencode's screen runs the plugins of that folder and of those above it. */
  screenCwd: string;
  /** The program's settings, without the member's agent: providers, policies, sharing, updates. */
  config: Record<string, unknown>;
  /** The permissions of the member's agent. */
  permissions: PermissionRule[];
  /** How the server and the screen are run where the user's logins cannot be seen; `env` is then the environment of that. */
  isolation?: Isolation;
  /** Words added to the member's system text: what the place it works in does not have. */
  note?: string;
}

/** The guards of one member (ADR 0021, step 1c). A supervisor given none does not start. */
export interface MemberGuards {
  /** Called before anything of the program runs. Throws when the member may not start, saying why. */
  prepare(): GuardedSettings;
  /** Called once its server answers, before anything is sent to a model. Throws when the member may not go on. */
  ready(api: Pick<Api, 'call'>): Promise<void>;
  /** Called before each message is delivered: why it is held, or undefined to deliver it. */
  check(): string | undefined;
  /**
   * For a member that does not see the project's repository: takes in what is new there and, with `out`, brings the
   * member's commits out; why they could not be, when they could not. Asked while it runs, with `out` when a turn ended,
   * and with `closed` once nothing of the member runs any longer.
   */
  sync?(what: { out: boolean; closed?: boolean }): string | undefined;
  /** Removes what `prepare` made outside the folders that stay. Asked when the member's process is done, a refused one too. */
  release?(): void;
}

/** The prompt of one member (ADR 0021, step 1d), ready made. */
export interface MemberPrompt {
  /** The system text of the member's agent. */
  system: string;
  /** The first message of a new session: without one the member waits for ever. */
  kickoff: string;
}

/** What it takes to run a member on its program. */
export interface MemberLaunch {
  run: TeamRun;
  member: RunMember;
  /** The folder it works in (`memberCwd`). */
  cwd: string;
  prompt?: MemberPrompt;
  guards?: MemberGuards;
  env: NodeJS.ProcessEnv;
  /** Starts the member's share of the team's quota watching (ADR 0013), and gives what stops it. `say` is where it warns. */
  watch?: (say: (line: string) => void) => () => void;
}

export interface MemberProgram {
  readonly name: string;
  /** Throws a UsageError, with what to do, when the program cannot run here: not installed, or a version rein does not take. */
  check(env: NodeJS.ProcessEnv): void;
  /** Keeps the member in this terminal until it ends; resolves with the exit code. */
  run(launch: MemberLaunch): Promise<number>;
  /**
   * Ends a server that an earlier process of this member left behind, when the process can be shown to be that server.
   * Says what it found: nothing, ended it, or a process it did not end and why, with `running` when that may still be the
   * member's: then no other is started beside it. With `closed`, the member's session is gone: a process that still keeps
   * it and its server is stuck, and both are ended. With `open`, its session runs: a process that keeps it is not on
   * its way out, so it is not given time to leave.
   */
  endLeftover(run: TeamRun, member: RunMember, env: NodeJS.ProcessEnv, options?: { closed?: boolean; open?: boolean }): Promise<{ ended: boolean; kept?: string; running?: boolean }>;
}
