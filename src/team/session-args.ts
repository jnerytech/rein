import { fileURLToPath } from 'node:url';
import { prepare } from '../launch.js';
import { reinManual } from '../manual.js';
import type { PersonaCatalog } from '../personas.js';
import { hubPluginArgs } from './hub.js';
import { coordinatorLaunchOptions, memberLaunchOptions, memberPreamble, teamDescription, type ResumeNote, type Revival } from './member.js';
import { realPorts, type TeamPorts } from './ports.js';
import type { RunMember, TeamRun } from './registry.js';

/**
 * Set in every session of a team (coordinator and members), so `rein team add/status/...` run from
 * inside one of them act on that team even when several teams run in the same folder.
 */
export const RUN_ENV = 'REIN_TEAM_RUN';

/**
 * Variables a member must see as rein saw them. tmux sessions inherit the tmux server's
 * environment, not this shell's, so these are passed explicitly.
 */
export const FORWARDED_ENV = [
  'XDG_STATE_HOME',
  'XDG_CONFIG_HOME',
  'CLAUDE_CONFIG_DIR',
  'REIN_CLAUDE_BIN',
  'REIN_LANG',
  'REIN_AUTOCOMPACT',
  'REIN_REMOTE_CONTROL',
  'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
  'PATH',
];

export function forwardedEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of FORWARDED_ENV) if (env[key]) out[key] = env[key]!;
  return out;
}

/** The command a member's tmux session runs: this same rein, in its internal member mode. */
export function memberCommand(run: string, member: string, revivedFrom?: string): string[] {
  const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
  // A one-off event, passed to this process only, so a later resume does not repeat the notice.
  const revived = revivedFrom === undefined ? [] : ['--revived', revivedFrom];
  return [process.execPath, cli, 'team', 'member', run, member, ...revived];
}

/**
 * The saved conversation a team session should resume: the one with exactly its name, changed
 * since the run started. Undefined means a new session under that name. Start, add, member and
 * resume all go through here, so a session is resumed whenever it has something to resume.
 */
export function sessionResumeId(run: TeamRun, session: string, ports: TeamPorts = realPorts()): string | undefined {
  return ports.claude.findSaved(run.cwd, session, new Date(run.startedAt))?.id;
}

/** A member's `claude` arguments; without `resumeId`, it resumes its saved conversation if any. */
export function memberArgs(
  run: TeamRun,
  member: RunMember,
  catalog: PersonaCatalog,
  resumeId?: string,
  revival?: Revival,
  ports: TeamPorts = realPorts(),
): string[] {
  return prepare(catalog, memberLaunchOptions(run, member, resumeId ?? sessionResumeId(run, member.session, ports), revival), {
    appendix: memberPreamble(run, member, catalog),
    manual: reinManual(run.cwd),
    personaTuning: false,
  });
}

/** The coordinator's `claude` arguments: the only session that loads the rein hub pane. */
export function coordinatorArgs(
  run: TeamRun,
  catalog: PersonaCatalog,
  resumeId?: string,
  note?: ResumeNote,
  ports: TeamPorts = realPorts(),
): string[] {
  const id = resumeId ?? sessionResumeId(run, run.coordinator.session, ports);
  return prepare(catalog, { ...coordinatorLaunchOptions(run, id), passthrough: hubPluginArgs() }, {
    team: teamDescription(run, catalog, note, ports.host),
    manual: reinManual(run.cwd),
    personaTuning: false,
  });
}
