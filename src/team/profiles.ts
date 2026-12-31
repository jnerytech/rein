/**
 * The `.env` profiles of a team (ADR 0018, item 8): which profile the team and each member use, the files they are read from, and the
 * checks that no profile moves to another address under a team that is running. The record keeps the profile's name and its origin
 * (`options.gateway`, `options.gateways`, `gateway` of the lead and of each member), never a path or a key; the files are read again at
 * every start, and the member's process gets their paths on its command line.
 */
import { recordedTexts } from '../menu-language.js';
import { saidIn } from '../say.js';
import { pairs } from '../shared/pairs.js';
import { LocalizedError, UsageError } from '../errors.js';
import { chooseProfile, readEnvProfiles } from '../env-profile.js';
import { checkoutRoot } from '../locations.js';
import { textsFor, type MenuTexts } from '../menu-texts.js';
import type { LaunchHooks } from '../launch.js';
import { namedProfileSession, profileEnv, profileLines, startProfileSession, userProfileFile, withTranslator, type ProfileSession } from '../profile-session.js';
import type { TeamProfileChoice } from '../project.js';
import { assertPlainPath } from '../context-command.js';
import { savedProfile, teamProfileChoice } from '../project-answers.js';
import { comment } from '../terminal.js';
import type { TeamPorts } from './ports.js';
import type { RunGateway, RunMember, TeamRun } from './registry.js';

/** What the user typed at the start about profiles: `--profile`, `--no-env`, and `--profiles persona=a,member=b` as a map. */
export interface ProfileFlags {
  name?: string;
  noEnv?: boolean;
  members?: Record<string, string>;
}

/** The two places a profile is read from: the main checkout's `.env` files (never a member's worktree's) and the user's file. */
export interface ProfileFiles {
  root: string;
  userFile: string;
}

/** The files of a team: the checkout the lead runs in, and the user's file under `env`. */
export function profileFilesOf(run: Pick<TeamRun, 'cwd'>, env: NodeJS.ProcessEnv): ProfileFiles {
  return { root: checkoutRoot(run.cwd), userFile: userProfileFile(env) };
}

/** The part of a member's command line that carries the two paths, quoted by the host like the rest of the command; control characters are refused. */
export function fileArgs(files: ProfileFiles): string[] {
  for (const path of [files.root, files.userFile]) assertPlainPath(path);
  return ['--files', files.root, files.userFile];
}

/** The profile names the sessions of `members` use; without `members`, those of the whole team: the lead's and every member that is not removed. */
export function profileNames(run: TeamRun, members?: readonly RunMember[]): string[] {
  const sessions = members ?? [run.lead, ...run.members.filter((m) => !m.removedAt)];
  return [...new Set(sessions.map((who) => who.gateway).filter((name): name is string => name !== undefined))];
}

/** The profile name of a member that starts with the team: `--profiles` by member name, by persona, then the user's saved choice in the same order, then the team's. */
export function startMemberProfile(persona: string, member: string, flags: ProfileFlags, saved: TeamProfileChoice, team: string | undefined): string | undefined {
  return flags.members?.[member] ?? flags.members?.[persona] ?? saved.byMember[member] ?? saved.byMember[persona] ?? team;
}

/** The profile of a member `add` creates: `--profile`, the user's saved choice for the team (by the name given with `--name`, then by persona), then the team's. */
export function addMemberProfile(run: TeamRun, persona: string, name: string | undefined, flag: string | undefined, saved: TeamProfileChoice): string | undefined {
  return flag ?? (name === undefined ? undefined : saved.byMember[name]) ?? saved.byMember[persona] ?? run.options.gateway;
}

/** `persona=profile,member=profile`, as a map; throws when an entry is not of that form. */
export function parseProfiles(text: string, texts: MenuTexts): Record<string, string> {
  const map: Record<string, string> = {};
  for (const entry of pairs(text).filter(Boolean)) {
    const [key, name, ...more] = entry.split('=');
    if (!key || !name || more.length) throw new UsageError(texts.profileSession.badProfiles(entry));
    map[key] = name;
  }
  return map;
}

/** What the record keeps of a session's profile: its host, and `openai` for a gateway that speaks that API (the hub shows no cost for it). */
function gatewayOf(session: ProfileSession): RunGateway {
  return { host: session.origin.text, ...(session.mode === 'translator' ? { api: 'openai' as const } : {}) };
}

/** What `startProfiles` decided: the team's profile, each member's, and where each profile used goes. */
export interface TeamProfiles {
  team?: string;
  of(persona: string, member: string): string | undefined;
  /** By profile name: the origin it sends the key to now. */
  hosts: Record<string, RunGateway>;
  /** What to tell the user about the sessions (comments for `--print-cmd`). */
  lines: string[];
}

/** No profile for anyone: a team as it was before profiles. */
export const NO_PROFILES: TeamProfiles = { of: () => undefined, hosts: {}, lines: [] };

/**
 * The profiles a team starts with (item 8): the team's from the order of item 4 (`--profile`, the user's saved choice for the team, then the one of
 * `rein profile use` for the project, then the files),
 * and each member's from `--profiles` and the saved choice, else the team's. Every profile is read, checked and, for a project's file, asked about
 * once, before any session starts. `members` are the starting members as `createRun` names them.
 */
export function startProfiles(
  team: string,
  members: readonly { name: string; persona: string }[],
  cwd: string,
  flags: ProfileFlags,
  ports: TeamPorts,
  texts: MenuTexts,
  printCmd = false,
): TeamProfiles {
  const saved = teamProfileChoice(cwd, team, ports.env);
  const known = [...new Set(members.flatMap((m) => [m.name, m.persona]))];
  for (const key of Object.keys(flags.members ?? {})) {
    if (!known.includes(key)) throw new UsageError(texts.profileSession.unknownProfileTarget(key, known));
  }
  const say = (line: string) => ports.out.warn(`rein: ${line}`);
  const request = { cwd, env: ports.env, flags: {}, passthrough: [], texts, ask: ports.ask, say, printCmd, team: true };
  const lead = startProfileSession({ ...request, flags: { name: flags.name, noEnv: flags.noEnv }, saved: saved.default ?? savedProfile(cwd, ports.env), savedForTeam: saved.default !== undefined });
  const sessions = new Map<string, ProfileSession>(lead ? [[lead.name, lead]] : []);
  const of = (persona: string, member: string): string | undefined => startMemberProfile(persona, member, flags, saved, lead?.name);
  for (const { persona, name } of members) {
    const wanted = of(persona, name);
    if (wanted !== undefined && !sessions.has(wanted)) sessions.set(wanted, namedProfileSession({ ...request, starting: name }, wanted));
  }
  const hosts = Object.fromEntries([...sessions].map(([name, session]) => [name, gatewayOf(session)]));
  return { team: lead?.name, of, hosts, lines: [...sessions.values()].flatMap((session) => profileLines(session, texts)) };
}

/**
 * The session of the profile a record names, read from the files now. It stops when the origin is not the one the team recorded (nothing
 * moves a running team to another address without a question: `checkTeamProfiles` asks it first), and never asks anything itself: the
 * first-use question was asked at the start. `printCmd` keeps what it would ask.
 */
export function recordedSession(run: TeamRun, name: string, files: ProfileFiles, env: NodeJS.ProcessEnv, printCmd = false, forContext = false): ProfileSession {
  const session = namedProfileSession({ cwd: files.root, userFile: files.userFile, env, flags: {}, passthrough: [], texts: recordedTexts(run.options), say: () => {}, printCmd, team: true }, name);
  const was = run.options.gateways?.[name]?.host;
  if (was !== session.origin.text) {
    const now = session.origin.text;
    throw new LocalizedError(`Profile ${name} was at ${was ?? 'no recorded address'} and is at ${now} now.`, (t) => (forContext ? t.profileSession.contextHostChanged : t.profileSession.memberHostChanged)(name, was ?? '(none)', now));
  }
  return session;
}

/** The session of the lead or a member, or `undefined` when it runs with no profile. */
export function sessionOf(run: TeamRun, who: { gateway?: string }, files: ProfileFiles, env: NodeJS.ProcessEnv, printCmd = false, forContext = false): ProfileSession | undefined {
  return who.gateway === undefined ? undefined : recordedSession(run, who.gateway, files, env, printCmd, forContext);
}

/**
 * The address to record for the profile `name`, when the files now differ from what the team recorded; a moved one is
 * recorded only on a yes, and the command stops without it.
 */
function changedAddress(run: TeamRun, name: string, session: ProfileSession, ports: TeamPorts, printCmd: boolean): RunGateway | undefined {
  const texts = recordedTexts(run.options);
  const was = run.options.gateways?.[name]?.host;
  const now = session.origin.text;
  const entry = gatewayOf(session);
  if (was === now) {
    // The same address: only a changed API is recorded, with no question.
    return run.options.gateways?.[name]?.api !== entry.api ? entry : undefined;
  }
  // A profile no session of the team uses yet (a member added with its own): there is no address to compare, only to record.
  if (was === undefined && !profileNames(run).includes(name)) return entry;
  const before = was ?? '(none)';
  if (printCmd) ports.out.info(comment(texts.profileSession.hostChanged(name, before, now)));
  else if (!ports.ask) throw new LocalizedError(`Profile ${name} is at ${now} now, not ${before}.`, (t) => t.profileSession.hostChangedNoTerminal(name, before, now));
  else if (!ports.ask(texts.profileSession.hostChanged(name, before, now), texts.connection.answerHint, texts.connection.yesAnswers)) {
    throw new LocalizedError(`Profile ${name} stays at ${before}.`, (t) => t.profileSession.hostChangedDeclined(name, before));
  }
  return entry;
}

/**
 * Before a resume, a refresh or an add (item 8): reads the profiles of `names` again. The same origin goes on (the key may be new); an origin
 * that changed under the same name stops, and a terminal is asked once, with the old and the new address in full, saying the key goes to the
 * new one. A "yes" is returned as the new addresses to record; nothing is written here. A team that started without a profile is told, once,
 * that the files' profile is not used.
 */
export function checkTeamProfiles(run: TeamRun, names: readonly string[], ports: TeamPorts, printCmd = false): Record<string, RunGateway> {
  const texts = recordedTexts(run.options);
  const files = profileFilesOf(run, ports.env);
  if (names.length === 0) {
    if (run.options.gateway === undefined && run.members.every((m) => m.gateway === undefined)) {
      const read = readEnvProfiles({ root: files.root, userFile: files.userFile });
      const picked = chooseProfile(read);
      if ('name' in picked && picked.name !== undefined) ports.out.warn(`rein: ${texts.profileSession.teamNoProfile}`);
    }
    return {};
  }
  const request = { cwd: files.root, userFile: files.userFile, env: ports.env, flags: {}, passthrough: [], texts, ask: ports.ask, say: (line: string) => ports.out.warn(`rein: ${line}`), printCmd, team: true };
  const moved: Record<string, RunGateway> = {};
  for (const name of names) {
    const entry = changedAddress(run, name, namedProfileSession(request, name), ports, printCmd);
    if (entry) moved[name] = entry;
  }
  return moved;
}

/** `run` with the addresses of `moved` in its options, for the plan and the commands that come next. */
export function withHosts(run: TeamRun, moved: Record<string, RunGateway>): TeamRun {
  if (Object.keys(moved).length === 0) return run;
  return { ...run, options: { ...run.options, gateways: { ...run.options.gateways, ...moved } } };
}

/** Writes the addresses of `moved` in the record, under its lock. */
export function recordHosts(run: TeamRun, moved: Record<string, RunGateway>, ports: TeamPorts, dryRun = false): TeamRun {
  if (dryRun || Object.keys(moved).length === 0) return run;
  return ports.runs.update(run.run, (latest) => {
    latest.options.gateways = { ...latest.options.gateways, ...moved };
  }).run;
}

/**
 * The profile of the guided context session that comes before a team starts or comes back, so it opens in the team's gateway and never in the
 * user's own account (ADR 0018). A start picks it like the team's lead does: `--profile`, the user's saved choice for the team, the files. A
 * resume reads the lead's recorded profile and stops when its address moved: the question about that comes with the resume itself.
 */
export function guidedProfile(from: { run: TeamRun } | { team: string; cwd: string; flags: ProfileFlags }, ports: TeamPorts, texts: MenuTexts): ProfileSession | undefined {
  const say = (line: string) => ports.out.warn(`rein: ${line}`);
  const chosen = 'run' in from ? undefined : teamProfileChoice(from.cwd, from.team, ports.env).default;
  const session =
    'run' in from
      ? sessionOf(from.run, from.run.lead, profileFilesOf(from.run, ports.env), ports.env, false, true)
      : startProfileSession({ cwd: from.cwd, env: ports.env, flags: { name: from.flags.name, noEnv: from.flags.noEnv }, passthrough: [], texts, ask: ports.ask, say, saved: chosen ?? savedProfile(from.cwd, ports.env), savedForTeam: chosen !== undefined, team: true });
  if (session) for (const line of profileLines(session, texts)) say(line);
  return session;
}

/**
 * The profile that the team-name ideas of the menu go to (ADR 0018): the one the team would start with, found without asking anything. It is
 * `undefined` when the team has no profile, and it stops with the reason when the profile cannot be used or its first-use question is still to
 * come: the caller then asks nobody and the menu uses rein's own ideas, so nothing goes to a gateway the user has not accepted.
 */
export function ideasProfile(cwd: string, env: NodeJS.ProcessEnv, flags: ProfileFlags, texts: MenuTexts): ProfileSession | undefined {
  return startProfileSession({ cwd, env, flags: { name: flags.name, noEnv: flags.noEnv }, passthrough: [], texts, say: () => {}, saved: savedProfile(cwd, env), team: true });
}

/**
 * What `exec` needs to run `claude` of an `openai` profile (ADR 0019, section 2): the translator of this process is started inside
 * `runSession`, just before `claude`, and the arguments are built once, from the session it gives. `rebuild` is the one function that
 * makes them (`memberArgs`, `leadArgs`), so nothing is built or written twice. A failure to start it is said in the team's language and stops
 * the session: never on another account. Any other session has no `before`, and its arguments and key go as they did.
 */
export function translatorBefore(
  session: ProfileSession | undefined,
  rebuild: (live: ProfileSession) => string[],
  env: NodeJS.ProcessEnv,
  lang: string,
  first: NodeJS.ProcessEnv = env,
  onFail?: () => void,
): Pick<LaunchHooks, 'before'> {
  if (!session?.translator) return {};
  const start = async () => {
    let live: ProfileSession;
    try {
      live = (await withTranslator(session, env, textsFor(lang)))!;
    } catch (err) {
      throw err instanceof UsageError && err.localized ? new Error(saidIn(err, textsFor(lang))) : err;
    }
    try {
      // The key of the session at the translator is the local one: the gateway's key stays in the translator.
      return { args: rebuild(live), env: profileEnv(live, first), close: live.close };
    } catch (err) {
      await live.close?.().catch(() => {});
      throw err;
    }
  };
  return {
    before: () =>
      start().catch((err: unknown) => {
        // `claude` never ran, so `onExit` does not: what the lead's terminal must still say about the team is said here.
        onFail?.();
        throw err;
      }),
  };
}
