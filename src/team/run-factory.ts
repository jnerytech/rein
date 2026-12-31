import { recordedLang } from '../menu-language.js';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError } from '../errors.js';
import { parseWindow, resolveWindow } from '../command.js';
import { DEFAULT_LANG, type Tier } from '../options.js';
import { LEAD_PERSONA, personaTuning, pickTuning, type PersonaCatalog, type Tuning } from '../personas.js';
import { contextRoot } from '../locations.js';
import { lookupProject, projectKeyDir, projectPaths } from '../project.js';
import { assertReinPath, keepsOut, REIN_DIR } from '../storage.js';
import { nextSessionName } from '../session-name.js';
import { teamFolder, terminalNetwork } from './account.js';
import { copiedRuns } from './copy.js';
import { LEAD_NAME, DEFAULT_DYNAMIC_MAX, isValidName, memberNameFor, numberMembers, type MemberDef, type TeamDef } from './definition.js';
import { onOpencode } from './program.js';
import { realPorts, type RunStore, type TeamPorts } from './ports.js';
import { boardHolder, boardUser } from './project-board.js';
import { ALL_WORKTREES, choosePlace, hasLeftovers, memberWorktree, runWorktreesDir, worktreeBase, type WorkspaceOf } from './workspace.js';
import { leadSessionId } from './lead-place.js';
import { activeMembers, fsRunStore, runDir, runIdAfter, sessionNameFor, tmuxNameFor, type RunMember, type TeamRun } from './registry.js';
import { NO_PROFILES, type TeamProfiles } from './profiles.js';
import { normalizeModelCalls } from '../shared/model-calls.js';
import { normalizeQuota } from '../shared/quota.js';
import type { AccountMark, PinnedTuning } from '../shared/run-record.js';
import { usage } from '../say.js';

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
 * a safe copy (ADR 0023, section 3a), a note, an archived board or a folder of its own with its board, with or without
 * git and worktrees. Both places the project may keep its files are looked at. In small letters on both sides: some disks do not tell capitals apart.
 */
function leftWork(cwd: string, env: NodeJS.ProcessEnv): (run: string) => boolean {
  const { root, key } = lookupProject(cwd, env);
  const files = [join(root, REIN_DIR), projectKeyDir(key, env)]
    .flatMap((dir) => [...namesIn(join(dir, 'memory')), ...namesIn(join(dir, 'boards'))])
    .map((name) => name.toLowerCase());
  const copies = copiedRuns(cwd);
  // What `prune` leaves of a run from an older rein (ADR 0008): the new lead would read its board as its own.
  const folders = new Set(namesIn(join(root, REIN_DIR, 'runs')).map((name) => name.toLowerCase()));
  return (run) => {
    const id = run.toLowerCase();
    // `<run>_<name>.md` is a note, `<run>.md` and `<run>.<n>.md` are boards.
    return copies.has(id) || folders.has(id) || files.some((name) => name.startsWith(`${id}_`) || name.startsWith(`${id}.`));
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
  /** The language of rein's messages when the definition chooses none: the menu's, or `--lang`'s. */
  lang?: string;
  /** Run ids to skip, besides those in the registry (taken by a concurrent start). */
  taken?: string[];
  /** A registry folder to use instead of `ports.runs`. */
  dir?: string;
  /** The persona's model and effort, recorded where the team leaves them unset (default: none). */
  tuningOf?: TuningOf;
  /** Which personas work in a worktree of their own (default: all). Without git, or with `def.worktrees` false, none do. */
  workspaceOf?: WorkspaceOf;
  /** What was settled for its members on another program (ADR 0021, step 2c). */
  programs?: { ownRepository: boolean };
  /** The personas of the user's own that an isolated team has. */
  ownPersonas?: string[];
  /** The `.env` profiles the team and its members start with (ADR 0018, item 8); absent: none. */
  profiles?: TeamProfiles;
  /** What the sessions with no profile run in, as `accountLabel` tells it: written to the record for the hub. */
  account?: string;
  /** What the folder's account is, kept with the folder to compare with later. */
  mark?: AccountMark;
}

function runsFor(dir: string | undefined, ports: TeamPorts): RunStore {
  return dir === undefined ? ports.runs : fsRunStore({ dir });
}

/** The board and specs go where the project's storage mode says, and stay there for this run (ADR 0007, ADR 0011). */
function workDirOf(paths: ReturnType<typeof projectPaths>, id: string, env: NodeJS.ProcessEnv): string {
  if (paths.runs === undefined) return runDir(id, env);
  assertReinPath(paths.root, 'runs');
  assertReinPath(paths.root, 'specs');
  assertReinPath(paths.root, 'board');
  const inProject = join(paths.runs, id);
  return keepsOut(inProject) ? inProject : runDir(id, env);
}

/** `id`, or the next number of it that no older run left anything under: a host session, a branch, a worktree folder or work. */
function freeRunId(id: string, cwd: string, members: readonly string[], repo: string | undefined, ports: TeamPorts): string {
  const kept = leftWork(cwd, ports.env);
  const sessionLeft = (name: string): boolean => ports.host.probe(name) !== 'absent';
  const used = (run: string): boolean =>
    kept(run) || sessionLeft(leadSessionId(run)) || members.some((name) => sessionLeft(tmuxNameFor(run, name))) || (repo !== undefined && hasLeftovers(run, repo, ports, cwd));
  let free = id;
  while (used(free)) {
    const n = Number(/-(\d+)$/.exec(free)?.[1] ?? '0') + 1;
    free = free.replace(/-\d+$/, `-${String(n).padStart(2, '0')}`);
  }
  return free;
}

/** rein's own messages take `fallback` when the definition chooses no language; only the definition's is chosen for the answers. */
function languageOf(def: TeamDef, fallback: string | undefined): Pick<TeamRun['options'], 'lang' | 'langChosen'> {
  return def.lang === undefined ? { lang: fallback ?? DEFAULT_LANG } : { lang: def.lang, langChosen: true };
}

/**
 * Turns a definition into a run record for `cwd`, picking a run id whose host sessions are free,
 * past the ids in the registry and in `taken`. The lead and each member record the model
 * and effort they run with: their own in the definition, else the team's, else their persona's in
 * the team's cost tier;
 * and their auto-compact window: their own, else the team's, else REIN_AUTOCOMPACT or the default.
 */
export function createRun(def: TeamDef, team: string, cwd: string, opts: CreateRunOptions = {}, ports: TeamPorts = realPorts()): TeamRun {
  const { taken = [], tuningOf = NO_TUNING, workspaceOf = ALL_WORKTREES, profiles = NO_PROFILES, programs } = opts;
  const now = opts.now ?? ports.now();
  const language = languageOf(def, opts.lang);
  const { lang } = language;
  const teamTuning = { model: def.model, effort: def.effort };
  const tuned = (session: { persona: string; model?: string; effort?: string }): Tuning & { pinned: PinnedTuning } => {
    const pinned = pinTuning(session, teamTuning);
    return { ...tuningFields(pickTuning(pinned, tuningOf(session.persona, lang, def.tier))), pinned };
  };
  const folder = teamFolder(ports.env);
  const members = numberMembers(def.members);
  const base = worktreeBase(cwd, def.worktrees !== false, ports.git);
  const first = runIdAfter(cwd, team, [...runsFor(opts.dir, ports).list().map((r) => r.run), ...taken]);
  const id = freeRunId(first, cwd, members.map((m) => m.name), 'base' in base ? base.repo : undefined, ports);
  const paths = projectPaths(cwd, ports.env);
  const workDir = workDirOf(paths, id, ports.env);
  const addedAt = now.toISOString();
  // A repository of its own takes the place of a worktree, whatever the persona works in.
  const ownRepository = programs?.ownRepository === true;
  const hasPlace = (m: MemberDef): boolean => (m.program !== undefined && ownRepository) || workspaceOf(m.persona, lang) === 'worktree';
  const inWorktree = members.filter(hasPlace).map((m) => m.name);
  const place = 'base' in base ? choosePlace(id, recordedLang(language), ports, { cwd, repo: base.repo, members: inWorktree, claude: folder.dir }) : undefined;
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
    members: members.map((m) => {
      const member: RunMember = {
        name: m.name,
        persona: m.persona,
        ...tuned(m),
        autocompact: resolveWindow(ports.env, m.autocompact, def.autocompact),
        ...gatewayField(profiles.of(m.persona, m.name)),
        session: sessionNameFor(id, m.name),
        host: { kind: ports.host.kind, id: tmuxNameFor(id, m.name) },
        ...('base' in base && place && hasPlace(m) ? { worktree: memberWorktree(place.dir, id, m.name, cwd, base.repo) } : {}),
        addedAt,
      };
      if (m.program !== undefined) onOpencode(member, { model: m.model!, effort: m.effort }, ownRepository);
      return member;
    }),
    options: {
      ...language,
      ...accessOf(def, opts.ownPersonas),
      model: def.model,
      effort: def.effort,
      ...(def.tier !== undefined ? { tier: def.tier } : {}),
      ...('base' in base && place ? { worktrees: { base: base.base, ...place } } : {}),
      workDir,
      board,
      // The Claude Code folder the team's sessions take their account from (ADR 0012, section 10): written before the first starts.
      profile: { ...folder, ...opts.mark },
      // The terminal's proxies and certificates that the folder does not set: every session of the team takes them from here (ADR 0012, section 10).
      network: terminalNetwork(ports.env, folder).network,
      ...(profiles.team !== undefined ? { gateway: profiles.team } : {}),
      ...(Object.keys(profiles.hosts).length ? { gateways: profiles.hosts } : {}),
      ...(opts.account ? { account: opts.account } : {}),
      ...(shared ? { boardHolder: boardHolder() } : {}),
      specs: paths.specs,
      memory: paths.memory,
      ...(def.dynamic ? { dynamic: { ...def.dynamic, max: def.dynamic.max ?? DEFAULT_DYNAMIC_MAX } } : {}),
      ...(def.autocompact !== undefined ? { autocompact: parseWindow(def.autocompact, 'for the team', (t) => t.problems.windowOfTeam) } : {}),
      ...(def.quota !== undefined ? { quota: normalizeQuota(def.quota) } : {}),
      ...(def.modelCalls !== undefined ? { modelCalls: normalizeModelCalls(def.modelCalls) } : {}),
    },
    stoppedAt: null,
  };
}

/** What the team's sessions may do without asking, and whether they read the repository alone (ADR 0028). */
const accessOf = ({ permission, repoOnly }: TeamDef, ownPersonas: string[] | undefined): Pick<TeamRun['options'], 'permission' | 'repoOnly' | 'ownPersonas'> => ({
  permission: permission ?? 'yolo',
  ...(repoOnly ? { repoOnly: true, ...(ownPersonas ? { ownPersonas } : {}) } : { repoOnly: false }),
});

/** The record's field for a session's profile; nothing for a session with none. */
const gatewayField = (name: string | undefined): { gateway?: string } => (name === undefined ? {} : { gateway: name });

export function limitError(run: TeamRun, max: number): UsageError {
  // The limit can be set under the members a team already has (`rein team set --max`).
  const active = activeMembers(run).length;
  return usage((t) => t.teamErrors.atLimit(run.run, active, max));
}

/** Where a new member runs: its session's host, its environment, its folder and its profile. */
interface NewMemberContext {
  hostKind?: string;
  env?: NodeJS.ProcessEnv;
  autocompact?: string;
  workspaceOf?: WorkspaceOf;
  repoOf?: (cwd: string) => string;
  /** The address of the member's profile; the team's when left out. */
  gateway?: string;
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
  { hostKind = 'tmux', env = process.env, autocompact, workspaceOf = ALL_WORKTREES, repoOf = contextRoot, gateway = run.options.gateway }: NewMemberContext = {},
): RunMember {
  const dynamic = run.options.dynamic;
  if (dynamic) {
    if (dynamic.allow && !dynamic.allow.includes(persona)) {
      const allowed = dynamic.allow.join(', ');
      throw usage((t) => t.teamErrors.notAllowed(persona, run.run, allowed));
    }
    if (activeMembers(run).length >= dynamic.max) throw limitError(run, dynamic.max);
  }
  const taken = run.members.map((m) => m.name);
  const numbered = (given: string): string => (/-\d+$/.test(given) ? given : nextSessionName(given, taken));
  const memberName = name ? numbered(name) : memberNameFor(persona, taken);
  if (!isValidName(memberName) || /^lead(-\d+)?$/.test(memberName) || taken.includes(memberName)) {
    throw usage((t) => t.teamErrors.takenMemberName(memberName, run.run));
  }
  const pinned = pinTuning(dynamic, run.options);
  const tuning = pickTuning(pinned, tuningOf(persona, run.options.lang, run.options.tier));
  return {
    name: memberName,
    persona,
    session: sessionNameFor(run.run, memberName),
    host: { kind: hostKind, id: tmuxNameFor(run.run, memberName) },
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
