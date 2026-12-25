/** What must hold before a member's session starts, for every command that starts one (ADR 0005, section 9.4). */
import { UsageError } from '../args.js';
import { repositoryRoot } from '../locations.js';
import { realPorts, type TeamPorts } from './ports.js';
import type { RunMember, TeamRun } from './registry.js';

/**
 * Background members can not answer Claude Code's trust prompt, so their folder must not raise it:
 * in a git repository the repository's root must be trusted (a worktree needs no trust of its own,
 * ADR 0005, section 6), outside git the folder or a parent.
 */
export function requireTrusted(cwd: string, ports: TeamPorts = realPorts()): void {
  if (ports.claude.isTrusted(cwd)) return;
  const root = repositoryRoot(cwd);
  throw new UsageError(
    `Claude Code has not trusted ${root ? `the repository ${root}` : cwd} yet, and background members cannot answer its trust prompt. ` +
      `Run "claude" in ${root ?? cwd} once, accept the prompt, exit, and run the command again.`,
  );
}

/** The trust `members` need before their sessions start: members in a worktree need it as much as the others. */
export function requireTrustedMembers(run: TeamRun, members: readonly RunMember[], ports: TeamPorts = realPorts()): void {
  if (members.length > 0) requireTrusted(run.cwd, ports);
}
