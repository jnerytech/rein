// The team use cases, split by module (start, add, resume, run-factory, session-args), each over
// the ports in ports.ts. This module keeps the names callers import, and what a member process runs.

import { UsageError } from '../args.js';
import { claudeBin } from '../launch.js';
import type { PersonaCatalog } from '../personas.js';
import { MEMBER_ENV, type MemberEvent } from './member.js';
import { fsSessionRecords, realPorts, type TeamPorts } from './ports.js';
import { memberCwd, readRun, refuseOlder, stateDir, type LockOptions } from './registry.js';
import { emptyForwarded, memberArgs, RUN_ENV } from './session-args.js';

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
export { catalogTuning, claimNewRun, createRun, newMember, type CreateRunOptions, type TuningOf } from './run-factory.js';
export { leadArgs, forwardedEnv, memberArgs, RUN_ENV, sessionResumeId } from './session-args.js';
export { startTeam, type StartOptions } from './start.js';

/**
 * Records the auto-compact window a session starts with, for the rein hub, in the session's own
 * file (`<run>/sessions/<session>.json`): each process records its own when it starts, so members a
 * resume left running keep theirs, and no session takes the run's lock to start. Informative only:
 * a record that cannot be read or written must not keep the session from starting.
 */
export function recordSessionAutocompact(runId: string, member: string | null, opts: LockOptions = {}, env = process.env): void {
  const dir = opts.dir ?? stateDir();
  let session: string | undefined;
  try {
    const run = readRun(runId, dir);
    session = (member === null ? run.lead : run.members.find((m) => m.name === member))?.session;
  } catch {
    return; // The hub falls back to the run record's fields.
  }
  if (session) fsSessionRecords(dir, env).record(runId, session);
}

/** Internal `rein team member <run> <member>`: what each member's tmux session runs. */
export function runMemberSession(
  runId: string,
  memberName: string,
  catalog: PersonaCatalog,
  event?: MemberEvent,
  ports: TeamPorts = realPorts(),
): void {
  const run = ports.runs.read(runId);
  refuseOlder(run);
  const member = run.members.find((m) => m.name === memberName);
  if (!member) throw new UsageError(`Team ${runId} has no member "${memberName}".`);
  if (member.removedAt) throw new UsageError(`${memberName} was removed from team ${runId}.`);
  ports.chdir(memberCwd(run, member));
  ports.sessions.record(run.run, member.session);
  ports.exec(claudeBin(ports.env), memberArgs(run, member, catalog, undefined, event, ports), {
    env: { ...emptyForwarded(ports.env), ...MEMBER_ENV, [RUN_ENV]: run.run },
  });
}
