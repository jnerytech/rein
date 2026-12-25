// The team use cases, split by module (start, add, resume, run-factory, session-args), each over
// the ports in ports.ts. This module keeps the names callers import, and what a member process runs.

import { LocalizedError, UsageError } from '../errors.js';
import { claudeBin } from '../launch.js';
import { gitCeiling } from '../locations.js';
import { textsFor } from '../menu-texts.js';
import type { PersonaCatalog } from '../personas.js';
import { folderHooks, sessionEnv } from './account.js';
import { checkProjectUnasked } from './connection-check.js';
import { MEMBER_ENV, type MemberEvent } from './member.js';
import { realPorts, type TeamPorts } from './ports.js';
import { profileEnv, type ProfileSession } from '../profile-session.js';
import { translatorBefore } from './profiles.js';
import { sessionOf, type ProfileFiles } from './profiles.js';
import { reviveMembers } from './quota-resume.js';
import { quotaWatcher, reviveWith } from './quota-watch.js';
import { memberCwd, refuseOlder, type RunMember, type TeamRun } from './registry.js';
import { opencodeProgram } from './opencode/supervisor.js';
import { resumeSuspended } from './pane-resume.js';
import { emptyForwarded, memberArgs, RUN_ENV } from './session-args.js';
import { startFolder } from './tmux.js';
import { requireOwnFolder, requirePlaces } from './workspace.js';

// The lead's watcher brings closed members back with this.
reviveWith(reviveMembers);

export { addMember, recordAdd, resolveAddTarget, type AddOptions, type AddResult, type AddTarget } from './add.js';
export {
  alreadyUp,
  leadStep,
  planResume,
  resumeTeam,
  stillExited,
  type MemberAction,
  type PaneProbe,
  type ResumeOptions,
  type ResumePlan,
  type SessionStates,
} from './resume.js';
export { refreshMembers, type RefreshOptions } from './refresh.js';
export { catalogTuning, createRun, newMember, type CreateRunOptions, type TuningOf } from './run-factory.js';
export { leadArgs, forwardedEnv, memberArgs, RUN_ENV, sessionResumeId } from './session-args.js';
export { startTeam, type StartOptions } from './start.js';

/** Keeps a member on another program. No guards and no prompt are written yet (ADR 0021, steps 1c and 1d), so it refuses to start. */
async function runProgramMember(run: TeamRun, member: RunMember, ports: TeamPorts): Promise<void> {
  // Before this process changes folder, as for a member on Claude Code.
  requirePlaces(run, [member], ports);
  requireOwnFolder(run, member, ports);
  const cwd = memberCwd(run, member);
  ports.chdir(cwd);
  process.exitCode = await opencodeProgram().run({ run, member, cwd, env: ports.env });
}

/**
 * A session whose folder tmux cannot open starts elsewhere (`startFolder`): the process of a member or of the lead
 * enters its folder before anything reads the project from the folder it is in, its personas first.
 */
export function enterMemberFolder(argv: readonly string[], ports: Pick<TeamPorts, 'runs' | 'chdir'> = realPorts()): void {
  const [command, action, runId, name] = argv;
  if (command !== 'team' || (action !== 'member' && action !== 'lead-session') || runId === undefined) return;
  try {
    const run = ports.runs.read(runId);
    const session = action === 'member' ? run.members.find((m) => m.name === name) : run.lead;
    if (!session) return;
    const folder = memberCwd(run, session);
    if (startFolder(folder) !== folder) ports.chdir(folder);
  } catch {
    // The session's own process says what is wrong with the record or the folder.
  }
}

/**
 * Internal `rein team member <run> <member>`: what each member's tmux session runs, and where every path that starts a
 * member ends. The member's account is the folder its team recorded (ADR 0012, section 10): the tmux server's
 * environment may hold another one, so this process takes every account variable out and sets the folder, and stops
 * when it cannot know the folder or the account is gone from it.
 */
export function runMemberSession(
  runId: string,
  memberName: string,
  catalog: PersonaCatalog,
  event?: MemberEvent,
  given?: TeamPorts,
  files?: ProfileFiles,
): void | Promise<void> {
  const first = given ?? realPorts();
  const run = first.runs.read(runId);
  refuseOlder(run);
  const member = run.members.find((m) => m.name === memberName);
  if (!member) throw new UsageError(`Team ${runId} has no member "${memberName}".`);
  if (member.removedAt) throw new UsageError(`${memberName} was removed from team ${runId}.`);
  // A member on another program is kept by rein's own process, and never starts `claude` (ADR 0021, section 1).
  if (member.program !== undefined) return runProgramMember(run, member, given ?? first);
  const { folder, env } = sessionEnv(run, first.env);
  const ports = given ? { ...given, env } : realPorts(env);
  // Before this process changes folder: a disk that is not mounted is said as that (ADR 0005, section 9.4).
  requirePlaces(run, [member], ports);
  requireOwnFolder(run, member, ports);
  checkProjectUnasked(run, memberCwd(run, member), ports);
  // The member's profile, read from the files now and compared with the address the record has: at every start of this process, restarts included (ADR 0018, item 8).
  if (member.gateway !== undefined && files === undefined) throw new UsageError(`${memberName} has a profile, and its command line names no profile files: start it again with rein team resume.`);
  const profile = files === undefined ? undefined : sessionOf(run, member, files, ports.env);
  ports.chdir(memberCwd(run, member));
  ports.sessions.record(run.run, member.session);
  // A profile with a translator: it is started, and the arguments built, just before `claude` (`before`), by this process alone (ADR 0019, section 2).
  const translated = profile?.translator !== undefined;
  const build = (live?: ProfileSession): string[] => memberArgs(run, member, catalog, undefined, event, ports, { files, session: live });
  ports.exec(claudeBin(ports.env), translated ? [] : build(), {
    // The key of a `token` profile goes to `claude` alone, from the file: not into the command line, the record, or any tmux environment.
    env: { ...folderHooks(first.env, folder), ...emptyForwarded(first.env), ...MEMBER_ENV, ...gitCeiling(member.worktree, first.env), [RUN_ENV]: run.run, ...(translated ? {} : profileEnv(profile, first.env)) },
    tick: quotaWatcher(run.run, member.name, ports),
    // In its tmux pane nothing brings back a claude that Ctrl+Z suspended; native Windows has neither.
    ...(ports.env.TMUX_PANE && process.platform !== 'win32' ? { beside: resumeSuspended } : {}),
    ...translatorBefore(profile, build, ports.env, run.options.lang, first.env),
  });
}
