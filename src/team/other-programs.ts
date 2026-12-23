/**
 * Whether a team's open sessions can work with a member on another program (ADR 0021, section 1): each marks its session
 * record when it starts with the current prompt, the lead only with the hub loaded. `rein team add --program` asks before
 * it changes anything, and again under the run's lock.
 */
import { RefusedError } from '../args.js';
import { plain } from '../fs-util.js';
import { textsFor } from './opencode/texts.js';
import { memberHost, type TeamPorts } from './ports.js';
import { activeMembers, hostOf, type TeamRun } from './registry.js';
import { canRefreshPrompt } from './session-args.js';

/**
 * Throws unless every open session of the run has the mark. A session that is not open does not count: it takes the
 * current prompt when it starts.
 */
export function requireSessionsForOtherPrograms(run: TeamRun, ports: TeamPorts): void {
  const unmarked = (session: string): boolean => !ports.sessions.takesOtherPrograms(run.run, session);
  const lead = ports.claude.liveState(run.lead.session) !== undefined && unmarked(run.lead.session);
  const members = activeMembers(run)
    .filter((member) => member.program === undefined && memberHost(member, ports).probe(hostOf(member).id) === 'running' && unmarked(member.session))
    .map((member) => member.name);
  if (!lead && members.length === 0) return;
  const t = textsFor(run.options.lang);
  if (!canRefreshPrompt(ports)) throw new RefusedError(t.claudeTooOld);
  // The lead first: closing and resuming it is the step that cannot wait.
  const steps = [...(lead ? [t.leadWithoutMark(run.run)] : []), ...(members.length > 0 ? [t.membersWithoutMark(plain(members.join(', ')))] : [])];
  throw new RefusedError(steps.join(' '));
}
