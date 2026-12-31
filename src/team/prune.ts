import { recordedTexts } from '../menu-language.js';
import { confirm, multiselect } from '../clack.js';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { UsageError } from '../errors.js';
import { tildePath } from '../file-place.js';
import { plain, shellQuote } from '../fs-util.js';
import type { Message } from '../message.js';
import { ask, MenuCancelled, wordKeyHints } from '../prompts.js';
import { contextRoot, home as userHome } from '../locations.js';
import { MENU_TEXTS, type MenuTexts } from '../menu-texts.js';
import { goneProjectKey, projectKeyDir, projectPaths } from '../project.js';
import { formatCommand } from '../command.js';
import { timeAgo } from '../session-name.js';
import { assertReinPath, isRepoRunDir, REIN_DIR, prepareSelfIgnored, writeNew } from '../storage.js';
import { renderBoard } from '../templates.js';
import type { HostProbe } from '../shared/host-probe.js';
import { findTeam } from './definition.js';
import type { SessionHost } from './host.js';
import { isLeadSession, leadSessionId } from './lead-place.js';
import { isMemberSession, readsAsOwn } from './member-session.js';
import { openState } from './member-row.js';
import { memberHost, realPorts, type TeamPorts } from './ports.js';
import { resolveRunName } from './run-name.js';
import { isLeadUp, isOlder, isOpenInClaude } from './run-state.js';
import { boardPath, LAST_REIN_FOR_OLDER, olderCanResume, RunBusyError, runDir, runWorkDir, sameProject, type ReadRun, type RunMember, type TeamRun } from './registry.js';
import { allInBase, showSwept, swept } from './sweep-view.js';
import { confirmDiscard, keptWork, sweepRun, type SweepEntry } from './sweep.js';
import { inOwnFolder, leftFolders, removeRunFolder, repoRootOf, worktreesDir } from './workspace.js';
import { saidIn, usage } from '../say.js';

export type PruneState = 'stopped' | 'resumable' | 'running' | 'older';

export interface PruneEntry {
  run: TeamRun;
  state: PruneState;
  /** The latest of startedAt, resumedAt and stoppedAt. */
  lastActivity: Date;
  /** Host sessions of members whose program has exited (a tmux pane kept by remain-on-exit): closed with the run. */
  dead: string[];
}

/*
 * A line about one run is in the language of its team, as `stop` and `remove` say theirs; the picker, the
 * question and the notes about no run in particular are in the command's (`texts`).
 */

/**
 * The question of `rein team prune` (spec output-texts, screen 8): the teams that go, what that does and keeps, and the
 * question last.
 */
export function confirmQuestion(entries: PruneEntry[], discard: boolean, texts: MenuTexts, home: string = userHome()): string {
  const t = texts.prune;
  const dead = entries.reduce((sum, e) => sum + e.dead.length, 0);
  const rows = entries.map((e) => ({
    name: plain(e.run.run),
    folder: plain(tildePath(e.run.cwd, home)),
    older: isOlder(e.run) && olderCanResume(e.run.schemaVersion ?? 0) ? t.stillResumes(LAST_REIN_FOR_OLDER) : undefined,
  }));
  const widest = (column: 'name' | 'folder'): number => Math.max(...rows.map((row) => row[column].length));
  const list = rows.map((row) => {
    const where = row.older ? `${row.folder.padEnd(widest('folder'))}   ${row.older}` : row.folder;
    return `  ${row.name.padEnd(widest('name'))}  ${where}`;
  });
  return [
    t.toDelete(entries.length),
    '',
    ...list,
    '',
    t.afterThis(entries.length),
    ...(dead ? [t.closes(dead)] : []),
    t.whatStays(!discard),
    discard ? t.workDeleted : t.workKept,
    '',
    t.deleteThem(entries.length),
  ].join('\n');
}

/** Why a run with something up cannot be pruned: prune never kills a live program. */
export const runningHint = (run: TeamRun, texts: MenuTexts): string => texts.prune.isUp(texts.prune.stopFirst(run.run));

function lastActivity(run: TeamRun): Date {
  const times = [run.startedAt, run.resumedAt, run.stoppedAt].filter((t): t is string => Boolean(t));
  return new Date(Math.max(...times.map((t) => new Date(t).getTime())));
}

/**
 * A member's host session; one in a host this rein lacks counts as running, since it may be. A session of
 * the member's name that is not the member counts as none, as `probeLead` does for the lead: it is not
 * rein's to close, and rein says in one line that it left it running rather than ignore it in silence.
 */
function probeOf(run: TeamRun, member: RunMember, ports: TeamPorts): HostProbe {
  try {
    const host = memberHost(member, ports);
    const found = host.probe(member.host.id);
    // A session of the member's name whose command was read and is not the member's counts as none; a doubtful
    // read keeps the probe's answer, so a team at work is never offered for deletion over a blip (readsAsOwn).
    if (found !== 'absent' && !readsAsOwn(host, member.host.id, (commands) => isMemberSession(run.run, member.name, commands))) {
      ports.out.warn(`rein: ${recordedTexts(run.options).leadTmux.memberLeftAlone(member.name, member.host.id)}`);
      return 'absent';
    }
    return found;
  } catch (err) {
    if (err instanceof UsageError) return 'running';
    throw err;
  }
}

/** Asks a member's host once: a later question about the same member in the same pass reuses the answer. */
type Probe = (member: RunMember) => HostProbe;

function probeOnce(run: TeamRun, ports: TeamPorts): Probe {
  const seen = new Map<RunMember, HostProbe>();
  return (member) => {
    const probe = seen.get(member) ?? probeOf(run, member, ports);
    seen.set(member, probe);
    return probe;
  };
}

const probeLead = (run: TeamRun, ports: TeamPorts): HostProbe => {
  const id = leadSessionId(run.run);
  const found = ports.host.probe(id);
  // As in probeOf: a look-alike that was read counts as none; a doubtful read keeps the lead's probe answer.
  return found !== 'absent' && !readsAsOwn(ports.host, id, (commands) => isLeadSession(run.run, commands)) ? 'absent' : found;
};

/**
 * The host sessions of members whose program has exited. Removed members count on purpose, here
 * and in `stateOf`: `remove` stops a member's session, but one left behind is still rein's.
 */
function deadSessions(run: TeamRun, probe: Probe, lead: HostProbe): string[] {
  const members = run.members.filter((m) => probe(m) === 'exited').map((m) => m.host.id);
  return lead === 'exited' ? [...members, leadSessionId(run.run)] : members;
}

/**
 * Running while its lead is open, in tmux or for Claude Code, or a member's program runs, even after `stop` marked it
 * stopped. A session whose program exited does not count: it closes with the run. One that the host does not find counts
 * while Claude Code has it open: it may be on a tmux server that rein does not know of (ADR 0002).
 */
function stateOf(run: TeamRun, ports: TeamPorts, probe: Probe = probeOnce(run, ports), lead: HostProbe = probeLead(run, ports), live?: ReadonlyMap<string, string>): PruneState {
  // Its record names no session rein could ask about (ADR 0008).
  if (isOlder(run)) return 'older';
  // A member on another program may run on after its pane is gone.
  const isUp = (m: RunMember): boolean => probe(m) === 'running' || (m.program === undefined ? isOpenInClaude(run, m.session, ports, live) : openState(run, m, ports) !== undefined);
  const up = isLeadUp(run, ports, live, lead) || run.members.some(isUp);
  if (up) return 'running';
  return run.stoppedAt ? 'stopped' : 'resumable';
}

/** "2 dead sessions", or nothing. */
const deadNote = (dead: string[], texts: MenuTexts): string[] => (dead.length ? [texts.prune.dead(dead.length)] : []);

/**
 * The shape of a run id, `<folder>-<team>-NN`, where older runs keep their folder's raw name
 * (spaces, accents, a leading dot). A path is refused before reading; the store refuses any id
 * that leaves its folder (`assertSafeRunId`).
 */
const RUN_ID = /^[^/\\\0-][^/\\\0]*-\d+$/;

/** `live` is the open sessions by name, when the caller already read them for several runs. */
export function pruneEntry(run: TeamRun, ports: TeamPorts, live?: ReadonlyMap<string, string>): PruneEntry {
  const probe = probeOnce(run, ports);
  const lead = probeLead(run, ports);
  const state = stateOf(run, ports, probe, lead, live);
  return { run, state, lastActivity: lastActivity(run), dead: state === 'running' ? [] : deadSessions(run, probe, lead) };
}

/** This folder's runs (see `sameProject`), or every run without `cwd`; least recently active first. */
export function pruneCandidates(cwd: string | undefined, ports: TeamPorts = realPorts()): PruneEntry[] {
  const live = ports.claude.liveStates();
  return ports.runs
    .list()
    .filter((r) => cwd === undefined || sameProject(r.cwd, cwd))
    .map((r) => pruneEntry(r, ports, live))
    .sort((a, b) => a.lastActivity.getTime() - b.lastActivity.getTime());
}

/** "imgx-old-01 · stopped · 3 d ago · 2 dead sessions", with the folder after the run when `withFolder`. */
function describeRun(entry: PruneEntry, now: Date, withFolder: boolean, texts: MenuTexts, home: string = userHome()): string {
  const folder = withFolder ? [tildePath(entry.run.cwd, home)] : [];
  return [entry.run.run, ...folder, texts.prune.states[entry.state], timeAgo(entry.lastActivity, now, texts.ago), ...deadNote(entry.dead, texts)].join(' · ');
}

/**
 * Why worktrees keep a run: the members whose work does (`working`), those with nothing to merge but a folder off its
 * branch (`offBranch`), and those rein did not look into (git could not be read, their disk is not mounted), for which
 * `--discard` is not the first way out.
 */
function whyHeld(held: SweepEntry[], texts: MenuTexts): { working: string[]; offBranch: string[]; unread: SweepEntry[] } {
  const unread = held.filter((e) => e.unconfirmed !== undefined || (!e.work && e.note));
  const read = held.filter((e) => !unread.includes(e));
  const offBranch = read.filter((e) => allInBase(e, texts.sweep));
  return {
    working: read.filter((e) => !offBranch.includes(e)).map((e) => e.member),
    offBranch: offBranch.map((e) => e.member),
    unread,
  };
}

/**
 * What to do by hand for a run whose project is gone for good: with no repository to confirm a member's
 * worktree, `--discard` keeps the run while the folder is there. A folder is named only where rein puts one,
 * since a member can write the record and the user would delete what it says.
 */
function byHand(run: TeamRun, ports: TeamPorts): string {
  const texts = recordedTexts(run.options);
  const left = run.members.flatMap((m) => (m.worktree && ports.folderExists(m.worktree.root) ? [{ name: m.name, root: m.worktree.root }] : []));
  if (!left.length) return '';
  const repo = repoRootOf(run.cwd, ports);
  const named = left.every((m) => inOwnFolder(run, m.name, m.root, repo, ports.env));
  const what = named ? left.map((m) => plain(m.root)).join(texts.prune.and) : texts.prune.worktreesOf(left.map((m) => plain(m.name)).join(', '));
  return texts.prune.byHand(what);
}

/**
 * A project folder that is not found may be on a disk that is only away, so without `--discard` its
 * runs stay (ADR 0005, section 9.4). The run's folder can be gone with the repository still there, a
 * subfolder of it that was deleted: while the run's branches can be read, the sweep decides as always.
 */
function projectAway(run: TeamRun, ports: TeamPorts, discard: boolean | undefined): string | undefined {
  const texts = recordedTexts(run.options);
  // An older record names no worktree, and prune leaves them all (ADR 0008).
  if (discard || isOlder(run) || ports.folderExists(run.cwd)) return undefined;
  const branches = ports.git(repoRootOf(run.cwd, ports), ['for-each-ref', '--count=1', '--format=%(refname)', `refs/heads/rein/${run.run}/`]);
  if (branches.ok && branches.out.trim() !== '') return undefined;
  return texts.prune.projectAway(plain(run.cwd), run.run, byHand(run, ports));
}

/**
 * What prune leaves of a run from an older rein, whose record says nothing of its folders (ADR 0008): the user removes
 * it by hand. A new team does not take the run's name while its board folder is there.
 */
function leftByOlder(run: TeamRun, ports: TeamPorts): string | undefined {
  const texts = recordedTexts(run.options);
  const repo = run.cwd ? repoRootOf(run.cwd, ports) : undefined;
  const folders = repo === undefined ? [worktreesDir(run.run, ports.env)] : [...leftFolders(run.run, repo, ports.env, run.cwd, (why) => ports.out.warn(`rein: ${why}`)), join(repo, REIN_DIR, 'runs', run.run)];
  const branches = repo === undefined ? undefined : ports.git(repo, ['for-each-ref', '--count=1', '--format=%(refname)', `refs/heads/rein/${run.run}/`]);
  const left = [...folders.filter((folder) => ports.folderExists(folder)).map(plain), ...(branches?.ok && branches.out.trim() !== '' ? [texts.prune.branches(run.run)] : [])];
  return left.length ? texts.prune.leftBehind(run.run, left.join(', ')) : undefined;
}

/** What `--dry-run` says of a run: it would be deleted (and which sessions closed), or it is running or holds work and is skipped. */
function dryRunLine(entry: PruneEntry, now: Date, withFolder: boolean, ports: TeamPorts, discard: boolean | undefined, home?: string): string {
  const texts = recordedTexts(entry.run.options);
  const t = texts.prune;
  if (entry.state === 'running') return t.dryRunning(entry.run.run);
  if ((entry.run as ReadRun).newer) return t.dryNewer(entry.run.run);
  const away = projectAway(entry.run, ports, discard);
  if (away) return t.dryAway(entry.run.run, away);
  // With `--discard` too: what rein cannot confirm as a member's stays, and the real command says so.
  const kept = keptWork(sweepRun(entry.run.run, ports, { dryRun: true, leaving: true, discard }));
  if (kept.length) {
    const { working, offBranch, unread } = whyHeld(kept, texts);
    const holds = working.length ? t.dryHolds(working.join(', ')) : t.drySkipped;
    // The command to merge by hand names the run only when the first words do not.
    const named = working.length ? undefined : entry.run.run;
    const off = offBranch.length ? t.offBranch(offBranch.join(', '), offBranch.length, named) : '';
    const why = [holds, off, ...unread.map((e) => `${e.member}: ${e.note}`)].filter(Boolean).join('; ');
    return `${entry.run.run} ${why}`;
  }
  const closes = entry.dead.length ? t.closing(entry.dead.join(', ')) : '';
  return `${t.wouldDelete(describeRun(entry, now, withFolder, texts, home))}${closes}`;
}

/** The runs named on the command line, of any folder; one that is unknown or running is refused. */
export function namedRuns(ids: string[], ports: TeamPorts = realPorts(), cwd: string = process.cwd()): PruneEntry[] {
  return ids.map((given) => {
    const id = resolveRunName(given, ports.runs.list(), cwd, 'rein team prune', MENU_TEXTS.en.runName, (team) => findTeam(team, cwd) !== undefined);
    if (!RUN_ID.test(id)) throw usage((t) => t.teamErrors.notRunId(id));
    const run = ports.runs.read(id);
    if (run.run !== id) throw usage((t) => t.teamErrors.otherRunKept(id, run.run));
    const entry = pruneEntry(run, ports);
    if (entry.state === 'running') throw usage((t) => t.teamErrors.runIsRunning(id, entry.run.run));
    return entry;
  });
}

/**
 * Under the run's lock, right before its files go: keeps a run that came up since it was listed,
 * else closes its members' and its lead's sessions whose program exited, each only if still exited when closed
 * (`stopIfExited`): a live program is never killed. A host without it closes nothing; what was not
 * closed goes to `notClosed`, with how to close it.
 */
function keepOrCloseDead(run: TeamRun, ports: TeamPorts, closed: string[], notClosed: string[]): boolean {
  const texts = recordedTexts(run.options);
  const probe = probeOnce(run, ports);
  const lead = probeLead(run, ports);
  if (stateOf(run, ports, probe, lead) === 'running') return true;
  const close = (host: SessionHost, id: string): void => {
    if (host.stopIfExited?.(id)) closed.push(id);
    else notClosed.push(texts.prune.notClosed(id, host.describeStop(id).map(([bin, ...args]) => formatCommand(bin!, args)).join(' && ')));
  };
  for (const m of run.members) {
    if (probe(m) === 'exited') close(memberHost(m, ports), m.host.id);
  }
  if (lead === 'exited') close(ports.host, leadSessionId(run.run));
  if (notClosed.length === 0) for (const id of [leadSessionId(run.run), ...run.members.map((m) => m.host.id)]) ports.host.forget?.(id);
  return false;
}

/**
 * Deletes the task board folder a run recorded in the repository (`options.workDir`, ADR 0007,
 * section 8), but only when it is exactly `<root>/.rein/runs/<run>` and no link leads out of
 * `<root>`; any other folder stays, and one line says which and why.
 */
function removeWorkDir(run: TeamRun, ports: TeamPorts): void {
  const texts = recordedTexts(run.options);
  const dir = runWorkDir(run, ports.env);
  // The run's own folder next to its record goes with the run, so there is nothing more to do.
  if (dir === runDir(run.run, ports.env)) return;
  try {
    if (!isAbsolute(dir) || !isRepoRunDir(dir) || basename(dir) !== run.run) {
      throw new Error(texts.prune.notRunFolder(run.run));
    }
    assertReinPath(dirname(dirname(dirname(dir))), 'runs', run.run);
    rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    ports.out.warn(`rein: ${texts.prune.leftInPlace(dir, saidIn(err, texts))}`);
  }
}

/** The run's `board.md`, when it is in the run's own folder and no link leads out of the project. */
function ownBoard(run: TeamRun, ports: TeamPorts): string | undefined {
  const dir = runWorkDir(run, ports.env);
  const board = boardPath(run, ports.env);
  if (board !== join(dir, 'board.md')) return undefined;
  if (dir !== runDir(run.run, ports.env)) {
    if (!isAbsolute(dir) || !isRepoRunDir(dir) || basename(dir) !== run.run) return undefined;
    try {
      assertReinPath(dirname(dirname(dirname(dir))), 'runs', run.run);
    } catch {
      return undefined; // `removeWorkDir` leaves the folder, and says why.
    }
  }
  return lstatSync(board, { throwIfNoEntry: false })?.isFile() ? board : undefined;
}

/**
 * Keeps the run's board before its folder goes: copies it to the project's `boards/<run>.md`
 * (ADR 0011, section 2), never over another file, and returns where. A board nobody changed holds
 * nothing and is not kept. Throws when it cannot be written, so the run stays.
 */
function archiveBoard(run: TeamRun, ports: TeamPorts): string | undefined {
  const board = ownBoard(run, ports);
  if (board === undefined) return undefined;
  const text = readFileSync(board, 'utf8');
  if (text === renderBoard(contextRoot(run.cwd), run.options.lang, run.run, run.startedAt).text) return undefined;
  // A project folder that is gone gets nothing new in it: the board goes to the private folder.
  const archive = existsSync(run.cwd)
    ? projectPaths(run.cwd, ports.env, (line) => ports.out.warn(line)).boards
    : join(projectKeyDir(goneProjectKey(run.cwd, ports.env), ports.env), 'boards');
  const root = basename(dirname(archive)) === REIN_DIR ? dirname(dirname(archive)) : undefined;
  if (root !== undefined) prepareSelfIgnored(root, 'boards');
  else mkdirSync(archive, { recursive: true });
  // A run id is used again once its run is deleted, so the name may be taken.
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${run.run}.md` : `${run.run}.${n}.md`;
    if (root !== undefined) assertReinPath(root, 'boards', name);
    const file = join(archive, name);
    if (writeNew(file, text) || readFileSync(file, 'utf8') === text) return file;
  }
}

/** Why a run stays whose record a resume marked after it was listed: its sessions may not be up yet, and its worktrees are being made. */
function resumedSinceListed(listed: TeamRun, now: TeamRun): string | undefined {
  return now.resumedAt === listed.resumedAt ? undefined : recordedTexts(listed.options).prune.resumedMeanwhile(listed.run);
}

/**
 * Why `run` stays, once its members' worktrees were looked at and those with nothing to keep removed; undefined when it
 * may go. `entries` gets what became of each worktree, for the caller to say.
 */
function keptBecause(run: TeamRun, ports: TeamPorts, discard: boolean | undefined, entries: SweepEntry[]): string | undefined {
  const texts = recordedTexts(run.options);
  const t = texts.prune;
  // Members' worktrees first, while the record that names them exists (ADR 0005, section 4): work
  // that is not merged keeps the run, so `resume` can still reach it, unless `--discard` says drop it.
  // The run may have come up while the list or the question waited: its worktrees are then in use.
  if (stateOf(run, ports) === 'running') return t.keptUp(run.run, runningHint(run, texts));
  // A newer rein's record may name what this one cannot see, a worktree kept elsewhere among it, so it stays, `--discard` or not (ADR 0005, section 9.3).
  const now = ports.runs.read(run.run) as ReadRun;
  if (now.newer) return t.keptNewer(run.run);
  const resumed = resumedSinceListed(run, now);
  if (resumed) return resumed;
  const away = projectAway(run, ports, discard);
  if (away) return t.kept(run.run, away);
  const confirmed = discard ? confirmDiscard(run.run, ports) : undefined;
  entries.push(...sweepRun(run.run, ports, { leaving: true, discard, confirmed, asRead: run, quiet: true }));
  const held = keptWork(entries);
  if (!held.length) return undefined;
  const { working, offBranch, unread } = whyHeld(held, texts);
  const holds = working.length ? t.holdsWork(working.join(', '), run.run) : '';
  const named = working.length ? undefined : run.run;
  const off = offBranch.length ? t.offBranch(offBranch.join(', '), offBranch.length, named) : '';
  // Their reasons are in their rows, under this line.
  const left = unread.length ? t.leftAsIs(unread.map((e) => e.member).join(', '), unread.length) : '';
  const hand = discard && !ports.folderExists(run.cwd) ? byHand(run, ports) : '';
  return `${t.kept(run.run, [holds, off, left].filter(Boolean).join('; '))}${hand}`;
}

/** What deleting a run did: the sessions it closed, those it could not, and where the board went. */
interface Removal {
  closed: string[];
  notClosed: string[];
  archived?: string;
}

/** Deletes what rein made for `run`, under its lock; a run that came up or was resumed meanwhile stays, and why is returned. */
function removeRun(run: TeamRun, ports: TeamPorts, discard: boolean | undefined): Removal | string {
  const texts = recordedTexts(run.options);
  const done: Removal = { closed: [], notClosed: [] };
  const running = texts.prune.keptUp(run.run, runningHint(run, texts));
  let kept: string | undefined;
  // The board folder goes in the same lock as the record, so a new run cannot take the id in between (N9).
  const removed = ports.runs.remove(run.run, {
    force: false,
    keepIf: (now) => {
      kept = resumedSinceListed(run, now);
      if (kept === undefined && keepOrCloseDead(now, ports, done.closed, done.notClosed)) kept = running;
      if (kept !== undefined) return true;
      if (!discard) done.archived = archiveBoard(now, ports);
      removeWorkDir(now, ports);
      removeRunFolder(now, ports);
      return false;
    },
  });
  return removed ? done : (kept ?? running);
}

function sayPruned(run: TeamRun, { closed, notClosed, archived }: Removal, entries: readonly SweepEntry[], ports: TeamPorts): void {
  const texts = recordedTexts(run.options);
  showSwept(ports, { mark: 'done', title: texts.prune.deleted(run.run, closed) }, swept(entries, texts));
  const left = isOlder(run) ? leftByOlder(run, ports) : undefined;
  if (left) ports.out.warn(`rein: ${left}`);
  if (archived !== undefined) ports.out.info(texts.storage.archivedBoard(run.run, archived));
  for (const line of notClosed) ports.out.warn(`rein: ${line}`);
}

/** Deletes one run and says what became of it and of its worktrees; true when it went. */
function pruneRun(run: TeamRun, ports: TeamPorts, discard: boolean | undefined): boolean {
  const texts = recordedTexts(run.options);
  const entries: SweepEntry[] = [];
  let done: Removal | string;
  try {
    done = keptBecause(run, ports, discard, entries) ?? removeRun(run, ports, discard);
  } catch (err) {
    if (err instanceof MenuCancelled) throw err; // Ctrl+D at the question about its worktrees: nothing more is deleted.
    // One bad run (busy, gone, unreadable) is reported; the others are still deleted.
    done = err instanceof RunBusyError ? texts.prune.busy(run.run) : texts.prune.kept(run.run, saidIn(err, texts));
  }
  if (typeof done === 'string') {
    showSwept(ports, { mark: 'attention', title: done }, swept(entries, texts));
    return false;
  }
  sayPruned(run, done, entries, ports);
  return true;
}

/**
 * Deletes what rein made for each run: `<run>.json`, `<run>/` and `<run>.lock` (the store removes
 * them under the run's lock, which goes with it), its board folder in the repository, and its
 * members' sessions whose program exited. A changed board is archived first, unless `--discard`.
 * Nothing of Claude Code is touched: transcripts, ~/.claude.json and session titles stay. A run
 * that came up since it was listed is left alone.
 */
export function pruneRuns(runs: TeamRun[], ports: TeamPorts = realPorts(), opts: { discard?: boolean } = {}): string[] {
  const pruned: string[] = [];
  for (const run of runs) if (pruneRun(run, ports, opts.discard)) pruned.push(run.run);
  return pruned;
}

/**
 * A picker line: run (and its folder with `--all`), state and age in the label, which every line
 * shows; members in the hint, which only the focused line and disabled ones show. A running run is
 * disabled, its hint saying how to stop it.
 */
export function pruneOption(entry: PruneEntry, now: Date, withFolder: boolean, texts: MenuTexts, home?: string) {
  const n = entry.run.members.filter((m) => !m.removedAt).length;
  const running = entry.state === 'running';
  return {
    value: entry.run.run,
    label: describeRun(entry, now, withFolder, texts, home),
    hint: running ? texts.prune.stopFirst(entry.run.run) : texts.prune.members(n),
    disabled: running,
  };
}

export interface PruneArgs {
  runs: string[];
  /** Pick among the runs of every folder, not only this one's. */
  all: boolean;
  yes: boolean;
  dryRun: boolean;
  /** Also delete the worktrees and branches of members that hold unmerged or uncommitted work. */
  discard?: boolean;
}

/** What a prune is asked for, and what answering it takes. */
interface PruneAsk {
  args: PruneArgs;
  cwd: string;
  interactive: boolean;
  now: Date;
  ports: TeamPorts;
  home?: string;
  texts: MenuTexts;
}

function sayDryRun(entries: PruneEntry[], withFolder: boolean, { args, now, ports, home }: PruneAsk): void {
  for (const e of entries) ports.out.info(dryRunLine(e, now, withFolder, ports, args.discard, home));
}

/** The runs named on the command line; none with `--dry-run`, which only says. */
function namedChoice(asked: PruneAsk): PruneEntry[] {
  const { args, interactive, cwd, ports } = asked;
  const named = namedRuns(args.runs, ports, cwd);
  if (args.dryRun) {
    sayDryRun(named, true, asked);
    return [];
  }
  // Deleting cannot be undone: without a terminal to ask in, a script says --yes.
  if (!interactive && !args.yes) throw usage((t) => t.teamErrors.needsYes);
  return named;
}

/** The runs picked in the terminal, among this folder's or every folder's; none with `--dry-run`. */
async function pickedChoice(asked: PruneAsk): Promise<PruneEntry[]> {
  const { args, interactive, cwd, now, ports, home, texts } = asked;
  if (!interactive && !args.dryRun) throw usage((t) => t.teamErrors.whichRuns);
  const entries = pruneCandidates(args.all ? undefined : cwd, ports);
  if (!entries.length) {
    ports.out.info(args.all ? texts.prune.noRuns : texts.prune.noRunsHere);
    return [];
  }
  if (args.dryRun) {
    sayDryRun(entries, args.all, asked);
    return [];
  }
  // The hints are shared by every list: no "Esc: back" here, where Esc cancels.
  wordKeyHints(texts);
  const ids = await ask(
    multiselect<string>({
      message: texts.prune.pick,
      options: entries.map((e) => pruneOption(e, now, args.all, texts, home)),
      initialValues: [],
      required: false,
    }),
  );
  const chosen = entries.filter((e) => ids.includes(e.run.run));
  if (!chosen.length) ports.out.info(texts.prune.nothingDeleted);
  return chosen;
}

/** Asks whether these runs go; a no is said. */
async function confirmedToDelete(chosen: PruneEntry[], { args, ports, home, texts }: PruneAsk): Promise<boolean> {
  const message = confirmQuestion(chosen, Boolean(args.discard), texts, home);
  const ok = await ask(confirm({ message, active: texts.yes, inactive: texts.no, initialValue: false }));
  if (!ok) ports.out.info(texts.prune.nothingDeleted);
  return ok;
}

/** What is said after teams were deleted: their safe copies stay, and how to reach them. */
export function copiesStay(pruned: readonly string[], texts: MenuTexts): Message {
  const t = texts.prune;
  const ref = `refs/rein/paused/${pruned.length === 1 ? shellQuote(pruned[0]!) : '<run>'}`;
  return {
    title: t.copiesStay,
    text: [t.noResume],
    next: [
      { say: t.seeCopies, commands: [`git for-each-ref ${ref}`] },
      { say: t.restoreCopy, commands: ['git restore --source=<reference> -- <file>'] },
    ],
  };
}

/**
 * `rein team prune`: pick this folder's runs (every folder's with `all`) in a terminal, or name
 * them. Returns the runs deleted.
 */
export async function prune(
  args: PruneArgs,
  opts: { cwd?: string; interactive?: boolean; ports?: TeamPorts; home?: string; texts?: MenuTexts } = {},
): Promise<string[]> {
  const ports = opts.ports ?? realPorts();
  const cwd = opts.cwd ?? process.cwd();
  const interactive = opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const texts = opts.texts ?? MENU_TEXTS.en;
  const asked: PruneAsk = { args, cwd, interactive, now: ports.now(), ports, home: opts.home, texts };
  const chosen = args.runs.length ? namedChoice(asked) : await pickedChoice(asked);
  if (!chosen.length) return [];
  const asks = interactive && !args.yes;
  if (asks && !(await confirmedToDelete(chosen, asked))) return [];
  const pruned = pruneRuns(chosen.map((e) => e.run), ports, { discard: args.discard });
  if (pruned.length) ports.out.show(copiesStay(pruned, texts));
  return pruned;
}
