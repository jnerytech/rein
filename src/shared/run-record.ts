/**
 * The team run record (`<stateDir>/<run>.json`): its types and the one function every reader goes
 * through. Pure: no Node or DOM imports, only `./x.js` siblings, so the rein hub can use a copy.
 * See docs/adr/0001-versioned-run-record.md.
 */

import type { QuotaOptions, QuotaState } from './quota.js';
import type { ModelCallsOptions, ModelCallsOver } from './model-calls.js';

/**
 * The version rein writes. Raise it only for a change an older reader would misread; a new optional
 * field does not raise it. Version 0 is a record without `schemaVersion` (rein up to 0.14.x).
 * Version 2 renamed `coordinator` to `lead` (ADR 0004); versions 0 and 1 are listed, not used.
 * Version 3 added where each member works (`RunMember.worktree`, ADR 0005): an older rein would start
 * a member in `run.cwd`, so it reads a version 3 record as newer. A version 2 record has no worktrees,
 * so it is read as it is: every member works in `run.cwd`.
 * Version 4 added the Claude Code folder the team runs in (`options.profile`, ADR 0012): an older rein would start a member in the folder of its
 * own terminal, and with the account of that one. A version 3 record is still read, and has no folder; it is told by that field, not by the number,
 * since every write gives a record the current version.
 * Version 5 added the profile of each session (`gateway` of the lead and of each member, `options.gateway`, `options.gateways`, ADR 0018): an older
 * rein would start a member in the lead's account, whatever profile it has. A version 4 record is read as it is: no session has a profile.
 * Version 6 records the folder of the run's worktrees (`options.worktrees.dir`, ADR 0005 section 9.3): an older rein would put a new member in the
 * state folder, and would read a missing disk as a deletion. A record keeps the version it was made with: a version 5 team lives on at 5, so its
 * lead, which runs the code it started with, can still write it. Only versions 2 to 4 are written at 5.
 * Version 7 added members that run on another program (`RunMember.program`, ADR 0021): an older rein would start `claude` in such a
 * member's place. A record that has such a member is written at 7 at least, whatever version it was made with.
 */
export const RUN_SCHEMA_VERSION = 7;

/** The least version a record with a member on another program is written at. */
export const PROGRAM_VERSION = 7;

/** The version a record of versions 2 to 4 is written at: none of what it lacks makes an older rein misread it. */
export const MIN_WRITTEN_VERSION = 5;

/** The first version that names the folder of a run's worktrees. A record made before it never gets one. */
const DIR_VERSION = 6;

/** Whether a record may name its worktrees folder (`options.worktrees.dir`): a new one, or one made at version 6 or later. */
export function namesWorktreesDir(run: TeamRun): boolean {
  return (run.schemaVersion ?? RUN_SCHEMA_VERSION) >= DIR_VERSION;
}

/** The Claude Code folder of a team: the one its sessions take their address, credential and sign-in from. */
export interface RunProfile {
  name?: string;
  dir: string;
}

/** Same values as `PERMISSION_MODES` in src/options.ts (registry.ts checks they stay equal). */
export type RunPermission = 'yolo' | 'default' | 'acceptEdits' | 'auto' | 'plan';

/** Same values as `TIERS` in src/options.ts (registry.ts checks they stay equal). */
export type RunTier = 'low' | 'medium' | 'high';

export interface RunMember {
  name: string;
  persona: string;
  /** Claude session name, the address teammates use with SendMessage. */
  session: string;
  /**
   * The tmux session the member runs in. Still written while the host is tmux, so older rein
   * versions can stop, attach and resume the run (ADR 0002); read it through `hostOf`.
   */
  tmux: string;
  /** Where the member's session runs (absent before 0.15: tmux, with `tmux` as the id). */
  host?: MemberHost;
  model?: string;
  effort?: string;
  /** The values set by hand, which a tier change keeps (ADR 0010); `model` and `effort` are what the next launch uses. */
  pinned?: PinnedTuning;
  addedAt: string;
  /** Set by `rein team remove`. The member stays in the record so its name is never reused. */
  removedAt?: string;
  /** Last time `rein team add` brought it back after a removal (informative). */
  revivedAt?: string;
  /**
   * The auto-compact window it starts with, on every start: the value passed to --autocompact, or
   * 'off' when rein passes none. Resolved when the member was created; absent in older runs, which
   * use `options.autocompact`.
   */
  autocompact?: string;
  /** The `.env` profile it runs with (ADR 0018): fixed when it joins the team, never changed after. Absent: none. */
  gateway?: string;
  /** The program it runs on in place of Claude Code, and its session there (ADR 0021). Absent: Claude Code. */
  program?: { name: 'opencode'; session: string };
  /**
   * Of a removed member, the ids of the messages that were waiting when it was removed and still go in (ADR 0021): the
   * oldest 60. Nothing else it wrote is delivered.
   */
  lastMail?: string[];
  /**
   * Its own git worktree (ADR 0005). Absent for a member in the main checkout, which works in
   * `run.cwd`; read the folder through `memberCwd`.
   */
  worktree?: MemberWorktree;
  /**
   * The folder it worked in, kept when the sweep drops `worktree` of a removed member: Claude Code
   * saved its conversations under it, and the hub still counts their cost.
   */
  workedIn?: string;
}

/**
 * The model and effort a session had set when it was created, before the cost tier: its own, else the
 * recruits', else the team's. `default` is kept, since it blocks the tier. `{}`: all from the tier.
 */
export interface PinnedTuning {
  model?: string;
  effort?: string;
}

/** A member's git worktree: its root, the folder it works in (the root, or the same subfolder of it as `run.cwd`), and its branch. */
export interface MemberWorktree {
  root: string;
  cwd: string;
  branch: string;
  /** Not a git worktree: a folder with a repository of its own, of an isolated member on opencode (ADR 0021). */
  own?: true;
}

/**
 * What the record keeps of a profile the team uses: where its key goes, and `api: 'openai'` when the gateway speaks the OpenAI API (ADR 0019,
 * section 9), which tells the hub its cost is not measured. Only that fixed value is written; a profile of the Anthropic API writes no `api`.
 */
export interface RunGateway {
  host: string;
  api?: 'openai';
}

/** A member's session host and its id there (see docs/adr/0002-session-host.md). */
export interface MemberHost {
  kind: string;
  id: string;
}

/** A team that was started: the source of status, add, attach, stop and the lead's {{TEAM}}. */
export interface TeamRun {
  /**
   * Format version of the record. Every record read through `migrateRun` has it; a record about to
   * be written for the first time may not, and the registry writes `RUN_SCHEMA_VERSION`. A record that
   * has one keeps it (see `MIN_WRITTEN_VERSION`).
   */
  schemaVersion?: number;
  run: string;
  team: string;
  cwd: string;
  startedAt: string;
  lead: {
    persona: string;
    session: string;
    model?: string;
    effort?: string;
    pinned?: PinnedTuning;
    /** The auto-compact window it starts with, as `RunMember.autocompact`. */
    autocompact?: string;
    /** The `.env` profile it runs with, as `RunMember.gateway`. */
    gateway?: string;
  };
  members: RunMember[];
  options: {
    lang: string;
    permission: RunPermission;
    model?: string;
    effort?: string;
    /** The team's cost tier, for sessions added later; absent when the team chose none (`medium`). */
    tier?: RunTier;
    /** Present in a dynamic team: the limits `rein team add` enforces, with `max` resolved. */
    dynamic?: { max: number; allow?: string[]; model?: string; effort?: string; autocompact?: string };
    /**
     * The team's auto-compact window for sessions with none of their own, recruits included; absent
     * when the team chose none. Runs from before sessions recorded their own (see
     * `RunMember.autocompact`) hold the window of the team's start; before 0.13.0, nothing.
     */
    autocompact?: string;
    /**
     * Present once the run has had worktrees (ADR 0005): the branch they start from. Absent: the team shares `run.cwd`.
     * `newMembers: false`: members new to the team share `run.cwd`, and the others keep their worktrees (ADR 0010).
     * `dir`: the run's folder of worktrees, `<place>/<run>`, with its links resolved, recorded when the run got them (section 9.3). Absent in a
     * record older than version 6: the folder is then in rein's state folder.
     * `mount`: the mount point of the disk the members' worktrees are on, found when the run got them; while nothing is mounted there,
     * a missing worktree is not taken as deleted (section 9.4). Absent in a run from before it.
     * `copyIgnored`: the user allowed ignored files to be copied into a `dir` that cannot protect them (section 9.6).
     */
    worktrees?: { base: string; newMembers?: false; dir?: string; mount?: string; copyIgnored?: true };
    /**
     * The run's work folder, absolute, which prune deletes (ADR 0007). Fixed at the team's start, so
     * switching the project's storage mode later does not move a running team's files. A run without
     * it uses `<stateDir>/<run>/`.
     */
    workDir?: string;
    /**
     * The Claude Code folder every session of the team runs in, as the real path (`dir`); `name` is `default` for `~/.claude` (ADR 0012,
     * section 10). Written when the team starts. Absent in a record from before it, which `rein team resume` asks about.
     */
    profile?: RunProfile;
    /**
     * The proxies and certificates of the terminal that started or resumed the team, the ones the folder does not set (ADR 0012, section 10): the
     * sessions take them from the folder and then from here, never from their own environment. No proxy with a password is in it. Absent in a
     * record from before it, which `rein team resume` writes in a terminal.
     */
    network?: Record<string, string>;
    /** The team's own profile (ADR 0018): the lead's, and the one a member that names none gets. Fixed at the start. Absent: a team with no profile. */
    gateway?: string;
    /**
     * Where each profile the team uses sends the key, by name: the origin (`https://host:443`, no key, no path) the files had when the profile
     * joined the team. A session that starts later with another origin stops (ADR 0018, items 2 and 8).
     */
    gateways?: Record<string, RunGateway>;
    /** What a team with no profile runs in, in a few words (`claude.ai`, `gateway host:443`, see `accountLabel`): for the hub. Absent in an older record. */
    account?: string;
    /** The task board file and the short specs folder, absolute and fixed at the start too (ADR 0011). */
    board?: string;
    specs?: string;
    /** The team's notes folder (ADR 0023), kept from the start as the specs folder is. */
    memory?: string;
    /** The rein process that last started or resumed a team on the project board: it holds the board until the sessions are up. */
    boardHolder?: { pid: number; start?: string };
    /** The team's quota limit (ADR 0013); absent: no limit, and nothing is measured. A new optional field: no new record version. */
    quota?: QuotaOptions;
    /** The model-call limit of a turn (ADR 0014); absent: the defaults. */
    modelCalls?: ModelCallsOptions;
  };
  /** What the rein found and did about the quota (ADR 0013): kept apart from what the user chose in `options.quota`. */
  quotaState?: QuotaState;
  /** The sessions that passed the model-call stop (ADR 0014), with the time: the lead's process copies it from the hook's files for the hub. */
  modelCallsOver?: ModelCallsOver;
  stoppedAt: string | null;
  /** Last time `rein team resume` brought the team back (absent in runs never resumed). */
  resumedAt?: string;
}

/**
 * A record as read: always versioned; `newer` when a newer rein wrote it (read-only then); `older`
 * when it predates version 2 (listed and stopped only: start a new team).
 */
export type ReadRun = TeamRun & { schemaVersion: number; readonly newer?: true; readonly older?: true };

/** Why a record from before version 2 is refused (ADR 0004: no migration). */
export function olderRunMessage(run: string): string {
  return `run ${run} is from an older rein; start a new team`;
}

/** A record written by a newer rein than this one: it can be read, but not written back. */
export class NewerRunError extends Error {
  constructor(
    readonly run: string,
    readonly version: number,
  ) {
    super(`run ${run} was written by a newer rein; upgrade rein`);
  }
}

type Fields = Record<string, unknown>;

function isObject(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The fields this version knows, for a record from a newer rein (anything else is dropped). */
const KNOWN = {
  run: ['schemaVersion', 'run', 'team', 'cwd', 'startedAt', 'lead', 'members', 'options', 'stoppedAt', 'resumedAt', 'quotaState', 'modelCallsOver'],
  lead: ['persona', 'session', 'model', 'effort', 'pinned', 'autocompact', 'gateway'],
  member: ['name', 'persona', 'session', 'tmux', 'host', 'model', 'effort', 'pinned', 'addedAt', 'removedAt', 'revivedAt', 'autocompact', 'gateway', 'program', 'lastMail', 'worktree', 'workedIn'],
  options: ['lang', 'permission', 'model', 'effort', 'tier', 'dynamic', 'autocompact', 'worktrees', 'workDir', 'board', 'specs', 'memory', 'boardHolder', 'profile', 'network', 'gateway', 'gateways', 'account', 'quota', 'modelCalls'],
  dynamic: ['max', 'allow', 'model', 'effort', 'autocompact'],
} as const;

function pick(from: Fields, keys: readonly string[]): Fields {
  const out: Fields = {};
  for (const key of keys) if (from[key] !== undefined) out[key] = from[key];
  return out;
}

function knownFields(raw: Fields): Fields {
  const options = pick(raw.options as Fields, KNOWN.options);
  if (isObject(options.dynamic)) options.dynamic = pick(options.dynamic, KNOWN.dynamic);
  return {
    ...pick(raw, KNOWN.run),
    lead: pick(raw.lead as Fields, KNOWN.lead),
    members: (raw.members as Fields[]).map((m) => pick(m, KNOWN.member)),
    options,
  };
}

/**
 * Reads a run record of any version: version 0 has no `schemaVersion`. Known versions keep every
 * field and their number (the file is not touched). A newer version
 * is read leniently, known fields only, and marked `newer`. Throws on anything that is not a run
 * record (`listRuns` skips those).
 */
export function migrateRun(raw: unknown): ReadRun {
  if (
    !isObject(raw) ||
    typeof raw.run !== 'string' ||
    typeof raw.startedAt !== 'string' ||
    !isObject(raw.options) ||
    !Array.isArray(raw.members) ||
    !raw.members.every(isObject)
  ) {
    throw new Error('Not a rein team run record.');
  }
  const version = raw.schemaVersion ?? 0;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new Error(`Run ${raw.run} has an invalid schemaVersion.`);
  }
  if (version < 2) {
    // No migration (ADR 0004): read only as far as listing and stopping it go, under the new name.
    if (!isObject(raw.coordinator)) throw new Error('Not a rein team run record.');
    const { coordinator, ...rest } = raw;
    return { ...rest, lead: coordinator, stoppedAt: raw.stoppedAt ?? null, schemaVersion: version, older: true } as ReadRun;
  }
  if (!isObject(raw.lead)) throw new Error('Not a rein team run record.');
  if (version > RUN_SCHEMA_VERSION) {
    // Lenient: the fields this version needs are not checked here. A v3 must keep every field a v2
    // reader shows or acts on (members[].session and members[].tmux above all: status, attach and
    // an emergency stop use them), or it must stop being readable by v2.
    return { ...knownFields(raw), stoppedAt: raw.stoppedAt ?? null, schemaVersion: version, newer: true } as ReadRun;
  }
  return { ...raw, stoppedAt: raw.stoppedAt ?? null, schemaVersion: version } as ReadRun;
}

/** Where a member's session runs: its `host`, or tmux under its `tmux` name in older records. */
export function hostOf(member: RunMember): MemberHost {
  return member.host ?? { kind: 'tmux', id: member.tmux };
}

/**
 * The folder a session of the team runs in: a member's worktree folder (ADR 0005), else `run.cwd`.
 * The lead has no worktree, so it keeps `run.cwd`. Trust, saved conversations and the hub's
 * transcripts all key on this folder.
 */
export function memberCwd(run: TeamRun, who: RunMember | TeamRun['lead']): string {
  return ('worktree' in who && who.worktree?.cwd) || run.cwd;
}

/**
 * What a session's profile reads as in a listing (ADR 0018, item 9): the profile name and the host its key goes to,
 * `empresa-a (gateway.example.com)`; undefined for a session with no profile. Only the name and the host: no scheme,
 * no path, never the key or what a file holds. The record can be written by a member, so anything but a name's and a host's
 * characters is left out.
 */
export function profileLabel(run: Pick<TeamRun, 'options'>, name: string | undefined): string | undefined {
  return name === undefined ? undefined : nameAndHost(name, run.options.gateways?.[name]?.host);
}

/** `name (host)` from a profile's name and the origin its key goes to; the name alone without an origin. */
export function nameAndHost(name: string, origin: unknown): string {
  const clean = (text: string): string => text.replace(/[^A-Za-z0-9._:\[\]-]/g, '');
  const host = typeof origin === 'string' ? clean(origin.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/^.*@/, '')) : '';
  return host ? `${clean(name)} (${host})` : clean(name);
}

/** Where a session's credential comes from, as `checkFolder` and the solo session tell it. */
export type AccountKind = 'claude.ai' | 'provider' | 'apiKeyHelper' | 'oauth-token';

/**
 * The account of a session with no profile, in a few words for a listing: `claude.ai`, `cloud provider`, `Anthropic API key`,
 * `Anthropic token`, or `gateway <host>` when an address comes from the settings. Host only: never a user, a path or a key.
 */
export function accountLabel(account: { host: string; source: AccountKind }): string {
  const host = account.host.replace(/[^A-Za-z0-9._:\[\]-]/g, '');
  if (host) return `gateway ${host}`;
  return account.source === 'claude.ai' ? 'claude.ai' : account.source === 'provider' ? 'cloud provider' : account.source === 'oauth-token' ? 'Anthropic token' : 'Anthropic API key';
}

/**
 * What a session's account reads as in the hub: its profile (`profileLabel`), or, for a session with none, the account the team
 * recorded at its start. The record can be written by a member, so only the characters of a label are kept.
 */
export function sessionAccount(run: Pick<TeamRun, 'options'>, name: string | undefined): string | undefined {
  if (name !== undefined) return profileLabel(run, name);
  const text = run.options.account;
  const clean = typeof text === 'string' ? text.replace(/[^A-Za-z0-9._: \[\]-]/g, '').trim() : '';
  return clean || undefined;
}

/**
 * Whether the hub can tell what a session costs: false for a profile the record marks `openai`, whose model the price table does not know. The
 * record can be written by a member, so only the exact value `openai` counts.
 */
export function sessionCostKnown(run: Pick<TeamRun, 'options'>, name: string | undefined): boolean {
  return name === undefined || run.options.gateways?.[name]?.api !== 'openai';
}

/** Members that were not removed with `rein team remove`. */
export function activeMembers(run: TeamRun): RunMember[] {
  return run.members.filter((m) => !m.removedAt);
}
