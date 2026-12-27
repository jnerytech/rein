import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { UsageError } from '../errors.js';
import { parseWindow } from '../command.js';
import { describeProblem, repoFileProblem } from '../rein-path.js';
import { projectReinDir, reinConfigDir } from '../locations.js';
import { ignoreReinDir, projectStorage } from '../project.js';
import { assertReinLayerPath, inWorkTree } from '../storage.js';
import { plain, writeJsonAtomic } from '../fs-util.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from '../menu-texts.js';
import { DEFAULT_LANG, isPermissionMode, isTier, type PermissionMode, type Tier } from '../options.js';
import { nextSessionName } from '../session-name.js';
import { isShownProgramModel, programModelProblem } from '../shared/agent-state.js';
import { EFFORT_NAME } from '../shared/hub-status.js';
import { needsClaudeCode } from './program.js';
import { normalizeQuota, QuotaError, type QuotaOptions } from '../shared/quota.js';
import { normalizeModelCalls, ModelCallsError, type ModelCallsOptions } from '../shared/model-calls.js';
import { LEAD_PERSONA } from '../personas.js';
import { errorOf, usage } from '../say.js';

/** One member of a team; `name` is how teammates and the lead refer to it. */
export interface MemberDef {
  name: string;
  persona: string;
  model?: string;
  effort?: string;
  /**
   * The program the member runs on in place of Claude Code (ADR 0021, step 2c). `model` is then required, as
   * `provider/model`, and `effort` is a variant of it. The file only asks: who starts the team accepts the provider.
   */
  program?: 'opencode';
  /** Auto-compact window of this member (see `parseWindow`). */
  autocompact?: string;
}

/**
 * A dynamic team: the lead recruits and removes members itself, within limits rein enforces
 * in `rein team add`. Every field is optional (`{}` means the defaults).
 */
export interface DynamicDef {
  /** Most active members at once, the starting ones included (default 8). */
  max?: number;
  /** Personas the lead may recruit (default: any). */
  allow?: string[];
  /** Model, effort and auto-compact window for recruits (default: the team's). */
  model?: string;
  effort?: string;
  autocompact?: string;
}

/** A saved (or ad hoc) team: who is in it and how every session starts. */
export interface TeamDef {
  /** The lead's tuning. Its persona is always `lead` (a user or project `lead.md` overrides it). */
  lead?: { model?: string; effort?: string; autocompact?: string };
  /** The starting members; may be empty only in a dynamic team. */
  members: MemberDef[];
  dynamic?: DynamicDef;
  lang?: string;
  model?: string;
  effort?: string;
  /** Cost tier: the model and effort of each persona that nothing above sets (default `medium`). */
  tier?: Tier;
  /** Auto-compact window of every session that sets none of its own. */
  autocompact?: string;
  permission?: PermissionMode;
  /** `false`: every member shares the folder, with no git worktrees (ADR 0005, section 8). Default: worktrees in a git repository. */
  worktrees?: boolean;
  /** A quota limit for the team (ADR 0013): the same object `options.quota` of the run holds. */
  quota?: QuotaOptions;
  /** The model-call limit of a turn (ADR 0014): the same object `options.modelCalls` of the run holds. */
  modelCalls?: ModelCallsOptions;
}

export type TeamSource = 'user' | 'project';

export interface SavedTeam {
  name: string;
  source: TeamSource;
  path: string;
  def: TeamDef;
  /** Why the team cannot start (unreadable file, or a definition `validateTeam` rejects); `def` is then not to be used. */
  error?: string;
}

/** Above this many members rein warns about token cost. */
export const MEMBER_WARNING_THRESHOLD = 5;
/** Default limit of active members in a dynamic team. */
export const DEFAULT_DYNAMIC_MAX = 8;
/**
 * Above this dynamic limit rein warns. Idle members cost no tokens, so the limit is not the
 * expected spend; warning at the default would only be noise.
 */
export const DYNAMIC_WARNING_THRESHOLD = 8;

const NAME = /^[a-z0-9][a-z0-9-]*$/;
/** Words `rein team` reads as subcommands, so they cannot name a team. */
export const RESERVED_TEAM_NAMES = new Set(['add', 'attach', 'status', 'stop', 'resume', 'remove', 'refresh', 'list', 'member', 'lead-session', 'prune', 'sweep', 'edit', 'set', 'help', 'tell', 'copy', 'quota', 'calls']);

export function isValidName(name: string): boolean {
  return NAME.test(name);
}

/** The lead's name inside a run; its session is `<run>-lead-01`. */
export const LEAD_NAME = 'lead-01';
const LEAD_LIKE = /^lead(-\d+)?$/;
const NUMBERED = /-\d+$/;

/**
 * A numbered member name for `persona` that is not in `taken`: `<persona>-01`, then `-02`...
 * (a member whose persona is the lead's gets `lead-member-NN`).
 */
export function memberNameFor(persona: string, taken: Iterable<string>): string {
  const base = persona === 'lead' ? 'lead-member' : persona;
  return nextSessionName(base, taken);
}

/**
 * Members with numbered names. Names that already end in a number are kept; the others (e.g.
 * `reviewer` in a hand-written or 0.4.0 team file) get the next free `-NN` for that name.
 */
export function numberMembers(members: MemberDef[]): MemberDef[] {
  const taken = members.filter((m) => NUMBERED.test(m.name)).map((m) => m.name);
  return members.map((m) => {
    if (NUMBERED.test(m.name)) return m;
    const name = nextSessionName(m.name, taken);
    taken.push(name);
    return { ...m, name };
  });
}

/** Builds a team from persona names, numbering members per persona (`architect-01`, `reviewer-02`). */
export function teamFromPersonas(personas: string[]): TeamDef {
  const members: MemberDef[] = [];
  for (const persona of personas) {
    members.push({ name: memberNameFor(persona, members.map((m) => m.name)), persona });
  }
  return { members };
}

/** What each built-in persona brings to a team name. */
const TEAM_WORDS: Record<string, string> = {
  architect: 'design',
  reviewer: 'review',
  debugger: 'bugfix',
  pm: 'planning',
  'persona-creator': 'personas',
  developer: 'build',
  tester: 'qa',
  devops: 'ops',
  'tech-writer': 'docs',
  security: 'security',
  researcher: 'research',
  'game-designer': 'game',
  'gameplay-developer': 'gameplay',
  'technical-artist': 'art',
  '3d-artist': '3d',
  'audio-designer': 'audio',
};

function trimName(name: string): string {
  return name.slice(0, 40).replace(/(?<!-)-+$/, '');
}

/** Team name suggestions from the members' personas; the first one is the menu's default. */
export function suggestTeamNames(def: TeamDef): string[] {
  const personas = [...new Set(def.members.map((m) => m.persona))];
  const words = [...new Set(personas.map((p) => TEAM_WORDS[p] ?? p))];
  const candidates = [
    trimName(words.slice(0, 3).join('-')),
    trimName(personas.slice(0, 3).join('-')),
    personas.length === 1 ? `${personas[0]}-squad` : 'squad',
    'team',
  ];
  return [...new Set(candidates)].filter((n) => isValidName(n) && !RESERVED_TEAM_NAMES.has(n));
}

/** Refuses a persona that is not there, naming who asks for it. */
type CheckPersona = (persona: string, who: string) => void;

function checkDynamic({ dynamic, members }: TeamDef, texts: MenuTexts['problems'], checkPersona: CheckPersona): void {
  if (!dynamic) return;
  const { max = DEFAULT_DYNAMIC_MAX, allow } = dynamic;
  if (!Number.isInteger(max) || max < 1) throw new UsageError(texts.badLimit(max));
  if (members.length > max) {
    throw new UsageError(texts.overLimit(members.length, max));
  }
  if (allow !== undefined) {
    if (!Array.isArray(allow) || allow.length === 0) throw new UsageError(texts.emptyAllow);
    for (const persona of allow) checkPersona(persona, texts.allowedRecruits);
  }
}

function checkMembers(members: TeamDef['members'], texts: MenuTexts['problems'], checkPersona: CheckPersona): void {
  const seen = new Set<string>();
  for (const member of members) {
    if (!member.name || !isValidName(member.name)) {
      throw new UsageError(texts.badMemberName(member.name));
    }
    if (LEAD_LIKE.test(member.name)) throw new UsageError(texts.leadName(member.name));
    if (seen.has(member.name)) throw new UsageError(texts.twice(member.name));
    seen.add(member.name);
    checkPersona(member.persona, texts.member(member.name));
  }
}

/** All that a member on another program may have in a file: an address, a login or a yes there would be somebody else's choice. */
const PROGRAM_FIELDS = new Set(['name', 'persona', 'program', 'model', 'effort']);

/** What a file wrote, in a message: short, and with nothing that acts on the terminal. */
const quoted = (value: unknown): string => plain(String(JSON.stringify(value))).slice(0, 40);

/** What is wrong with a member that asks for another program; undefined when nothing is, or it asks for none. */
function memberProgramProblem(member: MemberDef, worktrees: unknown, texts: MenuTexts['problems']): string | undefined {
  const { name, persona, program, model, effort } = member as { [field in keyof MemberDef]: unknown } & Pick<MemberDef, 'name' | 'persona'>;
  if (program === undefined) return undefined;
  if (program !== 'opencode') return texts.unknownProgram(name, quoted(program));
  const other = Object.keys(member).find((field) => !PROGRAM_FIELDS.has(field));
  if (other !== undefined) return texts.programField(name, quoted(other));
  if (needsClaudeCode(persona)) return texts.programPersona(name, persona);
  if (typeof model !== 'string' || programModelProblem(model) !== undefined) return texts.programModel(name);
  if (effort !== undefined && (typeof effort !== 'string' || !EFFORT_NAME.test(effort))) return texts.programEffort(name);
  // Its work comes back by a branch of its own, wherever the team starts.
  return worktrees === false ? texts.programWorktrees(name) : undefined;
}

/** What is wrong with a team that asks for another program than Claude Code: that session never starts on Claude Code in its place. */
function programProblem({ lead, members, dynamic, ...team }: TeamDef, texts: MenuTexts['problems']): string | undefined {
  if ([team, lead, dynamic].some((part) => part && typeof part === 'object' && 'program' in part)) return texts.programOutsideMember;
  for (const member of members) {
    const problem = memberProgramProblem(member, team.worktrees, texts);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/** A member in a list of teams: its name, and the program and model of one that is not on Claude Code. */
export function listedMember({ name, program, model }: MemberDef): string {
  if (program === undefined) return name;
  const runsOn = isShownProgramModel(model) ? [program, model] : [program];
  return `${name} (${runsOn.join(', ')})`;
}

/** Stops a team with a member on another program: the checks of its start are ADR 0021, step 2c, and until then the message says how to add it. */
export function refuseProgramMembers(def: TeamDef, texts: MenuTexts['problems']): void {
  const asks = def.members.find((member) => member.program !== undefined);
  if (!asks) return;
  const { name, persona, model } = asks;
  throw errorOf(UsageError, () => texts.programInFile(name, persona, isShownProgramModel(model) ? model : '<provider/model>'));
}

/** The team's own settings, each in the form rein takes. */
function checkSettings(def: TeamDef, texts: MenuTexts['problems']): void {
  if (def.permission !== undefined && !isPermissionMode(def.permission)) {
    throw new UsageError(texts.badPermission(def.permission));
  }
  if (def.tier !== undefined && !isTier(def.tier)) throw new UsageError(texts.badTier(def.tier));
  if (def.worktrees !== undefined && typeof def.worktrees !== 'boolean') throw new UsageError(texts.badWorktrees);
  checkLimits(def, texts);
}

function checkLimits(def: TeamDef, texts: MenuTexts['problems']): void {
  if (def.quota !== undefined) {
    try {
      normalizeQuota(def.quota);
    } catch (err) {
      if (err instanceof QuotaError) throw new UsageError(texts.badQuota(err.said(texts.quota)));
      throw err;
    }
  }
  if (def.modelCalls !== undefined) {
    try {
      normalizeModelCalls(def.modelCalls);
    } catch (err) {
      if (err instanceof ModelCallsError) throw new UsageError(err.said(texts.modelCalls));
      throw err;
    }
  }
}

function checkWindows(def: TeamDef, texts: MenuTexts['problems']): void {
  const windows: [string | undefined, string][] = [
    [def.autocompact, texts.windowOfTeam],
    [def.lead?.autocompact, texts.windowOfLead],
    ...def.members.map((m): [string | undefined, string] => [m.autocompact, texts.windowOfMember(m.name)]),
    [def.dynamic?.autocompact, texts.windowOfRecruits],
  ];
  for (const [window, who] of windows) {
    if (window === undefined) continue;
    try {
      parseWindow(window, who);
    } catch {
      throw new UsageError(texts.badWindow(window.trim(), who));
    }
  }
}

/** A team that can start, but is likely larger than the user wants. */
function sizeWarnings({ dynamic, members }: TeamDef, texts: MenuTexts['problems']): string[] {
  if (dynamic) {
    const max = dynamic.max ?? DEFAULT_DYNAMIC_MAX;
    return max > DYNAMIC_WARNING_THRESHOLD ? [texts.highLimit(max)] : [];
  }
  return members.length > MEMBER_WARNING_THRESHOLD ? [texts.manyMembers(members.length)] : [];
}

/**
 * Throws a UsageError for an unusable team; returns warnings for a usable but questionable one.
 * `texts` words both: English, or the menu's language.
 */
export function validateTeam(
  def: TeamDef,
  personaNames: ReadonlySet<string>,
  texts: MenuTexts['problems'] = MENU_TEXTS.en.problems,
): string[] {
  try {
    return checkTeam(def, personaNames, texts);
  } catch (err) {
    // Already said in the language asked for; marked so, the hint under it is said in the user's.
    if (err instanceof UsageError) throw errorOf(UsageError, () => err.message);
    throw err;
  }
}

function checkTeam(def: TeamDef, personaNames: ReadonlySet<string>, texts: MenuTexts['problems']): string[] {
  const known = [...personaNames].join(', ') || '(none)';
  const checkPersona: CheckPersona = (persona, who) => {
    if (!personaNames.has(persona)) {
      throw new UsageError(texts.unknownPersona(persona, who, known));
    }
  };

  if ('coordinator' in def || (def.lead !== undefined && 'persona' in def.lead)) {
    throw new UsageError(texts.chosenLeader);
  }
  checkPersona(LEAD_PERSONA, texts.theLead);
  if (!Array.isArray(def.members)) throw new UsageError(texts.noMemberList);
  if (def.members.length === 0 && !def.dynamic) {
    throw new UsageError(texts.noMembers);
  }
  checkDynamic(def, texts, checkPersona);
  checkMembers(def.members, texts, checkPersona);
  const problem = programProblem(def, texts);
  if (problem !== undefined) throw errorOf(UsageError, () => problem);
  checkSettings(def, texts);
  checkWindows(def, texts);
  return sizeWarnings(def, texts);
}

export function userTeamDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(reinConfigDir(env), 'teams');
}

/** Teams shared with a project through its repository: `<project>/.rein/teams` (see `projectReinDir`). */
export function projectTeamDir(cwd: string = process.cwd()): string {
  return join(projectReinDir(cwd), 'teams');
}

/**
 * Where `--save` and the menu put a team when nobody says: the project's `.rein/teams` in a git project
 * whose files are in `.rein/` (`repo` mode), so everything rein keeps for the project is in one place; the user's
 * folder outside git and in `external` mode.
 */
export function defaultTeamSource(cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): TeamSource {
  const { root, mode, filesIn } = projectStorage(cwd, env);
  // A repository that tracks `.rein/` without this machine's choice keeps the context outside it: so do the teams.
  return mode === 'repo' && filesIn === 'repo' && inWorkTree(root) ? 'project' : 'user';
}

/** A team file's definition, or why it cannot be read. */
function readTeamFile(path: string, texts: MenuTexts['problems']): { def: TeamDef; error?: string } {
  try {
    return { def: JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) as TeamDef };
  } catch (err) {
    return { def: { members: [] }, error: texts.unreadable(path, (err as Error).message) };
  }
}

/**
 * Why `def` cannot start, by `validateTeam` on its members numbered as the menu starts them; also
 * catches a file whose shape is not a team at all.
 */
export function invalidReason(def: TeamDef, personas: ReadonlySet<string>, texts: MenuTexts['problems']): string | undefined {
  try {
    validateTeam({ ...def, members: Array.isArray(def.members) ? numberMembers(def.members) : def.members }, personas, texts);
    return undefined;
  } catch (err) {
    return err instanceof UsageError ? err.message : texts.notATeam;
  }
}

function listDir(dir: string, source: TeamSource, texts: MenuTexts['problems'], personas?: ReadonlySet<string>): SavedTeam[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json') && isValidName(file.slice(0, -5)))
    .map((file) => {
      const name = file.slice(0, -5);
      const path = join(dir, file);
      // A project's team is the repository's choice, and git commits links: none is read through one.
      const problem = source === 'project' ? repoFileProblem(dir, file) : undefined;
      const { def, error } = problem
        ? { def: { members: [] }, error: texts.unreadable(path, describeProblem(problem, texts.repoFile)) }
        : readTeamFile(path, texts);
      // `rein team <name>` would run the subcommand, and saveTeam refuses the name.
      const reserved = RESERVED_TEAM_NAMES.has(name) ? texts.reservedFile(name, path) : undefined;
      const invalid = reserved ?? error ?? (personas ? invalidReason(def, personas, texts) : undefined);
      return { name, source, path, def, ...(invalid ? { error: invalid } : {}) };
    });
}

/**
 * Saved teams; a project team hides a user team of the same name. A team that cannot start is
 * listed with its `error`: unreadable files and reserved names always, and, given the known
 * `personas`, definitions `validateTeam` rejects.
 */
export function listTeams(
  cwd: string = process.cwd(),
  userDir: string = userTeamDir(),
  personas?: ReadonlySet<string>,
  texts: MenuTexts['problems'] = MENU_TEXTS.en.problems,
): SavedTeam[] {
  const byName = new Map<string, SavedTeam>();
  for (const team of listDir(userDir, 'user', texts, personas)) byName.set(team.name, team);
  for (const team of listDir(projectTeamDir(cwd), 'project', texts, personas)) byName.set(team.name, team);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A saved team by name. An unreadable team file is a UsageError here; a readable one that
 * `validateTeam` rejects is returned, and fails later, when the team starts.
 */
export function findTeam(name: string, cwd: string = process.cwd(), userDir: string = userTeamDir()): SavedTeam | undefined {
  const team = listTeams(cwd, userDir).find((t) => t.name === name);
  if (team?.error) throw new UsageError(team.error);
  return team;
}

/**
 * The notice `rein team` prints when the definition comes from the project's `.rein/teams`: the
 * repository chose its personas and settings, and every session runs in `def`'s permission mode.
 */
export function projectTeamNotice(path: string, def: TeamDef): string {
  return textsFor(def.lang ?? DEFAULT_LANG).teamStart.projectTeam(path, def.permission ?? 'yolo');
}

/** Writes a team definition atomically and returns its path. */
export function saveTeam(
  name: string,
  def: TeamDef,
  where: TeamSource,
  cwd: string = process.cwd(),
  userDir: string = userTeamDir(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (!isValidName(name) || RESERVED_TEAM_NAMES.has(name)) {
    throw usage((t) => t.commandErrors.badTeamName(name));
  }
  const dir = where === 'project' ? projectTeamDir(cwd) : userDir;
  const path = join(dir, `${name}.json`);
  if (where === 'project') {
    assertReinLayerPath(dir, `${name}.json`);
    ignoreReinDir(dirname(dirname(dir)), env);
  }
  writeJsonAtomic(path, def);
  return path;
}
