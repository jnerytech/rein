/**
 * A solo or guided session that uses a profile described in `.env` files (ADR 0018, sections 3 to 6): which profile the session
 * uses, the first-use question for a profile a project's file defines, the `--settings` the profile forces (address, models,
 * `apiKeyHelper` or the token's mode, and the rules that keep an agent from the files with the key), and the environment `claude`
 * starts with. The key is never read here except for `token` mode, in the one `claude` child that needs it. `rein team` uses it too, through
 * `namedProfileSession`, once per profile of the team (`src/team/profiles.ts`, ADR 0018, section 8).
 */
import { existsSync, lstatSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { LocalizedError } from './errors.js';
import { detachFlag, NO_BACKGROUND_ENV } from './command.js';
import { envKeyCommand, hostOf, PROVIDER_SWITCHES, readSettingsFile, readUserSettings, resolveConnection, settingsEnv, switchedOn, takeSettingsFlag, userSettingsFile, ADDRESS_VAR, SESSION_PROFILE_ENV } from './connection.js';
import { accountLabel, nameAndHost, type AccountKind } from './shared/run-record.js';
import { projectFiles } from './project-connection.js';
import { choiceFile, chooseProfile, describeNote, FAMILIES, parseKeyName, readEnvProfiles, type EnvProfiles, type Family, type Note, type Origin, type Profile, type ProfileSource } from './env-profile.js';
import { readProfileKey } from './hooks/env-key.js';
import { startTranslator, TranslatorRefused } from './translator/index.js';
import type { TranslatorOptions } from './translator/types.js';
import { checkoutRoot, reinConfigDir, comparable } from './locations.js';
import type { LaunchHooks } from './launch.js';
import type { MenuTexts } from './menu-texts.js';
import { acceptedProfiles, acceptProfile, projectRecordPath } from './project-answers.js';
import type { Ask } from './project-connection.js';
import { MODEL_IDS } from './shared/model-ids.js';
import { denyRules } from './claude-settings.js';
import { printErr } from './terminal.js';

type Json = Record<string, unknown>;

/** What the user typed about the profile of a solo command: `--profile <name>` and `--no-env`. */
export interface ProfileFlags {
  name?: string;
  noEnv?: boolean;
}

/** The user's own profile file. */
export function userProfileFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(reinConfigDir(env), 'profiles.env');
}

/** A profile chosen for a session: what is needed to build its `--settings` and its environment. Holds no key. */
export interface ProfileSession {
  name: string;
  /** How the key reaches `claude`: `apiKeyHelper`, or the environment of `claude`; with `translator` (an `openai` profile) `claude` gets a key of the session's own and the gateway's stays in rein. */
  mode: 'helper' | 'token' | 'translator';
  origin: Origin;
  /** The file that gives the whole profile, and the only one its key helper reads. */
  file: string;
  /** What the profile forces in `--settings`: it wins over a `--settings` that is typed. */
  forced: Json;
  /** Where the profile came from (item 4 of ADR 0018). */
  via: ProfileSource;
  /** Only from the user's file: the Claude Code folder of this profile. */
  configDir?: string;
  /** The first-use question was not asked (`--print-cmd`): what it would ask about. */
  willAsk?: { file: string; origin: string };
  /** `translator` mode: what the translator is started with, without the key (ADR 0019, section 2). */
  translator?: { upstream: string; options: TranslatorOptions };
  /** After `withTranslator`: the key of this session at the translator, good only on this machine's loopback while it runs. */
  localKey?: string;
  /** After `withTranslator`: stops the translator; the caller calls it when `claude` has ended or did not start. */
  close?: () => Promise<void>;
}

/** What `--print-cmd` shows for the address of a translator that is not started: the port is chosen at the start. */
const TRANSLATOR_ADDRESS = 'http://127.0.0.1:<port chosen at start>';

/** The idle time Claude Code waits for the next piece of an answer: the gateway of a reasoning model may be silent for minutes (ADR 0019, section 6). */
const STREAM_IDLE_TIMEOUT_MS = '900000';

/**
 * Whether the key of a session is only good while rein's start of `claude` is: in its environment (`token` mode), or behind
 * rein's translator (an `openai` profile). Such a session has no background mode (ADR 0018, section 5).
 */
const boundToStart = (profile: Profile): boolean => profile.keyMode === 'token' || profile.api === 'openai';

/** Empty where there is none to tell. */
function originOf(url: string | undefined): string {
  return url && URL.canParse(url) ? new URL(url).origin : '';
}

/** The `ANTHROPIC_DEFAULT_<FAMILY>_MODEL` variable of a family. */
const familyVar = (family: Family): string => `ANTHROPIC_DEFAULT_${family.toUpperCase()}_MODEL`;

/** The family `model` names: the profile's default, else the first one that has a name. */
function defaultFamily(profile: Profile): Family | undefined {
  return profile.defaultFamily ?? FAMILIES.find((family) => profile.models[family]);
}

/**
 * The rules that keep an agent from the files that hold a key (ADR 0018, section 6): `Read` for the user's file and every project
 * file that has a key, `Edit` for the three profile files and for the private `project.json`. They stop the accident, not an agent
 * that has decided; and in `token` mode the key is also in the environment.
 */
export function profileDenies(root: string, userFile: string, keyFiles: readonly string[], record: string): string[] {
  const edit = [userFile, join(root, '.env'), join(root, '.env.local'), record];
  return [...[...new Set([userFile, ...keyFiles])].flatMap((file) => denyRules('Read', file)), ...edit.flatMap((file) => denyRules('Edit', file))];
}

/**
 * What a profile forces in `--settings` (ADR 0018, section 2 and 5): the address, the gateway's own name for each family
 * (`ANTHROPIC_DEFAULT_<FAMILY>_MODEL`; the families without a name get the default's, since Claude Code makes small calls to
 * Haiku), `modelOverrides` from the table of this release, `availableModels`, `model`, the tool search, and the key's way: in
 * `helper` mode the helper's command, in `token` mode and with an `openai` profile `apiKeyHelper: ""` (the token is in the environment, see `profileEnv`).
 */
export function profileSettings(profile: Profile, helper: string, denies: readonly string[]): Json {
  const openai = profile.api === 'openai';
  // An `openai` profile's address is the translator's, and it is known only when the translator starts (`withTranslator`).
  // What the session's own hooks tell the gateway by: with a translator the address alone is this machine's.
  const env: Record<string, string> = { [ADDRESS_VAR]: openai ? TRANSLATOR_ADDRESS : (profile.url ?? ''), [SESSION_PROFILE_ENV]: JSON.stringify([profile.name, originOf(profile.url)]) };
  if (openai) env.CLAUDE_STREAM_IDLE_TIMEOUT_MS = STREAM_IDLE_TIMEOUT_MS;
  const named = FAMILIES.filter((family) => profile.models[family]);
  const fallback = profile.models[defaultFamily(profile) ?? 'opus'];
  for (const family of FAMILIES) {
    const name = profile.models[family] ?? (family === 'fable' ? undefined : fallback);
    if (name) env[familyVar(family)] = name;
  }
  if (profile.toolSearch) env.ENABLE_TOOL_SEARCH = profile.toolSearch === 'on' ? 'true' : 'false';
  // In `env` too: a project's settings could set the variable back.
  if (boundToStart(profile)) env[NO_BACKGROUND_ENV] = '1';
  const settings: Json = { env, apiKeyHelper: profile.keyMode === 'helper' && !openai ? helper : '', permissions: { deny: [...denies] } };
  if (boundToStart(profile)) settings.disableAgentView = true;
  const family = defaultFamily(profile);
  if (family) {
    settings.modelOverrides = Object.fromEntries(named.map((name) => [MODEL_IDS[name], profile.models[name]!]));
    settings.availableModels = named;
    settings.model = family;
  }
  return settings;
}

/** Whether the profile itself names a model for `family`: `ANTHROPIC_DEFAULT_<FAMILY>_MODEL` may hold the default's, which can be a dearer one. */
export const namesModel = ({ forced }: Pick<ProfileSession, 'forced'>, family: Family): boolean => Array.isArray(forced.availableModels) && forced.availableModels.includes(family);

export interface ProfileRequest {
  cwd: string;
  env: NodeJS.ProcessEnv;
  flags: ProfileFlags;
  /** The arguments forwarded to `claude`: a `--settings` in them is the user's own. */
  passthrough: string[];
  texts: MenuTexts;
  /** Absent when there is no terminal to ask in. */
  ask?: Ask;
  say: (line: string) => void;
  /** `--print-cmd`: asks nothing and keeps nothing. */
  printCmd?: boolean;
  /** The project's saved profile (`rein profile use`), item 4 of ADR 0018. */
  saved?: string;
  /** `saved` was chosen for a team, not for the project (`rein profile use`). */
  savedForTeam?: boolean;
  /** The member of a team about to start that `namedProfileSession` reads the profile for. */
  starting?: string;
  /** The user's profile file, when the caller was given its path (a team member's process: it is on its command line); else `userProfileFile(env)`. */
  userFile?: string;
  /** A team's session (item 8): the whole team has one Claude Code folder, so a profile with `REIN_CONFIG_DIR` is refused. */
  team?: boolean;
}

/** The notes of the reader that tell the user something, in their language. */
function sayNotes(read: EnvProfiles, texts: MenuTexts, say: (line: string) => void): void {
  for (const note of [...read.refused, ...read.warnings]) say(describeNote(note, texts.envProfile));
  for (const note of read.errors) if (note.code !== 'syntax') say(describeNote(note, texts.envProfile));
}

/** The names of the terminal's variables that look like a profile's: they are no source, and are not passed on. */
export function terminalProfileNames(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env).filter((name) => ['key', 'choice'].includes(parseKeyName(name).kind));
}

function insideRepository(dir: string): boolean {
  for (let at = resolve(dir); ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return true;
    if (dirname(at) === at) return false;
  }
}

/** The `REIN_CONFIG_DIR` of a profile: a folder of the user's, outside any repository (a repository could hold a settings file that runs commands). */
function checkConfigDir(dir: string): void {
  const bad = (why: 'not-owner' | 'in-repository' | 'not-folder'): LocalizedError => new LocalizedError(`REIN_CONFIG_DIR ${dir} is not used (${why}).`, (t) => t.profileSession.configDirBad(dir, why));
  let stat;
  try {
    stat = lstatSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw bad('not-folder');
  }
  if (stat && !stat.isDirectory()) throw bad('not-folder');
  if (stat && typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw bad('not-owner');
  if (insideRepository(dir)) throw bad('in-repository');
}

/** A chosen profile that no file has: where the choice is, and what the user can do about it. */
function unknownProfile({ flags, saved, savedForTeam }: ProfileRequest, read: EnvProfiles, { unknown, known }: { unknown: string; known: string[] }): LocalizedError {
  return new LocalizedError(`No profile named ${unknown}.`, ({ profileSession: t }) => {
    if (flags.name) return t.unknown(unknown, known);
    if (saved) return (savedForTeam ? t.unknownForTeam : t.unknownSaved)(unknown, known);
    return t.unknownInFile(unknown, choiceFile(read), known);
  });
}

/**
 * The profile a solo or guided session uses, or `undefined` when it runs as today (`--no-env`, or no profile in any file). It
 * stops, with the reason, when the chosen profile has a problem, a profile file has a broken line, the folder has a gateway of its
 * own at another host, or a project's file defines the profile and the user has not said yes (ADR 0018, items 3 and 4).
 */
export function startProfileSession(request: ProfileRequest): ProfileSession | undefined {
  const { cwd, env, flags, texts, say } = request;
  if (flags.noEnv && flags.name) throw new LocalizedError('--profile and --no-env cannot be used together.', (t) => t.profileSession.flagsTogether);
  if (flags.noEnv) return undefined;
  const root = checkoutRoot(cwd);
  const userFile = userProfileFile(env);
  const read = readEnvProfiles({ root, userFile });
  const ignored = terminalProfileNames(env);
  if (ignored.length) say(texts.profileSession.terminalIgnored(ignored));
  sayNotes(read, texts, say);

  const chosen = chooseProfile(read, { flag: flags.name, saved: request.saved });
  if ('unknown' in chosen) throw unknownProfile(request, read, chosen);
  if (chosen.name === undefined) return undefined;
  return sessionOf(request, read, chosen.name, chosen.source);
}

/**
 * The session of the profile `name`, read from the files now: for a team's lead and members, whose record names the profile (item 8).
 * Stops with the reason when no file defines it any more, or it has a problem; asks the first-use question like a solo session.
 */
export function namedProfileSession(request: ProfileRequest, name: string): ProfileSession {
  const { cwd, env, texts, say } = request;
  const read = readEnvProfiles({ root: checkoutRoot(cwd), userFile: request.userFile ?? userProfileFile(env) });
  sayNotes(read, texts, say);
  const chosen = chooseProfile(read, { flag: name });
  if ('unknown' in chosen) throw new LocalizedError(`No profile named ${chosen.unknown}.`, ({ profileSession: t }) => (request.starting === undefined ? t.unknownNamed(chosen.unknown, chosen.known) : t.unknownForMember(request.starting, chosen.unknown, chosen.known)));
  const named = sessionOf(request, read, name, 'source' in chosen ? chosen.source : 'flag');
  return named;
}

/** Stops on what makes the files or the chosen profile unusable, before the first-use question, the key and the translator. */
function refuseUnusable({ texts, passthrough }: ProfileRequest, read: EnvProfiles, profile: Profile): void {
  // A broken line of a file the session reads is not dropped: the session that uses the file stops (item 2).
  const broken = read.errors.filter((note) => note.code === 'syntax');
  if (broken.length) {
    const lines = broken.map((note) => describeNote(note, texts.envProfile));
    throw new LocalizedError('A profile file has a broken line.', (t) => t.profileSession.syntax(lines));
  }
  if (profile.problems.length) throw problems(profile.name, profile.problems);
  const detach = detachFlag(passthrough);
  if (detach && boundToStart(profile)) {
    throw new LocalizedError(`Profile ${profile.name} cannot start with ${detach}.`, (t) => t.profileSession.noBackground(profile.name, detach, profile.api === 'openai'));
  }
}

/** The environment with the profile's own Claude Code folder, once checked; as it is for a profile without one. */
function profileHome(request: ProfileRequest, profile: Profile): NodeJS.ProcessEnv {
  const { env } = request;
  if (profile.configDir) {
    if (request.team) throw new LocalizedError(`Profile ${profile.name} has a Claude Code folder of its own.`, (t) => t.profileSession.teamConfigDir(profile.name));
    checkConfigDir(profile.configDir);
    const exported = env.CLAUDE_CONFIG_DIR;
    if (exported && comparable(resolve(exported)) !== comparable(resolve(profile.configDir))) {
      throw new LocalizedError('CLAUDE_CONFIG_DIR differs from the profile.', (t) => t.profileSession.configDirDiffers(exported, profile.configDir!));
    }
  }
  return profile.configDir ? { ...env, CLAUDE_CONFIG_DIR: profile.configDir } : env;
}

/** Stops on a token in a settings file Claude Code reads, where it would beat the profile's. */
function refuseOwnToken(profile: Profile, home: NodeJS.ProcessEnv, cwd: string): void {
  // In token mode, and with the translator, the pin of the token is gone, so a token in a settings file Claude Code reads (the user's, or the project's) would beat the profile's.
  if (profile.keyMode === 'token' || profile.api === 'openai') {
    const holder = [{ path: userSettingsFile(home) }, ...projectFiles(cwd)].find(({ path }) => {
      const env = readSettingsFile(path)?.env;
      const token = typeof env === 'object' && env !== null ? (env as Record<string, unknown>).ANTHROPIC_AUTH_TOKEN : undefined;
      return typeof token === 'string' && token !== '';
    });
    if (holder) throw new LocalizedError('A settings file has an ANTHROPIC_AUTH_TOKEN of its own.', (t) => t.profileSession.ownToken(profile.name, holder.path));
  }
}

/** The checks and the settings of a chosen profile; `name` is one `read` has. */
function sessionOf(request: ProfileRequest, read: EnvProfiles, name: string, via: ProfileSource): ProfileSession {
  const { cwd, env } = request;
  const root = checkoutRoot(cwd);
  const userFile = request.userFile ?? userProfileFile(env);
  const profile = read.profiles.find((candidate) => candidate.name === name)!;
  refuseUnusable(request, read, profile);
  // A profile with no address is a problem above, and an address always has an origin.
  const origin = profile.origin!;

  const home = profileHome(request, profile);
  // A folder with a gateway of its own at another host: rein does not choose between two.
  // A team's session has the folder's settings.json alone: what the environment holds is what rein or the lead's `--settings` put there.
  const connection = resolveConnection(home, readUserSettings(home), takeSettingsFlag(request.passthrough, cwd).object, { team: request.team });
  const own = connection.address ? hostOf(connection.address) : '';
  const theirs = hostOf(profile.url ?? '');
  if (own && own !== theirs) throw new LocalizedError('The folder has a gateway of its own.', (t) => t.profileSession.ownGateway(profile.name, own, theirs));

  refuseOwnToken(profile, home, cwd);

  const willAsk = askFirstUse(request, read, profile, origin);
  const record = projectRecordPath(cwd, env);
  const keyFiles = read.profiles.filter((candidate) => candidate.hasKey).map((candidate) => candidate.file);
  // Built only when it is used: on Windows a command that cannot be quoted stops the start.
  const helper = profile.keyMode === 'helper' && profile.api !== 'openai' ? envKeyCommand([profile.file], origin.text, profile.name) : '';
  const forced = profileSettings(profile, helper, profileDenies(root, userFile, keyFiles, record));
  return { name: profile.name, mode: profile.api === 'openai' ? 'translator' : profile.keyMode, origin, file: profile.file, forced, via, ...(profile.configDir ? { configDir: profile.configDir } : {}), ...(willAsk ? { willAsk } : {}), ...(profile.api === 'openai' ? { translator: translatorOf(profile) } : {}) };
}

/** What the translator is told of an `openai` profile: its gateway, its default model, every model it names, and whether to think, when it says. No key. */
function translatorOf(profile: Profile): NonNullable<ProfileSession['translator']> {
  const names = FAMILIES.map((family) => profile.models[family]).filter((name): name is string => Boolean(name));
  const model = profile.models[defaultFamily(profile) ?? 'opus'];
  if (!model) throw new LocalizedError(`Profile ${profile.name} names no model.`, (t) => t.profileSession.translatorNoModel(profile.name));
  return { upstream: profile.url ?? '', options: { model, models: [...new Set(names)], ...(profile.thinking ? { thinking: profile.thinking === 'on' } : {}) } };
}

function problems(name: string, notes: Note[]): LocalizedError {
  return new LocalizedError(`Profile ${name} cannot be used.`, (t) => t.profileSession.problems(name, notes.map((note) => describeNote(note, t.envProfile))));
}

/**
 * The question of item 3: once for a profile that a project's file defines (or chooses), kept per profile and origin. Nothing for a
 * profile that comes only from the user's file. Returns what it would ask when it must not (`--print-cmd`).
 */
function askFirstUse(request: ProfileRequest, read: EnvProfiles, profile: Profile, origin: Origin): { file: string; origin: string } | undefined {
  const { cwd, env, texts, ask, printCmd } = request;
  const needed = read.acceptances.find((acceptance) => acceptance.profile === profile.name);
  if (!needed) return undefined;
  const kept = acceptedProfiles(cwd, env).some((entry) => entry.profile === profile.name && entry.origin === origin.text);
  if (kept) return undefined;
  const file = basename(needed.file);
  if (printCmd) return { file, origin: origin.text };
  if (!ask) throw new LocalizedError('There is no terminal to ask in.', (t) => t.profileSession.noTerminal(file, origin.text));
  if (!ask(texts.profileSession.question(profile.name, file, origin.text, needed.via, profile.api), texts.connection.answerHint, texts.connection.yesAnswers)) {
    throw new LocalizedError('Stopped: the project sets the profile.', (t) => t.profileSession.declined);
  }
  acceptProfile(cwd, { profile: profile.name, origin: origin.text, file, via: needed.via }, env);
  return undefined;
}

/** What `--print-cmd` and the first message say of the session: the gateway, and where the key is read from. */
export function profileLines(session: ProfileSession, texts: MenuTexts): string[] {
  const t = texts.profileSession;
  return [
    t.notice(session.origin.host, basename(session.file), session.name),
    t.keySet(session.file, session.mode === 'token'),
    ...(session.mode === 'token' ? [t.tokenNotice] : []),
    ...(session.mode === 'translator' ? [t.translatorNotice] : []),
    ...(session.willAsk ? [t.willAsk(session.willAsk.file, session.willAsk.origin)] : []),
  ];
}

/**
 * The environment `claude` starts with for a profile session, as `LaunchHooks.env` takes it: every name that looks like a
 * profile's key is removed (the files are the source, and an agent's command must not see the terminal's), and in `token` mode
 * the token of the profile is put there, read from the file now. Nothing else of rein's holds it. A session with a token there
 * has agent view off in the environment as well as in its settings: a `claude` that the agent's commands start reads only this.
 */
export function profileEnv(session: ProfileSession | undefined, base: NodeJS.ProcessEnv = process.env): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = Object.fromEntries(terminalProfileNames(base).map((name) => [name, undefined]));
  if (session?.mode === 'token') {
    const found = readProfileKey([session.file], session.origin.text, session.name);
    if ('refused' in found) throw new LocalizedError(`The key of profile ${session.name} cannot be read.`, (t) => t.profileSession.keyRefused(found.refused));
    env.ANTHROPIC_AUTH_TOKEN = found.key;
  }
  // The key of this session at the translator, never the gateway's: that one stays in rein (`withTranslator`).
  if (session?.mode === 'translator') {
    if (!session.localKey) throw new Error('The translator of this session is not started.');
    env.ANTHROPIC_AUTH_TOKEN = session.localKey;
  }
  if (session?.mode === 'token' || session?.mode === 'translator') env[NO_BACKGROUND_ENV] = '1';
  return env;
}

/** Read by the hub for the account the session runs in: its profile, or the login or key it has none. */
export const ACCOUNT_ENV = 'REIN_ACCOUNT';

/** Read by the hub: `unknown` for a session whose cost is not measured, a profile of an OpenAI gateway (ADR 0019, section 9). Never set for any other. */
export const COST_ENV = 'REIN_COST';

/**
 * The account of a solo or guided session in a few words, for the hub: the profile and its host, or, with no profile, what the
 * address and credentials of the settings and the terminal make it (`claude.ai`, `gateway host`, `Anthropic API key`...). Never a key
 * or a path. Undefined when the settings cannot be read: `claude` says why when it starts.
 */
export function soloAccount(session: ProfileSession | undefined, passthrough: readonly string[], env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (session) return nameAndHost(session.name, session.origin.text);
  try {
    const user = readUserSettings(env);
    const connection = resolveConnection(env, user, takeSettingsFlag([...passthrough]).object);
    const switches = { ...env, ...settingsEnv(user) };
    const provider = PROVIDER_SWITCHES.some((name) => switchedOn({ env: switches }, name));
    const helper = typeof user.apiKeyHelper === 'string' && user.apiKeyHelper !== '';
    const keys = connection.credentials.some((name) => name === 'ANTHROPIC_API_KEY' || name === 'ANTHROPIC_AUTH_TOKEN');
    const login: AccountKind = connection.credentials.includes('CLAUDE_CODE_OAUTH_TOKEN') ? 'oauth-token' : 'claude.ai';
    const own: AccountKind = helper || keys ? 'apiKeyHelper' : login;
    const source: AccountKind = provider ? 'provider' : own;
    return accountLabel({ host: connection.address ? hostOf(connection.address) : '', source });
  } catch {
    return undefined;
  }
}

/**
 * `profileEnv` over the guard's own environment: what a solo or guided session starts `claude` with, over the one rein has,
 * and the account for the hub; a caller that does not say what it passes on leaves it out, so one of the terminal never reaches the hub.
 */
export function soloEnv(session: ProfileSession | undefined, guardEnv?: Record<string, string | undefined>, passthrough?: readonly string[]): Record<string, string | undefined> {
  return { ...guardEnv, ...profileEnv(session), [ACCOUNT_ENV]: passthrough ? soloAccount(session, passthrough) : undefined, [COST_ENV]: session?.mode === 'translator' ? 'unknown' : undefined };
}

/**
 * Starts the translator of an `openai` profile (ADR 0019, sections 2 and 3) and gives the session that goes to it: its address is the
 * translator's, and the key of the session at it is `localKey`. The gateway's key is read here, once, from the file with the checks of
 * `token` mode, and goes to the translator alone: not to `process.env`, an argument, `claude`'s environment or this session. Any other
 * session is returned as it is. The caller calls `close` when `claude` has ended or did not start; with `texts`, `close` also
 * says what the translator found that the user should know, after `claude` has left the terminal.
 */
export async function withTranslator(session: ProfileSession | undefined, env: NodeJS.ProcessEnv = process.env, texts?: MenuTexts): Promise<ProfileSession | undefined> {
  if (!session?.translator || session.localKey) return session;
  const found = readProfileKey([session.file], session.origin.text, session.name, env);
  if ('refused' in found) throw new LocalizedError(`The key of profile ${session.name} cannot be read.`, (t) => t.profileSession.keyRefused(found.refused));
  let started;
  try {
    started = await startTranslator({ upstream: session.translator.upstream, key: found.key, ...session.translator.options, env });
  } catch (err) {
    const reason = err instanceof TranslatorRefused ? err.reason : 'start';
    throw new LocalizedError(`The translator did not start (${reason}).`, (t) => t.profileSession.translatorRefused(reason));
  }
  const forced = { ...session.forced, env: { ...(session.forced.env as Record<string, string>), [ADDRESS_VAR]: started.url } };
  // The caller's `finally` and `runSession` may both stop it: the second finds it stopped.
  let closing: Promise<void> | undefined;
  const close = async (): Promise<void> => {
    await started.close();
    if (texts && started.offRefused()) printErr(`rein: ${texts.profileSession.thinkingRefused(session.name)}`);
  };
  return { ...session, forced, localKey: started.localKey, close: () => (closing ??= close()) };
}

/**
 * The `NO_PROXY` of a session that talks to the translator: what the user has (`--settings`, the user's `settings.json`, then the terminal; the
 * first that sets it, as for the other network variables) with `127.0.0.1` added once, in both spellings, so the way from `claude` to the
 * translator never goes through a proxy (ADR 0019, section 6).
 */
export function loopbackNoProxy(env: NodeJS.ProcessEnv, user: Json, flag?: Json): Record<string, string> {
  const places = [settingsEnv(flag), settingsEnv(user), env as Record<string, string | undefined>];
  let have = '';
  for (const place of places) {
    const found = place.NO_PROXY ?? place.no_proxy;
    if (typeof found === 'string' && found !== '') {
      have = found;
      break;
    }
  }
  const list = have.split(',').map((item) => item.trim()).filter(Boolean);
  const value = (list.includes('127.0.0.1') ? list : [...list, '127.0.0.1']).join(',');
  return { NO_PROXY: value, no_proxy: value };
}

/** The hooks a solo or guided session runs `claude` with: its environment (`soloEnv`), and, with a translator, its stop. */
export function soloHooks(session: ProfileSession | undefined, guardEnv?: Record<string, string | undefined>, passthrough?: readonly string[]): LaunchHooks {
  return { env: soloEnv(session, guardEnv, passthrough), ...(session?.close ? { close: session.close } : {}) };
}
