import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { UsageError } from '../args.js';
import { isPermissionMode, type PermissionMode } from '../options.js';
import { findProjectRoot } from '../personas.js';

/** One member of a team; `name` is how teammates and the coordinator refer to it. */
export interface MemberDef {
  name: string;
  persona: string;
  model?: string;
  effort?: string;
}

/** A saved (or ad hoc) team: who is in it and how every session starts. */
export interface TeamDef {
  coordinator: { persona: string; model?: string; effort?: string };
  members: MemberDef[];
  lang?: string;
  model?: string;
  effort?: string;
  permission?: PermissionMode;
}

export type TeamSource = 'user' | 'project';

export interface SavedTeam {
  name: string;
  source: TeamSource;
  path: string;
  def: TeamDef;
}

export const DEFAULT_COORDINATOR = 'coordinator';
/** Above this many members rein warns about token cost. */
export const MEMBER_WARNING_THRESHOLD = 5;

const NAME = /^[a-z0-9][a-z0-9-]*$/;
/** Words `rein team` reads as subcommands, so they cannot name a team. */
export const RESERVED_TEAM_NAMES = new Set(['add', 'attach', 'status', 'stop', 'list', 'member', 'help']);

export function isValidName(name: string): boolean {
  return NAME.test(name);
}

/** A member name for `persona` that is not in `taken`: the persona itself, then `-2`, `-3`... */
export function memberNameFor(persona: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(persona) && persona !== 'coordinator') return persona;
  for (let i = 2; ; i++) {
    const candidate = `${persona}-${i}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** Builds a team from persona names, naming repeated personas `-2`, `-3`. */
export function teamFromPersonas(personas: string[], coordinator = DEFAULT_COORDINATOR): TeamDef {
  const members: MemberDef[] = [];
  for (const persona of personas) {
    members.push({ name: memberNameFor(persona, members.map((m) => m.name)), persona });
  }
  return { coordinator: { persona: coordinator }, members };
}

/** Throws a UsageError for an unusable team; returns warnings for a usable but questionable one. */
export function validateTeam(def: TeamDef, personaNames: ReadonlySet<string>): string[] {
  const known = [...personaNames].join(', ') || '(none)';
  const checkPersona = (persona: string, who: string): void => {
    if (!personaNames.has(persona)) {
      throw new UsageError(`Unknown persona "${persona}" for ${who}. Available: ${known}.`);
    }
  };

  if (!def.coordinator?.persona) throw new UsageError('The team has no coordinator persona.');
  checkPersona(def.coordinator.persona, 'the coordinator');
  if (!Array.isArray(def.members) || def.members.length === 0) {
    throw new UsageError('A team needs at least one member.');
  }
  const seen = new Set<string>();
  for (const member of def.members) {
    if (!member.name || !isValidName(member.name)) {
      throw new UsageError(`Invalid member name "${member.name}": use lowercase letters, digits and hyphens.`);
    }
    if (member.name === 'coordinator') throw new UsageError('"coordinator" is reserved for the coordinator.');
    if (seen.has(member.name)) throw new UsageError(`Member name "${member.name}" is used twice.`);
    seen.add(member.name);
    checkPersona(member.persona, `member "${member.name}"`);
  }
  if (def.permission !== undefined && !isPermissionMode(def.permission)) {
    throw new UsageError(`Invalid permission "${def.permission}".`);
  }

  const warnings: string[] = [];
  if (def.members.length > MEMBER_WARNING_THRESHOLD) {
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

function readTeamFile(path: string): TeamDef {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as TeamDef;
  } catch (err) {
    throw new UsageError(`Could not read team file ${path}: ${(err as Error).message}`);
  }
}

function listDir(dir: string, source: TeamSource): SavedTeam[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json') && isValidName(file.slice(0, -5)))
    .map((file) => {
      const path = join(dir, file);
      return { name: file.slice(0, -5), source, path, def: readTeamFile(path) };
    });
}

/** Saved teams; a project team hides a user team of the same name. */
export function listTeams(cwd: string = process.cwd(), userDir: string = userTeamDir()): SavedTeam[] {
  const byName = new Map<string, SavedTeam>();
  for (const team of listDir(userDir, 'user')) byName.set(team.name, team);
  for (const team of listDir(projectTeamDir(cwd), 'project')) byName.set(team.name, team);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function findTeam(name: string, cwd: string = process.cwd(), userDir: string = userTeamDir()): SavedTeam | undefined {
  return listTeams(cwd, userDir).find((team) => team.name === name);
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

export function writeJsonAtomic(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(tmp, path);
}
