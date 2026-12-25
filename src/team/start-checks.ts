/** What must hold before a member's session starts, for every command that starts one (ADR 0005, section 9.4). */
import { UsageError } from '../errors.js';
import { repositoryRoot } from '../locations.js';
import { realPorts, type TeamPorts } from './ports.js';
import { refuseProgram, type RunMember, type TeamRun } from './registry.js';
import { requirePlaces } from './workspace.js';

/**
 * Background members can not answer Claude Code's trust prompt, so their folder must not raise it:
 * in a git repository the repository's root must be trusted (a worktree needs no trust of its own,
 * ADR 0005, section 6), outside git the folder or a parent.
 */
export function requireTrusted(cwd: string, ports: TeamPorts = realPorts()): void {
  if (ports.claude.isTrusted(cwd)) return;
  const root = repositoryRoot(cwd);
  const untrusted = root ? `the repository ${root}` : cwd;
  throw new UsageError(
    `Claude Code has not trusted ${untrusted} yet, and background members cannot answer its trust prompt. ` +
      `Run "claude" in ${root ?? cwd} once, accept the prompt, exit, and run the command again.`,
  );
}

/** A check a command makes by itself or has no use for. */
export type StartCheck = 'program' | 'places' | 'host';

/**
 * Whether `members` can start, asked before a session is stopped or started and before the record changes, so a
 * refusal changes nothing: a program this rein cannot start, their worktrees, the host and the folder's trust, in
 * that order. A new check goes here, and `add`, `resume`, `refresh` and the start of a team have it. The automatic
 * resume after a quota stop (`reviveMembers`) does not call this: it asks the host and the trust by itself. The account
 * and the profiles stay with each command: they ask questions and differ by command.
 */
export function requireCanStart(run: TeamRun, members: readonly RunMember[], ports: TeamPorts, skip: readonly StartCheck[] = []): void {
  if (members.length === 0) return;
  if (!skip.includes('program')) for (const member of members) refuseProgram(member);
  if (!skip.includes('places')) requirePlaces(run, members, ports);
  if (!skip.includes('host')) ports.host.check?.();
  requireTrusted(run.cwd, ports);
}

/** The trust `members` need before their sessions start: members in a worktree need it as much as the others. */
export function requireTrustedMembers(run: TeamRun, members: readonly RunMember[], ports: TeamPorts = realPorts()): void {
  if (members.length > 0) requireTrusted(run.cwd, ports);
}
