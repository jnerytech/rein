/**
 * The only way out for the data of a team (ADR 0020, section 3): each answer is built field by field from the run record,
 * the live states and the hub's status file. Nothing copies a record, so a new field of it stays inside until added here.
 * A member can write both files: a name outside its pattern is shown as such, and a figure that fails its check is left out.
 */
import { join } from 'node:path';
import { plain, safeRead } from '../fs-util.js';
import { BRANCH_NAME, EFFORT_NAME, MAX_HUB_STATUS_BYTES, MEMBER_NAME, MODEL_NAME, parseHubStatus, RUN_NAME, type HubStatus, type HubStatusSession } from '../shared/hub-status.js';
import { effectiveTuning } from '../shared/member-state.js';
import type { WaitingReason } from '../shared/agent-state.js';
import { programName } from '../shared/program-row.js';
import { cleanState, type QuotaLevel } from '../shared/quota.js';
import { programMemberRow } from '../team/member-row.js';
import { isDown, isLeadInTmux, isRunActive, memberState, type LiveStates, shownState } from '../team/run-state.js';
import type { TeamPorts } from '../team/ports.js';
import { quotaOf } from '../team/quota.js';
import { activeMembers, olderRunMessage, runDir, type ReadRun, type RunMember, type TeamRun } from '../team/registry.js';
import { projectName, shownName } from './text.js';

/** The hub writes every 5 s: a file older than this is of a hub that stopped. */
const STALE_MS = 30_000;

const NO_FIGURES = 'No figures: the hub, which runs in the lead, has not written them.';
const OLD_FIGURES = 'Old figures: the hub stopped writing them, so the lead is probably closed.';
const BAD_FIGURES = "No figures: the hub's status file could not be read.";
const NEWER_NOTE = 'This team was written by a newer rein: only what this rein knows is shown.';

export interface TeamSummary {
  name: string;
  /** The name of the project's folder. */
  project: string;
  state: 'active' | 'not running' | 'stopped' | 'unknown';
  /** Members not removed, the lead not counted. */
  members: number;
  startedAt?: string;
}

export interface SessionView {
  name: string;
  persona: string;
  /** What the session runs on, only in a team with more than Claude Code. */
  program?: 'claude' | 'opencode' | 'another program';
  state: string;
  since?: string;
  /** Why a `waiting` member waits, and when its provider is tried again. */
  waitingFor?: WaitingReason;
  /** Of a member on another program that is down: why the automatic resume did not bring it back. */
  heldBack?: string;
  retryAt?: string;
  model?: string;
  effort?: string;
  branch?: string;
  contextTokens?: number;
  contextLimit?: number;
  estimatedCostUsd?: number;
  costUnknown?: true;
  hasUnknownPrice?: true;
}

export interface TeamView extends TeamSummary {
  /** The level of the team's quota limit; absent without a limit. */
  quota?: QuotaLevel;
  /** When the figures were taken, and why they are old or absent. */
  figures: { at?: string; note?: string };
  sessions: SessionView[];
  /** What each state found in `sessions` means. */
  stateMeanings: Record<string, string>;
  note?: string;
}

/** The statuses a session is shown with. */
const STATES = new Set(['busy', 'idle', 'waiting', 'error', 'stuck', 'running', 'starting', 'exited', 'stopped', 'removed']);
function knownState(state: unknown): string {
  const shown = typeof state === 'string' ? shownState(state) : '';
  return STATES.has(shown) ? shown : 'unknown';
}

/** Said with each answer, for the states in it: an agent does not know by the word that a `waiting` session is often the user's turn. */
const STATE_MEANINGS: Readonly<Record<string, string>> = {
  busy: 'It is working.',
  idle: 'It is not working: it waits for its next message.',
  waiting: 'It cannot go on by itself. With waitingFor "person" it waits for the user, to answer a permission prompt or a question in its session. With "rate-limit" or "provider" its model provider refuses for now, and is tried again at retryAt.',
  error: 'Its last turn failed.',
  stuck: 'Its process is stopped by a signal and does nothing, messages included, until it gets SIGCONT.',
  running: 'Its session is open and does not say what it is doing.',
  starting: 'It has just started and is not up yet.',
  exited: 'Its program ended. `rein team resume` brings it back.',
  stopped: 'Its terminal session is closed. `rein team resume` brings it back.',
  removed: 'It was removed from the team.',
  'not running': 'Its session is not open.',
  unknown: 'rein cannot tell.',
};

/** The milliseconds of a time as a file holds it: a number, or a date as text. */
function millis(value: unknown): number {
  if (typeof value === 'string') return Date.parse(value);
  return typeof value === 'number' ? value : Number.NaN;
}

/**
 * A time as ISO 8601 with the offset of this machine's zone, which is the user's: an agent repeats a time as it reads it,
 * and the user does not count in UTC.
 */
function localTime(value: unknown): string | undefined {
  const time = millis(value);
  const offset = -new Date(time).getTimezoneOffset();
  // The time on the local clock, written by the one formatter that keeps to it: the UTC one, of a moved time.
  const clock = new Date(time + offset * 60_000);
  if (Number.isNaN(clock.getTime())) return undefined;
  const two = (n: number) => String(n).padStart(2, '0');
  const zone = `${offset < 0 ? '-' : '+'}${two(Math.floor(Math.abs(offset) / 60))}:${two(Math.abs(offset) % 60)}`;
  return `${clock.toISOString().slice(0, -5)}${zone}`;
}

/** What a record that a member wrote may make a reader throw: the answer goes on without it. */
function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}

export function teamSummary(run: TeamRun, ports: TeamPorts, live: LiveStates): TeamSummary {
  const startedAt = localTime(run.startedAt);
  return {
    name: shownName(run.run, RUN_NAME),
    project: projectName(run.cwd),
    state: run.stoppedAt ? 'stopped' : attempt(() => (isRunActive(run, ports, live) ? 'active' : 'not running'), 'unknown'),
    members: activeMembers(run).length,
    ...(startedAt ? { startedAt } : {}),
  };
}

export function listTeams(ports: TeamPorts, runs: readonly TeamRun[] = ports.runs.list()): TeamSummary[] {
  const live = ports.claude.liveStates();
  return runs.map((run) => teamSummary(run, ports, live));
}

/** The status file of the run's hub: none, unreadable (a link, a pipe, too big, not one of this run) or read. */
function hubStatus(run: TeamRun, ports: TeamPorts): HubStatus | 'none' | 'bad' {
  if (typeof run.run !== 'string' || !RUN_NAME.test(run.run)) return 'none';
  const read = safeRead(join(runDir(run.run, ports.env), 'hub', 'status.json'), MAX_HUB_STATUS_BYTES);
  if ('unreadable' in read) return read.unreadable === 'missing' ? 'none' : 'bad';
  const status = attempt(() => parseHubStatus(JSON.parse(read.text)), undefined);
  return status?.run === run.run && status.at <= ports.now().getTime() + STALE_MS ? status : 'bad';
}

/** A field of the record that a name pattern covers: absent stays absent. */
const recorded = (value: unknown, pattern: RegExp): string | undefined => (value === undefined || value === null ? undefined : shownName(value, pattern));

/** What the hub measured of a session, each field only with a value. */
function measured(figures: HubStatusSession | undefined): Partial<SessionView> {
  return {
    ...(figures?.contextTokens !== undefined ? { contextTokens: figures.contextTokens } : {}),
    ...(figures?.contextLimit !== undefined ? { contextLimit: figures.contextLimit } : {}),
    ...(figures?.costUsd !== undefined ? { estimatedCostUsd: figures.costUsd } : {}),
    ...(figures?.costUnknown ? { costUnknown: true as const } : {}),
    ...(figures?.hasUnknownPrice ? { hasUnknownPrice: true as const } : {}),
  };
}

function sessionView(run: TeamRun, session: TeamRun['lead'] | RunMember, name: unknown, state: string, figures: HubStatusSession | undefined, isFresh: boolean): SessionView {
  const tuning = effectiveTuning(run, session);
  // What the hub saw lately comes first; old figures only fill what the record does not hold.
  const pick = (seen: string | undefined, kept: string | undefined) => (isFresh ? (seen ?? kept) : (kept ?? seen));
  // A model in no known form is left out: it may be an address, a path or an account number. When that is what the hub saw
  // lately, the record's would name another model than the one that runs.
  const tunedModel = typeof tuning.model === 'string' && MODEL_NAME.test(tuning.model) ? tuning.model : undefined;
  const model = isFresh && figures?.modelHidden ? undefined : pick(figures?.model, tunedModel);
  const effort = pick(figures?.effort, recorded(tuning.effort, EFFORT_NAME));
  const branch = pick(figures?.branch, recorded('worktree' in session ? session.worktree?.branch : undefined, BRANCH_NAME));
  // Since when the hub saw this state: not said of another one.
  const since = figures?.state === state ? localTime(figures.stateSince) : undefined;
  return {
    name: shownName(name, MEMBER_NAME),
    persona: shownName(session.persona, MEMBER_NAME),
    state,
    ...(since ? { since } : {}),
    // Claude Code says `waiting` of a permission prompt and of a question it has open: both wait for the user.
    ...(state === 'waiting' ? { waitingFor: 'person' as const } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(branch ? { branch } : {}),
    ...measured(figures),
  };
}

/** A member on another program: its own state file is read, whatever the hub last saw. */
function programView(run: TeamRun, member: RunMember, ports: TeamPorts): SessionView {
  const row = programMemberRow(run, member, ports);
  const branch = recorded(member.worktree?.branch, BRANCH_NAME);
  const since = localTime(row.stateSince);
  const retry = localTime(row.retryAt);
  return {
    name: shownName(member.name, MEMBER_NAME),
    persona: shownName(member.persona, MEMBER_NAME),
    program: programName(member.program),
    state: row.state,
    ...(since ? { since } : {}),
    ...(row.waitingFor ? { waitingFor: row.waitingFor } : {}),
    // Why the automatic resume left it down.
    ...(member.program?.heldBack !== undefined && isDown(row.state) ? { heldBack: plain(member.program.heldBack) } : {}),
    ...(retry ? { retryAt: retry } : {}),
    ...(row.model ? { model: row.model } : {}),
    ...(row.effort ? { effort: row.effort } : {}),
    ...(branch ? { branch } : {}),
    ...(row.contextTokens !== undefined ? { contextTokens: row.contextTokens } : {}),
    ...(row.contextLimit !== undefined ? { contextLimit: row.contextLimit } : {}),
    ...(row.costUsd !== undefined ? { estimatedCostUsd: row.costUsd } : {}),
    ...(row.costLeftOut ? { costUnknown: true as const } : {}),
  };
}

/** Why the figures of an answer are missing or old, when they are. */
function figuresNote(status: HubStatus | 'none' | 'bad', isFresh: boolean): string | undefined {
  if (status === 'none') return NO_FIGURES;
  if (status === 'bad') return BAD_FIGURES;
  return isFresh ? undefined : OLD_FIGURES;
}

export function teamView(run: ReadRun | TeamRun, ports: TeamPorts, live: LiveStates = ports.claude.liveStates()): TeamView {
  const status = hubStatus(run, ports);
  const read = typeof status === 'object' ? status : undefined;
  const at = read ? localTime(read.at) : undefined;
  const isFresh = read !== undefined && ports.now().getTime() - read.at <= STALE_MS;
  const note = figuresNote(status, isFresh);
  const figuresOf = (name: unknown) => read?.sessions.find((one) => one.name === name);
  const lead = run.lead;
  const memberStateOf = (member: RunMember): string => (member.removedAt ? 'removed' : knownState(attempt(() => memberState(member, ports, live), 'unknown')));
  // A team with more than Claude Code says which each session runs on.
  const claude = run.members.some((member) => member.program !== undefined) ? { program: 'claude' as const } : {};
  // A lead in tmux is up whatever account folder this process reads (ADR 0027).
  const leadState = live.has(lead.session) ? knownState(live.get(lead.session)) : attempt(() => (isLeadInTmux(run, ports) ? 'running' : 'not running'), 'unknown');
  const { newer, older } = run as ReadRun;
  // An older record names no session (ADR 0008).
  const sessions = older
    ? []
    : [
        { ...sessionView(run, lead, 'lead', leadState, figuresOf('lead'), isFresh), ...claude },
        ...run.members.map((member) =>
          member.program !== undefined ? programView(run, member, ports) : { ...sessionView(run, member, member.name, memberStateOf(member), figuresOf(member.name), isFresh), ...claude },
        ),
      ];
  const quota = quotaOf(run) ? (cleanState(run.quotaState)?.level ?? 'ok') : undefined;
  // A record written by another version of rein says so.
  const olderNote = older ? olderRunMessage(run.run, run.schemaVersion ?? 0) : undefined;
  const recordNote = newer ? NEWER_NOTE : olderNote;
  return {
    ...teamSummary(run, ports, live),
    ...(quota ? { quota } : {}),
    figures: { ...(at ? { at } : {}), ...(note ? { note } : {}) },
    sessions,
    stateMeanings: Object.fromEntries(sessions.map((session) => [session.state, STATE_MEANINGS[session.state]!])),
    ...(recordNote ? { note: recordNote } : {}),
  };
}
