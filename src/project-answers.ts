/** The answers the user gave about a project, and the profiles saved for it, kept in its private record (ADR 0012, section 6; ADR 0018). */
import { projectName } from './context.js';
import { matchLang } from './lang.js';
import { type TeamProfileChoice, type AcceptedProfile, type AcceptedAccount, type AcceptedConnection, originRemote, recordFile, readRecord, writeRecord, lookupProject } from './project.js';

const isNames = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

/** The yes answers kept for the project `cwd` is in; an entry that is not what rein writes is left out. */
export function acceptedConnections(cwd: string, env: NodeJS.ProcessEnv = process.env): AcceptedConnection[] {
  const found = readRecord(recordFile(env, lookupProject(cwd, env).key))?.connection;
  if (!Array.isArray(found)) return [];
  return found.filter(
    (entry): entry is AcceptedConnection =>
      typeof entry === 'object' && entry !== null && typeof entry.configDir === 'string' && typeof entry.yours === 'string' && isNames(entry.keys) && isNames(entry.project) && isNames(entry.variables),
  );
}

/** The yes answers about an exported account kept for the project `cwd` is in. */
export function acceptedAccounts(cwd: string, env: NodeJS.ProcessEnv = process.env): AcceptedAccount[] {
  const found = readRecord(recordFile(env, lookupProject(cwd, env).key))?.account;
  if (!Array.isArray(found)) return [];
  return found.filter(
    (entry): entry is AcceptedAccount =>
      typeof entry === 'object' && entry !== null && typeof entry.configDir === 'string' && typeof entry.host === 'string' && typeof entry.source === 'string' && isNames(entry.names),
  );
}

/** The yes answers about profiles kept for the project `cwd` is in. */
export function acceptedProfiles(cwd: string, env: NodeJS.ProcessEnv = process.env): AcceptedProfile[] {
  const found = readRecord(recordFile(env, lookupProject(cwd, env).key))?.profiles;
  if (!Array.isArray(found)) return [];
  return found.filter(
    (entry): entry is AcceptedProfile =>
      typeof entry === 'object' && entry !== null && typeof entry.profile === 'string' && typeof entry.origin === 'string' && typeof entry.file === 'string' && (entry.via === 'address' || entry.via === 'choice'),
  );
}

/** The profile saved for the project `cwd` is in (`rein profile use`), if any. */
export function savedProfile(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const name = readRecord(recordFile(env, lookupProject(cwd, env).key))?.profile;
  return typeof name === 'string' && name !== '' ? name : undefined;
}

/** What the user said about translating the documents of the project `cwd` is in: whether not to, and the places they may go to. */
export function translationChoice(cwd: string, env: NodeJS.ProcessEnv = process.env): { off: boolean; places: string[] } {
  const found: unknown = readRecord(recordFile(env, lookupProject(cwd, env).key))?.translation;
  const { off, places } = (typeof found === 'object' && found !== null ? found : {}) as { off?: unknown; places?: unknown };
  return { off: off === true, places: isNames(places) ? places : [] };
}

/** Whether `rein read` translates the documents of the project `cwd` is in for a person whose language in rein is `lang`. */
export function isTranslated(lang: string, cwd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return matchLang(lang, ['en', 'pt-BR']) === 'pt-BR' && !translationChoice(cwd, env).off;
}

/** Changes what `change` names of it. */
export function saveTranslation(cwd: string, change: { off?: boolean; places?: readonly string[] }, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  const { off, places } = { ...translationChoice(cwd, env), ...change };
  writeRecord(env, lookup.key, { ...own, translation: { ...(off ? { off: true } : {}), ...(places.length ? { places: places.slice(-MAX_ACCEPTED) } : {}) } });
}

/** Saves the profile this project's sessions use; `undefined` takes it back. */
export function saveProfile(cwd: string, name: string | undefined, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  writeRecord(env, lookup.key, { ...own, profile: name });
}

/** The profiles chosen for the team named `team` in the project `cwd` is in (none: an empty choice). Only well-formed names are kept. */
export function teamProfileChoice(cwd: string, team: string, env: NodeJS.ProcessEnv = process.env): TeamProfileChoice {
  const found = readRecord(recordFile(env, lookupProject(cwd, env).key))?.teamProfiles;
  const entry: unknown = typeof found === 'object' && found !== null && Object.hasOwn(found, team) ? (found as Record<string, unknown>)[team] : undefined;
  const object = typeof entry === 'object' && entry !== null ? (entry as { default?: unknown; byMember?: unknown }) : {};
  const byMember = typeof object.byMember === 'object' && object.byMember !== null ? Object.entries(object.byMember).filter((pair): pair is [string, string] => typeof pair[1] === 'string') : [];
  return { ...(typeof object.default === 'string' ? { default: object.default } : {}), byMember: Object.fromEntries(byMember) };
}

/** Keeps the profiles chosen for the team `team` in this project's private record; an empty choice takes the entry away. Never the team's own file. */
export function saveTeamProfileChoice(cwd: string, team: string, choice: TeamProfileChoice, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  const old = readRecord(recordFile(env, lookup.key))?.teamProfiles;
  const kept: Record<string, TeamProfileChoice> = typeof old === 'object' && old !== null ? { ...old } : {};
  if (choice.default === undefined && Object.keys(choice.byMember).length === 0) delete kept[team];
  else kept[team] = choice;
  writeRecord(env, lookup.key, { ...own, teamProfiles: kept });
}

/** The private `project.json` of the project `cwd` is in: it holds the yes answers, so a session may not edit it. */
export function projectRecordPath(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return recordFile(env, lookupProject(cwd, env).key);
}

/** How many answers a project keeps: a team's members can each have a branch of their own. */
const MAX_ACCEPTED = 20;

/** Keeps a yes answer in the project's record (the newest last). */
export function acceptConnection(cwd: string, entry: AcceptedConnection, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const kept = acceptedConnections(cwd, env).filter((old) => JSON.stringify(old) !== JSON.stringify(entry));
  // A project that seems to have moved keeps no path, or nobody would ask about the move again.
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  writeRecord(env, lookup.key, { ...own, connection: [...kept, entry].slice(-MAX_ACCEPTED) });
}

/** Keeps a yes about an exported account (the newest last); one for the same folder, host and source is replaced. */
export function acceptAccount(cwd: string, entry: AcceptedAccount, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const kept = acceptedAccounts(cwd, env).filter((old) => old.configDir !== entry.configDir || old.host !== entry.host || old.source !== entry.source);
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  writeRecord(env, lookup.key, { ...own, account: [...kept, entry].slice(-MAX_ACCEPTED) });
}

/** Keeps a yes about a profile (the newest last); one for the same profile and origin is replaced, so a new key at the same origin asks nothing. */
export function acceptProfile(cwd: string, entry: AcceptedProfile, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const kept = acceptedProfiles(cwd, env).filter((old) => old.profile !== entry.profile || old.origin !== entry.origin);
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  writeRecord(env, lookup.key, { ...own, profiles: [...kept, entry].slice(-MAX_ACCEPTED) });
}
