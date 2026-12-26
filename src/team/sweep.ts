import { existsSync } from 'node:fs';
import { insideSession } from '../connection.js';
import { plain } from '../fs-util.js';
import { textsFor } from '../menu-texts.js';
import { openState } from './member-row.js';
import type { TeamPorts } from './ports.js';
import type { ReadRun, RunMember, TeamRun } from './registry.js';
import { discardDoubt, keepWorktreesIgnored, ownWorktree, placeState, whyUnavailable, worktreeSpec, type Unavailable } from './workspace.js';
import type { Git } from '../git-port.js';
import { discard, inWorktree, isForgotten, remove, reset, state, type WorktreeSpec, type WorktreeState } from './worktree.js';

/**
 * The sweep (ADR 0005, section 4 and step 4): looks at each member's worktree and, without losing
 * work, resets it to the base after its branch was merged, removes it when its member is leaving, or
 * keeps it and says what is there. The checks only read, so they run outside the run's lock; the reset,
 * the removal and the discard run inside it, one member at a time, to keep each lock short.
 * A worktree whose disk is not mounted is not a deleted one (section 9.4): it is kept, and only
 * `--discard` drops it.
 */

export interface SweepOptions {
  /** Record names of the members to look at (`findMember` resolves what the user typed). Default: every member with a worktree. */
  members?: string[];
  /** Every member is leaving (`stop`, `prune`): a merged worktree is removed, not reset. A removed member always leaves. */
  leaving?: boolean;
  /** Removes the worktree and the branch even with work in them (`remove --discard`, `prune --discard`). */
  discard?: boolean;
  /** The worktrees the user said yes to deleting (see `confirmDiscard`); `discard` keeps the others it would ask about. */
  confirmed?: ReadonlySet<string>;
  /**
   * The record the caller decided on, when it read it before the sweep. A worktree stays if since then its run was
   * resumed, or its member added, removed or brought back. Default: the record the sweep reads.
   */
  asRead?: TeamRun;
  /** Only decides: nothing is changed or printed. */
  dryRun?: boolean;
  /** Default: the ports' git. */
  git?: Git;
}

/** What happened to one member's worktree. */
export type SweepOutcome =
  /** The branch and its files moved to the base; the worktree stays. */
  | 'reset'
  /** Merged, clean, and already at the base: nothing to do. */
  | 'unchanged'
  /** The worktree and its branch are gone, after the merge. */
  | 'removed'
  /** The worktree and its branch are gone, with the work they held. */
  | 'discarded'
  /** Merged and clean, but its member is busy: the next sweep resets it. */
  | 'busy'
  /** Left as it is: work in progress, work that is not merged, or a git failure (`note`). */
  | 'kept';

export interface SweepEntry {
  member: string;
  path: string;
  branch: string;
  outcome: SweepOutcome;
  /** Work that only the worktree has: "3 commits not in main, 2 changed files". */
  work?: string;
  /** Why it was kept or could not be changed. */
  note?: string;
  /** The member is leaving, so a kept worktree is work that would have been lost. */
  leaving: boolean;
  /** Its folder was not available, so rein does not know what it holds. */
  away?: true;
  /** rein could not confirm that it is the member's worktree, so it did not look into it or change it. */
  refused?: true;
  /** Kept by `discard` for want of a yes: the branch it is on, empty for none (see `discardDoubt`). */
  unconfirmed?: string;
  /** A submodule, or the git folder one left behind, is why it was kept: the line says how to clean it by hand. */
  submodule?: true;
  /** The pid of a `busy` member's Claude Code that a signal stopped: it does not become idle by itself. */
  stuck?: number;
}

type Action = 'reset' | 'unchanged' | 'remove' | 'discard' | 'busy' | 'keep';

/** What the checks found for a member, before anything changes. */
interface Decision {
  member: RunMember;
  spec: WorktreeSpec;
  action: Action;
  leaving: boolean;
  /** The state the checks read; absent when the worktree is gone or could not be read. */
  checked?: WorktreeState;
  work?: string;
  note?: string;
  away?: true;
  refused?: true;
  unconfirmed?: string;
  submodule?: true;
  stuck?: number;
}

/** One yes is for one folder as it was shown: on another branch since, it is asked again. */
const confirmKey = (member: string, path: string, on: string): string => JSON.stringify([member, path, on]);

/** Said of a worktree `--discard` keeps because nobody said yes to it. */
const unconfirmedNote = (on: string): string => {
  const where = on ? `on ${plain(on)}` : 'on no branch';
  return `it is ${where}, outside rein's own folders or not on the member's branch, so --discard deletes it only after a yes in a terminal`;
};

/** What `discard` of `d` still needs a yes for, else undefined. */
function needsYes(d: Pick<Decision, 'member' | 'spec'>, run: TeamRun, ports: TeamPorts, git: Git, confirmed: SweepOptions['confirmed']): string | undefined {
  const on = discardDoubt(run, d.member.name, d.spec, ports, git);
  return on === undefined || confirmed?.has(confirmKey(d.member.name, d.spec.path, on)) ? undefined : on;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a worktree holds that the base does not: "3 commits not in main, 2 changed files, HEAD at 1a2b3c4". */
function describeWork(git: Git, spec: WorktreeSpec, found: WorktreeState): string | undefined {
  const parts: string[] = [];
  if (found.ahead) parts.push(`${plural(found.ahead, 'commit')} not in ${spec.base}`);
  else if (found.kind === 'commits') parts.push(`content not in ${spec.base}`);
  if (found.changes.length) parts.push(plural(found.changes.length, 'changed file'));
  parts.push(...(found.other ?? []));
  if (found.submodules.length) parts.push(`${plural(found.submodules.length, 'submodule')} checked out (${found.submodules.map(plain).join(', ')})`);
  if (found.kind === 'elsewhere') {
    // git is not run in a folder with a repository of its own.
    const head = spec.own ? undefined : inWorktree(git, spec, ['rev-parse', '--short', 'HEAD']);
    parts.push(`HEAD at ${head?.ok ? head.out.trim() : 'another commit'}, not on ${spec.branch}`);
  }
  return parts.length ? parts.join(', ') : undefined;
}

/**
 * An open session counts as idle only when Claude says so; one that is not open (stopped) counts as idle
 * too. The checks read the sessions once for the whole sweep (`live`); the steps under the lock ask again.
 */
function isIdle(ports: TeamPorts, run: TeamRun, member: RunMember, live?: ReadonlyMap<string, string>): boolean {
  const state = openState(run, member, ports, live);
  return state === undefined || state === 'idle';
}

/** `busy`, with the process to continue when the member's session is stopped rather than working. */
function busy(ports: TeamPorts, member: RunMember, live?: ReadonlyMap<string, string>): { action: 'busy'; stuck?: number } {
  const state = live ? live.get(member.session) : ports.claude.liveState(member.session);
  const pid = state === 'stuck' ? ports.claude.liveSessions().find((s) => s.name === member.session)?.pid : undefined;
  return { action: 'busy', ...(pid === undefined ? {} : { stuck: pid }) };
}

/** Said of a worktree whose folder is gone and that stays in the run. */
const GONE = 'its worktree is gone; rein team resume or add creates it again';
/** A member on another program is not brought back (ADR 0021), so nothing makes its folder again. */
const goneNote = (member: RunMember): string => (member.program === undefined ? GONE : `its worktree is gone; a member on another program is not brought back: rein team remove ${member.name} drops it`);

/** Said of a worktree the sweep keeps because it cannot tell that its folder was deleted. */
function awayNote(why: Unavailable): string {
  return `${whyUnavailable(why)}, so its worktree and branch stay${'mount' in why ? '; if that disk is gone for good, --discard drops them' : ''}`;
}

/** Said of a worktree discarded while its folder is not available: git's entry and the branch go, nothing on the disk does. */
const FILES_STAY = 'its files were not deleted: they stay on that disk';

/** Said of a worktree that is not removed because its member's session is open: its folder would go from under it. */
const SESSION_OPEN = 'its session is still open';

/**
 * Whether the member's session is closed. A session that was just stopped may take a moment to exit,
 * so this waits a little (`remove` and `stop` stop it first); one still open after that is not ours to pull the folder from.
 */
function sessionClosed(ports: TeamPorts, run: TeamRun, member: RunMember, live: ReadonlyMap<string, string>): boolean {
  // Closed already, by what the sweep read at its start: no need to ask again. Else it may be closing: ask until it has.
  if (openState(run, member, ports, live) === undefined) return true;
  for (let tries = 0; tries < 10; tries++) {
    if (openState(run, member, ports) === undefined) return true;
    ports.sleep(200);
  }
  return false;
}

/** `base` with what its worktree holds; when that cannot be read, with why and nothing `checked`. */
function readWorktree(git: Git, spec: WorktreeSpec, base: Decision): Decision {
  let found: WorktreeState;
  try {
    found = state(git, spec);
  } catch (err) {
    return { ...base, note: err instanceof Error ? err.message : String(err) };
  }
  const work = describeWork(git, spec, found);
  return { ...base, checked: found, work, ...(found.submodules.length ? { submodule: true as const } : {}) };
}

/** Removing or discarding takes the folder away, so only a member whose session is closed. */
function goes(from: Decision, action: 'remove' | 'discard', run: TeamRun, ports: TeamPorts, live: ReadonlyMap<string, string>): Decision {
  return sessionClosed(ports, run, from.member, live) ? { ...from, action } : { ...from, action: 'keep', note: SESSION_OPEN };
}

/** What `--discard` does with a worktree: it goes, or is kept for want of a yes. */
function dropped(from: Decision, run: TeamRun, ports: TeamPorts, git: Git, live: ReadonlyMap<string, string>, opts: SweepOptions): Decision {
  const on = needsYes(from, run, ports, git, opts.confirmed);
  return on === undefined ? goes(from, 'discard', run, ports, live) : { ...from, action: 'keep', note: unconfirmedNote(on), unconfirmed: on };
}

/** What becomes of a worktree whose state was read, without `--discard`. */
function decideMerged(read: Decision, found: WorktreeState, run: TeamRun, ports: TeamPorts, live: ReadonlyMap<string, string>): Decision {
  if (found.kind !== 'merged') return { ...read, action: 'keep' };
  if (read.leaving) return goes(read, 'remove', run, ports, live);
  // Its folder was deleted by hand: nothing to reset (git has no folder to run in); resume or add makes it again.
  if (found.folderMissing) return { ...read, note: goneNote(read.member) };
  if (!isIdle(ports, run, read.member, live)) return { ...read, ...busy(ports, read.member, live) };
  return { ...read, action: found.tip === found.base ? 'unchanged' : 'reset' };
}

/** Undefined when there is nothing to say or do: a removed member whose worktree and branch are gone (see `forget`). */
function decide(run: TeamRun, member: RunMember, spec: WorktreeSpec, ports: TeamPorts, git: Git, live: ReadonlyMap<string, string>, opts: SweepOptions): Decision | undefined {
  const leaving = Boolean(opts.leaving || opts.discard || member.removedAt);
  const base: Decision = { member, spec, leaving, action: 'keep' };
  const place = placeState(run, spec.path, ports);
  const away = place.state === 'unavailable';
  if (away) {
    // `stop` removes a merged worktree and its branch, and the record still names it: then nothing on the disk is rein's to keep.
    if (leaving && isForgotten(git, spec)) return undefined;
    if (!opts.discard) return { ...base, away, note: awayNote(place) };
  }
  // The folder first: it costs no git, and the branch only matters when the folder is gone.
  const cleaned = !away && !existsSync(spec.path) && !git(spec.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${spec.branch}`]).ok;
  // A removed member's record may still name it (one from before `forget`): it was cleaned when it was removed.
  if (cleaned && member.removedAt) return undefined;
  const why = ownWorktree(run, member.name, spec, ports, git);
  if (why) return { ...base, refused: true, note: why };
  if (cleaned) {
    // Gone already (removed by hand, or by an earlier sweep that was cut short): git's own list is cleaned.
    return leaving
      ? { ...base, action: 'remove' }
      : { ...base, note: goneNote(member) };
  }
  const read = readWorktree(git, spec, base);
  if (opts.discard) return dropped(read, run, ports, git, live, opts);
  return read.checked ? decideMerged(read, read.checked, run, ports, live) : read;
}

function entry(d: Decision, outcome: SweepOutcome, note?: string): SweepEntry {
  return {
    member: d.member.name,
    path: d.spec.path,
    branch: d.spec.branch,
    outcome,
    leaving: d.leaving,
    ...(d.work ? { work: d.work } : {}),
    ...((note ?? d.note) ? { note: note ?? d.note } : {}),
    ...(d.away ? { away: d.away } : {}),
    ...(d.refused ? { refused: d.refused } : {}),
    ...(d.unconfirmed !== undefined ? { unconfirmed: d.unconfirmed } : {}),
    ...(d.submodule ? { submodule: d.submodule } : {}),
    ...(d.stuck !== undefined ? { stuck: d.stuck } : {}),
  };
}

/** What the sweep would do, per member, as it would report it. */
const PLANNED: Record<Action, SweepOutcome> = {
  reset: 'reset',
  unchanged: 'unchanged',
  remove: 'removed',
  discard: 'discarded',
  busy: 'busy',
  keep: 'kept',
};

/**
 * A removed member whose worktree and branch are gone has nothing left to sweep: its record drops the
 * worktree, so later sweeps skip it at once, and keeps the folder (`workedIn`) where its conversations
 * are saved. A member that stays, or only stops, keeps it: `resume` and `add` make the worktree again from it.
 */
function forget(latest: TeamRun, name: string): void {
  const member = latest.members.find((m) => m.name === name);
  if (!member?.removedAt || !member.worktree) return;
  member.workedIn = member.worktree.cwd;
  delete member.worktree;
}

/** Said of a worktree the sweep leaves because its run was resumed or stopped after the sweep read it. */
const RESUMED = 'its run was resumed or stopped while the sweep ran; the worktree is as it was';

/** Said of a worktree the sweep leaves because `add` or `remove` changed its member after the sweep read it. */
const MEMBER_CHANGED = 'its member was removed or brought back while the sweep ran; the worktree is as it was';

/** Whether the record changed its state since the sweep read it: a resume may be making the worktrees the sweep decided to remove. */
function resumedSince(read: TeamRun, latest: TeamRun): boolean {
  return latest.resumedAt !== read.resumedAt || latest.stoppedAt !== read.stoppedAt;
}

/** Whether `add` or `remove` wrote the member since `read`: one brought back has its worktree again, or is being given it. */
function memberChanged(read: TeamRun, latest: TeamRun, name: string): boolean {
  const [then, now] = [read, latest].map((run) => run.members.find((m) => m.name === name));
  return then?.addedAt !== now?.addedAt || then?.removedAt !== now?.removedAt || then?.revivedAt !== now?.revivedAt;
}

function applyRemove(d: Decision, latest: TeamRun, git: Git): SweepEntry {
  // `remove` reads the worktree again, so a commit or a file that came after the checks keeps it.
  const done = remove(git, d.spec);
  if (done.removed && done.kept) {
    return entry({ ...d, work: 'a commit made while the sweep ran' }, 'kept', 'its worktree is removed, its branch keeps the commit; rein team resume or add recreates the worktree');
  }
  if (done.removed) {
    forget(latest, d.member.name);
    return entry(d, 'removed', done.warning);
  }
  if ('state' in done) return entry({ ...d, work: describeWork(git, d.spec, done.state) }, 'kept', 'it changed while the sweep ran');
  return entry({ ...d, submodule: done.submodule }, 'kept', done.error);
}

function applyDiscard(d: Decision, latest: TeamRun, ports: TeamPorts, git: Git, confirmed: SweepOptions['confirmed']): SweepEntry {
  // Again, under the lock: the member may have changed branch since the question.
  const on = needsYes(d, latest, ports, git, confirmed);
  if (on !== undefined) return entry({ ...d, unconfirmed: on }, 'kept', unconfirmedNote(on));
  // Asked right before git runs: the disk may have come back, or gone, since the checks.
  const stays = placeState(latest, d.spec.path, ports).state === 'unavailable';
  const done = discard(git, d.spec);
  if (!done.ok) return entry(d, 'kept', done.error);
  forget(latest, d.member.name);
  return entry(d, 'discarded', [stays ? FILES_STAY : d.note, done.warning].filter(Boolean).join('; ') || undefined);
}

function applyReset(d: Decision, latest: TeamRun, ports: TeamPorts, git: Git): SweepEntry {
  // The member may have started working since the checks; the reset only moves a branch that is still at the checked tip.
  const now = latest.members.find((m) => m.name === d.member.name) ?? d.member;
  if (!isIdle(ports, latest, now)) return entry({ ...d, ...busy(ports, now) }, 'busy');
  const done = reset(git, d.spec, d.checked!);
  return done.ok ? entry(d, 'reset') : entry(d, 'kept', done.reason);
}

/** Changes the worktree as `d` decided, inside the run's lock; every step checks again and fails instead of losing work. */
function apply(d: Decision, latest: TeamRun, ports: TeamPorts, git: Git, confirmed: SweepOptions['confirmed']): SweepEntry {
  // A session that opened since the checks (a resume) keeps its folder; a worktree that is gone has nothing to pull away.
  if ((d.action === 'remove' || d.action === 'discard') && existsSync(d.spec.path) && openState(latest, d.member, ports) !== undefined) {
    return entry(d, 'kept', SESSION_OPEN);
  }
  // Again, under the lock: the disk may have gone since the checks.
  if (d.action === 'reset' || d.action === 'remove') {
    const place = placeState(latest, d.spec.path, ports);
    if (place.state === 'unavailable') return entry(d, 'kept', awayNote(place));
  }
  // Again, under the lock, with the record as it is now.
  if (d.action === 'reset' || d.action === 'remove' || d.action === 'discard') {
    const why = ownWorktree(latest, d.member.name, d.spec, ports, git);
    if (why) return entry({ ...d, work: undefined, refused: true }, 'kept', why);
  }
  switch (d.action) {
    case 'remove':
      return applyRemove(d, latest, git);
    case 'discard':
      return applyDiscard(d, latest, ports, git, confirmed);
    case 'reset':
      return applyReset(d, latest, ports, git);
    default:
      return entry(d, PLANNED[d.action]);
  }
}

/** How to clean by hand a worktree that is kept because of a submodule. The member runs git in it: rein does not. */
function submoduleHint({ member, leaving }: SweepEntry): string {
  const first = 'commit and push what the submodule holds';
  return leaving
    ? `first ${first}; then rein team remove ${member} --discard (or rein team prune --discard) deletes the worktree, and what was not pushed with it`
    : `to free it, ask ${member} to ${first}, then empty the submodule's folder there, keeping the folder; this deletes what was not pushed`;
}

/** The line of a worktree that stays, with why and, for a submodule, how to clean it. */
function describeKept(e: SweepEntry, where: string): string {
  // Nothing was read of a worktree that is not available, or not confirmed as the member's, so it is not called work.
  if (e.away || e.refused || e.unconfirmed !== undefined) return `${e.member}: kept (${e.note}) in ${where}`;
  const what = e.work ? `${e.work}` : e.note ?? 'not changed';
  const why = e.work && e.note ? `; ${e.note}` : '';
  const how = e.submodule ? `; ${submoduleHint(e)}` : '';
  return `${e.member}: kept ${e.leaving ? 'unmerged work' : 'in progress'} (${what}${why}) in ${where}${how}`;
}

/** One line per worktree, for the lead to read. */
export function describeEntry(e: SweepEntry, base: string): string {
  const where = `${e.path} on ${e.branch}`;
  const note = e.note ? `; ${e.note}` : '';
  switch (e.outcome) {
    case 'reset':
      return `${e.member}: reset to ${base} (merged); its worktree stays`;
    case 'unchanged':
      return `${e.member}: already at ${base}`;
    case 'removed':
      return `${e.member}: removed its worktree and branch (merged)${note}`;
    case 'discarded': {
      const work = e.work ? ` with ${e.work}` : '';
      return `${e.member}: discarded its worktree and branch${work} (${where})${note}`;
    }
    case 'busy':
      return e.stuck === undefined
        ? `${e.member}: merged, but busy; a later sweep resets it`
        : `${e.member}: merged, but stuck (its process is stopped): kill -CONT ${e.stuck} lets it go on, and a later sweep resets it`;
    case 'kept':
      return describeKept(e, where);
  }
}

/**
 * Before `--discard` deletes anything, asks about the worktrees of run `id` that it does not delete on its own,
 * in a terminal that is not a Claude Code session, and returns the ones said yes to (`SweepOptions.confirmed`).
 */
export function confirmDiscard(id: string, ports: TeamPorts, members?: string[]): ReadonlySet<string> {
  const run = ports.runs.read(id);
  const asked = sweepRun(id, ports, { members, leaving: true, discard: true, dryRun: true }).filter((e) => e.unconfirmed !== undefined);
  if (!asked.length || !ports.ask || insideSession(ports.env)) return new Set();
  const t = textsFor(run.options.lang);
  const list = asked.map((e) => t.place.discardLine(plain(e.path), plain(e.unconfirmed!))).join('\n');
  if (!ports.ask(t.place.discardQuestion(list), t.connection.answerHint, t.connection.yesAnswers)) return new Set();
  return new Set(asked.map((e) => confirmKey(e.member, e.path, e.unconfirmed!)));
}

/** A worktree that is kept with something in it that would be lost, or that git refused to change. */
export function keptWork(entries: SweepEntry[]): SweepEntry[] {
  return entries.filter((e) => e.outcome === 'kept' && e.leaving);
}

/** Does what `d` decided, under the run's lock when it changes the disk; a failure keeps the worktree and says why. */
function carryOut(d: Decision, id: string, run: TeamRun, ports: TeamPorts, git: Git, { confirmed, asRead = run }: SweepOptions): SweepEntry {
  const needsLock = d.action === 'reset' || d.action === 'remove' || d.action === 'discard';
  try {
    if (!needsLock) return apply(d, run, ports, git, confirmed);
    return ports.runs.update(id, (latest) => {
      // A stop that came since the caller's read is no reason to keep: it sweeps the same way.
      if (resumedSince(run, latest) || latest.resumedAt !== asRead.resumedAt) return entry(d, 'kept', RESUMED);
      // Not called work: what the sweep read of the worktree may no longer be so.
      if (memberChanged(asRead, latest, d.member.name)) return entry({ ...d, work: undefined, refused: true }, 'kept', MEMBER_CHANGED);
      return apply(d, latest, ports, git, confirmed);
    }).result;
  } catch (err) {
    // Busy lock, a record that changed under us: the worktree is as it was.
    return entry(d, 'kept', err instanceof Error ? err.message : String(err));
  }
}

/**
 * Sweeps the worktrees of run `id`, prints one line for each (kept work to `warn`, the rest to `info`)
 * and returns what happened. A member without a worktree is skipped, and so is a run without worktrees.
 * A record from a newer rein is not touched: this rein cannot tell what it means.
 */
export function sweepRun(id: string, ports: TeamPorts, opts: SweepOptions = {}): SweepEntry[] {
  const run = ports.runs.read(id) as ReadRun;
  if (run.newer) {
    if (!opts.dryRun) ports.out.warn(`rein: run ${run.run} was written by a newer rein; its worktrees were not swept`);
    return [];
  }
  if (!run.options.worktrees) return [];
  if (!opts.dryRun) keepWorktreesIgnored(run, ports);
  const git = opts.git ?? ports.git;
  const wanted = opts.members ? new Set(opts.members) : undefined;
  const live = ports.claude.liveStates(); // Once for the sweep, not once per member.
  const decisions = run.members
    .filter((m) => !wanted || wanted.has(m.name))
    .flatMap((m) => {
      const spec = worktreeSpec(run, m, ports);
      if (!spec) return [];
      // Its commits are brought over first, so that the checks see them in the project's branch.
      const refused = spec.own && !opts.dryRun && spec.own.isOurs() ? spec.own.sync(git, openState(run, m, ports, live) === undefined) : undefined;
      const decision = decide(run, m, spec, ports, git, live, opts);
      if (!decision) return [];
      // What was not brought over is kept, and why is said.
      return [refused && decision.action === 'keep' ? { ...decision, note: decision.note ?? refused } : decision];
    });
  if (opts.dryRun) return decisions.map((d) => entry(d, PLANNED[d.action]));

  const entries: SweepEntry[] = [];
  for (const d of decisions) {
    const done = carryOut(d, id, run, ports, git, opts);
    entries.push(done);
    const line = describeEntry(done, d.spec.base);
    if (done.outcome === 'kept' && (done.leaving || done.note)) ports.out.warn(`rein: ${line}`);
    else ports.out.info(line);
  }
  return entries;
}
