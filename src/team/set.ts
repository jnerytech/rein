/**
 * `rein team set` (ADR 0010): changes the cost tier, the worktrees or the member limit of a running
 * team. The record is written under the run's lock and members whose model or effort changed restart
 * as `refresh` does; worktrees change for members new to the team only, and the limit counts from the
 * next `rein team add`, which only the user at a terminal may raise.
 */
import { RefusedError } from '../errors.js';
import { SNAPSHOT_FLAG } from '../claude-cli.js';
import { insideSession } from '../connection.js';
import { claudeBin } from '../launch.js';
import type { Message, Words } from '../message.js';
import { textsFor, type MenuTexts } from '../menu-texts.js';
import { DEFAULT_TIER, type Tier } from '../options.js';
import { pickTuning, type PersonaCatalog, type Tuning } from '../personas.js';
import { checkTeamAccount } from './account.js';
import { checkConnection } from './connection-check.js';
import { DYNAMIC_WARNING_THRESHOLD } from './definition.js';
import { realPorts, type TeamPorts } from './ports.js';
import { notRestarted, restartMembers, type RestartOutcome } from './refresh.js';
import { activeMembers, memberCwd, refuseOlder, stoppedMessage, type RunMember, type TeamRun } from './registry.js';
import { catalogTuning, type TuningOf } from './run-factory.js';
import { isLeadUp } from './run-state.js';
import { choosePlace, mayReadFolder, requireFolder, requirePlaces, runWorktreesDir, worktreeBase, type NoWorktrees } from './workspace.js';
import { refused } from '../say.js';
import { withPath } from '../terminal.js';
import { catalogFor, personasOf } from './repo-only.js';

export interface TeamChange {
  tier?: Tier;
  worktrees?: boolean;
}

/** `rein team set` and `edit` also change the member limit of a dynamic team, which `resume` does not. */
export interface TeamSetting extends TeamChange {
  max?: number;
}

/**
 * The member limit is the user's control over the lead, so only the user raises it, by the rule of the
 * quota limit (ADR 0013): refused inside a Claude Code session and with no terminal to answer in. A
 * recorded number that cannot be compared is not changed from there either.
 */
export function refuseRaise(before: unknown, max: number, command: string, words: MenuTexts['change'], who: Pick<TeamPorts, 'env' | 'ask'>): void {
  if (Number.isInteger(before) && max <= (before as number)) return;
  if (insideSession(who.env) || who.ask === undefined) throw new RefusedError(words.maxRefused(command));
}

/** The options that ask for `change` again, for the command a refusal gives the user. */
export function changeFlags(change: TeamSetting): string {
  const flags = [`--max ${change.max}`];
  if (change.tier !== undefined) flags.push(`--tier ${change.tier}`);
  if (change.worktrees !== undefined) flags.push(change.worktrees ? '--worktrees' : '--no-worktrees');
  return flags.join(' ');
}

/** The cost warning of a start (`validateTeam`), for a limit raised past the threshold; undefined otherwise. */
export function raisedLimitWarning(before: number, max: number, problems: MenuTexts['problems']): string | undefined {
  // Not `max > before`: a record that holds no number is warned about too.
  if (max <= before) return undefined;
  return max > DYNAMIC_WARNING_THRESHOLD ? problems.highLimit(max) : undefined;
}

/** What a tier change did to the record. */
export interface Retuned {
  was: Tier;
  /** Active members whose model or effort changed, in the record's order. */
  members: RunMember[];
  lead: boolean;
  /** Removed members whose model or effort changed: they take it when brought back. */
  removed: string[];
  /** No session changed, removed members included. */
  unchanged: boolean;
  /** Every session has both values set by hand. */
  allPinned: boolean;
  /** Sessions whose persona is not in the catalog any more: their values are kept. */
  missing: string[];
}

/** Writes the model and effort on a session; false when it already has them. */
function writeTuning(session: { model?: string; effort?: string }, { model, effort }: Tuning): boolean {
  if (model === session.model && effort === session.effort) return false;
  if (model === undefined) delete session.model;
  else session.model = model;
  if (effort === undefined) delete session.effort;
  else session.effort = effort;
  return true;
}

/** Resolves every session of `run` in `tier` again, keeping what was set by hand. Changes `run`. */
export function retune(run: TeamRun, tier: Tier, catalog: PersonaCatalog, tuningOf: TuningOf): Retuned {
  const was = run.options.tier ?? DEFAULT_TIER;
  if (tier === DEFAULT_TIER) delete run.options.tier;
  else run.options.tier = tier;
  const missing: string[] = [];
  const changed = new Set<TeamRun['lead'] | RunMember>();
  // A member on another program has its own model: a cost tier picks Claude's.
  const sessions = [run.lead, ...run.members.filter((m) => m.program === undefined)];
  for (const s of sessions) {
    if (!catalog.has(s.persona)) {
      missing.push(s === run.lead ? 'lead' : (s as RunMember).name);
      continue;
    }
    if (writeTuning(s, pickTuning(s.pinned, tuningOf(s.persona, run.options.lang, tier)))) changed.add(s);
  }
  return {
    was,
    members: activeMembers(run).filter((m) => changed.has(m)),
    lead: changed.has(run.lead),
    removed: run.members.filter((m) => m.removedAt && changed.has(m)).map((m) => m.name),
    unchanged: changed.size === 0,
    allPinned: sessions.every((s) => s.pinned?.model !== undefined && s.pinned.effort !== undefined),
    missing,
  };
}

/**
 * Turns worktrees on or off for members new to the team. Each current member stays where it is, so
 * `options.worktrees` stays once a run has had worktrees. Changes `run`; refuses when the folder
 * cannot have them.
 */
export function switchWorktrees(run: TeamRun, on: boolean, ports: TeamPorts): void {
  const { worktrees } = run.options;
  if (!on) {
    if (worktrees) worktrees.newMembers = false;
    return;
  }
  if (worktrees) {
    // Before new members are sent to a disk that is not there (ADR 0005, section 9.4).
    requireFolder(run, runWorktreesDir(run, ports.env), ports);
    delete worktrees.newMembers;
    return;
  }
  const base = worktreeBase(run.cwd, true, ports.git);
  if ('reason' in base) {
    const why = textsFor(run.options.lang).change.noWorktrees;
    throw new RefusedError(why[base.reason as Exclude<NoWorktrees, 'off'>](run.cwd));
  }
  const place = choosePlace(run.run, run.options.lang, ports, { cwd: run.cwd, repo: base.repo, members: [], claude: run.options.profile?.dir });
  run.options.worktrees = { base: base.base, ...place };
}

/**
 * Restarts the members a tier change reached and says which. Returns the ones that are down, so they
 * take it when they start, and why others could not restart.
 */
export function restartRetuned(
  runId: string,
  members: RunMember[],
  words: MenuTexts['change'],
  catalog: PersonaCatalog,
  ports: TeamPorts,
): { down: string[]; failed: string[] } {
  const done = noRestarts();
  restartForTier(runId, members, words, catalog, ports, done);
  const { restarted, busy, down, failed, rest } = done;
  if (restarted.length) ports.out.info(words.restarted(restarted.join(', ')));
  if (busy.length) ports.out.info(words.busy(`rein team refresh ${busy.join(' ')}`, busy.join(', ')));
  if (rest.length) failed.push(words.notTried(rest.join(', ')));
  return { down, failed };
}

/** The members a tier change reached, by what became of each; `failed` says why, and `rest` were not reached. */
interface Restarts {
  restarted: string[];
  busy: string[];
  down: string[];
  failed: string[];
  rest: string[];
}

const noRestarts = (): Restarts => ({ restarted: [], busy: [], down: [], failed: [], rest: [] });

/** `restartRetuned` without a word of it: `done` is written as each member is reached, so it holds also when something unexpected ends this. */
function restartForTier(runId: string, members: RunMember[], words: MenuTexts['change'], catalog: PersonaCatalog, ports: TeamPorts, done: Restarts): void {
  if (members.length === 0) return;
  if (ports.claudeSupports(SNAPSHOT_FLAG) === undefined) {
    done.failed.push(words.noClaude(claudeBin(ports.env)));
    return;
  }
  done.rest = members.map((m) => m.name);
  const report = (name: string, outcome: RestartOutcome) => {
    done.rest = done.rest.filter((other) => other !== name);
    if (outcome.kind === 'restarted') done.restarted.push(name);
    else if (outcome.kind === 'busy') done.busy.push(name);
    else if (outcome.kind === 'failed') done.failed.push(outcome.refused);
    // `down`, or removed meanwhile.
    else done.down.push(name);
  };
  restartMembers(runId, members, false, catalog, report, ports);
}

/** `rein team set`, worded in the run's language. */
export function setTeam(run: TeamRun, change: TeamSetting, catalog: PersonaCatalog, ports: TeamPorts = realPorts()): void {
  refuseOlder(run);
  catalog = catalogFor(run, catalog, personasOf(run));
  // Before the tier is written, and before a member is stopped (ADR 0012, section 10).
  if (change.tier !== undefined) checkRestarts(run, ports);
  const tuningOf = catalogTuning(catalog, ports);
  let maxBefore: number | undefined;
  // One write, so a change that is refused leaves the others unmade too.
  const { run: latest, result: retuned } = ports.runs.update(run.run, (latest) => {
    if (latest.stoppedAt) throw refused(stoppedMessage(latest.run));
    if (change.max !== undefined) {
      const texts = textsFor(latest.options.lang).change;
      const { dynamic } = latest.options;
      if (!dynamic) throw new RefusedError(texts.notDynamic(latest.run));
      // Against the number under the lock, so two commands at once cannot go around the check.
      refuseRaise(dynamic.max, change.max, `rein team set ${changeFlags(change)} --run ${latest.run}`, texts, ports);
      maxBefore = dynamic.max;
      dynamic.max = change.max;
    }
    if (change.worktrees !== undefined) switchWorktrees(latest, change.worktrees, ports);
    if (change.tier === undefined) return undefined;
    const result = retune(latest, change.tier, catalog, tuningOf);
    // The members that are to restart: one that could not start again refuses the whole change (ADR 0005, section 9.4).
    requirePlaces(latest, result.members, ports);
    return result;
  });
  const texts = textsFor(latest.options.lang);
  // Outside the lock: restarting a member takes seconds.
  if (retuned && retuned.members.length > 1) ports.out.info(texts.refresh.restarting(false));
  const tier = retuned && { tier: change.tier!, retuned, restarts: noRestarts() };
  const max = change.max === undefined ? undefined : { now: change.max, was: maxBefore! };
  let isCutShort = true;
  try {
    if (tier) restartForTier(latest.run, tier.retuned.members, texts.change, catalog, ports, tier.restarts);
    isCutShort = false;
  } finally {
    // Also when something unexpected ends the restarts: the record has the change, and these were restarted.
    ports.out.show(setMessage(latest, { tier, worktrees: change.worktrees, max, isCutShort, isLeadUp: isLeadUp(latest, ports) }, texts.teamSet));
    const warning = max && raisedLimitWarning(max.was, max.now, texts.problems);
    if (warning) ports.out.show({ mark: 'attention', title: warning });
  }
  if (!tier) return;
  const { failed, rest } = tier.restarts;
  if (failed.length) throw notRestarted(latest, failed, rest);
}

/** What a new tier asks of the account and of the folders, looked at before anything is written. */
function checkRestarts(run: TeamRun, ports: TeamPorts): void {
  checkTeamAccount(ports, { kind: 'other', cwd: run.cwd, lang: run.options.lang, run });
  // The files of each member's folder too: a stop there must leave the record as it was.
  // One whose worktree rein runs no git in is left out: the restart refuses it, and says why.
  for (const member of activeMembers(run)) if (mayReadFolder(run, member, ports)) checkConnection(ports, memberCwd(run, member), run.options.lang, run.options.network, run.options.repoOnly);
}

/** What a `rein team set` did, for its message. */
export interface SetDone {
  tier?: { tier: Tier; retuned: Retuned; restarts: Restarts };
  worktrees?: boolean;
  max?: { now: number; was: number };
  /** Something unexpected ended the restarts: no refusal follows that names the members not restarted. */
  isCutShort?: boolean;
  isLeadUp: boolean;
}

/** What `rein team set` shows: each thing that changed, what it means for who is in the team, and what is left to do. */
export function setMessage(run: TeamRun, { tier, worktrees, max, isCutShort, isLeadUp }: SetDone, t: MenuTexts['teamSet']): Message {
  const changed: Words[] = [];
  if (tier) changed.push(t.tier(run.run, tier.tier, tier.retuned.was));
  if (worktrees === false) changed.push(withPath((cwd) => t.worktreesOff(run.run, cwd), run.cwd));
  if (worktrees === true) changed.push(t.worktreesOn(run.run, run.options.worktrees!.base));
  if (max) changed.push(t.max(run.run, max.now, max.was));
  const [title = '', ...others] = changed;
  const leadUp = tier?.retuned.lead ? t.leadTier : t.leadKeeps;
  const lead = { say: isLeadUp ? leadUp : t.leadDown, commands: [`rein team resume ${run.run}`] };
  return {
    mark: 'done',
    title,
    text: [...others, ...(tier ? tierText(run, tier, t) : []), ...(tier && isCutShort ? cutShortText(tier.restarts, t) : []), ...foldersText(run, worktrees, t), ...limitText(run, max?.now, t)],
    next: [...(tier ? busyNext(run, tier.restarts.busy, t) : []), lead],
  };
}

/** Whom the new tier reached. */
function tierText(run: TeamRun, { retuned, restarts }: NonNullable<SetDone['tier']>, t: MenuTexts['teamSet']): string[] {
  const later = new Set([...restarts.down, ...retuned.removed]);
  const down = run.members.map((m) => m.name).filter((name) => later.has(name));
  return [
    ...(restarts.restarted.length ? [t.restarted(restarts.restarted.join(', '))] : []),
    ...(down.length ? [t.down(down.join(', '))] : []),
    ...(retuned.missing.length ? [t.missingPersona(retuned.missing.join(', '))] : []),
    ...(retuned.unchanged ? [retuned.allPinned ? t.pinned : t.unchanged] : []),
  ];
}

/** Why some members were not restarted, and the ones rein did not get to: the first of these may be stopped. */
const cutShortText = ({ failed, rest }: Restarts, t: MenuTexts['teamSet']): string[] => [...failed, ...(rest.length ? [t.notReached(rest.join(', '))] : [])];

const busyNext = (run: TeamRun, busy: readonly string[], t: MenuTexts['teamSet']): NonNullable<Message['next']> => {
  const command = `rein team refresh ${busy.join(' ')} --run ${run.run}`;
  return busy.length ? [{ say: t.busy(busy.join(', ')), commands: [command] }, { say: t.busyNow, commands: [`${command} --force`] }] : [];
};

/** What turning worktrees off or on for new members means for the others. */
function foldersText(run: TeamRun, on: boolean | undefined, t: MenuTexts['teamSet']): string[] {
  if (on === undefined) return [];
  if (on) return [t.stay];
  const keep = activeMembers(run).filter((m) => m.worktree).map((m) => m.name);
  return keep.length ? [t.keep(keep)] : [];
}

function limitText(run: TeamRun, max: number | undefined, t: MenuTexts['teamSet']): string[] {
  const active = activeMembers(run).length;
  return max !== undefined && active > max ? [t.maxBelow(active, max)] : [];
}
