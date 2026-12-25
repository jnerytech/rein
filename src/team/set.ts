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
import { textsFor, type MenuTexts } from '../menu-texts.js';
import { DEFAULT_TIER, type Tier } from '../options.js';
import { pickTuning, type PersonaCatalog } from '../personas.js';
import { namesWorktreesDir } from '../shared/run-record.js';
import { checkTeamAccount } from './account.js';
import { checkConnection } from './connection-check.js';
import { DYNAMIC_WARNING_THRESHOLD } from './definition.js';
import { realPorts, type TeamPorts } from './ports.js';
import { restartMembers, type RestartOutcome } from './refresh.js';
import { activeMembers, memberCwd, refuseOlder, stoppedMessage, type RunMember, type TeamRun } from './registry.js';
import { catalogTuning, type TuningOf } from './run-factory.js';
import { choosePlace, mayReadFolder, requireFolder, requirePlaces, runWorktreesDir, worktreeBase, type NoWorktrees } from './workspace.js';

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
  return max > DYNAMIC_WARNING_THRESHOLD && !(max <= before) ? `rein: ${problems.highLimit(max)}` : undefined;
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

/** Resolves every session of `run` in `tier` again, keeping what was set by hand. Changes `run`. */
export function retune(run: TeamRun, tier: Tier, catalog: PersonaCatalog, tuningOf: TuningOf): Retuned {
  const was = run.options.tier ?? DEFAULT_TIER;
  if (tier === DEFAULT_TIER) delete run.options.tier;
  else run.options.tier = tier;
  const missing: string[] = [];
  const changed = new Set<TeamRun['lead'] | RunMember>();
  const sessions = [run.lead, ...run.members];
  for (const s of sessions) {
    if (!catalog.has(s.persona)) {
      missing.push(s === run.lead ? 'lead' : (s as RunMember).name);
      continue;
    }
    const { model, effort } = pickTuning(s.pinned, tuningOf(s.persona, run.options.lang, tier));
    if (model === s.model && effort === s.effort) continue;
    changed.add(s);
    if (model === undefined) delete s.model;
    else s.model = model;
    if (effort === undefined) delete s.effort;
    else s.effort = effort;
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
  // An older record stays readable by the rein that made it: it names no folder, and uses the one under the state folder.
  const oldRecord = !namesWorktreesDir(run);
  const { dir, ...place } = choosePlace(run.run, run.options.lang, ports, { cwd: run.cwd, repo: base.repo, members: [], claude: run.options.profile?.dir, oldRecord });
  run.options.worktrees = { base: base.base, ...(oldRecord ? {} : { dir }), ...place };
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
  if (members.length === 0) return { down: [], failed: [] };
  if (ports.claudeSupports(SNAPSHOT_FLAG) === undefined) {
    return { down: [], failed: [`${claudeBin(ports.env)} does not run, so no member was restarted.`] };
  }
  const restarted: string[] = [];
  const busy: string[] = [];
  const down: string[] = [];
  const failed: string[] = [];
  const report = (name: string, outcome: RestartOutcome) => {
    if (outcome.kind === 'restarted') restarted.push(name);
    else if (outcome.kind === 'busy') busy.push(name);
    else if (outcome.kind === 'failed') failed.push(outcome.refused);
    // `down`, or removed meanwhile.
    else down.push(name);
  };
  const rest = restartMembers(runId, members, false, catalog, report, ports);
  if (restarted.length) ports.out.info(words.restarted(restarted.join(', ')));
  if (busy.length) ports.out.info(words.busy(`rein team refresh ${busy.join(' ')}`, busy.join(', ')));
  if (rest.length) failed.push(`not tried: ${rest.join(', ')} (fix tmux and run rein team refresh again)`);
  return { down, failed };
}

/** `rein team set`, worded in the run's language. */
export function setTeam(run: TeamRun, change: TeamSetting, catalog: PersonaCatalog, ports: TeamPorts = realPorts()): void {
  refuseOlder(run);
  // Before the tier is written, and before a member is stopped (ADR 0012, section 10).
  if (change.tier !== undefined) {
    checkTeamAccount(ports, { kind: 'other', cwd: run.cwd, lang: run.options.lang, run });
    // The files of each member's folder too: a stop there must leave the record as it was.
    // One whose worktree rein runs no git in is left out: the restart refuses it, and says why.
    for (const member of activeMembers(run)) if (mayReadFolder(run, member, ports)) checkConnection(ports, memberCwd(run, member), run.options.lang, run.options.network);
  }
  const tuningOf = catalogTuning(catalog, ports);
  let maxBefore: number | undefined;
  // One write, so a change that is refused leaves the others unmade too.
  const { run: latest, result: retuned } = ports.runs.update(run.run, (latest) => {
    if (latest.stoppedAt) throw new RefusedError(stoppedMessage(latest.run));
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
  const words = textsFor(latest.options.lang).change;
  const say = (line: string) => ports.out.info(line);
  let failed: string[] = [];
  if (retuned) {
    say(words.tier(latest.run, change.tier!, retuned.was));
    if (retuned.missing.length) say(words.missingPersona(retuned.missing.join(', ')));
    // Outside the lock: restarting a member takes seconds.
    const restart = restartRetuned(latest.run, retuned.members, words, catalog, ports);
    failed = restart.failed;
    const later = new Set([...restart.down, ...retuned.removed]);
    if (later.size) say(words.down(latest.members.map((m) => m.name).filter((name) => later.has(name)).join(', ')));
    if (retuned.lead) say(words.leadTier);
    if (retuned.unchanged) say(retuned.allPinned ? words.pinned : words.unchanged);
  }
  if (change.worktrees === false) {
    const keep = activeMembers(latest).filter((m) => m.worktree).map((m) => m.name);
    say([words.worktreesOff(latest.run, latest.cwd), ...(keep.length ? [words.worktreesKept(keep.join(', '))] : [])].join(' '));
  }
  if (change.worktrees === true) say(words.worktreesOn(latest.run, latest.options.worktrees!.base));
  if (change.max !== undefined) {
    say(words.max(latest.run, change.max, maxBefore!));
    const active = activeMembers(latest).length;
    if (active > change.max) say(words.maxBelow(active, change.max));
    const warning = raisedLimitWarning(maxBefore!, change.max, textsFor(latest.options.lang).problems);
    if (warning) ports.out.warn(warning);
  }
  // Its prompt and its settings were built when it started: rein does not tell it.
  say(words.leadKeeps);
  if (failed.length) throw new RefusedError(failed.join('\n'));
}
