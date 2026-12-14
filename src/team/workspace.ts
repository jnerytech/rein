import { existsSync, rmdirSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { RefusedError } from '../args.js';
import { checkoutRoot, contextRoot, realRoot } from '../locations.js';
import { personaWorkspace, type PersonaCatalog, type Workspace } from '../personas.js';
import type { TeamPorts } from './ports.js';
import { stateDir, type MemberWorktree, type RunMember, type TeamRun } from './registry.js';
import { create, remove, type Git, type WorktreeSpec } from './worktree.js';

/**
 * Where each team member works (ADR 0005, step 3): the main checkout, or a git worktree of its own
 * under the state folder. This is the glue between a run and `worktree.ts`: which members get a
 * worktree, where it lives, and how it is made again when it is gone.
 */

/** Where a persona works in a team (its frontmatter `workspace:`); a member of an unknown persona gets a worktree. */
export type WorkspaceOf = (persona: string, lang: string) => Workspace;

export const ALL_WORKTREES: WorkspaceOf = () => 'worktree';

export function catalogWorkspace(catalog: PersonaCatalog): WorkspaceOf {
  return (persona, lang) => {
    const entry = catalog.get(persona);
    return entry ? personaWorkspace(entry, lang).workspace : 'worktree';
  };
}

/** Why a team shares one folder, as before worktrees. */
export type NoWorktrees = 'off' | 'not-git' | 'bare' | 'detached' | 'unborn' | 'linked';

/** What a team's worktrees are based on, or why it has none. */
export type WorktreeBase = { base: string; repo: string } | { reason: NoWorktrees };

/** The folder holding a run's worktrees: `<stateDir>/worktrees/<run>`. */
export function worktreesDir(run: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), 'worktrees', run);
}

/** The branch of a member, for its whole life in the run. */
export function branchFor(run: string, member: string): string {
  return `rein/${run}/${member}`;
}

/**
 * The branch a team's worktrees start from: the one checked out in `cwd` now. Worktrees are on in any
 * git repository unless the team turned them off (`enabled` false); a bare repository, a detached
 * `HEAD` and a repository without a commit have no branch to integrate into. A folder that is itself a linked worktree of the user's
 * (`git worktree add ../wt`) is not under the main checkout, so its team shares it.
 */
export function worktreeBase(cwd: string, enabled: boolean, git: Git): WorktreeBase {
  if (!enabled) return { reason: 'off' };
  const inside = git(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok) return { reason: git(cwd, ['rev-parse', '--is-bare-repository']).out.trim() === 'true' ? 'bare' : 'not-git' };
  if (inside.out.trim() !== 'true') return { reason: 'bare' };
  // The full name: `--short` writes `heads/main` when a tag is called `main` too.
  const branch = git(cwd, ['symbolic-ref', '--quiet', 'HEAD']).out.trim().replace(/^refs\/heads\//, '');
  if (!branch) return { reason: 'detached' };
  // A repository without a commit has no branch to start a worktree from.
  if (!git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).ok) return { reason: 'unborn' };
  const repo = contextRoot(cwd);
  if (realRoot(checkoutRoot(cwd)) !== realRoot(repo)) return { reason: 'linked' };
  return { base: branch, repo };
}

/**
 * `path` with the links of its existing part resolved: Claude Code keeps a session under the real
 * path of its folder, so a worktree recorded through a link would hide its conversation (resume, the hub).
 */
function physical(path: string): string {
  const parent = dirname(path);
  return existsSync(path) || parent === path ? realRoot(path) : join(physical(parent), basename(path));
}

/** The record of a member's worktree: its folder, the folder it works in (the same subfolder of it as `cwd` is of `repo`) and its branch. */
export function memberWorktree(run: string, member: string, cwd: string, repo: string, env: NodeJS.ProcessEnv = process.env): MemberWorktree {
  const root = join(physical(worktreesDir(run, env)), member);
  return { root, cwd: join(root, relative(repo, realRoot(cwd))), branch: branchFor(run, member) };
}

/** The repository roots a command has asked git for, by its ports (one set of ports serves one command). */
const repoRoots = new WeakMap<TeamPorts, Map<string, string>>();

/** `contextRoot(cwd)`, asked of git once per command: a team of twenty members does not ask twenty times. */
export function repoRootOf(cwd: string, ports: TeamPorts): string {
  let roots = repoRoots.get(ports);
  if (!roots) repoRoots.set(ports, (roots = new Map()));
  let root = roots.get(cwd);
  if (root === undefined) roots.set(cwd, (root = contextRoot(cwd)));
  return root;
}

/** The spec `worktree.ts` works on for a member, or undefined when the run or the member has no worktree. */
export function worktreeSpec(run: TeamRun, member: RunMember, ports: TeamPorts): WorktreeSpec | undefined {
  const { worktrees } = run.options;
  if (!worktrees || !member.worktree) return undefined;
  return { repo: repoRootOf(run.cwd, ports), path: member.worktree.root, branch: member.worktree.branch, base: worktrees.base };
}

/** A worktree rein could not make: refused like a usage error, for the person to fix, with no pointer to the help. */
export class WorktreeError extends RefusedError {}

/**
 * Whether anything of a run is left in the repository or the state folder: a branch `rein/<run>/…`
 * or the run's worktrees folder. A run id with leftovers is not used again (ADR 0005, B2).
 */
export function hasLeftovers(run: string, repo: string, ports: TeamPorts): boolean {
  if (existsSync(worktreesDir(run, ports.env))) return true;
  const refs = ports.git(repo, ['for-each-ref', '--count=1', '--format=%(refname)', `refs/heads/rein/${run}/`]);
  return refs.ok && refs.out.trim() !== '';
}

/** `new`: a member's first worktree, which must not exist. `again`: made again from the member's branch, else from the base. */
export type EnsureMode = 'new' | 'again';

/**
 * Makes the member's worktree when it is not there, and says whether it did. Run under the run's
 * lock (ADR 0005, N2), so a sweep is never removing it meanwhile. `again` first drops what git still
 * lists of a folder that was deleted by hand.
 */
export function ensureWorktree(run: TeamRun, member: RunMember, mode: EnsureMode, ports: TeamPorts): 'created' | 'present' {
  const spec = worktreeSpec(run, member, ports);
  if (!spec) return 'present';
  if (mode === 'again' && existsSync(join(spec.path, '.git'))) return 'present';
  if (mode === 'again') {
    // Only this member's entry: `git worktree prune` would drop the user's own worktrees with a missing folder too.
    ports.git(spec.repo, ['worktree', 'unlock', spec.path]); // Fails when it is not locked, which is fine.
    // A folder that is there is not ours to delete: `create` refuses it.
    if (!existsSync(spec.path)) ports.git(spec.repo, ['worktree', 'remove', '--force', spec.path]); // Fails when git has no entry for it, which is fine.
  }
  const existingBranch = mode === 'again' && ports.git(spec.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${spec.branch}`]).ok;
  try {
    create(ports.git, spec, { lockReason: `rein team ${run.run}`, cwd: realRoot(run.cwd), existingBranch });
  } catch (err) {
    const why = (err as Error).message;
    throw new WorktreeError(
      mode === 'again'
        ? `${member.name}: its worktree could not be created again (${why}); run rein team resume after fixing it`
        : `${member.name}: its worktree could not be created (${why})`,
    );
  }
  return 'created';
}

/**
 * Removes a worktree a failed plan made, and its branch, by the same clean check as any removal.
 * A worktree that is not clean is kept and told. Never throws: it runs while another error unwinds.
 */
export function undoWorktree(run: TeamRun, member: RunMember, ports: TeamPorts): void {
  const spec = worktreeSpec(run, member, ports);
  if (!spec) return;
  try {
    const result = remove(ports.git, spec);
    if (result.removed) {
      if (result.warning) ports.out.warn(`rein: ${member.name}: ${result.warning}`);
      // The run's worktrees folder goes with its last worktree, so the run id is free again (ADR 0005, B2).
      try {
        rmdirSync(dirname(spec.path));
      } catch {
        // Not empty: other members' worktrees are in it.
      }
    } else if ('error' in result) {
      ports.out.warn(`rein: ${member.name}: kept ${spec.path}: ${result.error}`);
    } else {
      ports.out.warn(`rein: ${member.name}: kept ${spec.path} and branch ${spec.branch}: it holds work (${result.state.kind})`);
    }
  } catch (err) {
    ports.out.warn(`rein: ${member.name}: could not remove ${spec.path}: ${(err as Error).message}`);
  }
}

/** The members of `run` that are to work in a worktree and whose folder is not made yet: the ones a start or a resume has to make it for. */
export function missingWorktrees(run: TeamRun, members: readonly RunMember[]): RunMember[] {
  return members.filter((m) => m.worktree && run.options.worktrees && !existsSync(join(m.worktree.root, '.git')));
}
