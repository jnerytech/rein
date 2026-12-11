import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { UsageError } from '../args.js';
import { parseWindow } from '../command.js';
import { writeJsonAtomic } from '../fs-util.js';
import { isPermissionMode, type PermissionMode } from '../options.js';
import { findProjectRoot } from '../personas.js';
import { nextSessionName } from '../session-name.js';

/** One member of a team; `name` is how teammates and the lead refer to it. */
export interface MemberDef {
  name: string;
  persona: string;
  model?: string;
  effort?: string;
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
  /** Auto-compact window of every session that sets none of its own. */
  autocompact?: string;
  permission?: PermissionMode;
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

/** The persona that leads every team. */
export const LEAD_PERSONA = 'lead';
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
export const RESERVED_TEAM_NAMES = new Set(['add', 'attach', 'status', 'stop', 'resume', 'remove', 'refresh', 'list', 'member', 'prune', 'help']);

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
};

function trimName(name: string): string {
  return name.slice(0, 40).replace(/-+$/, '');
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

/** Throws a UsageError for an unusable team; returns warnings for a usable but questionable one. */
export function validateTeam(def: TeamDef, personaNames: ReadonlySet<string>): string[] {
  const known = [...personaNames].join(', ') || '(none)';
  const checkPersona = (persona: string, who: string): void => {
    if (!personaNames.has(persona)) {
      throw new UsageError(`Unknown persona "${persona}" for ${who}. Available: ${known}.`);
    }
  };

  if ('coordinator' in def || (def.lead !== undefined && 'persona' in def.lead)) {
    throw new UsageError('A team cannot choose its leader: the lead always leads. Keep only lead: { model, effort, autocompact }.');
  }
  checkPersona(LEAD_PERSONA, 'the lead');
  if (!Array.isArray(def.members)) throw new UsageError('The team has no member list.');
  if (def.members.length === 0 && !def.dynamic) {
    throw new UsageError('A team needs at least one member (or be dynamic, so the lead recruits them).');
  }
  if (def.dynamic) {
    const { max = DEFAULT_DYNAMIC_MAX, allow } = def.dynamic;
    if (!Number.isInteger(max) || max < 1) throw new UsageError(`The dynamic limit must be a whole number of at least 1, not ${max}.`);
    if (def.members.length > max) {
      throw new UsageError(`The team starts with ${def.members.length} members, above its dynamic limit of ${max}.`);
    }
    if (allow !== undefined) {
      if (!Array.isArray(allow) || allow.length === 0) throw new UsageError('The allowed personas of a dynamic team cannot be empty.');
      for (const persona of allow) checkPersona(persona, 'the allowed recruits');
    }
  }
  const seen = new Set<string>();
  for (const member of def.members) {
    if (!member.name || !isValidName(member.name)) {
      throw new UsageError(`Invalid member name "${member.name}": use lowercase letters, digits and hyphens.`);
    }
    if (LEAD_LIKE.test(member.name)) throw new UsageError(`"${member.name}" is reserved for the lead.`);
    if (seen.has(member.name)) throw new UsageError(`Member name "${member.name}" is used twice.`);
    seen.add(member.name);
    checkPersona(member.persona, `member "${member.name}"`);
  }
  if (def.permission !== undefined && !isPermissionMode(def.permission)) {
    throw new UsageError(`Invalid permission "${def.permission}".`);
  }
  const windows: [string | undefined, string][] = [
    [def.autocompact, 'for the team'],
    [def.lead?.autocompact, 'for the lead'],
    ...def.members.map((m): [string | undefined, string] => [m.autocompact, `for member "${m.name}"`]),
    [def.dynamic?.autocompact, 'for recruits'],
  ];
  for (const [window, who] of windows) if (window !== undefined) parseWindow(window, who);

  const warnings: string[] = [];
  if (def.dynamic) {
    const max = def.dynamic.max ?? DEFAULT_DYNAMIC_MAX;
    if (max > DYNAMIC_WARNING_THRESHOLD) {
      warnings.push(
        `A dynamic limit of ${max} allows ${max + 1} Claude sessions at once. Idle members cost no tokens, but each one that works does, and each session uses memory (about 250 MB).`,
      );
    }
  } else if (def.members.length > MEMBER_WARNING_THRESHOLD) {
    warnings.push(
      `${def.members.length} members means ${def.members.length + 1} Claude sessions running at once; expect a high token cost.`,
    );
  }
  return warnings;
}

export function userTeamDir(env: NodeJS.ProcessEnv = process.env): string {
  const configHome = env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(configHome, 'rein', 'teams');
}

export function projectTeamDir(cwd: string = process.cwd()): string {
  return join(findProjectRoot(cwd), '.rein', 'teams');
}

/** A team file's definition, or why it cannot be read. */
function readTeamFile(path: string): { def: TeamDef; error?: string } {
  try {
    return { def: JSON.parse(readFileSync(path, 'utf8')) as TeamDef };
  } catch (err) {
    return { def: { members: [] }, error: `Could not read team file ${path}: ${(err as Error).message}` };
  }
}

/**
 * Why `def` cannot start, by `validateTeam` on its members numbered as the menu starts them; also
 * catches a file whose shape is not a team at all.
 */
function invalidReason(def: TeamDef, personas: ReadonlySet<string>): string | undefined {
  try {
    validateTeam({ ...def, members: Array.isArray(def.members) ? numberMembers(def.members) : def.members }, personas);
    return undefined;
  } catch (err) {
    return err instanceof UsageError ? err.message : 'The file is not a valid team definition.';
  }
}

function listDir(dir: string, source: TeamSource, personas?: ReadonlySet<string>): SavedTeam[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json') && isValidName(file.slice(0, -5)))
    .map((file) => {
      const path = join(dir, file);
      const { def, error } = readTeamFile(path);
      const invalid = error ?? (personas ? invalidReason(def, personas) : undefined);
      return { name: file.slice(0, -5), source, path, def, ...(invalid ? { error: invalid } : {}) };
    });
}

/**
 * Saved teams; a project team hides a user team of the same name. A team that cannot start is
 * listed with its `error`: unreadable files always, and, given the known `personas`, definitions
 * `validateTeam` rejects.
 */
export function listTeams(
  cwd: string = process.cwd(),
  userDir: string = userTeamDir(),
  personas?: ReadonlySet<string>,
): SavedTeam[] {
  const byName = new Map<string, SavedTeam>();
  for (const team of listDir(userDir, 'user', personas)) byName.set(team.name, team);
  for (const team of listDir(projectTeamDir(cwd), 'project', personas)) byName.set(team.name, team);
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
  const permission = def.permission ?? 'yolo';
  const mode = permission === 'yolo' ? 'yolo mode, with every permission check skipped' : `${permission} mode`;
  return `using project team ${path}; the repository defines it, and its sessions run in ${mode}.`;
}

/** Writes a team definition atomically and returns its path. */
export function saveTeam(
  name: string,
  def: TeamDef,
  where: TeamSource,
  cwd: string = process.cwd(),
  userDir: string = userTeamDir(),
): string {
  if (!isValidName(name) || RESERVED_TEAM_NAMES.has(name)) {
    throw new UsageError(`Invalid team name "${name}": use lowercase letters, digits and hyphens, not a subcommand.`);
  }
  const dir = where === 'project' ? projectTeamDir(cwd) : userDir;
  const path = join(dir, `${name}.json`);
  writeJsonAtomic(path, def);
  return path;
}
