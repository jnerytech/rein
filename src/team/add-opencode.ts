/**
 * The checks of a command that starts a member on opencode, before anything changes (ADR 0021, section 6 and step 2a):
 * what would refuse the member, the user's consent to its provider, and what the member will not be able to do. They
 * are for the person, who sees why in the terminal; those that protect are made again by the member's own process.
 */
import { textsFor } from './opencode/texts.js';
import { recordedLang } from '../menu-language.js';
import { plain } from '../fs-util.js';
import { textsFor as menuTexts } from '../menu-texts.js';
import { attention } from '../message.js';
import type { PersonaCatalog } from '../personas.js';
import { ownRepositoryFor, requireOpencodeMember, resolveAddTarget, type AddOptions } from './add.js';
import { allowProvider, type AllowOptions } from './opencode/allow.js';
import { acceptUnisolated, canIsolate, isolationReasons, unfinished, type Reason } from './opencode/isolation.js';
import { installedOpencode } from './opencode/login.js';
import { openState } from './member-row.js';
import { requireSessionsForOtherPrograms } from './other-programs.js';
import { memberHost, type TeamPorts } from './ports.js';
import type { ProgramChoice } from './program.js';
import { activeMembers, refuseOlder, type RunMember, type TeamRun, stoppedError } from './registry.js';
import { checkPersonas, planResume } from './resume.js';
import { refused } from '../say.js';
import { catalogFor, catalogForAdd } from './repo-only.js';

/** What the person is asked before a member on `model` starts: the limits of this system, and the provider's addresses. */
async function askFor(run: TeamRun, model: string, command: string, missing: readonly Reason[], ports: TeamPorts, allow: (options: AllowOptions) => Promise<void>): Promise<void> {
  const { cwd } = run;
  const { env, ask } = ports;
  const lang = recordedLang(run.options);
  if (!canIsolate(missing)) acceptUnisolated({ cwd, env, lang, ask, command }, missing);
  await allow({ cwd, provider: model.split('/')[0]!, env, lang, ask, command });
}

export async function prepareOpencodeMember(
  run: TeamRun,
  target: string,
  opts: AddOptions & { program: ProgramChoice },
  catalog: PersonaCatalog,
  ports: TeamPorts,
  allow: (options: AllowOptions) => Promise<void> = allowProvider,
  reasons: () => Reason[] = isolationReasons,
): Promise<{ ownRepository: boolean }> {
  catalog = catalogForAdd(run, target, catalog, ports.env);
  const latest = ports.runs.read(run.run);
  requireOpencodeMember(latest, target, ports);
  // An unknown persona, or a member's name, is refused before a server starts.
  resolveAddTarget(latest, target, opts, new Set(catalog.keys()), undefined, ports.now());
  const { model, effort } = opts.program;
  const variant = effort === undefined ? '' : ` --effort ${effort}`;
  const command = `rein team add ${target} --program opencode --model ${model}${variant} --run ${latest.run}`;
  // What this system can hide decides the folder the member gets: settled before anything is recorded.
  const missing = reasons();
  const isolated = ownRepositoryFor(latest, target, missing);
  const { permission } = latest.options;
  const lang = recordedLang(latest.options);
  if (permission !== 'yolo') ports.out.show(attention(menuTexts(lang).summary.modeNotOpencode(permission)));
  await askFor(latest, model, command, missing, ports, allow);
  if (target === 'devops') ports.out.show(attention(textsFor(recordedLang(latest.options)).devopsWarning));
  return { ownRepository: isolated };
}

/** Why the folder of a member is not of the kind this system asks for now, as its guards find too; undefined when it is. */
function folderRefusal(run: TeamRun, member: RunMember, missing: readonly Reason[]): string | undefined {
  const isolated = canIsolate(missing);
  // A folder that the sweep took is made again as this system asks.
  const own = member.worktree ? member.worktree.own === true : member.workedIn !== undefined && isolated;
  if (own === isolated) return undefined;
  const t = textsFor(recordedLang(run.options));
  return own ? t.repositoryNeedsIsolation(plain(member.name)) : t.needsRepository(plain(member.name));
}

/** Why a member on opencode may not be started with nobody to ask: the checks that need no server. Its own process makes the rest. */
export function unaskedRefusal(run: TeamRun, member: RunMember, ports: TeamPorts, reasons: () => Reason[] = isolationReasons): string | undefined {
  const missing = reasons();
  const { cwd } = run;
  const { env } = ports;
  const lang = recordedLang(run.options);
  try {
    requireSessionsForOtherPrograms(run, ports);
    if (!canIsolate(missing)) acceptUnisolated({ cwd, env, lang, command: `rein team resume ${run.run}` }, missing);
    installedOpencode({ cwd, provider: member.model!.split('/')[0]!, env, lang });
  } catch (err) {
    return (err as Error).message;
  }
  return folderRefusal(run, member, missing);
}

/**
 * What a command checks of members on opencode before it starts them: each with why it may not start, or with undefined.
 * A provider is asked about once. `command` is what the person runs to be asked. With `printCmd` no server starts and
 * nothing is asked.
 */
async function checkStarts(
  run: TeamRun,
  members: readonly RunMember[],
  ports: TeamPorts,
  { command, printCmd }: { command: string; printCmd: boolean },
  allow: (options: AllowOptions) => Promise<void>,
  reasons: () => Reason[],
): Promise<Map<string, string | undefined>> {
  const checked = new Map<string, string | undefined>();
  if (!members.length) return checked;
  const missing = reasons();
  const providers = new Map<string, Promise<void>>();
  const askOnce = (member: RunMember): Promise<void> => {
    const provider = member.model!.split('/')[0]!;
    const asked = providers.get(provider) ?? askFor(run, member.model!, command, missing, ports, allow);
    providers.set(provider, asked);
    return asked;
  };
  for (const member of members) {
    // The folder was made for one of the two, as the member's guards find too. A trial that ran out of time tells neither.
    const folder = unfinished(missing, recordedLang(run.options), command) ?? folderRefusal(run, member, missing);
    if (folder !== undefined) {
      checked.set(member.name, folder);
      continue;
    }
    try {
      requireSessionsForOtherPrograms(run, ports);
      if (!printCmd) await askOnce(member);
      checked.set(member.name, undefined);
    } catch (err) {
      checked.set(member.name, (err as Error).message);
    }
  }
  return checked;
}

/** What `rein team resume` checks of the members on opencode that are down, before anything starts. */
export async function checkOpencodeResume(
  run: TeamRun,
  catalog: PersonaCatalog,
  ports: TeamPorts,
  { printCmd = false }: { printCmd?: boolean } = {},
  allow: (options: AllowOptions) => Promise<void> = allowProvider,
  reasons: () => Reason[] = isolationReasons,
): Promise<Map<string, string | undefined>> {
  // A run that the resume refuses starts no server.
  refuseOlder(run);
  catalog = catalogFor(run, catalog);
  checkPersonas(run, catalog);
  const down = planResume(run, undefined, ports).members.flatMap(({ member, action }) => (action !== 'keep' && member.program !== undefined ? [member] : []));
  return checkStarts(run, down, ports, { command: `rein team resume ${run.run}`, printCmd }, allow, reasons);
}

/**
 * The same for `rein team add <name>` of a removed member on opencode, which fails whole, with the reason, when a check
 * does. Says what folder it gets if the sweep took its own; undefined for any other target.
 */
export async function prepareOpencodeRevival(
  run: TeamRun,
  target: string,
  opts: AddOptions,
  catalog: PersonaCatalog,
  ports: TeamPorts,
  allow: (options: AllowOptions) => Promise<void> = allowProvider,
  reasons: () => Reason[] = isolationReasons,
): Promise<{ ownRepository: boolean } | undefined> {
  catalog = catalogForAdd(run, target, catalog, ports.env);
  const latest = ports.runs.read(run.run);
  const resolved = resolveAddTarget(latest, target, opts, new Set(catalog.keys()), undefined, ports.now());
  if (resolved.kind !== 'revive' || resolved.member.program === undefined) return undefined;
  if (latest.stoppedAt) throw stoppedError(latest.run);
  const missing = reasons();
  const command = `rein team add ${target} --run ${latest.run}`;
  const checked = await checkStarts(latest, [resolved.member], ports, { command, printCmd: false }, allow, () => missing);
  const why = checked.get(resolved.member.name);
  // Already in the run's language.
  if (why !== undefined) throw refused(() => why);
  return { ownRepository: canIsolate(missing) };
}

/**
 * What `rein team refresh` checks of the members on opencode it names, before it stops any: one that could not start
 * again is left running. One that is down, or too busy to be restarted, is not in the answer: the refresh does not
 * restart it, even if it is free by then.
 */
export async function checkOpencodeRefresh(
  run: TeamRun,
  names: readonly string[],
  { all = false, force = false }: { all?: boolean; force?: boolean },
  ports: TeamPorts,
  allow: (options: AllowOptions) => Promise<void> = allowProvider,
  reasons: () => Reason[] = isolationReasons,
): Promise<Map<string, string | undefined>> {
  refuseOlder(run);
  const latest = ports.runs.read(run.run);
  const named = latest.stoppedAt ? [] : activeMembers(latest).filter((member) => member.program !== undefined && (all || names.includes(member.name)));
  // The others are not asked about: the refresh says itself why it leaves them.
  const there = named.filter((member) => {
    const probe = memberHost(member, ports).probe(member.host.id);
    if (probe !== 'running' || force) return probe !== 'absent';
    const state = openState(latest, member, ports);
    return state === 'idle' || state === 'error';
  });
  const command = `rein team refresh ${there.map((member) => member.name).join(' ')} --run ${latest.run}`;
  return checkStarts(latest, there, ports, { command, printCmd: false }, allow, reasons);
}
