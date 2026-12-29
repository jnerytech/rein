/** What a team that takes its context from its repository alone reads differently (ADR 0028, ADR 0036). */
import { randomUUID } from 'node:crypto';
import { bypassWarning, type BypassWarning } from '../claude-settings.js';
import { claudeConfigDir } from '../claude-store.js';
import { repoOnlyTeamMessage } from '../launch.js';
import { insideSession } from '../connection.js';
import { textsFor, type MenuTexts } from '../menu-texts.js';
import { attention } from '../message.js';
import { projectFiles } from '../project-connection.js';
import { recordRepoOnly, repoOnlySession, type RepoOnlySession } from '../repo-only.js';
import type { RunMember, RunProfile } from '../shared/run-record.js';
import { plain } from '../fs-util.js';
import { refused } from '../say.js';
import { DEFAULT_LANG } from '../options.js';
import { teamFolder, folderEnv } from './account.js';
import type { TeamDef } from './definition.js';
import type { TeamPorts } from './ports.js';
import { resolveVariant, withoutUserPersonas, type PersonaCatalog } from '../personas.js';
import { memberCwd, type TeamRun } from './registry.js';

/** The personas of `names` that are only the user's: those a session of `--repo-only` has when they chose them. */
const onlyTheUsers = (names: readonly string[], catalog: PersonaCatalog): string[] => {
  const kept = withoutUserPersonas(catalog);
  return [...new Set(names)].filter((name) => catalog.has(name) && !kept.has(name));
};

/** Every persona a team's definition names, those it may recruit included. */
const namedIn = (def: TeamDef): string[] => [...def.members.map((m) => m.persona), ...(def.dynamic?.allow ?? [])];

/** The personas a run has: with `--repo-only`, rein's, this project's, and those of the user's that they chose (ADR 0036, section 1). */
export const catalogFor = (run: Pick<TeamRun, 'options'>, catalog: PersonaCatalog): PersonaCatalog =>
  run.options.repoOnly ? withoutUserPersonas(catalog, new Set(run.options.ownPersonas)) : catalog;

/**
 * The same for `rein team add <target>`: a persona of the user's that they name in their terminal comes in, and one that a
 * session names is refused.
 */
export function catalogForAdd(run: Pick<TeamRun, 'run' | 'options'>, target: string, catalog: PersonaCatalog, env: NodeJS.ProcessEnv): PersonaCatalog {
  const kept = catalogFor(run, catalog);
  const persona = kept.has(target) ? undefined : catalog.get(target);
  if (!persona) return kept;
  if (!insideSession(env)) return withoutUserPersonas(catalog, new Set([...(run.options.ownPersonas ?? []), target]));
  const { path } = resolveVariant(persona, run.options.lang).variant;
  throw refused((t) => t.repoOnly.askedPersona(target, plain(path), `rein team add ${target} --run ${run.run}`));
}

/** Records that the user brought `persona` into the team, when it is only theirs. Changes `run`. */
export function noteOwnPersona(run: Pick<TeamRun, 'options'>, persona: string, catalog: PersonaCatalog): void {
  if (!run.options.repoOnly || onlyTheUsers([persona], catalog).length === 0) return;
  run.options.ownPersonas = [...new Set([...(run.options.ownPersonas ?? []), persona])];
}

/** The personas of the lead and of the active members of a run. */
export const personasOf = (run: Pick<TeamRun, 'lead' | 'members'>): string[] => [run.lead.persona, ...run.members.filter((m) => !m.removedAt).map((m) => m.persona)];

/**
 * The same for a team about to start. One that comes from the repository (`projectFile`) is refused when it names a persona
 * that is only the user's: a repository does not choose what of theirs comes in.
 */
export function teamCatalog(def: TeamDef, catalog: PersonaCatalog, projectFile: string | undefined): PersonaCatalog {
  if (!def.repoOnly) return catalog;
  const theirs = onlyTheUsers(namedIn(def), catalog);
  if (projectFile !== undefined && theirs.length > 0) {
    const { path, lang } = resolveVariant(catalog.get(theirs[0]!)!, def.lang ?? DEFAULT_LANG).variant;
    throw refused((t) => t.repoOnly.userPersona(theirs[0]!, plain(path), plain(lang)));
  }
  return withoutUserPersonas(catalog, new Set(theirs));
}

/** What the record of a new run keeps of it: a later resume or restart has the same ones. */
export function ownPersonasOf(def: TeamDef, catalog: PersonaCatalog): string[] | undefined {
  const theirs = def.repoOnly ? onlyTheUsers(namedIn(def), catalog) : [];
  return theirs.length > 0 ? theirs : undefined;
}

/**
 * What a session of `--repo-only` in each of `folders` gets, read with the team's Claude Code folder. Stops where one
 * cannot be given it: the home folder, a rule of the user's that rein cannot rewrite.
 */
export function sessionsIn(ports: Pick<TeamPorts, 'env' | 'managedMcp'>, profile: RunProfile, folders: readonly string[]): RepoOnlySession[] {
  const env = folderEnv(ports.env, profile);
  return [...new Set(folders)].map((folder) => repoOnlySession(folder, env, ports.managedMcp));
}

/**
 * The warning about skipped permission checks for a session of `--repo-only` in `folder`: of the user's files it has what
 * rein passes and no more, so an acceptance that came with the repository does not count.
 */
export function bypassUnderRepoOnly(claudeDir: string, cwd: string, folder: string, env: NodeJS.ProcessEnv): BypassWarning {
  const { settings } = repoOnlySession(folder, env);
  const permissions = settings.permissions as { disableBypassPermissionsMode?: unknown } | undefined;
  if (settings.skipDangerousModePermissionPrompt === true || permissions?.disableBypassPermissionsMode === 'disable') return 'settled';
  return bypassWarning(claudeDir, projectFiles(cwd).filter((file) => !file.local), undefined, false);
}

/**
 * A team file of the repository that asks for `--repo-only` leaves the user's plugins, skills and other hooks out with nothing
 * typed: the user answers for that at each start. Their guards stay on (ADR 0036, section 4), but one can be where rein does
 * not look (ADR 0028, section 1). Nothing is kept.
 */
export function allowRepoOnly(def: TeamDef, from: { team: string; file?: string; typed?: boolean }, cwd: string, ports: TeamPorts): void {
  const { file, team, typed } = from;
  if (!def.repoOnly || typed || file === undefined) return;
  const [session] = sessionsIn(ports, teamFolder(ports.env), [cwd]);
  const t = textsFor(def.lang ?? DEFAULT_LANG);
  const what = (texts: MenuTexts): string => session!.brokenGuards(texts) ?? '';
  const shown = plain(file);
  const command = `rein team ${plain(team)} --repo-only`;
  if (!ports.ask) throw refused((texts) => texts.repoOnly.teamNoTerminal(shown, what(texts), command));
  ports.out.show(attention(t.repoOnly.teamAsks(shown), t.repoOnly.teamMeans, ...(what(t) === '' ? [] : [t.repoOnly.teamFound(what(t))])));
  if (!ports.ask(t.repoOnly.teamQuestion, t.connection.answerHint, t.connection.yesAnswers)) throw refused((t) => t.repoOnly.teamNotStarted(command));
}

/**
 * Records the conversation a session of a `--repo-only` team goes on with, or names the one it opens, so that a resume of
 * it outside the team keeps the option. Gives the id a new session is started with. A record that fails is said, and the
 * session starts.
 */
export function noteTeamSession(run: TeamRun, resumeId: string | undefined, ports: TeamPorts): string | undefined {
  if (!run.options.repoOnly) return undefined;
  const id = resumeId ?? randomUUID();
  try {
    recordRepoOnly(run.options.profile?.dir ?? claudeConfigDir(ports.env), id, ports.env);
  } catch (error) {
    ports.out.show(attention(textsFor(run.options.lang).repoOnly.notRecorded(error instanceof Error ? error.message : String(error))));
  }
  return resumeId === undefined ? id : undefined;
}

/** What the command that starts a team's sessions says of `--repo-only`, once. `catalog` is the run's. */
export function sayRepoOnlyTeam(run: TeamRun, catalog: PersonaCatalog, ports: TeamPorts): void {
  if (!run.options.repoOnly) return;
  const profile = run.options.profile ?? teamFolder(ports.env);
  const [session] = sessionsIn(ports, profile, [run.cwd]);
  const team = { personas: personasOf(run), userPersonas: catalog.userLeftOut ?? 0 };
  ports.out.show(repoOnlyTeamMessage(session!, run.cwd, run.options.lang, team, folderEnv(ports.env, profile)));
}

/**
 * What `add` says of the repository's servers that stay out of the member it started (ADR 0028, section 4): a lead has
 * nobody to ask, and sees no more than the command prints. A member on another program is given none of them.
 */
export function sayLeftOutServers(run: TeamRun, member: RunMember, ports: TeamPorts): void {
  if (!run.options.repoOnly || member.program !== undefined) return;
  const [session] = sessionsIn(ports, run.options.profile ?? teamFolder(ports.env), [memberCwd(run, member)]);
  const t = textsFor(run.options.lang);
  const servers = session!.leftOutServers(t);
  if (servers.length) ports.out.show(attention(t.repoOnly.serversOut(member.name), ...servers));
}
