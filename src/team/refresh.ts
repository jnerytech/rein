import { existsSync } from 'node:fs';
import type { HostProbe } from '../shared/host-probe.js';
import { FolderError, LocalizedError, RefusedError } from '../errors.js';
import { SNAPSHOT_FLAG } from '../claude-cli.js';
import { claudeBin } from '../launch.js';
import type { PersonaCatalog } from '../personas.js';
import { checkTeamAccount } from './account.js';
import { findMember, namesLead } from './commands.js';
import { checkConnection } from './connection-check.js';
import { viewOfMember } from './lead-place.js';
import { closeMemberSession, isMemberThere } from './member-session.js';
import { memberHost, realPorts, type TeamPorts } from './ports.js';
import { activeMembers, memberCwd, programRefusal, refuseOlder, stoppedMessage, type RunMember, type TeamRun } from './registry.js';
import { checkTeamProfiles, profileNames, recordHosts } from './profiles.js';
import { canRefreshPrompt, forwardedEnv, memberCommand, sessionResumeId } from './session-args.js';
import { requireCanStart } from './start-checks.js';
import { ensureWorktree, requireOwnFolder, requirePlaces, WorktreeError } from './workspace.js';
import { refused as refusal } from '../say.js';
import { textsFor } from '../menu-texts.js';

/** How long a stopped member's Claude Code may take to leave the live sessions. */
const CLOSE_TIMEOUT_MS = 4000;
const CLOSE_POLL_MS = 50;

export interface RefreshOptions {
  /** Every active member, instead of the named ones. */
  all?: boolean;
  /** Restart members that are not idle too. */
  force?: boolean;
}

/**
 * What happened to one member: told to the person, or why it was not restarted. `down`: not running,
 * so it starts with what the record says; `busy`: left running, to take it at its next restart;
 * `gone`: removed meanwhile. `startFailed`: it was stopped and the host could not start it.
 */
export type RestartOutcome =
  | { kind: 'restarted' | 'down'; done: string }
  | { kind: 'busy' | 'gone' | 'failed'; refused: string; startFailed?: true };

function removedMessage(run: TeamRun, member: RunMember): string {
  return `${member.name} was removed from team ${run.run}: bring it back with rein team add ${member.name}.`;
}

/** The members `names` mean, checked before any session is touched. */
function namedMembers(run: TeamRun, names: string[]): RunMember[] {
  const members = names.map((name) => {
    const isLead = namesLead(run, name);
    if (isLead) {
      throw new RefusedError('refresh does not restart the lead. Its new context applies when it starts again: if it still runs, /exit in it, then rein team resume.');
    }
    const member = findMember(run, name);
    if (member.removedAt) throw new RefusedError(removedMessage(run, member));
    return member;
  });
  return [...new Map(members.map((m) => [m.name, m])).values()];
}

/** False when the member's Claude Code is still listed as running after the wait. */
function waitUntilClosed(session: string, ports: TeamPorts): boolean {
  let waited = 0;
  while (ports.claude.liveState(session) !== undefined) {
    if (waited >= CLOSE_TIMEOUT_MS) return false;
    ports.sleep(CLOSE_POLL_MS);
    waited += CLOSE_POLL_MS;
  }
  return true;
}

/** Whether this rein runs inside the member's own conversation (its Bash tool): stopping it would end rein too. */
function isOwnSession(member: RunMember, ports: TeamPorts): boolean {
  const own = ports.env.CLAUDE_CODE_SESSION_ID;
  return Boolean(own) && ports.claude.liveSessions().some((s) => s.id === own && s.name === member.session);
}

/** Why a host did not start: what it wrote to stderr (the message of a failed command repeats it whole), else the message. */
function startFailure(err: unknown): string {
  const { stderr, message } = err as { stderr?: unknown; message?: unknown };
  return String(stderr ?? '').trim() || String(message ?? err);
}

/**
 * Restarts one member, holding the run's lock only for what needs it. First, without
 * the lock, against the record as it is now: the checks, the stop, the wait for Claude Code to close
 * and the conversation to resume, none of which touches the record and the last two of which take
 * seconds. Then, under the lock and against the record as it is by then: a member removed meanwhile is
 * not started, its worktree is made again if it is gone, and its session starts. A worktree made again
 * is checked with the lock free, since the check may ask, and the lock is taken again for the start.
 * Only an idle or exited member is restarted, unless `force`: any other live status, and a session still starting, may
 * be in the middle of work.
 */
function refreshMember(runId: string, name: string, force: boolean, catalog: PersonaCatalog, ports: TeamPorts): RestartOutcome {
  const run = ports.runs.read(runId);
  const member = run.members.find((m) => m.name === name)!;
  const elsewhere: RestartOutcome = { kind: 'restarted', done: `${name} was started by another rein meanwhile, so it was not restarted again.` };
  const not = cannotRestart(run, member, catalog, ports) ?? closeForRestart(run, member, force, elsewhere, ports);
  if (not) return not;
  const resumes = sessionResumeId(run, member, ports) !== undefined;
  const again = ports.runs.update(runId, (latest) => makeAgain(latest, name, ports)).result;
  if (typeof again !== 'boolean') return again;
  const unchecked = again ? checkMadeAgain(runId, name, ports) : undefined;
  if (unchecked) return unchecked;
  return ports.runs.update(runId, (latest) => startAgain(latest, name, resumes, elsewhere, ports)).result;
}

/** Why the member is not to be stopped, since it could not start again. */
function cannotRestart(run: TeamRun, member: RunMember, catalog: PersonaCatalog, ports: TeamPorts): RestartOutcome | undefined {
  const { name } = member;
  if (member.removedAt) return { kind: 'gone', refused: removedMessage(run, member) };
  // Checked before the stop: the member's process could not start again.
  if (member.program !== undefined) return { kind: 'failed', refused: programRefusal(name)(textsFor(run.options.lang)) };
  if (!catalog.has(member.persona)) return { kind: 'failed', refused: `${name} uses the persona "${member.persona}", which no longer exists.` };
  // Before the stop too: a member that cannot start again must not be stopped. Its disk may have gone since the first member.
  try {
    requirePlaces(run, [member], ports);
    requireOwnFolder(run, member, ports);
    checkConnection(ports, memberCwd(run, member), run.options.lang, run.options.network);
  } catch (err) {
    if (err instanceof WorktreeError) return { kind: 'failed', refused: err.message };
    if (err instanceof LocalizedError) return { kind: 'failed', refused: `${name}: ${err.message}` };
    throw err;
  }
  return undefined;
}

/** Stops the member's session and waits for its Claude Code to close; the outcome when it is not to be started again here. */
function closeForRestart(run: TeamRun, member: RunMember, force: boolean, elsewhere: RestartOutcome, ports: TeamPorts): RestartOutcome | undefined {
  const { name } = member;
  const host = memberHost(member, ports);
  const { id } = member.host;
  const probe = host.probe(id);
  const live = ports.claude.liveState(member.session);
  // A second process on the same conversation would follow a restart.
  if (probe !== 'running' && live !== undefined) {
    return { kind: 'failed', refused: `${name} is open outside its ${host.kind} session ${id}: close it there first.` };
  }
  if (probe === 'absent') return { kind: 'down', done: `${name} is not running: rein team resume starts it with the current context.` };
  const noFolder = missingFolder(run, member, host);
  if (noFolder) return noFolder;
  const stopped = stopForRestart(run, member, probe, live, force, elsewhere, ports);
  if (stopped) return stopped;
  if (!waitUntilClosed(member.session, ports)) {
    return { kind: 'failed', refused: `${name} was stopped, but its Claude Code has not closed yet: run rein team resume once it has.` };
  }
  return undefined;
}

/**
 * Stops the member's own session so it can be restarted, or the outcome when it must not be started again here: a
 * session that only took the member's name is left untouched and refused (a look-alike, or one whose command rein
 * cannot read - the unknown is never killed); a busy member without --force is kept; a session that stopIfExited
 * finds running again is left to wherever that is.
 */
function stopForRestart(run: TeamRun, member: RunMember, probe: HostProbe, live: string | undefined, force: boolean, elsewhere: RestartOutcome, ports: TeamPorts): RestartOutcome | undefined {
  const { name } = member;
  const host = memberHost(member, ports);
  const { id } = member.host;
  const lookAlike: RestartOutcome = { kind: 'failed', refused: `${name}'s ${host.kind} session ${id} is not its own (it runs another command, or none rein could read), so rein left it and did not restart over it. Close it there first.` };
  if (probe === 'exited' && host.stopIfExited) {
    // stopIfExited closes only while the session is still exited (a resume may have taken it): keep that race guard.
    if (!isMemberThere(run.run, name, id, host)) return lookAlike;
    return host.stopIfExited(id) ? undefined : elsewhere;
  }
  if (probe === 'running') {
    const busy = whyBusy(member, live, force, ports);
    if (busy) return busy;
  }
  return closeMemberSession(run.run, name, id, host) === 'other' ? lookAlike : undefined;
}

/** Before the stop: it could not start again. A worktree that is gone is made again after it; a folder missing from one that is there is not. */
function missingFolder(run: TeamRun, member: RunMember, host: ReturnType<typeof memberHost>): RestartOutcome | undefined {
  if (member.worktree && !existsSync(member.worktree.root)) return undefined;
  try {
    host.requireFolder?.(memberCwd(run, member));
  } catch (err) {
    if (!(err instanceof FolderError)) throw err;
    return { kind: 'failed', refused: `${member.name} was not stopped: ${err.message}.` };
  }
  return undefined;
}

/** Why a running member is not to be stopped now; `force` stops it whatever it is doing, except from itself. */
function whyBusy(member: RunMember, live: string | undefined, force: boolean, ports: TeamPorts): RestartOutcome | undefined {
  const { name } = member;
  if (isOwnSession(member, ports)) return { kind: 'busy', refused: `${name} cannot refresh itself: ask the lead to.` };
  if (live === 'stuck' && !force) return { kind: 'busy', refused: `${name} is stuck (rein team status says how to let it go on): try again once it is idle.` };
  if (live !== 'idle' && !force) return { kind: 'busy', refused: `${name} is busy: try again when it is idle.` };
  return undefined;
}

/** A worktree made again holds its branch's files, which have not been looked at. A question is never asked while the lock is held. */
function checkMadeAgain(runId: string, name: string, ports: TeamPorts): RestartOutcome | undefined {
  const current = ports.runs.read(runId);
  try {
    checkConnection(ports, memberCwd(current, current.members.find((m) => m.name === name)!), current.options.lang, current.options.network);
  } catch (err) {
    if (err instanceof LocalizedError) return { kind: 'failed', refused: `${err.message} Run rein team resume after fixing it.` };
    throw err;
  }
  return undefined;
}

/** The outcome when the member is not to be started: it was removed, or its team stopped, since it was looked at. */
function notStartable(run: TeamRun, member: RunMember): RestartOutcome | undefined {
  if (member.removedAt) return { kind: 'gone', refused: removedMessage(run, member) };
  if (run.stoppedAt) return { kind: 'failed', refused: stoppedMessage(run.run)(textsFor(run.options.lang)) };
  return undefined;
}

/** Under the run's lock: makes the stopped member's worktree again where it is gone, and says whether it did. */
function makeAgain(run: TeamRun, name: string, ports: TeamPorts): boolean | RestartOutcome {
  const member = run.members.find((m) => m.name === name)!;
  const refused = notStartable(run, member);
  if (refused) return refused;
  try {
    return ensureWorktree(run, member, 'again', ports) === 'created';
  } catch (err) {
    if (err instanceof WorktreeError) return { kind: 'failed', refused: err.message };
    if (err instanceof LocalizedError) return { kind: 'failed', refused: `${err.message} Run rein team resume after fixing it.` };
    throw err;
  }
}

/** The last part of `refreshMember`, under the run's lock: the member is stopped, now it starts. */
function startAgain(run: TeamRun, name: string, resumes: boolean, elsewhere: RestartOutcome, ports: TeamPorts): RestartOutcome {
  const member = run.members.find((m) => m.name === name)!;
  const refused = notStartable(run, member);
  if (refused) return refused;
  const host = memberHost(member, ports);
  const { id } = member.host;
  const spec = { cwd: memberCwd(run, member), argv: [...memberCommand(run, member, ports.env), '--refreshed'], env: forwardedEnv(ports.env), view: viewOfMember(run.options.lang) };
  try {
    if (host.start(id, spec) === 'exists') return elsewhere;
  } catch (err) {
    const refused = `${name} was stopped, but could not start again (${startFailure(err)}): run rein team resume.`;
    return { kind: 'failed', refused, startFailed: true };
  }
  // The member's process records the same when it starts; written here too so `status` is right at once.
  ports.sessions.record(run.run, member.session, !resumes || canRefreshPrompt(ports));
  const how = resumes ? 'its conversation resumes with the current context' : 'as a new session (it had never saved a conversation)';
  return { kind: 'restarted', done: `Refreshed ${name}: ${how}.` };
}

/**
 * Restarts `members` of run `runId` one by one, telling `report` what happened to each. A failed
 * start ends it: right after a stop that worked, it is likely the host's problem, and going on would
 * stop every member. Returns the members that were not tried then.
 */
export function restartMembers(
  runId: string,
  members: RunMember[],
  force: boolean,
  catalog: PersonaCatalog,
  report: (name: string, outcome: RestartOutcome) => void,
  ports: TeamPorts,
): string[] {
  // Before any member is stopped (ADR 0012, section 10).
  const run = ports.runs.read(runId);
  // A member whose disk is not there is not stopped, and neither is any other (ADR 0005, section 9.4).
  // For this command the account check asks nothing and writes nothing; first, so that a wrong account is what is told.
  checkTeamAccount(ports, { kind: 'other', cwd: run.cwd, lang: run.options.lang, run });
  // A member on another program is left to `refreshMember`, which says so and goes on with the others.
  requireCanStart(run, members, ports, ['program']);
  // The profiles of these members are read again; an address that changed is asked about, and recorded before any member restarts (ADR 0018, item 8).
  recordHosts(run, checkTeamProfiles(run, profileNames(run, members), ports), ports);
  for (const [i, { name }] of members.entries()) {
    const outcome = refreshMember(runId, name, force, catalog, ports);
    report(name, outcome);
    if ('startFailed' in outcome) return members.slice(i + 1).map((m) => m.name);
  }
  return [];
}

/**
 * `rein team refresh` (ADR 0003, section 4): restarts members so their system prompt is composed
 * again. Each one is checked and stopped without the run's lock and started under it, one member at a
 * time and only for the start, so a concurrent add or remove is not kept waiting. The members that cannot restart are
 * reported together, after the others restarted.
 */
export function refreshMembers(
  run: TeamRun,
  names: string[],
  opts: RefreshOptions,
  catalog: PersonaCatalog,
  ports: TeamPorts = realPorts(),
): void {
  refuseOlder(run);
  const supported = ports.claudeSupports(SNAPSHOT_FLAG);
  if (supported === false) throw new RefusedError("Claude Code is too old to refresh a session's prompt");
  if (supported === undefined) throw new RefusedError(`${claudeBin(ports.env)} does not run, so no member was restarted.`);
  const latest = ports.runs.read(run.run);
  if (latest.stoppedAt) throw refusal(stoppedMessage(latest.run));
  const members = opts.all ? activeMembers(latest) : namedMembers(latest, names);
  if (members.length === 0) {
    ports.out.info(`Team ${run.run} has no members to refresh.`);
    return;
  }
  const refused: string[] = [];
  const report = (_name: string, outcome: RestartOutcome) => ('done' in outcome ? ports.out.info(outcome.done) : refused.push(outcome.refused));
  const rest = restartMembers(run.run, members, opts.force === true, catalog, report, ports);
  if (rest.length) refused.push(`not tried: ${rest.join(', ')} (fix tmux and run rein team refresh again)`);
  if (refused.length) throw new RefusedError(refused.join('\n'));
}
