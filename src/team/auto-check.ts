/**
 * What a team in auto mode is told before its first question, when its sessions do not go straight to Anthropic
 * (src/auto-check.ts). It reads the profile files and the folder's address as the start does, and asks nothing.
 */
import { join } from 'node:path';
import { addressRoute, noticeOf, profileRoute, settingsAddress, type AutoNotice } from '../auto-check.js';
import { readSettingsFile } from '../connection.js';
import { chooseProfile, readEnvProfiles, type EnvProfiles } from '../env-profile.js';
import { textsFor } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import { savedProfile, teamProfileChoice } from '../project-answers.js';
import { refused } from '../say.js';
import { comment } from '../terminal.js';
import { runFolder, teamFolder } from './account.js';
import { numberMembers, type TeamDef } from './definition.js';
import type { TeamPorts } from './ports.js';
import { profileFilesOf, startMemberProfile, type ProfileFlags } from './profiles.js';
import { activeMembers, type RunMember, type TeamRun } from './registry.js';

/** The routes of sessions with these profiles; without one, the address of the folder at `dir`. */
function routesOf(profiles: readonly (string | undefined)[], read: EnvProfiles, dir: string): ReturnType<typeof addressRoute>[] {
  return [...new Set(profiles)].map((name) => (name === undefined ? addressRoute(settingsAddress(readSettingsFile(join(dir, 'settings.json')))) : profileRoute(read, name)));
}

/** What to say of a team that is about to start; undefined in another mode, or when nothing can go wrong with the check. */
export function startNotice(def: TeamDef, { team, cwd, profile: flags = {} }: { team: string; cwd: string; profile?: ProfileFlags }, env: NodeJS.ProcessEnv): AutoNotice | undefined {
  if (def.permission !== 'auto') return undefined;
  const read = readEnvProfiles(profileFilesOf({ cwd }, env));
  const saved = teamProfileChoice(cwd, team, env);
  const chosen = flags.noEnv ? {} : chooseProfile(read, { flag: flags.name, saved: saved.default ?? savedProfile(cwd, env) });
  // The start stops on it, with the reason.
  if ('unknown' in chosen) return undefined;
  const members = numberMembers(def.members).filter((member) => member.program === undefined);
  const profiles = [chosen.name, ...members.map(({ name, persona }) => startMemberProfile(persona, name, flags, saved, chosen.name))];
  return noticeOf(routesOf(profiles, read, teamFolder(env).dir), true, read.profiles.length > 0);
}

/** Says it before the first question of a start, or refuses the start. */
export function checkAutoStart(def: TeamDef, place: Parameters<typeof startNotice>[1], ports: TeamPorts): void {
  const notice = startNotice(def, place, ports.env);
  if (!notice) return;
  if (notice.refused) throw refused(notice.text);
  ports.out.warn(`rein: ${notice.text(textsFor(def.lang ?? DEFAULT_LANG))}`);
}

/** The same for `--print-cmd`: a comment line, and nothing stops. */
export function describeAutoStart(def: TeamDef, place: Parameters<typeof startNotice>[1], ports: TeamPorts): void {
  const texts = textsFor(def.lang ?? DEFAULT_LANG);
  const notice = startNotice(def, place, ports.env);
  if (notice) ports.out.info(comment(notice.refused ? texts.connection.willStop(notice.text(texts)) : notice.text(texts)));
}

/** What to say of sessions of a run: by the profile names given, or of its lead and members. */
function runNotice(run: TeamRun, sessions: readonly Pick<RunMember, 'gateway'>[], ports: TeamPorts): AutoNotice | undefined {
  if (run.options.permission !== 'auto') return undefined;
  const read = readEnvProfiles(profileFilesOf(run, ports.env));
  return noticeOf(routesOf(sessions.map(({ gateway }) => gateway), read, runFolder(run, ports.env).dir), true, read.profiles.length > 0);
}

/** A new member with a profile of its own: refused where auto cannot work, else said. One on the team's profile was told of at the start. */
export function checkAutoAdd(run: TeamRun, gateway: string | undefined, ports: TeamPorts): void {
  if (gateway === run.options.gateway) return;
  const notice = runNotice(run, [{ gateway }], ports);
  if (notice?.refused) throw refused(notice.text);
  if (notice) ports.out.warn(`rein: ${notice.text(textsFor(run.options.lang))}`);
}

/**
 * A team that comes back: said, never refused. Its mode is fixed in its record, and a session can still be taken out of auto
 * in its own terminal, so its conversations stay within reach.
 */
export function sayAutoResume(run: TeamRun, printCmd: boolean, ports: TeamPorts): void {
  const notice = runNotice(run, [run.lead, ...activeMembers(run).filter((member) => member.program === undefined)], ports);
  if (!notice) return;
  const text = notice.resumed(textsFor(run.options.lang));
  if (printCmd) ports.out.info(comment(text));
  else ports.out.warn(`rein: ${text}`);
}
