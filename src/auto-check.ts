/**
 * Whether auto mode can work where a session goes. Claude Code's safety check for `auto` is made by Anthropic's server, inside
 * the session's own requests, and a gateway has to let it through (seen with 2.1.358: behind one that does not, the first
 * command that needs the check opens a dialog, and the session waits for a person). Whether a gateway does cannot be told
 * without a paid request in a form that is Claude Code's own, so rein says it before the first question. Through rein's
 * translator (ADR 0019) the check never arrives, so that start is refused.
 */
import { readUserSettings, resolveConnection, ADDRESS_VAR, hostOf, settingsEnv, takeSettingsFlag } from './connection.js';
import { chooseProfile, readEnvProfiles, type EnvProfiles } from './env-profile.js';
import { checkoutRoot } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import { userProfileFile, type ProfileFlags } from './profile-session.js';

/** Where a session goes when it is not straight to Anthropic: a gateway, by a profile or by an address of the user's, or the translator. */
export type Route = { kind: 'gateway'; host: string; profile?: string } | { kind: 'openai'; profile: string };

/** What is said of a start in auto mode, and whether it may go on. */
export interface AutoNotice {
  refused: boolean;
  text: (texts: MenuTexts) => string;
  /** What is said instead when the sessions are a running team's, whose mode is fixed in its record. */
  resumed: (texts: MenuTexts) => string;
}

const ANTHROPIC_HOST = 'api.anthropic.com';

/** The route of an address; undefined for none, for Anthropic's own and for one that is no address, which stops the start later. */
export function addressRoute(address: string | undefined): Route | undefined {
  const host = address ? hostOf(address) : '';
  return host === '' || host === ANTHROPIC_HOST ? undefined : { kind: 'gateway', host };
}

/** The route of the profile `name`; one that no file has or that has a problem stops the start later, with its reason. */
export function profileRoute(read: EnvProfiles, name: string): Route | undefined {
  const profile = read.profiles.find((candidate) => candidate.name === name);
  if (!profile?.origin) return undefined;
  if (profile.api === 'openai') return { kind: 'openai', profile: name };
  const route = addressRoute(profile.url);
  return route && { ...route, profile: name };
}

/** The command that shows whether a gateway lets the check through: one session, as those of `route` would go. */
function tryCommand(route: Route, hasProfiles: boolean): string {
  const start = 'rein --plain --mode auto';
  if (route.profile !== undefined) return `${start} --profile ${route.profile}`;
  // Without it, a session alone would take the profile the files choose.
  return hasProfiles ? `${start} --no-env` : start;
}

/** What to say of sessions that go by `routes`; undefined when all of them go straight to Anthropic. */
export function noticeOf(routes: readonly (Route | undefined)[], team: boolean, hasProfiles: boolean): AutoNotice | undefined {
  const known = routes.filter((route) => route !== undefined);
  const translated = known.find((route) => route.kind === 'openai');
  if (translated) return { refused: true, text: (t) => t.connection.autoOpenai(translated.profile), resumed: (t) => t.connection.autoOpenaiResumed(translated.profile) };
  const gateways = known.filter((route) => route.kind === 'gateway');
  if (gateways.length === 0) return undefined;
  const hosts = [...new Set(gateways.map(({ host }) => host))].join(', ');
  const commands = [...new Set(gateways.map((route) => tryCommand(route, hasProfiles)))];
  const text = (t: MenuTexts): string => (team ? t.connection.autoGatewayTeam(hosts, commands) : t.connection.autoGateway(hosts));
  return { refused: false, text, resumed: text };
}

/** What to say of a single session in auto mode that takes the profile of `flags`, of `saved` or of the files, or none. Asks nothing. */
export function soloNotice(flags: ProfileFlags, saved: string | undefined, passthrough: readonly string[], cwd: string, env: NodeJS.ProcessEnv): AutoNotice | undefined {
  const read = readEnvProfiles({ root: checkoutRoot(cwd), userFile: userProfileFile(env) });
  const chosen = flags.noEnv ? {} : chooseProfile(read, { flag: flags.name, saved });
  if ('unknown' in chosen) return undefined;
  if (chosen.name !== undefined) return noticeOf([profileRoute(read, chosen.name)], false, true);
  const { address } = resolveConnection(env, readUserSettings(env), takeSettingsFlag([...passthrough], cwd).object);
  return noticeOf([addressRoute(address)], false, read.profiles.length > 0);
}

/** The address a `settings.json` sets, as a team takes it. */
export const settingsAddress = (settings: Record<string, unknown> | undefined): string | undefined => settingsEnv(settings)[ADDRESS_VAR];
