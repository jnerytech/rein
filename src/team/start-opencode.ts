/**
 * The checks of a team that starts with members on opencode (ADR 0021, step 2c), before anything of the team is made: what
 * would refuse such a member, and the yes of the person to where its provider sends. A team file only asks for the program:
 * nothing in it accepts a provider, whoever wrote it. The member's own process checks again.
 */
import { textsFor as menuTexts } from '../menu-texts.js';
import { plain } from '../fs-util.js';
import { DEFAULT_LANG } from '../options.js';
import { refused, saidIn } from '../say.js';
import { numberMembers, type MemberDef, type TeamDef } from './definition.js';
import { hubPluginArgs } from './hub.js';
import { providerAddresses } from './opencode/allow.js';
import { askConsent, isAccepted } from './opencode/consent.js';
import { acceptUnisolated, canIsolate, isolationReasons, type Reason } from './opencode/isolation.js';
import type { SettingsOptions } from './opencode/login.js';
import { textsFor } from './opencode/texts.js';
import type { TeamPorts } from './ports.js';
import { worktreeBase } from './workspace.js';

/** What the checks settled; a start with members on opencode is given it. */
export interface ProgramStart {
  /** These members get a folder with a repository of its own (ADR 0021, section 5). */
  ownRepository: boolean;
}

/** Where a team starts, and from which file when the repository chose it. */
export interface StartPlace {
  team: string;
  cwd: string;
  projectFile?: string;
}

/** The members of `def` on another program, by the names the run gives them. */
export const programMembers = (def: TeamDef): MemberDef[] => numberMembers(def.members).filter((member) => member.program !== undefined);

/** What can be told with no server and no question: the lead needs the hub, and an isolated member a worktree's place. */
export function settleProgramStart(def: TeamDef, cwd: string, ports: TeamPorts, missing: readonly Reason[] = isolationReasons()): ProgramStart {
  const t = textsFor(def.lang ?? DEFAULT_LANG);
  const ownRepository = canIsolate(missing);
  const [first] = programMembers(def);
  if (first && hubPluginArgs(ports.env).length === 0) throw refused(() => t.startNeedsHub(first.name));
  if (first && ownRepository && !('base' in worktreeBase(cwd, def.worktrees !== false, ports.git))) throw refused(() => t.needsWorktree(first.name));
  return { ownRepository };
}

/** A line for each member: what the file asks for, before the first question. */
function sayWhatIsAsked(members: readonly MemberDef[], projectFile: string | undefined, t: ReturnType<typeof textsFor>, { out }: TeamPorts): void {
  const who = projectFile === undefined ? t.teamItself : t.teamFile(plain(projectFile));
  for (const { name, persona, model } of members) {
    out.warn(`rein: ${t.startAsks(who, name, plain(model!))}`);
    if (persona === 'devops') out.warn(`rein: ${name}: ${t.devopsWarning}`);
  }
}

/** The providers of `members`, each with the first member on it, which stands for it in what is said. */
function providersOf(members: readonly MemberDef[]): Map<string, string> {
  const first = new Map<string, string>();
  for (const { name, model } of members) {
    const provider = model!.split('/')[0]!;
    if (!first.has(provider)) first.set(provider, name);
  }
  return first;
}

/**
 * Says what the file asks for, then asks the person: once for each provider, and once for a system that cannot hide the
 * logins. Any no, missing login or refusal stops the whole start. Undefined for a team with no such member. A yes about one
 * provider stays when the next gets a no: it is about the company, not the team.
 */
export async function prepareProgramStart(
  def: TeamDef,
  { team, cwd, projectFile }: StartPlace,
  ports: TeamPorts,
  addressesOf: (options: SettingsOptions) => Promise<string[]> = providerAddresses,
  reasons: () => Reason[] = isolationReasons,
): Promise<ProgramStart | undefined> {
  const members = programMembers(def);
  if (members.length === 0) return undefined;
  const lang = def.lang ?? DEFAULT_LANG;
  const t = textsFor(lang);
  const { env, ask, out } = ports;
  const missing = reasons();
  const settled = settleProgramStart(def, cwd, ports, missing);
  sayWhatIsAsked(members, projectFile, t, ports);
  if (def.permission && def.permission !== 'yolo') out.warn(`rein: ${menuTexts(lang).summary.modeNotOpencode(def.permission)}`);
  const command = `rein team ${team}`;
  const stopped = (name: string, err: unknown): Error => refused(() => t.startStopped(name, saidIn(err, menuTexts(lang))));
  const found: { provider: string; name: string; hosts: string[] }[] = [];
  // Every address is known before the first question about one.
  for (const [provider, name] of providersOf(members)) {
    try {
      // Before the first server: it starts under the same limits.
      if (!settled.ownRepository) acceptUnisolated({ cwd, env, lang, ask, command }, missing);
      found.push({ provider, name, hosts: await addressesOf({ cwd, provider, env, lang }) });
    } catch (err) {
      throw stopped(name, err);
    }
  }
  for (const { provider, name, hosts } of found) {
    if (hosts.every((host) => isAccepted(cwd, provider, host, env))) out.warn(`rein: ${t.acceptedBefore(provider, plain(hosts.join(', ')))}`);
    try {
      askConsent({ cwd, provider, hosts, env, lang, ask, command });
    } catch (err) {
      throw stopped(name, err);
    }
  }
  return settled;
}
