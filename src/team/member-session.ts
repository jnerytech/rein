/**
 * Tells a run's member sessions apart from a session that only took the member's name, and closes one
 * only when it really is the member's (ADR 0002, ADR 0008). rein opens a session in a folder without
 * permission prompts, so the name alone is not proof: as the lead's session is checked by its start
 * command (`isLeadSession`), a member's is checked by the `rein team member <run> <member>` it runs.
 * The check catches a mistake, not somebody who sets out to imitate the command; its value is that
 * stop, remove and prune never close, in silence, a session of the name that is not rein's.
 */
import type { SessionClose, SessionHost } from './host.js';

/** Whether a session started with `commands` runs `rein team member <run> <member>`. */
export function isMemberSession(run: string, member: string, commands: readonly string[]): boolean {
  const escaped = (value: string): string => value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const command = new RegExp(String.raw`cli\.js["']? team member ${escaped(run)} ${escaped(member)}( |$)`);
  return commands.some((started) => command.test(started));
}

/** Whether the session of this id runs this run's member (`isMemberSession` of its start commands). */
export function isMemberThere(run: string, member: string, id: string, host: SessionHost): boolean {
  return isMemberSession(run, member, host.startCommands?.(id) ?? []);
}

/**
 * Whether the session `id` reads as one rein owns: the host could not read its command (`undefined` - a doubtful
 * read, or a host that cannot tell), or the command was read and `matches`. A session the host read as having no
 * command (`[]`, a plain shell that took the name) or one whose command does not match is a stranger's. This is for
 * the places that decide whether a session counts as running - state and prune - where only a doubtful read keeps
 * the session counted, so a team at work is not offered for deletion over a blip, yet a plain look-alike is still
 * caught. It is the opposite of closing (`closeMemberSession`, `stopExitedLead`), where a doubtful read leaves the
 * session be rather than end one that may not be rein's.
 */
export function readsAsOwn(host: SessionHost, id: string, matches: (commands: readonly string[]) => boolean): boolean {
  const commands = host.startCommands?.(id);
  return commands === undefined || matches(commands);
}

/**
 * Closes the session of a member, never one of its name that runs something else: that one is left
 * (`'other'`), for the caller to say so. Prefers the host's one-pass `stopMine`; without it, reads the
 * start commands and stops by name. A session whose start commands cannot be read counts as not the
 * member and is left, so an unknown session is never closed.
 */
export function closeMemberSession(run: string, member: string, id: string, host: SessionHost): SessionClose {
  if (host.stopMine) return host.stopMine(id, (command) => isMemberSession(run, member, [command]));
  if (host.probe(id) === 'absent') return 'absent';
  if (!isMemberThere(run, member, id, host)) return 'other';
  return host.stop(id) ? 'closed' : 'absent';
}
