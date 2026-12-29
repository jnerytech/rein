/**
 * The team run record (`<stateDir>/<run>.json`): its types and the one function every reader goes
 * through. Pure: no Node or DOM imports, only `./x.js` siblings, so the rein hub can use a copy.
 * See docs/adr/0001-versioned-run-record.md.
 */

import type { QuotaOptions, QuotaState } from './quota.js';
import type { ModelCallsOptions, ModelCallsOver } from './model-calls.js';

/**
 * The version rein writes, and the only one it reads as a team (ADR 0008). Raise it only for a change an older
 * reader would misread; a new optional field does not raise it. A record below it is listed and pruned; one above
 * it is listed and never written.
 */
export const RUN_SCHEMA_VERSION = 7;

/**
 * What the Claude Code folder of a team gave when it started, to compare with what it gives now (ADR 0012, section 3): no
 * key, and nothing made from one.
 */
export interface AccountMark {
  /** `gateway`, the switches of the cloud providers, `apiKeyHelper` (a key at Anthropic) or `claude.ai`. */
  kind: string;
  /** `scheme://host:port` of the gateway, or of the address the folder sets for a provider (a Foundry resource by its name); empty without one. */
  origin: string;
}

/**
 * The Claude Code folder of a team: the one its sessions take their address, credential and sign-in from. A record from
 * before rein kept the account has no `kind` and no `origin`.
 */
export interface RunProfile extends Partial<AccountMark> {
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
  /** Where the member's session runs. */
  host: MemberHost;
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
   * 'off' when rein passes none. Resolved when the member was created.
   */
  autocompact: string;
  /** The `.env` profile it runs with (ADR 0018): fixed when it joins the team, never changed after. Absent: none. */
  gateway?: string;
  /** The program it runs on in place of Claude Code, and its session there (ADR 0021). Absent: Claude Code. */
  program?: {
    name: 'opencode';
    session: string;
    opened?: boolean;
    heldBack?: string;
    /** When the level in dollars it was asked to save at, and the one its turn was cut at, were reached (ADR 0013). */
    asked?: number;
    cut?: number;
  };
  /**
   * Of a removed member, the ids of the messages that were waiting when it was removed and still go in (ADR 0021): the
   * oldest 60. Nothing else it wrote is delivered.
   */
  lastMail?: string[];
  /** Of a removed member, set until the lead is told what of its mail is not delivered: a removal that died is finished later. */
  mailCountOwed?: true;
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
   * be written for the first time may not, and the registry writes `RUN_SCHEMA_VERSION`.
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
    autocompact: string;
    /** The `.env` profile it runs with, as `RunMember.gateway`. */
    gateway?: string;
  };
  members: RunMember[];
  options: {
    lang: string;
    /** The person chose `lang`, so every session answers in it; absent: in the language the person writes in (ADR 0016). */
    langChosen?: true;
    permission: RunPermission;
    model?: string;
    effort?: string;
    /** The team's cost tier, for sessions added later; absent when the team chose none (`medium`). */
    tier?: RunTier;
    /** Present in a dynamic team: the limits `rein team add` enforces, with `max` resolved. */
    dynamic?: { max: number; allow?: string[]; model?: string; effort?: string; autocompact?: string };
    /** The team's auto-compact window, for members added later; absent when the team chose none. */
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
     * switching the project's storage mode later does not move a running team's files.
     */
    workDir: string;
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
    /**
     * Whether every session takes its context from the repository alone (ADR 0028, ADR 0036). Every start writes it. Absent: a
     * record from before, where nobody decided, and the next resume does.
     */
    repoOnly?: boolean;
    /** With `repoOnly`, the team became isolated at a resume, so it may go back (ADR 0036, "Teams from before"). */
    isolatedLater?: true;
    /** With `repoOnly`, the personas of the user's own that they chose for this team (ADR 0036, section 1). Absent: none. */
    ownPersonas?: string[];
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
 * A record as read: always versioned; `newer` when a newer rein wrote it (read-only then); `older` when an
 * older one did: a stub with no lead and no members, listed and pruned only (ADR 0008).
 */
export type ReadRun = TeamRun & { schemaVersion: number; readonly newer?: true; readonly older?: true };

/** The last rein that resumes a record of an older version; none resumes one of version 0 or 1 (ADR 0008). */
export const LAST_REIN_FOR_OLDER = '0.56.0';

/** Whether a record below this version still has a rein that resumes it, so pruning it loses a team. */
export const olderCanResume = (version: number): boolean => version >= 2 && version < RUN_SCHEMA_VERSION;

/** Where a team of an older rein is told how to move, in the language of `docs`. */
export const migrateGuide = (docs: 'en' | 'pt-BR'): string => `https://github.com/jnerytech/rein/blob/main/docs/${docs}/migrate-team.md`;

/**
 * Why a record from an older rein is refused (ADR 0008: no migration). rein no longer knows where its sessions run.
 * A team that can still be resumed is told how before `prune`, which deletes the only thing that brings it back.
 */
export function olderRunMessage(run: string, version: number): string {
  const what = `run ${run} is from an older rein (record version ${version})`;
  const close = 'close any tmux session it left by hand (tmux ls)';
  if (!olderCanResume(version)) return `${what}: ${close}, then rein team prune ${run}`;
  return `${what}. Nothing is lost. To go on with this team: npm install -g @jnerytech/rein@${LAST_REIN_FOR_OLDER}, then rein team resume ${run}. To move it to this version: ${migrateGuide('en')}. Only when you no longer need the team: ${close}, then rein team prune ${run}, which deletes its record for good.`;
}

/** A record written by a newer rein than this one: it can be read, but not written back. */
export class NewerRunError extends Error {
  readonly run: string;
  readonly version: number;

  constructor(run: string, version: number) {
    super(`run ${run} was written by a newer rein; upgrade rein`);
    this.run = run;
    this.version = version;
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
  member: ['name', 'persona', 'session', 'host', 'model', 'effort', 'pinned', 'addedAt', 'removedAt', 'revivedAt', 'autocompact', 'gateway', 'program', 'lastMail', 'mailCountOwed', 'worktree', 'workedIn'],
  options: ['lang', 'langChosen', 'permission', 'model', 'effort', 'tier', 'dynamic', 'autocompact', 'worktrees', 'workDir', 'board', 'specs', 'memory', 'boardHolder', 'profile', 'network', 'gateway', 'gateways', 'account', 'quota', 'modelCalls', 'repoOnly', 'isolatedLater', 'ownPersonas'],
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
 * Reads a run record of any version: version 0 has no `schemaVersion`. A record of this version keeps every
 * field. An older one is read only as far as listing and pruning it go: no other field of it is looked at. A
 * newer one is read leniently, known fields only, and marked `newer`. The file is not touched. Throws on anything
 * that is not a run record (`listRuns` skips those).
 */
export function migrateRun(raw: unknown): ReadRun {
  if (!isObject(raw) || typeof raw.run !== 'string' || typeof raw.startedAt !== 'string') {
    throw new Error('Not a rein team run record.');
  }
  const version = raw.schemaVersion ?? 0;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new Error(`Run ${raw.run} has an invalid schemaVersion.`);
  }
  if (version < RUN_SCHEMA_VERSION) return olderStub(raw.run, raw.startedAt, raw.cwd, raw.stoppedAt, version);
  if (!isObject(raw.options) || !Array.isArray(raw.members) || !raw.members.every(isObject) || !isObject(raw.lead)) {
    throw new Error('Not a rein team run record.');
  }
  if (version > RUN_SCHEMA_VERSION) {
    // Lenient: the fields this version needs are not checked here. A later version must keep every field this one
    // shows or acts on (members[].session and members[].host above all: status, attach and an emergency stop use
    // them), or it must stop being readable by this one.
    return { ...knownFields(raw), stoppedAt: raw.stoppedAt ?? null, schemaVersion: version, newer: true } as ReadRun;
  }
  return { ...raw, stoppedAt: raw.stoppedAt ?? null, schemaVersion: version } as ReadRun;
}

/** An older record, as a team with nobody in it: what `list`, `status` and `prune` need, and nothing they could act on. */
function olderStub(run: string, startedAt: string, cwd: unknown, stoppedAt: unknown, schemaVersion: number): ReadRun {
  return {
    run,
    team: '',
    cwd: typeof cwd === 'string' ? cwd : '',
    startedAt,
    stoppedAt: typeof stoppedAt === 'string' ? stoppedAt : null,
    lead: { persona: '', session: '', autocompact: 'off' },
    members: [],
    options: { lang: 'en', permission: 'default', workDir: '' },
    schemaVersion,
    older: true,
  };
}

/**
 * The folder a session of the team runs in: a member's worktree folder (ADR 0005), else `run.cwd`.
 * The lead has no worktree, so it keeps `run.cwd`. Trust, saved conversations and the hub's
 * transcripts all key on this folder.
 */
export function memberCwd(run: TeamRun, who: RunMember | TeamRun['lead']): string {
  return 'worktree' in who && who.worktree?.cwd ? who.worktree.cwd : run.cwd;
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
  const clean = (text: string): string => text.replaceAll(/[^A-Za-z0-9._:[\]-]/g, '');
  const host = typeof origin === 'string' ? clean(origin.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, '').split(/[/?#]/, 1)[0]!.replace(/^.*@/, '')) : '';
  return host ? `${clean(name)} (${host})` : clean(name);
}

/**
 * Set in every session of a team (lead and members), so `rein team add/status/...` run from
 * inside one of them act on that team even when several teams run in the same folder.
 */
export const RUN_ENV = 'REIN_TEAM_RUN';

/** Where a session's credential comes from, as `checkFolder` and the solo session tell it. */
export type AccountKind = 'claude.ai' | 'provider' | 'apiKeyHelper' | 'oauth-token';

/**
 * The account of a session with no profile, in a few words for a listing: `claude.ai`, `cloud provider`, `Anthropic API key`,
 * `Anthropic token`, or `gateway <host>` when an address comes from the settings. Host only: never a user, a path or a key.
 */
export function accountLabel(account: { host: string; source: AccountKind }): string {
  const host = account.host.replaceAll(/[^A-Za-z0-9._:[\]-]/g, '');
  if (host) return `gateway ${host}`;
  switch (account.source) {
    case 'claude.ai':
      return 'claude.ai';
    case 'provider':
      return 'cloud provider';
    case 'oauth-token':
      return 'Anthropic token';
    default:
      return 'Anthropic API key';
  }
}

/**
 * What a session's account reads as in the hub: its profile (`profileLabel`), or, for a session with none, the account the team
 * recorded at its start. The record can be written by a member, so only the characters of a label are kept.
 */
export function sessionAccount(run: Pick<TeamRun, 'options'>, name: string | undefined): string | undefined {
  if (name !== undefined) return profileLabel(run, name);
  const text = run.options.account;
  const clean = typeof text === 'string' ? text.replaceAll(/[^A-Za-z0-9._: [\]-]/g, '').trim() : '';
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
