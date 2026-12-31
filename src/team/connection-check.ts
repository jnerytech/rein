/**
 * What a team checks right before each session starts (ADR 0012, sections 6 and 10): that the Claude Code folder
 * still has the account the team needs (a file read, so a key that went away between the command and the start
 * stops the start), and that the project's own settings do not change where the session goes (asked once, or
 * stopped). The command checked the rest first (`checkTeamAccount`).
 */
import { recordedTexts } from '../menu-language.js';
import { LocalizedError } from '../errors.js';
import { textsFor } from '../menu-texts.js';
import { attention } from '../message.js';
import { checkSessionProject, describeSessionProject, projectRefusal } from '../project-connection.js';
import { checkFolder, teamFolder } from './account.js';
import type { TeamPorts } from './ports.js';
import type { TeamRun } from './registry.js';

/** Stops, or asks once, before a session starts in `cwd`; `lang` is the team's. */
export function checkConnection(ports: TeamPorts, cwd: string, lang: string, network?: Record<string, string>, repoOnly?: boolean): void {
  checkFolder(teamFolder(ports.env), undefined);
  checkSessionProject({ cwd, env: ports.env, team: true, network, repoOnly, texts: textsFor(lang), ask: ports.ask, say: (line) => ports.out.show(attention(line)) });
}

/**
 * Stops for a file of the project that no answer makes good, before a new team asks the person anything in Claude Code. The
 * start checks again, and asks there what is to ask.
 */
export function refuseProjectFiles(ports: TeamPorts, cwd: string, lang: string, repoOnly?: boolean): void {
  const refusal = projectRefusal({ cwd, env: ports.env, team: true, repoOnly, texts: textsFor(lang), say: () => {} });
  if (refusal) throw refusal;
}

/**
 * The check of the project's files by a session's own process in tmux, which asks nothing: whoever can write in its
 * pane, another member among them, would answer. The command that started it has asked in the user's terminal; where
 * the files changed since, it stops, and `rein team resume` asks there.
 */
export function checkProjectUnasked(run: TeamRun, cwd: string, ports: TeamPorts): void {
  checkSessionProject({
    cwd,
    env: ports.env,
    team: true,
    network: run.options.network,
    repoOnly: run.options.repoOnly,
    texts: recordedTexts(run.options),
    unasked: (file) =>
      new LocalizedError(`${file} sets its own gateway, credential, proxy or certificate, and a session of a team asks nothing: run "rein team resume ${run.run}" in your own terminal.`, (t) => t.connection.projectSession(file, run.run)),
    say: (line) => ports.out.show(attention(line)),
  });
}

/** The line `--print-cmd` shows when the check would ask or stop for a session in `cwd`. */
export function describeConnection(ports: TeamPorts, cwd: string, network?: Record<string, string>, repoOnly?: boolean): string | undefined {
  return describeSessionProject({ cwd, env: ports.env, team: true, network, repoOnly, texts: textsFor('en'), say: () => {} });
}
