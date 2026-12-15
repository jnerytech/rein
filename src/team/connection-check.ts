/**
 * What a team checks right before each session starts (ADR 0012, sections 6 and 10): that the Claude Code folder
 * still has the account the team needs (a file read, so a key that went away between the command and the start
 * stops the start), and that the project's own settings do not change where the session goes (asked once, or
 * stopped). The command checked the rest first (`checkTeamAccount`).
 */
import { textsFor } from '../menu-texts.js';
import { checkSessionProject, describeSessionProject } from '../project-connection.js';
import { checkFolder, teamFolder } from './account.js';
import type { TeamPorts } from './ports.js';

/** Stops, or asks once, before a session starts in `cwd`; `lang` is the team's. */
export function checkConnection(ports: TeamPorts, cwd: string, lang: string, network?: Record<string, string>): void {
  checkFolder(teamFolder(ports.env), undefined);
  checkSessionProject({ cwd, env: ports.env, team: true, network, texts: textsFor(lang), ask: ports.ask, say: (line) => ports.out.warn(`rein: ${line}`) });
}

/** The line `--print-cmd` shows when the check would ask or stop for a session in `cwd`. */
export function describeConnection(ports: TeamPorts, cwd: string, network?: Record<string, string>): string | undefined {
  return describeSessionProject({ cwd, env: ports.env, team: true, network, texts: textsFor('en'), say: () => {} });
}
