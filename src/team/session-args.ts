import { createHash } from 'node:crypto';
import { stateLogsDir } from '../log.js';
import { projectLogsPlace } from '../log-place.js';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { requirePassable } from './tmux-text.js';
import { prepare } from '../launch.js';
import { SEND_ARGUMENT, TEAM_SERVER, teamToolsOf } from '../mcp/team-tools.js';
import { reinManual } from '../manual.js';
import { complementNames, type PersonaCatalog } from '../personas.js';
import { contextRoot } from '../locations.js';
import { REIN_DIR } from '../storage.js';
import { join } from 'node:path';
import { notesProblem } from '../notes.js';
import { lookupProject, notesFolder, specsTracked } from '../project.js';
import { contextInUse, pendingSetup } from '../context-command.js';
import { SNAPSHOT_FLAG } from '../claude-cli.js';
import { hubPluginArgs, setupSkillArgs } from './hub.js';
import { memberTmuxSettings } from './lead-place.js';
import { usesOtherProgram } from './opencode/consent.js';
import { leadSettings } from './lead-settings.js';
import { absoluteRulePath, compactionHooks, denyRules, managedMcpFile, mergeSettings, scriptHook } from '../claude-settings.js';
import {
  leadLaunchOptions,
  memberLaunchOptions,
  memberPreamble,
  researchFolder,
  projectContext,
  projectSetup,
  refusesPrompts,
  teamDescription,
  type MemberEvent,
  type ResumeNote,
} from './member.js';
import { realPorts, type TeamPorts } from './ports.js';
import { meterSettings } from './quota.js';
import { modelCallsSettings } from './model-calls.js';
import type { ProfileSession } from '../profile-session.js';
import { fileArgs, profileFilesOf, sessionOf, type ProfileFiles } from './profiles.js';
import { boardPath, memberCwd, refuseProgram, specsPath, type RunMember, type TeamRun } from './registry.js';
import { contextOutOfReach, noteTeamSession } from './repo-only.js';

export { RUN_ENV } from '../shared/run-record.js';

/**
 * Variables a member must see as rein saw them. tmux sessions inherit the tmux server's
 * environment, not this shell's, so these are passed explicitly, the unset ones too (see
 * `forwardedEnv`). The account is not among them: a team's address, credential and Claude Code folder
 * come from its record and the folder's settings.json, which the member's process reads itself
 * (ADR 0012, section 10).
 */
export const FORWARDED_ENV = [
  'XDG_STATE_HOME',
  'XDG_CONFIG_HOME',
  'REIN_CLAUDE_BIN',
  'REIN_LANG',
  'REIN_AUTOCOMPACT',
  'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
  'PATH',
];

/**
 * Every forwarded variable, empty when unset or empty here. tmux gives a session the server's value
 * for one it is not told about, so skipping an unset variable sent a member to the language
 * or folder of whoever opened the tmux server. `runMemberSession` takes the empty ones out again, so
 * the member sees them unset, as rein did.
 */
export function forwardedEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return Object.fromEntries(FORWARDED_ENV.map((key) => [key, env[key] ?? '']));
}

/** The forwarded variables that arrived empty: to be removed from a member's environment, not set to ''. */
export function emptyForwarded(env: NodeJS.ProcessEnv = process.env): Record<string, undefined> {
  return Object.fromEntries(FORWARDED_ENV.filter((key) => !env[key]).map((key) => [key, undefined]));
}

/**
 * The command a member's tmux session runs: this same rein, in its internal member mode. A member with a profile gets the paths of the profile
 * files on its command line, from the main checkout (never its own worktree): the record keeps no path (ADR 0018, item 8).
 */
export function memberCommand(run: TeamRun, member: RunMember, env: NodeJS.ProcessEnv, revivedFrom?: string): string[] {
  const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
  // A one-off event, passed to this process only, so a later resume does not repeat the notice.
  const revived = revivedFrom === undefined ? [] : ['--revived', revivedFrom];
  const files = member.gateway === undefined ? [] : fileArgs(profileFilesOf(run, env));
  // Here, while the steps are being planned: nothing is made yet for a member whose files would arrive garbled.
  requirePassable(files);
  return [process.execPath, cli, 'team', 'member', run.run, member.name, ...files, ...revived];
}

/**
 * The saved conversation a team session should resume: the one with exactly its name, changed
 * since the run started. Undefined means a new session under that name. Start, add, member and
 * resume all go through here, so a session is resumed whenever it has something to resume.
 */
export function sessionResumeId(run: TeamRun, who: RunMember | TeamRun['lead'], ports: TeamPorts = realPorts()): string | undefined {
  // Claude Code saves a conversation under the folder it ran in: a member's own, if it has one.
  return ports.claude.findSaved(memberCwd(run, who), who.session, new Date(run.startedAt))?.id;
}

/**
 * Whether a resumed team session can see this launch's system prompt: Claude Code records the
 * prompt on a conversation's first request and resends that record on every resume unless told
 * `--system-prompt-snapshot off`. Only resumes take it, so a plain `claude --resume` of a team
 * session still has the prompt it started with; and every resume rein makes does, since a resume
 * without it goes back to the record.
 */
export function canRefreshPrompt(ports: TeamPorts): boolean {
  return ports.claudeSupports(SNAPSHOT_FLAG) === true;
}

/** Whether a session that starts now gets the prompt rein writes now: a new one, or one resumed by a Claude Code that can. */
export function takesNewPrompt(resumeId: string | undefined, ports: TeamPorts): boolean {
  return resumeId === undefined || canRefreshPrompt(ports);
}

/**
 * Says once, before sessions resume, that they will keep the prompt they started with: no resume
 * note, no current teammates. Only for a `claude` known to lack the flag: one that does not run
 * fails the launch with its own error.
 */
export function warnIfStalePrompt(ports: TeamPorts): void {
  if (ports.claudeSupports(SNAPSHOT_FLAG) === false) ports.out.warn('rein: this Claude Code cannot refresh the system prompt on resume; update it');
}

/** Where a session reads its profile from (a member's process: the paths on its command line) and whether the command is only shown. */
export interface ProfileUse {
  files?: ProfileFiles;
  printCmd?: boolean;
  /** The session of an `openai` profile with its translator already started (`withTranslator`): `claude` gets its address. Without it the session is read again, with no translator. */
  session?: ProfileSession;
}

/**
 * The name of a run's tool server. Claude Code gives a permission to a server's name, and where a policy blocks rein's
 * server, one of the same name from the project or the user is loaded in its place (probed, Claude Code 2.1.357). So the
 * name ends in a part that no file written beforehand can know, taken from the moment the run began.
 */
export function teamServerName(run: Pick<TeamRun, 'run' | 'startedAt'>): string {
  const life = createHash('sha256').update(`${run.run} ${run.startedAt}`).digest('hex').slice(0, 8);
  return `${TEAM_SERVER}-${life}`;
}

/**
 * What gives a session of a team the tools of its team (ADR 0022, section 4): the server as a `--mcp-config`, beside the
 * user's own servers, and its tools by name in the permissions, so that none of them asks and nothing else is allowed.
 * With `send`, `send_message` is one of them.
 */
export function teamTools(run: Pick<TeamRun, 'run' | 'startedAt'>, send: boolean, node: string = process.execPath, server: string = fileURLToPath(new URL('../mcp/team-server.js', import.meta.url))): { mcpConfig: string; settings: object } {
  const name = teamServerName(run);
  return {
    mcpConfig: JSON.stringify({ mcpServers: { [name]: { command: node, args: send ? [server, SEND_ARGUMENT] : [server] } } }),
    settings: { permissions: { allow: teamToolsOf(send).map((tool) => `mcp__${name}__${tool.name}`) } },
  };
}

/**
 * Whether `send_message` can be of use to a session of `run` (ADR 0025, section 3): another program is set up for the
 * project, or the run had a member on one. Decided here, as the session's command line is composed.
 */
function writesToPrograms(run: TeamRun, ports: TeamPorts): boolean {
  return run.members.some((member) => member.program !== undefined) || usesOtherProgram(run.cwd, ports.env);
}

/**
 * `teamTools`, or nothing where Claude Code would not start with them: there the session writes with `rein team tell`.
 * A file that is there counts, readable or not: a session without the tools still works, one that exits does not.
 */
function toolsOfSession(run: TeamRun, ports: TeamPorts): { mcpConfig?: string; settings?: object } {
  return existsSync(ports.managedMcp ?? managedMcpFile(ports.platform)) ? {} : teamTools(run, writesToPrograms(run, ports));
}

/**
 * What a session of a team gets of the team's notes (ADR 0023, section 1b): the index as it starts and the files to read
 * with no question, and no file tool to write them: the notes tool is the way in. For a folder rein would
 * not read, only the hook's line saying why, and no `folder` for the prompt.
 */
export function teamNotes(
  run: Pick<TeamRun, 'cwd' | 'options'>,
  ports: Pick<TeamPorts, 'env' | 'platform'>,
  node: string = process.execPath,
  hook: string = fileURLToPath(new URL('../hooks/notes-index.js', import.meta.url)),
): { folder?: string; settings: object } {
  const folder = notesFolder(run, ports.env);
  const { key } = lookupProject(run.cwd, ports.env);
  const hooks = { SessionStart: [{ hooks: [scriptHook([hook, folder, 'team', key], { node, platform: ports.platform })] }] };
  if (notesProblem(folder)) return { settings: { hooks } };
  return { folder, settings: { hooks, permissions: { allow: [`Read(${absoluteRulePath(folder)}/**)`], deny: denyRules('Edit', folder, '/**') } } };
}

/** What `who` keeps through a compaction (ADR 0030): a member's worktree is compared with the branch its work goes into. */
const compactionSettings = (run: TeamRun, who: RunMember | TeamRun['lead'], platform: NodeJS.Platform | undefined): object => ({
  hooks: compactionHooks({ folder: memberCwd(run, who), base: 'worktree' in who && who.worktree ? run.options.worktrees?.base : undefined }, { platform }),
});

/**
 * What makes Claude Code refuse, and say so to the member, what would wait for an approval (Claude Code 2.1.319 or later; an
 * older one waits, as before). `true` in any of the user's own settings holds too, in every mode, and `false` there is the
 * same as unset: Claude Code lets no source turn it off. The user's allow rules and hooks still approve.
 */
const promptSettings = (run: TeamRun): object | undefined => (refusesPrompts(run.options.permission) ? { permissions: { denyInsteadOfPrompting: true } } : undefined);

/**
 * No file tool of a session reads or writes a folder of rein's log, the project's or the state's (ADR 0035), and what
 * runs in the session is told the project's, so a member in a worktree logs with the rest.
 */
function logSettings(run: TeamRun, env: NodeJS.ProcessEnv): object {
  // Whether or not it is there yet: a first start makes `.rein/` between one session and the next.
  const project = projectLogsPlace(run.cwd, env);
  // The repository's too: external mode may have left logs there.
  const dirs = [...new Set([...(project === undefined ? [] : [project]), join(contextRoot(run.cwd), REIN_DIR, 'logs'), stateLogsDir(env)])];
  return {
    ...(project === undefined ? {} : { env: { REIN_LOG_DIR: project } }),
    permissions: { deny: dirs.flatMap((dir) => [...denyRules('Read', dir, '/**'), ...denyRules('Edit', dir, '/**')]) },
  };
}

/** A member's `claude` arguments; without `resumeId`, it resumes its saved conversation if any. */
export function memberArgs(
  run: TeamRun,
  member: RunMember,
  catalog: PersonaCatalog,
  resumeId?: string,
  event?: MemberEvent,
  ports: TeamPorts = realPorts(),
  profile: ProfileUse = {},
): string[] {
  // The last guard of any path added later: no `claude` command line is built for a member on another program (ADR 0021).
  refuseProgram(member);
  const id = resumeId ?? sessionResumeId(run, member, ports);
  const tools = toolsOfSession(run, ports);
  const sessionId = profile.printCmd ? undefined : noteTeamSession(run, id, ports);
  const options = { ...memberLaunchOptions(run, member, id, event), sessionId, mcpConfig: tools.mcpConfig, profile: profile.session ?? sessionOf(run, member, profile.files ?? profileFilesOf(run, ports.env), ports.env, profile.printCmd) };
  // A refreshed member is told which context files its new prompt took.
  const passthrough =
    event && 'refreshed' in event
      ? (files: string[]) => memberLaunchOptions(run, member, id, { ...event, files }).passthrough
      : undefined;
  const board = boardPath(run, ports.env);
  const notes = teamNotes(run, ports);
  return prepare(catalog, { ...options, refreshPrompt: id !== undefined && canRefreshPrompt(ports) }, {
    appendix: memberPreamble(run, member, catalog, board, specsTracked(contextRoot(run.cwd), ports.env), notes.folder, researchFolder(run, ports.env)),
    passthrough,
    board,
    specs: specsPath(run, board),
    manual: reinManual(memberCwd(run, member)),
    personaTuning: false,
    cwd: memberCwd(run, member),
    teamFolder: run.cwd,
    env: ports.env,
    // The quota meter, only while the team has a limit: without one the session gets no status line of ours.
    settings: mergeSettings(
      mergeSettings(mergeSettings(tools.settings, mergeSettings(notes.settings, compactionSettings(run, member, ports.platform))), mergeSettings(memberTmuxSettings(run.run), promptSettings(run))),
      mergeSettings(mergeSettings(meterSettings(run, member.name, ports), modelCallsSettings(run, member.name, ports.env, ports.platform)), logSettings(run, ports.env)),
    ),
    connection: { team: true, network: run.options.network },
  });
}

/** The lead's `claude` arguments: the only session that loads the rein hub. */
export function leadArgs(
  run: TeamRun,
  catalog: PersonaCatalog,
  resumeId?: string,
  note?: ResumeNote,
  ports: TeamPorts = realPorts(),
  profile: ProfileUse = {},
): string[] {
  const id = resumeId ?? sessionResumeId(run, run.lead, ports);
  // A team's lead gets deny rules (ADR 0004); a solo `rein --lead` has none.
  const tools = toolsOfSession(run, ports);
  const sessionId = profile.printCmd ? undefined : noteTeamSession(run, id, ports);
  const options = { ...leadLaunchOptions(run, id), sessionId, passthrough: [...hubPluginArgs(), ...setupSkillArgs()], mcpConfig: tools.mcpConfig, profile: profile.session ?? sessionOf(run, run.lead, profile.files ?? profileFilesOf(run, ports.env), ports.env, profile.printCmd) };
  const notes = teamNotes(run, ports);
  const settings = mergeSettings(
    mergeSettings(leadSettings(), mergeSettings(tools.settings, mergeSettings(notes.settings, compactionSettings(run, run.lead, ports.platform)))),
    mergeSettings(mergeSettings(meterSettings(run, 'lead', ports), modelCallsSettings(run, 'lead', ports.env, ports.platform)), logSettings(run, ports.env)),
  );
  const personas = complementNames();
  const setup = contextOutOfReach(run.options.repoOnly, run.cwd, ports.env) ? undefined : pendingSetup(run.cwd, personas, ports.env);
  const inUse = setup ? undefined : contextInUse(run.cwd, personas, ports.env, run.options.repoOnly);
  const board = boardPath(run, ports.env);
  const team = [teamDescription(run, catalog, board, note, ports.host, notes.folder, researchFolder(run, ports.env))];
  if (setup) team.push(projectSetup());
  if (inUse !== undefined) team.push(projectContext());
  return prepare(catalog, { ...options, refreshPrompt: id !== undefined && canRefreshPrompt(ports) }, {
    team: team.join('\n\n'),
    board,
    specs: specsPath(run, board),
    manual: reinManual(run.cwd),
    tier: run.options.tier,
    personaTuning: false,
    cwd: run.cwd,
    env: ports.env,
    settings,
    connection: { team: true, network: run.options.network },
  });
}
