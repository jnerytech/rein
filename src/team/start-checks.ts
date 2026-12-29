/** What must hold before a member's session starts, for every command that starts one (ADR 0005, section 9.4). */
import { repositoryRoot } from '../locations.js';
import { realPorts, type TeamPorts } from './ports.js';
import { memberCwd, refuseProgram, type RunMember, type TeamRun } from './registry.js';
import { requirePlaces } from './workspace.js';
import { drawnError } from '../say.js';
import { textsFor } from '../menu-texts.js';
import { attention } from '../message.js';
import type { BypassWarning } from '../claude-settings.js';
import type { RunProfile } from '../shared/run-record.js';
import { folderEnv, teamFolder } from './account.js';
import type { TeamDef } from './definition.js';
import { sessionsIn } from './repo-only.js';

/**
 * Background members can not answer Claude Code's trust prompt, so their folder must not raise it:
 * in a git repository the repository's root must be trusted (a worktree needs no trust of its own,
 * ADR 0005, section 6), outside git the folder or a parent.
 */
export function requireTrusted(cwd: string, ports: TeamPorts = realPorts()): void {
  if (ports.claude.isTrusted(cwd)) return;
  const root = repositoryRoot(cwd);
  throw drawnError((t) => t.teamErrors.notTrusted(root, cwd), (t) => t.commandErrors.notTrustedShown(root, cwd));
}

/**
 * A member in yolo cannot answer Claude Code's warning about skipped permission checks either: it would stand still there.
 * Only a person accepts it, in Claude Code itself (ADR 0012, section 5). Where rein cannot tell, it warns and goes on.
 */
function requireBypassAccepted(run: TeamRun, members: readonly RunMember[], ports: TeamPorts, warn: boolean): void {
  if (run.options.permission !== 'yolo') return;
  const folders = claudeFolders(run, members, ports);
  if (folders.length === 0) return;
  const found = bypassOf(run.options.profile ?? teamFolder(ports.env), run.cwd, folders, ports, run.options.repoOnly);
  if (warn && found.has('unknown')) ports.out.show(attention(textsFor(run.options.lang).teamErrors.bypassUnknown(run.cwd)));
}

/** Where the Claude Code members work: a worktree that is not made yet will be a checkout of the team's folder. */
function claudeFolders(run: TeamRun, members: readonly RunMember[], ports: TeamPorts): string[] {
  return members.filter((member) => member.program === undefined).map((member) => {
    const folder = memberCwd(run, member);
    return ports.folderExists(folder) ? folder : run.cwd;
  });
}

/** With `--repo-only`, what a session of the run could not be given stops here: a home folder, a rule of the user's. */
function requireRepoOnly(run: TeamRun, members: readonly RunMember[], ports: TeamPorts): void {
  if (run.options.repoOnly) sessionsIn(ports, run.options.profile ?? teamFolder(ports.env), [run.cwd, ...claudeFolders(run, members, ports)]);
}

/** What the sessions in `folders` meet; throws when it is the warning. */
function bypassOf(profile: RunProfile, cwd: string, folders: readonly string[], ports: TeamPorts, repoOnly?: boolean): Set<BypassWarning> {
  const { dir } = profile;
  const found = ports.bypassWarnings(dir, cwd, folders, repoOnly ? folderEnv(ports.env, profile) : undefined);
  if (found.has('asks')) throw drawnError((t) => t.teamErrors.bypassNotAccepted(cwd, dir), (t) => t.commandErrors.bypassShown(cwd, dir));
  return found;
}

/**
 * What Claude Code would ask the members of a new team, looked at before rein saves, installs or asks anything for it: a
 * start that is refused leaves nothing behind. `requireCanStart` looks again when the team starts, and that is the check
 * that counts; what rein cannot tell is said there.
 */
export function requireNoQuestionsYet(def: TeamDef, cwd: string, ports: TeamPorts = realPorts()): void {
  // First: with no Claude Code, what to run in it is no help.
  ports.requireClaude();
  // For a lead alone too: with `--repo-only` it may be one that cannot start here.
  if (def.repoOnly) sessionsIn(ports, teamFolder(ports.env), [cwd]);
  if (def.members.length === 0) return;
  requireTrusted(cwd, ports);
  if ((def.permission ?? 'yolo') === 'yolo') bypassOf(teamFolder(ports.env), cwd, [cwd], ports, def.repoOnly);
}

/** Whether the members of a new team would meet the warning about skipped permission checks, as far as rein can tell. */
export function asksAboutBypass(def: TeamDef, cwd: string, ports: TeamPorts): boolean {
  if (def.members.length === 0 || (def.permission ?? 'yolo') !== 'yolo') return false;
  const folder = teamFolder(ports.env);
  return ports.bypassWarnings(folder.dir, cwd, [cwd], def.repoOnly ? folderEnv(ports.env, folder) : undefined).has('asks');
}

/** A check a command makes by itself or has no use for. */
export type StartCheck = 'program' | 'places' | 'host';

/**
 * Whether `members` can start, asked before a session is stopped or started and before the record changes, so a
 * refusal changes nothing: a program this rein cannot start, their worktrees, the host, the folder's trust and the
 * warning about skipped permission checks, in that order. A new check goes here, and `add`, `resume`, `refresh` and the start of a team have it. The automatic
 * resume after a quota stop (`reviveMembers`) does not call this: it asks the host and the last two by itself. The account
 * and the profiles stay with each command: they ask questions and differ by command.
 */
export function requireCanStart(run: TeamRun, members: readonly RunMember[], ports: TeamPorts, skip: readonly StartCheck[] = []): void {
  requireRepoOnly(run, members, ports);
  if (members.length === 0) return;
  if (!skip.includes('program')) for (const member of members) refuseProgram(member);
  if (!skip.includes('places')) requirePlaces(run, members, ports);
  if (!skip.includes('host')) ports.host.check?.();
  requireTrusted(run.cwd, ports);
  requireBypassAccepted(run, members, ports, true);
}

/**
 * What Claude Code would ask `members` when their sessions open, for a start with nobody at a terminal: nothing is printed,
 * since the lead's session holds it. Members in a worktree need the trust as much as the others.
 */
export function requireNoQuestions(run: TeamRun, members: readonly RunMember[], ports: TeamPorts = realPorts()): void {
  requireRepoOnly(run, members, ports);
  if (members.length === 0) return;
  requireTrusted(run.cwd, ports);
  requireBypassAccepted(run, members, ports, false);
}
