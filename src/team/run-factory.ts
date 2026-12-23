import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError } from '../args.js';
import { parseWindow, resolveWindow } from '../command.js';
import { DEFAULT_LANG, type Tier } from '../options.js';
import { personaTuning, pickTuning, type PersonaCatalog, type Tuning } from '../personas.js';
import { contextRoot } from '../locations.js';
import { lookupProject, projectKeyDir, projectPaths } from '../project.js';
import { assertReinPath, keepsOut, REIN_DIR } from '../storage.js';
import { nextSessionName } from '../session-name.js';
import { teamFolder, terminalNetwork } from './account.js';
import { copiedRuns } from './copy.js';
import { LEAD_NAME, LEAD_PERSONA, DEFAULT_DYNAMIC_MAX, isValidName, memberNameFor, numberMembers, type TeamDef } from './definition.js';
import { realPorts, type RunStore, type TeamPorts } from './ports.js';
import { boardHolder, boardUser } from './project-board.js';
import { ALL_WORKTREES, choosePlace, hasLeftovers, memberWorktree, runWorktreesDir, worktreeBase, type WorkspaceOf } from './workspace.js';
import { activeMembers, fsRunStore, runDir, RUN_SCHEMA_VERSION, runIdAfter, sessionNameFor, tmuxNameFor, type MemberHost, type RunMember, type TeamRun } from './registry.js';
import { NO_PROFILES, type TeamProfiles } from './profiles.js';
import { normalizeModelCalls } from '../shared/model-calls.js';
import { normalizeQuota } from '../shared/quota.js';
import type { PinnedTuning } from '../shared/run-record.js';

/** The model and effort a persona declares for sessions in a language and cost tier (see `personaTuning`). */
export type TuningOf = (persona: string, lang: string, tier?: Tier) => Tuning;

export const NO_TUNING: TuningOf = () => ({});

/** The names in `folder`; none when rein cannot list it. */
function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

/**
 * Whether a run of this project left work that a new run of the same name would take for its own, overwrite or delete:
 * a safe copy (ADR 0023, section 3a), a note or an archived board, with or without git and worktrees. Both places the
 * project may keep its files are looked at. In small letters on both sides: some disks do not tell capitals apart.
 */
function leftWork(cwd: string, env: NodeJS.ProcessEnv): (run: string) => boolean {
  const { root, key } = lookupProject(cwd, env);
  const files = [join(root, REIN_DIR), projectKeyDir(key, env)]
    .flatMap((dir) => [...namesIn(join(dir, 'memory')), ...namesIn(join(dir, 'boards'))])
    .map((name) => name.toLowerCase());
  const copies = copiedRuns(cwd);
  return (run) => {
    const id = run.toLowerCase();
    // `<run>_<name>.md` is a note, `<run>.md` and `<run>.<n>.md` are boards.
    return copies.has(id) || files.some((name) => name.startsWith(`${id}_`) || name.startsWith(`${id}.`));
  };
}

/**
 * Persona tuning from `catalog`, with its frontmatter warnings printed once each: the variant is
 * being used to create a session, and the member's own pane is not where anyone looks.
 */
export function catalogTuning(catalog: PersonaCatalog, ports: TeamPorts = realPorts()): TuningOf {
  const warned = new Set<string>();
  return (name, lang, tier) => {
    const persona = catalog.get(name);
    if (!persona) return {};
    const { warnings, ...tuning } = personaTuning(persona, lang, tier);
    for (const warning of warnings) {
      if (!warned.has(warning)) ports.out.warn(`rein: ${warning}`);
      warned.add(warning);
    }
    return tuning;
  };
}

/**
 * Where a new member's session runs: `host`, plus the same id in `tmux`, so older rein versions can
 * still stop, attach and resume the run (ADR 0002, I5). Only tmux fits this record: another kind
 * has no `tmux` to mirror and needs a schema version above `RUN_SCHEMA_VERSION`.
 */
function hostFields(kind: string, id: string): { host: MemberHost; tmux: string } {
  if (kind !== 'tmux') throw new Error(`session host kind ${kind} needs a newer run record (a schema version above ${RUN_SCHEMA_VERSION})`);
  return { host: { kind, id }, tmux: id };
}

/** For each field, the first candidate that sets it, `default` included (ADR 0010, `RunMember.pinned`). */
export function pinTuning(...candidates: (PinnedTuning | undefined)[]): PinnedTuning {
  const model = candidates.find((c) => c?.model !== undefined)?.model;
  const effort = candidates.find((c) => c?.effort !== undefined)?.effort;
  return { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) };
}

/** Recorded tuning fields: only the ones that are set. */
function tuningFields(tuning: Tuning): Tuning {
  return { ...(tuning.model ? { model: tuning.model } : {}), ...(tuning.effort ? { effort: tuning.effort } : {}) };
}

export interface CreateRunOptions {
  now?: Date;
  /** Run ids to skip, besides those in the registry (taken by a concurrent start). */
  taken?: string[];
  /** A registry folder to use instead of `ports.runs`. */
  dir?: string;
  /** The persona's model and effort, recorded where the team leaves them unset (default: none). */
  tuningOf?: TuningOf;
  /** Which personas work in a worktree of their own (default: all). Without git, or with `def.worktrees` false, none do. */
  workspaceOf?: WorkspaceOf;
  /** The `.env` profiles the team and its members start with (ADR 0018, item 8); absent: none. */
  profiles?: TeamProfiles;
  /** What the sessions with no profile run in, as `accountLabel` tells it: written to the record for the hub. */
  account?: string;
}

function runsFor(dir: string | undefined, ports: TeamPorts): RunStore {
  return dir === undefined ? ports.runs : fsRunStore({ dir });
}

/**
 * Turns a definition into a run record for `cwd`, picking a run id whose host sessions are free,
 * past the ids in the registry and in `taken`. The lead and each member record the model
 * and effort they run with: their own in the definition, else the team's, else their persona's in
 * the team's cost tier;
 * and their auto-compact window: their own, else the team's, else REIN_AUTOCOMPACT or the default.
 */
export function createRun(def: TeamDef, team: string, cwd: string, opts: CreateRunOptions = {}, ports: TeamPorts = realPorts()): TeamRun {
  const { taken = [], tuningOf = NO_TUNING, workspaceOf = ALL_WORKTREES, profiles = NO_PROFILES } = opts;
  const now = opts.now ?? ports.now();
  const lang = def.lang ?? DEFAULT_LANG;
  const teamTuning = { model: def.model, effort: def.effort };
  const tuned = (session: { persona: string; model?: string; effort?: string }): Tuning & { pinned: PinnedTuning } => {
    const pinned = pinTuning(session, teamTuning);
    return { ...tuningFields(pickTuning(pinned, tuningOf(session.persona, lang, def.tier))), pinned };
  };
  const folder = teamFolder(ports.env);
  const members = numberMembers(def.members);
  const base = worktreeBase(cwd, def.worktrees !== false, ports.git);
  let id = runIdAfter(cwd, team, [...runsFor(opts.dir, ports).list().map((r) => r.run), ...taken]);
  // What an older run of the same id left, a host session, a branch, a worktree folder or work: move on to the next number.
  const kept = leftWork(cwd, ports.env);
  while (kept(id) || members.some((m) => ports.host.probe(tmuxNameFor(id, m.name)) !== 'absent') || ('base' in base && hasLeftovers(id, base.repo, ports, cwd))) {
    const n = Number(/-(\d+)$/.exec(id)?.[1] ?? '0') + 1;
    id = id.replace(/-\d+$/, `-${String(n).padStart(2, '0')}`);
  }
  // The board and specs go where the project's storage mode says, and stay there for this run (ADR 0007, ADR 0011).
  const paths = projectPaths(cwd, ports.env);
  if (paths.runs !== undefined) {
    assertReinPath(paths.root, 'runs');
    assertReinPath(paths.root, 'specs');
    assertReinPath(paths.root, 'board');
  }
  const workDir = paths.runs !== undefined && keepsOut(join(paths.runs, id)) ? join(paths.runs, id) : runDir(id, ports.env);
  const addedAt = now.toISOString();
  const inWorktree = members.filter((m) => workspaceOf(m.persona, lang) === 'worktree').map((m) => m.name);
  const place = 'base' in base ? choosePlace(id, lang, ports, { cwd, repo: base.repo, members: inWorktree, claude: folder.dir }) : undefined;
  // The project's board when the project shares one and no team holds it; the claim checks again, under the lock.
  const shared = paths.boardMode === 'project' && boardUser(paths.projectBoard, id, { ...ports, runs: runsFor(opts.dir, ports) }) === undefined;
  const board = shared ? paths.projectBoard : join(workDir, 'board.md');
  return {
    run: id,
    team,
    cwd,
    startedAt: addedAt,
    lead: {
      persona: LEAD_PERSONA,
      ...tuned({ persona: LEAD_PERSONA, ...def.lead }),
      session: sessionNameFor(id, LEAD_NAME),
      autocompact: resolveWindow(ports.env, def.lead?.autocompact, def.autocompact),
      ...gatewayField(profiles.team),
    },
    members: members.map((m) => ({
      name: m.name,
      persona: m.persona,
      ...tuned(m),
      autocompact: resolveWindow(ports.env, m.autocompact, def.autocompact),
      ...gatewayField(profiles.of(m.persona, m.name)),
      session: sessionNameFor(id, m.name),
      ...hostFields(ports.host.kind, tmuxNameFor(id, m.name)),
      ...('base' in base && place && workspaceOf(m.persona, lang) === 'worktree' ? { worktree: memberWorktree(place.dir, id, m.name, cwd, base.repo) } : {}),
      addedAt,
    })),
    options: {
      lang,
      permission: def.permission ?? 'yolo',
      model: def.model,
      effort: def.effort,
      ...(def.tier !== undefined ? { tier: def.tier } : {}),
      ...('base' in base && place ? { worktrees: { base: base.base, ...place } } : {}),
      workDir,
      board,
      // The Claude Code folder the team's sessions take their account from (ADR 0012, section 10): written before the first starts.
      profile: folder,
      // The terminal's proxies and certificates that the folder does not set: every session of the team takes them from here (ADR 0012, section 10).
      network: terminalNetwork(ports.env, folder).network,
      ...(profiles.team !== undefined ? { gateway: profiles.team } : {}),
      ...(Object.keys(profiles.hosts).length ? { gateways: profiles.hosts } : {}),
      ...(opts.account ? { account: opts.account } : {}),
      ...(shared ? { boardHolder: boardHolder() } : {}),
      specs: paths.specs,
      memory: paths.memory,
      ...(def.dynamic ? { dynamic: { ...def.dynamic, max: def.dynamic.max ?? DEFAULT_DYNAMIC_MAX } } : {}),
      ...(def.autocompact !== undefined ? { autocompact: parseWindow(def.autocompact, 'for the team') } : {}),
      ...(def.quota !== undefined ? { quota: normalizeQuota(def.quota) } : {}),
      ...(def.modelCalls !== undefined ? { modelCalls: normalizeModelCalls(def.modelCalls) } : {}),
    },
    stoppedAt: null,
  };
}

/** The record's field for a session's profile; nothing for a session with none. */
const gatewayField = (name: string | undefined): { gateway?: string } => (name === undefined ? {} : { gateway: name });

/**
 * Creates the run and reserves its id in the registry. When another `rein team` took that id
 * meanwhile, moves on to the next number; the id that counts is the one reserved.
 */
export function claimNewRun(
  def: TeamDef,
  team: string,
  cwd: string,
  opts: Omit<CreateRunOptions, 'taken'> = {},
  ports: TeamPorts = realPorts(),
): TeamRun {
  const runs = runsFor(opts.dir, ports);
  const taken: string[] = [];
  for (;;) {
    const run = createRun(def, team, cwd, { ...opts, taken }, { ...ports, runs });
    if (runs.claim(run)) return run;
    taken.push(run.run);
  }
}

export function limitError(run: TeamRun, max: number): UsageError {
  // The limit can be set under the members a team already has (`rein team set --max`).
  const active = activeMembers(run).length;
  const full = active > max ? `has ${active} active members, more than its limit of ${max}` : `already has ${max} active members (its limit)`;
  return new UsageError(
    `Team ${run.run} ${full}. Remove one with rein team remove <member> first. The user can also raise the limit, in a terminal outside Claude Code: rein team set --max <n> --run ${run.run}`,
  );
}

/**
 * The record of a member `rein team add` would start, or a UsageError. Its name is never one used
 * before in the run, removed members included: the name is what `findSaved` resumes by. In a
 * dynamic team the limits apply here, in code. The member records the model and effort it runs
 * with: the recruit's (dynamic teams), else the team's, else its persona's in the team's cost tier; and its auto-compact
 * window: `autocompact` (its own), else the recruits', else the team's, else REIN_AUTOCOMPACT or the
 * default.
 */
export function newMember(
  run: TeamRun,
  persona: string,
  name?: string,
  now: Date = new Date(),
  tuningOf: TuningOf = NO_TUNING,
  hostKind = 'tmux',
  env: NodeJS.ProcessEnv = process.env,
  autocompact?: string,
  workspaceOf: WorkspaceOf = ALL_WORKTREES,
  repoOf: (cwd: string) => string = contextRoot,
  gateway: string | undefined = run.options.gateway,
): RunMember {
  const dynamic = run.options.dynamic;
  if (dynamic) {
    if (dynamic.allow && !dynamic.allow.includes(persona)) {
      throw new UsageError(`Persona "${persona}" is not allowed in team ${run.run}. Allowed: ${dynamic.allow.join(', ')}.`);
    }
    if (activeMembers(run).length >= dynamic.max) throw limitError(run, dynamic.max);
  }
  const taken = run.members.map((m) => m.name);
  const memberName = name ? (/-\d+$/.test(name) ? name : nextSessionName(name, taken)) : memberNameFor(persona, taken);
  if (!isValidName(memberName) || /^lead(-\d+)?$/.test(memberName) || taken.includes(memberName)) {
    throw new UsageError(`Member name "${memberName}" is invalid or already in team ${run.run}.`);
  }
  const pinned = pinTuning(dynamic, run.options);
  const tuning = pickTuning(pinned, tuningOf(persona, run.options.lang, run.options.tier));
  return {
    name: memberName,
    persona,
    session: sessionNameFor(run.run, memberName),
    ...hostFields(hostKind, tmuxNameFor(run.run, memberName)),
    ...tuningFields(tuning),
    pinned,
    autocompact: resolveWindow(env, autocompact, dynamic?.autocompact, run.options.autocompact),
    ...gatewayField(gateway),
    ...(run.options.worktrees && run.options.worktrees.newMembers !== false && workspaceOf(persona, run.options.lang) === 'worktree'
      ? { worktree: memberWorktree(runWorktreesDir(run, env), run.run, memberName, run.cwd, repoOf(run.cwd)) }
      : {}),
    addedAt: now.toISOString(),
  };
}
