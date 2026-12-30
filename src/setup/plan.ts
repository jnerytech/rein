/**
 * The plan of a setup (ADR 0033, sections 2 and 3): what a Claude session drafted with the person, as text on standard
 * input, checked and kept in the project's private folder until the person says yes to it in a terminal. A plan changes
 * nothing by itself. `checkPlan` is the whole check, and the review runs it again on what it reads: any session with a
 * shell can write the file. What it refuses is said in English, since a session reads it.
 */
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { contextBase, CONTEXT_SEGMENTS, type ContextLayer } from '../context.js';
import { defaultContextLayer } from '../context-command.js';
import { checkText } from '../context-review.js';
import { UsageError } from '../errors.js';
import { plain, removeFile, safeRead, writeFileAtomic } from '../fs-util.js';
import { whyNotIsolated } from '../isolation.js';
import { languageName, normalizeLang } from '../lang.js';
import { nearCommand } from '../near-command.js';
import { heldKey } from '../notes.js';
import { DEFAULT_LANG, EFFORT_LEVELS, isEffort, isPermissionMode, isTier, PERMISSION_MODES, type PermissionMode, TIERS } from '../options.js';
import { ALL_COMPLEMENT, complementNames, CREATOR, hasHeader, LEAD_PERSONA, parsePersonaFile, type PersonaCatalog, privatePersonaDir, projectPersonaDir, withoutUserPersonas } from '../personas.js';
import { contextFiles, isProject, lookupProject, projectKeyDir } from '../project.js';
import { configPathProblem, reinPathProblem } from '../rein-path.js';
import { refused } from '../say.js';
import { QUOTA_WINDOWS } from '../shared/quota.js';
import { inWorkTree, isStorageMode, REIN_DIR, type StorageMode } from '../storage.js';
import { isValidName, RESERVED_TEAM_NAMES, type TeamDef, validateTeam } from '../team/definition.js';
import { checkBring, type PlannedBring } from './bring.js';

/** The version of the text `rein setup save` reads and of the JSON `rein setup facts` prints: the skill names the one it knows. */
export const CONTRACT = 1;
export const MAX_PLAN_BYTES = 256 * 1024;
/** The most a file of instructions may have, as the review of a session's (`context-review.ts`). */
const MAX_TEXT_BYTES = 64 * 1024;
export const MAINTAINER = 'maintainer';
/** The most members a plan starts, and the most its lead may recruit up to: the review has to stay readable. */
const MOST_MEMBERS = 30;

export interface PlannedText {
  text: string;
  /** The SHA-256 of the file when the plan was kept; null when there was none. */
  base: string | null;
}

export interface PlannedContext extends PlannedText {
  name: string;
  /** Where the project keeps its files. Never `global`: a plan of one project carries no instructions for the others. */
  layer: Exclude<ContextLayer, 'global'>;
}

/** The part of a team a plan may set. Every field of it has a line in the review; any other is refused. */
export type PlannedTeam = Pick<TeamDef, 'members' | 'lang' | 'tier' | 'permission' | 'worktrees' | 'quota'> & { dynamic?: { max?: number } };

export interface PlannedSession {
  persona?: string;
  permission: PermissionMode;
  model?: string;
  effort?: string;
}

/** A part that is not there is not changed. */
export interface SetupPlan {
  schemaVersion: typeof CONTRACT;
  lang?: string;
  /** The language of the conversation that wrote the plan: rein's screens show it in that one. It changes nothing. */
  conversation?: string;
  storage?: StorageMode;
  gitTracked?: boolean;
  /** Whether git sees the specs; left out, they stay as they are. */
  specs?: boolean;
  team?: { name: string; def: PlannedTeam };
  single?: PlannedSession;
  context?: PlannedContext[];
  maintainer?: PlannedText;
  /** What of the person's own the project brings in (ADR 0036, section 5). */
  bring?: PlannedBring[];
}

/** One thing to correct: the field or the section it is in, and the line of the section's text, from 1. */
export interface PlanProblem {
  at: string;
  line?: number;
  text: string;
}

export interface PlanWorld {
  cwd: string;
  env: NodeJS.ProcessEnv;
  catalog: PersonaCatalog;
}

export type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
/** What the plan wrote, in a message: short, and with nothing that acts on a terminal. */
const quoted = (value: unknown): string => plain(String(JSON.stringify(value))).slice(0, 60);
export const hashOf = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');

// ---- Where the files of a plan go ----

/** The path of a context file of the plan. */
export const contextPath = (world: PlanWorld, { name, layer }: Pick<PlannedContext, 'name' | 'layer'>): string => contextFiles(world.cwd, name, world.env).paths[layer];

/** The path of the project's maintainer, where the plan puts the project's files. */
export function maintainerPath({ cwd, env }: PlanWorld, layer: PlannedContext['layer']): string {
  const dir = layer === 'repo' ? projectPersonaDir(cwd) : privatePersonaDir(lookupProject(cwd, env).key, env);
  return join(dir, DEFAULT_LANG, `${MAINTAINER}.md`);
}

/** Where the plan puts instructions: where it says that files live, else where the project keeps them. */
export function layerOf({ cwd, env }: PlanWorld, storage: StorageMode | undefined): PlannedContext['layer'] {
  if (storage) return storage === 'repo' ? 'repo' : 'project';
  return defaultContextLayer(cwd, env) === 'repo' ? 'repo' : 'project';
}

/** The personas a plan may start. Not the creator: its sessions may write instructions, which here need a plan of their own. */
export const plannedPersonas = (catalog: PersonaCatalog): string[] => [...catalog.keys()].filter((name) => name !== CREATOR);

/** What has a file of instructions. The file of a persona of the project's own is the persona itself (ADR 0017). */
export const instructionNames = (): Set<string> => new Set([ALL_COMPLEMENT, ...complementNames()]);


/**
 * The text at `path`, a file of instructions or the maintainer, never through a link, of the file or of a folder on its
 * way; undefined when there is none, and null for one that is there and that rein does not read.
 */
export function presentText(path: string): string | null | undefined {
  const base = contextBase(path);
  if (base === undefined || configPathProblem(base, ...CONTEXT_SEGMENTS, basename(path))) return null;
  // The `.rein` of a repository may be a link itself: git commits those.
  if (basename(base) === REIN_DIR && reinPathProblem(dirname(base))) return null;
  const read = safeRead(path, MAX_TEXT_BYTES);
  if ('text' in read) return read.text;
  return read.unreadable === 'missing' ? undefined : null;
}

// ---- The check ----

export type Say = (at: string, text: string, line?: number) => void;

/** Puts what is said in `problems`. */
export const collector = (problems: PlanProblem[]): Say => (at, text, line) => {
  // A plan names its own fields, and what is said of them goes to a terminal.
  problems.push({ at: plain(at).slice(0, 80), text, ...(line === undefined ? {} : { line }) });
};

function unknownFields(value: Fields, known: readonly string[], at: string, say: Say): void {
  for (const field of Object.keys(value)) if (!known.includes(field)) say(at || field, `${quoted(field)} is not a part of a plan.`);
}

/** The end of a refusal: what may be written. */
export const oneOf = (values: readonly string[]): string => `It is one of: ${values.join(', ')}.`;
export const YES_NO = oneOf(['yes', 'no']);
const unknownPersona = (name: unknown, known: ReadonlySet<string>): string => {
  const near = typeof name === 'string' ? nearCommand(name, known) : undefined;
  const hint = near ? `Did you mean "${near}"?` : `There are: ${[...known].join(', ')}.`;
  return `No persona is called ${quoted(name)}. ${hint}`;
};

/** What no text that enters a prompt may have: nothing in it, too much, a key, or a character that does not show. */
function checkInstructions(at: string, value: Fields, before: string | null | undefined, say: Say): value is { text: string; base: string | null } & Fields {
  const { text, base } = value;
  if (typeof text !== 'string' || !text.trim()) {
    say(at, 'It has no text.');
    return false;
  }
  if (base !== null && !(typeof base === 'string' && /^[0-9a-f]{64}$/.test(base))) say(at, 'Its base is not the hash of a file.');
  if (Buffer.byteLength(text) > MAX_TEXT_BYTES) say(at, `It is over ${MAX_TEXT_BYTES / 1024} KB.`);
  if (before === null) say(at, `There is a file already, and rein does not read it: a link, or over ${MAX_TEXT_BYTES / 1024} KB.`);
  const key = heldKey(text);
  if (key !== undefined) say(at, 'It holds what looks like a key. Instructions hold none.', key);
  for (const { n, chars } of checkText(before ?? undefined, text).findings.refused) say(at, `It has a character that does not show: ${chars.join(' ')}.`, n);
  return true;
}

/** Why `name` has no file of instructions. */
function notInstructions(name: unknown, names: ReadonlySet<string>, catalog: PersonaCatalog): string {
  if (name === MAINTAINER) return `The maintainer is a persona: its section is === persona ${MAINTAINER} ===.`;
  if (typeof name === 'string' && catalog.has(name)) return `${quoted(name)} is a persona of this project, and a plan does not write it: the person edits its file.`;
  return unknownPersona(name, names);
}

function checkContext(value: unknown, layer: PlannedContext['layer'], world: PlanWorld, say: Say): void {
  if (!Array.isArray(value)) return say('context', 'It is not a list.');
  const names = instructionNames();
  const seen = new Set<unknown>();
  for (const file of value as unknown[]) {
    if (!isObject(file)) {
      say('context', 'It has something that is not a file.');
      continue;
    }
    const { name } = file;
    if (typeof name !== 'string' || !names.has(name)) {
      say('context', notInstructions(name, names, world.catalog));
      continue;
    }
    if (seen.has(name)) say(name, 'It is there twice.');
    seen.add(name);
    unknownFields(file, ['name', 'layer', 'text', 'base'], name, say);
    // `global` among them: those instructions have a command of their own.
    if (file.layer !== layer) say(name, 'It does not go where this project keeps its files.');
    else if (checkInstructions(name, file, presentText(contextPath(world, { name, layer })), say) && hasHeader(file.text)) {
      say(name, 'It starts with --- lines, as a persona does, and rein would not load it.');
    }
  }
}

function checkMaintainer(value: unknown, path: string, say: Say): void {
  const at = `persona ${MAINTAINER}`;
  if (!isObject(value)) return say(at, 'It is not a persona.');
  unknownFields(value, ['text', 'base'], at, say);
  if (!checkInstructions(at, value, presentText(path), say)) return;
  const persona = parsePersonaFile(value.text);
  if (!persona.description) say(at, 'It has no description between its first two --- lines.');
  if (persona.name !== MAINTAINER) say(at, `Between its first two --- lines it has: name: ${MAINTAINER}`);
  if (!persona.body) say(at, 'It has nothing after its front lines.');
  for (const problem of persona.invalid) say(at, plain(problem));
}

/** A model or an effort goes on a command line: a plain word. */
const MODEL = /^[A-Za-z0-9][\w.:/@[\]-]{0,99}$/;

/** `permission` is never left out: what a session does when nobody says is to act without asking. */
function checkPermission(value: unknown, say: Say): void {
  if (value === undefined) say('permission', `It is missing: whether sessions act without asking is the person's choice. ${oneOf(PERMISSION_MODES)}`);
  else if (typeof value !== 'string' || !isPermissionMode(value)) say('permission', oneOf(PERMISSION_MODES));
}

function checkSingle(value: unknown, personas: ReadonlySet<string>, say: Say): void {
  if (!isObject(value)) return say('kind', 'It is not a session.');
  unknownFields(value, ['persona', 'permission', 'model', 'effort'], '', say);
  const { persona, model, effort } = value;
  if (persona !== undefined && !(typeof persona === 'string' && personas.has(persona))) say('persona', unknownPersona(persona, personas));
  checkPermission(value.permission, say);
  if (model !== undefined && !(typeof model === 'string' && MODEL.test(model))) say('model', `${quoted(model)} is not the name of a model.`);
  if (effort !== undefined && !(typeof effort === 'string' && isEffort(effort))) say('effort', oneOf(EFFORT_LEVELS));
}

function checkMembers(members: unknown, personas: ReadonlySet<string>, say: Say): boolean {
  if (!Array.isArray(members)) {
    say('members', 'It is not a list of personas.');
    return false;
  }
  if (members.length > MOST_MEMBERS) {
    say('members', `There are ${members.length}, and a plan starts at most ${MOST_MEMBERS}.`);
    return false;
  }
  let good = true;
  const wrong = (text: string): void => {
    good = false;
    say('members', text);
  };
  for (const member of members as unknown[]) {
    if (!isObject(member) || typeof member.name !== 'string') wrong('It has something that is not a member.');
    else {
      if (typeof member.persona !== 'string' || !personas.has(member.persona)) wrong(unknownPersona(member.persona, personas));
      const other = Object.keys(member).find((field) => field !== 'name' && field !== 'persona');
      if (other !== undefined) wrong(`${quoted(other)} is not something a plan sets for one member.`);
    }
  }
  return good;
}

function checkQuota(quota: unknown, say: Say): void {
  if (quota === undefined) return;
  const limits = isObject(quota) && Object.keys(quota).length === 1 ? quota.limits : undefined;
  if (!isObject(limits) || !Object.keys(limits).every((name) => (QUOTA_WINDOWS as readonly string[]).includes(name))) {
    say('limit', `A plan limits only ${QUOTA_WINDOWS.join(' and ')}, as in 5h=80.`);
  }
}

function checkName(name: unknown, say: Say): void {
  if (name === undefined) say('name', 'It is missing: a team has a name.');
  else if (typeof name !== 'string' || !isValidName(name) || RESERVED_TEAM_NAMES.has(name)) {
    say('name', `${quoted(name)} cannot name a team: small letters, digits and hyphens, and not a command of rein team.`);
  }
}

const inRepository = ({ cwd, env }: PlanWorld): boolean => inWorkTree(lookupProject(cwd, env).root);

function checkTeamSettings(def: Fields, lang: unknown, world: PlanWorld, say: Say): void {
  const { tier, worktrees, dynamic } = def;
  checkPermission(def.permission, say);
  if (tier !== undefined && !isTier(tier)) say('tier', oneOf(TIERS));
  if (def.lang !== lang) say('language', 'The team has another language than the plan.');
  if (worktrees !== undefined && typeof worktrees !== 'boolean') say('worktrees', YES_NO);
  else if (worktrees && !inRepository(world)) say('worktrees', 'A folder for each member needs a git repository, and this is none.');
  if (dynamic !== undefined && (!isObject(dynamic) || Object.keys(dynamic).some((field) => field !== 'max'))) say('recruit', YES_NO);
  else if (typeof dynamic?.max === 'number' && dynamic.max > MOST_MEMBERS) say('max', `At most ${MOST_MEMBERS}.`);
  checkQuota(def.quota, say);
}

function checkTeam(value: unknown, lang: unknown, world: PlanWorld, personas: ReadonlySet<string>, say: Say): void {
  if (!isObject(value) || !isObject(value.def)) return say('kind', 'It is not a team.');
  unknownFields(value, ['name', 'def'], '', say);
  const { name, def } = value;
  checkName(name, say);
  let problems = 0;
  const tell: Say = (at, text, line) => {
    problems++;
    say(at, text, line);
  };
  unknownFields(def, ['members', 'dynamic', 'lang', 'tier', 'permission', 'worktrees', 'quota'], '', tell);
  checkTeamSettings(def, lang, world, tell);
  // What is left is what every team file has to pass; it stops at the first, so it comes once the rest is good.
  if (!checkMembers(def.members, personas, tell) || problems) return;
  try {
    validateTeam(def as unknown as TeamDef, new Set([...personas, LEAD_PERSONA]));
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    say('members', err.message);
  }
}

/** Where the files of the project go, and whether git sees them. */
function checkFiles({ storage, gitTracked, specs }: Fields, world: PlanWorld, say: Say): void {
  if (storage !== undefined && !isStorageMode(storage)) say('files', oneOf(['repo', 'private']));
  if (storage === 'repo' && !isProject(world.cwd)) say('files', 'This folder has no git repository, so there is nowhere to keep them in one: files: private, or git init first.');
  if (specs !== undefined && typeof specs !== 'boolean') say('specs', YES_NO);
  else if (specs !== undefined && gitTracked !== true) say('specs', 'It goes only with git: yes.');
  if (gitTracked === undefined) {
    // Left out, the files would be hidden from git with nobody told.
    if (storage === 'repo' && inRepository(world)) say('git', 'With files: repo, say whether git sees them: git: yes or git: no.');
    return;
  }
  if (typeof gitTracked !== 'boolean') say('git', YES_NO);
  else if (storage !== 'repo') say('git', 'It goes only with files: repo.');
  else if (!inRepository(world)) say('git', 'This is not a git repository.');
}

/** A team saved in the repository does not bring in a persona of the person's own (ADR 0036, section 1): its start would be refused. */
function checkIsolated(team: unknown, layer: PlannedContext['layer'], world: PlanWorld, say: Say): void {
  const def = isObject(team) && isObject(team.def) ? team.def : {};
  if (layer !== 'repo' || whyNotIsolated(world) !== undefined) return;
  const kept = withoutUserPersonas(world.catalog);
  const members = Array.isArray(def.members) ? (def.members as unknown[]) : [];
  const names = new Set(members.flatMap((member) => (isObject(member) && typeof member.persona === 'string' ? [member.persona] : [])));
  for (const name of names) if (world.catalog.has(name) && !kept.has(name)) say('members', `${quoted(name)} is a persona of the person's own, which an isolated team of the repository's does not have.`);
}

const isLanguage = (lang: unknown): boolean => typeof lang === 'string' && normalizeLang(lang) === lang && languageName(lang) !== undefined;
const PARTS = ['schemaVersion', 'lang', 'conversation', 'storage', 'gitTracked', 'specs', 'team', 'single', 'context', 'maintainer', 'bring'];

/** The language of the sessions the plan opens, and the one the person spoke to the setup. */
function checkLanguages({ lang, conversation, team, single }: Record<string, unknown>, say: ReturnType<typeof collector>): void {
  if (lang !== undefined && !isLanguage(lang)) say('language', `${quoted(lang)} is not a language, as in en or pt-BR.`);
  // Alone it would be shown and change nothing.
  if (lang !== undefined && team === undefined && single === undefined) say('language', 'It goes only with a kind: team or single.');
  if (conversation !== undefined && !isLanguage(conversation)) say('conversation', `${quoted(conversation)} is not a language, as in en or pt-BR.`);
}

/** Every reason why `value` is not a plan rein would show and apply; none when `value` is one. */
export function checkPlan(value: unknown, world: PlanWorld): PlanProblem[] {
  const problems: PlanProblem[] = [];
  const say = collector(problems);
  if (!isObject(value)) return [{ at: 'plan', text: 'It is not a plan.' }];
  if (value.schemaVersion !== CONTRACT) return [{ at: 'plan', text: `This rein reads version ${CONTRACT}, not ${quoted(value.schemaVersion)}.` }];
  const { lang, storage, team, single, context, maintainer, bring } = value;
  unknownFields(value, PARTS, '', say);
  if (Object.keys(value).every((part) => part === 'schemaVersion' || part === 'conversation')) say('plan', 'It changes nothing.');
  checkLanguages(value, say);
  checkFiles(value, world, say);
  const personas = new Set([...plannedPersonas(world.catalog), ...(maintainer === undefined ? [] : [MAINTAINER])]);
  const layer = layerOf(world, isStorageMode(storage) ? storage : undefined);
  if (team !== undefined && single !== undefined) say('kind', 'A plan starts a team or a single session, not both.');
  if (team !== undefined) checkTeam(team, lang, world, personas, say);
  checkIsolated(team, layer, world, say);
  if (single !== undefined) checkSingle(single, personas, say);
  if (context !== undefined) checkContext(context, layer, world, say);
  if (maintainer !== undefined) checkMaintainer(maintainer, maintainerPath(world, layer), say);
  if (bring !== undefined) checkBring(bring, world, say);
  return problems;
}

// ---- The file ----

const FOLDER = 'setup';
const FILE = 'plan.json';

/** The project's draft. Its folder is refused when it is a link: rein writes and reads through none. */
function planFile({ cwd, env }: Pick<PlanWorld, 'cwd' | 'env'>): string {
  const base = projectKeyDir(lookupProject(cwd, env).key, env);
  const problem = configPathProblem(base, FOLDER, FILE);
  if (problem) throw refused((t) => t.contextErrors.link(problem.path));
  return join(base, FOLDER, FILE);
}

/** Keeps the draft; false, with nothing written, for one that `readPlan` would find too long. */
export function savePlan(plan: SetupPlan, world: Pick<PlanWorld, 'cwd' | 'env'>): boolean {
  const file = planFile(world);
  const text = `${JSON.stringify(plan, null, 2)}\n`;
  if (Buffer.byteLength(text) > MAX_PLAN_BYTES) return false;
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  writeFileAtomic(file, text, 0o600);
  return true;
}

/** Whether a draft waits, valid or not. */
export const hasPlan = (world: Pick<PlanWorld, 'cwd' | 'env'>): boolean => lstatSync(planFile(world), { throwIfNoEntry: false }) !== undefined;

/**
 * The draft, read once and checked whole: undefined with none, and `problems` for a file that is no plan rein would show.
 * `raw` is what was read, for `deletePlan`.
 */
export function readPlan(world: PlanWorld): { plan: SetupPlan; raw: string } | { problems: PlanProblem[]; raw?: string } | undefined {
  const read = safeRead(planFile(world), MAX_PLAN_BYTES);
  if ('unreadable' in read) return read.unreadable === 'missing' ? undefined : { problems: [{ at: 'plan', text: 'It is not a file rein reads.' }] };
  let value: unknown;
  try {
    value = JSON.parse(read.text);
  } catch {
    return { problems: [{ at: 'plan', text: 'It is not JSON.' }], raw: read.text };
  }
  const problems = checkPlan(value, world);
  return problems.length ? { problems, raw: read.text } : { plan: value as SetupPlan, raw: read.text };
}

/** Deletes the draft that was read as `raw`: one that a session kept meanwhile stays. False when it did. */
export function deletePlan(world: Pick<PlanWorld, 'cwd' | 'env'>, raw: string | undefined): boolean {
  const file = planFile(world);
  const now = safeRead(file, MAX_PLAN_BYTES);
  if ('text' in now ? now.text !== raw : raw !== undefined && now.unreadable !== 'missing') return false;
  // What is no file there is no draft that `save` wrote.
  if (raw === undefined && 'unreadable' in now && lstatSync(file, { throwIfNoEntry: false })?.isDirectory()) throw refused((t) => t.setup.notRead(file));
  if (hasPlan(world)) removeFile(file);
  return true;
}
