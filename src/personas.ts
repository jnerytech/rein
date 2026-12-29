import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configPathProblem, describeProblem, type FileProblem, layerPathProblem } from './rein-path.js';
import { readBlock } from './blocks.js';
import { byCode } from './by-code.js';
import { projectReinDir, reinConfigDir } from './locations.js';
import { CLAUDE_FLAG_NAMES, DEFAULT_LANG, DEFAULT_TIER, EFFORT_LEVELS, isEffort, TIERS, type Tier } from './options.js';
import { plain, readPlain } from './fs-util.js';
import { matchLang } from './lang.js';
import { MAX_CONTEXT_FILE_BYTES } from './shared/context-digest.js';
import { builtinTemplate } from './templates.js';
import { truncate } from './terminal.js';

export type PersonaSource = 'built-in' | 'user' | 'private' | 'project';

/** A model and an effort; either may be missing. */
export interface Tuning {
  model?: string;
  effort?: string;
}

/**
 * Where a team member with this persona works: the user's checkout (`main`), or a git worktree of
 * its own (`worktree`). A persona that writes files in the repository gets a worktree (ADR 0005, section 1).
 */
export const WORKSPACES = ['main', 'worktree'] as const;
export type Workspace = (typeof WORKSPACES)[number];
export const DEFAULT_WORKSPACE: Workspace = 'worktree';

const isWorkspace = (value: string): value is Workspace => (WORKSPACES as readonly string[]).includes(value);

/** What a persona declares for the cost tiers other than `medium`. */
export type TierTunings = Partial<Record<Exclude<Tier, typeof DEFAULT_TIER>, Tuning>>;

export interface PersonaVariant {
  lang: string;
  source: PersonaSource;
  path: string;
  description: string;
  body: string;
  /** Frontmatter `model:`; `default` declares "no default" (see `personaTuning`). */
  model?: string;
  /** Frontmatter `effort:`, one of `EFFORT_LEVELS` or `default`. */
  effort?: string;
  /** Frontmatter `tier-low:`/`tier-high:`, the team cost tiers besides `model:`/`effort:`. */
  tiers?: TierTunings;
  /** Frontmatter `workspace:`; see `personaWorkspace` for the default. */
  workspace?: Workspace;
  /** Problems in the frontmatter, ignored fields: `<path>: invalid …; ignoring it`. */
  warnings: string[];
}

export interface Persona {
  name: string;
  /** Keyed by language tag, e.g. `en`, `pt-BR`. */
  variants: Map<string, PersonaVariant>;
}

export type PersonaCatalog = Map<string, Persona> & {
  /** Persona files rein did not load, one line each: `<path>: <why>; not loading it`. */
  refused?: string[];
  /** How many of them the system would not let rein read: persona files, and folders of them. */
  unreadable?: number;
  /** The names rein ships: what a user's or a project's persona is not. */
  builtins?: ReadonlySet<string>;
  /** How many personas `withoutUserPersonas` took out, or took files of. */
  userLeftOut?: number;
};

/** Persona names become CLI flags, so keep them flag-friendly. */
export const PERSONA_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** A persona named like a flag would take it over (`--model` would pick the persona), or never be opened by it (`--profile` is rein's). */
export const RESERVED_PERSONA_NAMES: ReadonlySet<string> = new Set([
  // rein's own
  'help', 'interactive', 'lang', 'last', 'list', 'mode', 'no-env', 'no-translate', 'persona', 'plain', 'print-cmd', 'profile', 'pt', 'safe', 'translate', 'version', 'with-my-setup',
  // claude's, which rein passes on
  ...CLAUDE_FLAG_NAMES,
]);

export function builtinPersonaDir(): string {
  // Works from both src/ (tests) and dist/ (installed), which sit next to personas/.
  return fileURLToPath(new URL('../personas/', import.meta.url));
}

/**
 * The persona of the memory curator (ADR 0026, note of 2026-12-28), which rein alone runs: in no list, no team and no
 * session. Only rein's version or the user's own is used (`curatorPersona`), and nothing is added to it.
 */
export const CURATOR = 'memory-curator';

/** The built-in personas that have an English file: the names a complement can have, and the ones a copy can be made of. */
export function builtinPersonaNames(dir: string = builtinPersonaDir()): string[] {
  return readdirSync(join(dir, 'en'))
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.slice(0, -3))
    .filter((name) => name !== CURATOR)
    .toSorted(byCode);
}

/** The names a file of a persona folder has as a complement of a built-in persona; `all` is the one of every persona (ADR 0017). */
export function complementNames(dir: string = builtinPersonaDir()): Set<string> {
  return new Set(builtinPersonaNames(dir));
}

/** Longer reference text a persona reads on demand, by path: `<dir>/<lang>/<name>.md`. */
export function builtinGuideDir(): string {
  // Works from both src/ (tests) and dist/ (installed), which sit next to guides/.
  return fileURLToPath(new URL('../guides/', import.meta.url));
}

/** The path of a guide in `lang`, else the English one (which may not exist on a broken install). */
export function guidePath(name: string, dir: string = builtinGuideDir()): string {
  return join(dir, DEFAULT_LANG, `${name}.md`);
}

export function userPersonaDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(reinConfigDir(env), 'personas');
}

/** The personas of one project that stay on this machine: `~/.config/rein/projects/<key>/personas` (ADR 0017). */
export function privatePersonaDir(key: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(reinConfigDir(env), 'projects', key, 'personas');
}

/** Personas shared with a project through its repository: `<project>/.rein/personas` (see `projectReinDir`). */
export function projectPersonaDir(cwd: string = process.cwd()): string {
  return join(projectReinDir(cwd), 'personas');
}

export interface ParsedPersona extends Tuning {
  /** Frontmatter `name:`, as written. */
  name?: string;
  description: string;
  body: string;
  tiers?: TierTunings;
  workspace?: Workspace;
  /** Fields with a value rein cannot use, e.g. `invalid effort "turbo" (expected …)`; left out. */
  invalid: string[];
}

/** Aliases (opus, sonnet[1m]), full ids (claude-opus-5-6): Claude Code checks the model itself. */
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._\-[\]]*$/;

/** The model and effort that are usable; a bad one goes to `invalid`. `label` says where it is: '' for the `model:`/`effort:` lines, else e.g. `tier-low `. */
function checkedTuning(invalid: string[], model: string | undefined, effort: string | undefined, label = ''): Tuning {
  const tuning: Tuning = {};
  if (model) {
    if (model === 'default' || MODEL.test(model)) tuning.model = model;
    else invalid.push(`invalid ${label}model "${model}"`);
  }
  if (effort) {
    if (effort === 'default' || isEffort(effort)) tuning.effort = effort;
    else invalid.push(`invalid ${label}effort "${effort}" (expected ${EFFORT_LEVELS.join(', ')})`);
  }
  return tuning;
}

/** A `tier-*:` line as a model and an effort. The line is one choice: with a bad half, none of it is used. */
function tierTuning(invalid: string[], tier: Tier, line: string): Tuning | undefined {
  const words = line.split(/\s+/);
  if (words.length !== 2) {
    invalid.push(`invalid tier-${tier} "${line}" (expected "<model> <effort>")`);
    return undefined;
  }
  const problems = invalid.length;
  const tuning = checkedTuning(invalid, words[0], words[1], `tier-${tier} `);
  return invalid.length === problems ? tuning : undefined;
}

/** Splits `---` frontmatter from the prompt body. Reads `name:`, `description:`, `model:`, `effort:`, `workspace:` and the `tier-*:` lines. */
export function parsePersonaFile(text: string): ParsedPersona {
  // Some editors start a file with a byte order mark, which would hide the frontmatter.
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return { description: '', body: text.trim(), invalid: [] };
  const [, header = '', body = ''] = match;
  // Every value is shown somewhere, in a list or in a warning, and the file may be the repository's.
  const field = (key: string): string | undefined => {
    const line = header.split(/\r?\n/).find((l) => new RegExp(String.raw`^${key}\s*:`).test(l));
    const value = line?.replace(new RegExp(String.raw`^${key}\s*:\s*`), '').replaceAll(/^["']|["']$/g, '').trim();
    return value === undefined ? undefined : plain(value.replaceAll('\t', ' '));
  };
  const parsed: ParsedPersona = { description: field('description') ?? '', body: body.trim(), invalid: [] };
  const name = field('name');
  if (name) parsed.name = name;
  Object.assign(parsed, checkedTuning(parsed.invalid, field('model'), field('effort')));
  const workspace = field('workspace');
  if (workspace) {
    if (isWorkspace(workspace)) parsed.workspace = workspace;
    else parsed.invalid.push(`invalid workspace "${workspace}" (expected ${WORKSPACES.join(', ')})`);
  }
  for (const tier of TIERS) {
    if (tier === DEFAULT_TIER) continue;
    const line = field(`tier-${tier}`);
    if (!line) continue;
    const tuning = tierTuning(parsed.invalid, tier, line);
    if (tuning) {
      parsed.tiers ??= {};
      parsed.tiers[tier] = tuning;
    }
  }
  if (field(`tier-${DEFAULT_TIER}`) !== undefined) {
    parsed.invalid.push(`invalid tier-${DEFAULT_TIER} (${DEFAULT_TIER} is the model: and effort: lines)`);
  }
  return parsed;
}

/** The persona that leads every team. */
export const LEAD_PERSONA = 'lead';

/** The persona that writes context and personas with a person (`context new`, `persona new`). */
export const CREATOR = 'persona-creator';

/** The personas of a software team, which the lists show first. */
const LISTED_FIRST = ['developer', 'reviewer', 'tester', 'architect', 'pm', 'devops'];

/** `personas` in the order they are listed: a software team's first, then the rest as they came. */
export function inListedOrder<T>(personas: Iterable<T>, name: (persona: T) => string): T[] {
  const rank = (persona: T): number => {
    const at = LISTED_FIRST.indexOf(name(persona));
    return at < 0 ? LISTED_FIRST.length : at;
  };
  return [...personas].toSorted((a, b) => rank(a) - rank(b));
}

/** The one name that is a complement of every persona (ADR 0017, section 3); no persona can have it. */
export const ALL_COMPLEMENT = 'all';

/** Complements have no language: they are read from this folder only (ADR 0017, section 4). */
const COMPLEMENT_LANG = DEFAULT_LANG;

/** Whether a file starts with a frontmatter block: a persona's shape, not a complement's. */
export function hasHeader(text: string): boolean {
  return /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(text);
}

/** The folders of `dir`, and the links, which a layer that does not follow them refuses by name. */
function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((entry) => {
    const stat = lstatSync(join(dir, entry));
    return stat.isDirectory() || stat.isSymbolicLink();
  });
}

/**
 * Why rein does not read what `parts` name below the layer folder `rootDir` (`<root>/personas`): a symbolic link on
 * the way, in any layer past the built-in one, since a repository commits links and any session of the user can write
 * the user's; a file that is not a regular one (a pipe would never end), or one over the limit of a context file.
 * What is not there is fine, and a link above the layer's root is the user's own choice.
 */
function layerProblem(rootDir: string, source: PersonaSource, ...parts: string[]): FileProblem | undefined {
  if (source === 'built-in') return undefined;
  const path = join(rootDir, ...parts);
  const problem = source === 'project' ? layerPathProblem(rootDir, ...parts) : configPathProblem(dirname(rootDir), basename(rootDir), ...parts);
  if (problem) return problem;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat || stat.isDirectory()) return undefined;
  if (!stat.isFile()) return { reason: 'not-file', path };
  return stat.size > MAX_CONTEXT_FILE_BYTES ? { reason: 'too-big', path } : undefined;
}

/** Why `<stem>.md`, declaring `name:` as `declared`, is not a persona; undefined when it is one. */
function refusal(stem: string, declared: string | undefined): string | undefined {
  if (!PERSONA_NAME.test(stem)) {
    return `"${stem}" is not a persona name (lowercase letters, digits and hyphens, starting with a letter or digit)`;
  }
  if (RESERVED_PERSONA_NAMES.has(stem)) return `"${stem}" is a command-line flag, not a persona name`;
  if (declared === undefined) return `no "name:" in its frontmatter (add "name: ${stem}")`;
  if (declared !== stem) return `"name: ${declared}" is not the file name (expected "name: ${stem}")`;
  return undefined;
}

/** A layer of personas being loaded: where it is read from, and what loading it adds to. */
interface Layer {
  rootDir: string;
  source: PersonaSource;
  builtinNames?: ReadonlySet<string>;
  catalog: PersonaCatalog;
  refused: string[];
  unreadable: string[];
}

/** A file or folder the system refuses (no permission, a folder where a file should be) is left out alone. */
function leaveOut(layer: Layer, err: unknown, path: string, what: string, counted = true): void {
  // Only what the system says of the path, which carries a code; and a broken installation is not gone past.
  if (layer.source === 'built-in' || !(err as NodeJS.ErrnoException).code) throw err;
  layer.refused.push(`${path}: cannot be read; not loading ${what}`);
  if (counted) layer.unreadable.push(path);
}

/** The persona files of the folder of `lang`; none when the folder is not read. */
function languageFiles(layer: Layer, lang: string): string[] {
  const langDir = join(layer.rootDir, lang);
  try {
    const langProblem = layerProblem(layer.rootDir, layer.source, lang);
    if (langProblem) {
      layer.refused.push(`${langDir}: ${describeProblem(langProblem)}; not loading its personas`);
      return [];
    }
    // A link that leads nowhere has nothing to read (a built-in layer follows none, and has none).
    if (!statSync(langDir, { throwIfNoEntry: false })?.isDirectory()) return [];
    return readdirSync(langDir).filter((file) => file.endsWith('.md'));
  } catch (err) {
    leaveOut(layer, err, langDir, 'its personas');
    return [];
  }
}

/** Adds the persona in `<lang>/<file>` of the layer to the catalog, or says why it is not loaded. */
function addVariant(layer: Layer, lang: string, file: string): void {
  const { rootDir, source, builtinNames, catalog, refused } = layer;
  const name = file.slice(0, -3);
  const path = join(rootDir, lang, file);
  if (name === CURATOR) {
    // Whoever writes to the repository would else direct a model that reads this machine's memory; what `rein project store` moved to the private folder came from there.
    if (source === 'private' || source === 'project') refused.push(`${path}: the memory curator is rein's or your own, from your personas for every project; not loading it`);
    return;
  }
  // Past the built-in layer, the name says what a file is (ADR 0017): a built-in's name or `all` is a complement.
  const complement = !!builtinNames && (builtinNames.has(name) || name === ALL_COMPLEMENT);
  let text: string;
  try {
    const problem = layerProblem(rootDir, source, lang, file);
    if (problem) {
      refused.push(`${path}: ${describeProblem(problem)}; not loading it`);
      return;
    }
    // A built-in one is rein's own installation; the others are never read through a link put there since the look.
    text = source === 'built-in' ? readFileSync(path, 'utf8') : readPlain(path, MAX_CONTEXT_FILE_BYTES).toString('utf8');
  } catch (err) {
    // A complement is not a persona: it is named, and not counted as one.
    leaveOut(layer, err, path, 'it', !complement);
    return;
  }
  if (complement) {
    const why = complementRefusal(name, lang, hasHeader(text));
    if (why) refused.push(`${path}: ${why}; not loading it`);
    // A complement is plain text added to a prompt, not a persona: it stays out of the catalog.
    return;
  }
  const { name: declared, description, body, model, effort, tiers, workspace, invalid } = parsePersonaFile(text);
  const why = refusal(name, declared);
  if (why) {
    // Left out of the catalog, so an earlier layer's file of this name and language stays.
    refused.push(`${path}: ${why}; not loading it`);
    return;
  }
  if (!body) {
    refused.push(`${path}: no prompt after the frontmatter; not loading it`);
    return;
  }
  const persona = catalog.get(name) ?? { name, variants: new Map() };
  const warnings = invalid.map((problem) => `${path}: ${problem}; ignoring it`);
  // Later layers replace an earlier variant of the same language.
  persona.variants.set(lang, { lang, source, path, description, body, model, effort, tiers, workspace, warnings });
  catalog.set(name, persona);
}

function addVariants(catalog: PersonaCatalog, refused: string[], unreadable: string[], rootDir: string, source: PersonaSource, builtinNames?: ReadonlySet<string>): void {
  const layer: Layer = { rootDir, source, builtinNames, catalog, refused, unreadable };
  // Said only when there is a personas folder to refuse: a link to a folder without one has nothing to warn about.
  const rootProblem = existsSync(rootDir) ? layerProblem(rootDir, source) : undefined;
  if (rootProblem) {
    refused.push(`${rootDir}: ${describeProblem(rootProblem)}; not loading its personas`);
    return;
  }
  let langs: string[];
  try {
    langs = listDirs(rootDir);
  } catch (err) {
    leaveOut(layer, err, rootDir, 'its personas');
    return;
  }
  for (const lang of langs) {
    for (const file of languageFiles(layer, lang)) addVariant(layer, lang, file);
  }
}

/** The curator's prompt and effort: the user's own version, from their personas for every project, else rein's. */
export function curatorPersona(env: NodeJS.ProcessEnv = process.env, builtinDir: string = builtinPersonaDir()): ParsedPersona & { own: boolean } {
  const userDir = userPersonaDir(env);
  const file = `${CURATOR}.md`;
  const path = join(userDir, DEFAULT_LANG, file);
  if (existsSync(path) && !layerProblem(userDir, 'user', DEFAULT_LANG, file)) {
    try {
      const own = parsePersonaFile(readPlain(path, MAX_CONTEXT_FILE_BYTES).toString('utf8'));
      if (own.body) return { ...own, own: true };
    } catch {
      // One that cannot be read is as one that is not there.
    }
  }
  return { ...parsePersonaFile(readFileSync(join(builtinDir, DEFAULT_LANG, file), 'utf8')), own: false };
}

/** Why `<name>.md` in `lang`, a built-in's name or `all`, is not a complement rein reads; undefined when it is one. */
function complementRefusal(name: string, lang: string, header: boolean): string | undefined {
  if (header) {
    return name === ALL_COMPLEMENT
      ? `"${name}" is the complement of every persona; a file with its name is plain text: remove the header`
      : `"${name}" is a rein persona; a file with its name is plain text that adds to it: remove the header, or use another name for a new persona`;
  }
  if (lang !== COMPLEMENT_LANG) return `complements are read from ${COMPLEMENT_LANG}/, not ${lang}/`;
  return undefined;
}

/**
 * Loads personas in increasing priority: built-in, user, the project's private layer, the project's
 * repository. A later layer adds a persona or a language of one; a file named like a built-in persona
 * (or `all`) is a complement, not a persona, so it never replaces a built-in (ADR 0017). Layout of
 * each layer: `<root>/<lang>/<name>.md`.
 */
export function loadPersonas(
  builtinDir: string = builtinPersonaDir(),
  userDir: string = userPersonaDir(),
  projectDir?: string,
  privateDir?: string,
): PersonaCatalog {
  const catalog: PersonaCatalog = new Map();
  const refused: string[] = [];
  const unreadable: string[] = [];
  addVariants(catalog, refused, unreadable, builtinDir, 'built-in');
  const builtinNames = new Set(catalog.keys());
  addVariants(catalog, refused, unreadable, userDir, 'user', builtinNames);
  if (privateDir) addVariants(catalog, refused, unreadable, privateDir, 'private', builtinNames);
  if (projectDir) addVariants(catalog, refused, unreadable, projectDir, 'project', builtinNames);
  // A file or folder name is chosen by whoever wrote the layer, a repository included: no control character reaches the terminal.
  const printable = refused.map((line) => line.replaceAll(/[\u0000-\u001f\u007f-\u009f]/g, (char) => String.raw`\x${char.codePointAt(0)!.toString(16).padStart(2, '0')}`));
  return Object.assign(new Map([...catalog.entries()].sort(([a], [b]) => a.localeCompare(b))), { refused: printable, unreadable: unreadable.length, builtins: builtinNames });
}

/**
 * The catalog without what the user keeps for every project (ADR 0036, section 1). A persona with no file left goes, but for
 * those in `keep`, which the user chose by name; a built-in's or the project's file of another language is what is left of one.
 */
export function withoutUserPersonas(catalog: PersonaCatalog, keep: ReadonlySet<string> = new Set()): PersonaCatalog {
  const kept: PersonaCatalog = new Map();
  let userLeftOut = 0;
  for (const [name, persona] of catalog) {
    const others = [...persona.variants].filter(([, variant]) => variant.source !== 'user');
    const variants = others.length === 0 && keep.has(name) ? persona.variants : new Map(others);
    if (variants.size < persona.variants.size) userLeftOut++;
    if (variants.size > 0) kept.set(name, { name, variants });
  }
  return Object.assign(kept, { refused: catalog.refused, unreadable: catalog.unreadable, builtins: catalog.builtins, userLeftOut: (catalog.userLeftOut ?? 0) + userLeftOut });
}

/**
 * What a persona does, for a menu or a list: a built-in's from the table of the interface language (ADR 0016),
 * a user's or a project's own from its file.
 */
export function interfaceDescription(name: string, variant: PersonaVariant, descriptions: Readonly<Record<string, string>>): string {
  return variant.source === 'built-in' ? (descriptions[name] ?? variant.description) : variant.description;
}

export interface ResolvedPersona {
  variant: PersonaVariant;
  /** True when the requested language was missing and another one was used. */
  fellBack: boolean;
}

/** Picks the requested language (see matchLang), then English, then whatever exists. */
export function resolveVariant(persona: Persona, lang: string): ResolvedPersona {
  const match = matchLang(lang, persona.variants.keys());
  if (match !== undefined) return { variant: persona.variants.get(match)!, fellBack: false };
  const fallback = persona.variants.get(DEFAULT_LANG) ?? persona.variants.values().next().value;
  if (!fallback) throw new Error(`Persona "${persona.name}" has no files.`);
  return { variant: fallback, fellBack: true };
}

/**
 * The model and effort a persona declares for sessions in `lang` and cost tier `tier`, field by
 * field: the variant the session uses (its `tier-*:` line, then `model:`/`effort:`), then the
 * English one the same way. So a persona without tier lines runs on `model:`/`effort:` in every
 * tier. `default` declares no default and stops the fallback (how an override drops a built-in's
 * model). `warnings` are those of the variants consulted.
 */
export function personaTuning(persona: Persona, lang: string, tier: Tier = DEFAULT_TIER): Tuning & { warnings: string[] } {
  const { variant } = resolveVariant(persona, lang);
  const en = persona.variants.get(DEFAULT_LANG);
  const declared = (v: PersonaVariant) => [tier === DEFAULT_TIER ? undefined : v.tiers?.[tier], v];
  const candidates = declared(variant);
  const warnings = [...variant.warnings];
  if (en && en !== variant && (['model', 'effort'] as const).some((key) => candidates.every((c) => c?.[key] === undefined))) {
    candidates.push(...declared(en));
    for (const warning of en.warnings) if (!warnings.includes(warning)) warnings.push(warning);
  }
  return { ...pickTuning(...candidates), warnings };
}

/**
 * Model and effort by precedence: for each field, the first candidate that sets it. `default` sets
 * it to nothing (Claude Code's default), so later candidates are not consulted.
 */
export function pickTuning(...candidates: (Tuning | undefined)[]): Tuning {
  const pick = (key: 'model' | 'effort'): string | undefined => {
    const value = candidates.find((c) => c?.[key] !== undefined)?.[key];
    return value === 'default' ? undefined : value;
  };
  const tuning: Tuning = {};
  const model = pick('model');
  const effort = pick('effort');
  if (model) tuning.model = model;
  if (effort) tuning.effort = effort;
  return tuning;
}

/**
 * Where a member with this persona works in a team: the `workspace:` of the variant the session
 * uses, else of the English one (as for the model), else `worktree`, so a custom persona is isolated.
 * `declared` says whether a file set it.
 */
export function personaWorkspace(persona: Persona, lang: string): { workspace: Workspace; declared: boolean } {
  const workspace = resolveVariant(persona, lang).variant.workspace ?? persona.variants.get(DEFAULT_LANG)?.workspace;
  return { workspace: workspace ?? DEFAULT_WORKSPACE, declared: workspace !== undefined };
}

/** `opus·medium` for a table column: `-` for a missing field, a lone `-` when both are. */
export function tuningCell(tuning: Tuning): string {
  if (!tuning.model && !tuning.effort) return '-';
  return `${tuning.model ?? '-'}·${tuning.effort ?? '-'}`;
}

/** `opus, medium` for a persona's tuning, or '' when it declares neither. */
export function tuningLabel(tuning: Tuning, separator = ', '): string {
  if (!tuning.model && !tuning.effort) return '';
  return [tuning.model ?? 'default model', tuning.effort ?? 'default effort'].join(separator);
}

/**
 * `rein --list` lines: flag, languages and source, model·effort in each cost tier, where the persona
 * works in a team, description. The tier columns and their header show only when some persona declares
 * a model or effort, and the workspace column only when some declares a `workspace:`; ⚠ marks a value
 * rein ignores (launching the persona says which). `context` is the short mark (already in the language) of
 * each persona that has instructions of this project. With a `width` (a terminal's) no line is longer: the description is cut to the room left, and left out below
 * 70 columns; the tier columns go before the rest when the line still does not fit.
 */
export function personaList(
  catalog: PersonaCatalog,
  lang: string,
  context: ReadonlyMap<string, string> = new Map(),
  width?: number,
  descriptions: Readonly<Record<string, string>> = {},
): string[] {
  const rows = inListedOrder(catalog.values(), (persona) => persona.name).map((persona) => {
    const { variant } = resolveVariant(persona, lang);
    const description = interfaceDescription(persona.name, variant, descriptions);
    const tunings = TIERS.map((tier) => personaTuning(persona, lang, tier));
    const { workspace, declared } = personaWorkspace(persona, lang);
    return {
      name: `--${persona.name}`,
      langs: `[${[...persona.variants.keys()].join(', ')}]${sourceTag(variant.source)}`,
      cells: tunings.map(tuningCell),
      workspace,
      warns: tunings.some((t) => t.warnings.length),
      declares: tunings.some((t) => Boolean(t.model) || Boolean(t.effort) || t.warnings.length > 0),
      declaresWorkspace: declared,
      mark: width === undefined ? '' : (context.get(persona.name) ?? ''),
      description: width === undefined ? [description, context.has(persona.name) ? `[${context.get(persona.name)}]` : ''].filter(Boolean).join(' ') : description,
    };
  });
  const maxLength = (texts: string[]) => Math.max(...texts.map((t) => t.length));
  const nameWidth = maxLength(rows.map((r) => r.name));
  const langsWidth = maxLength(rows.map((r) => r.langs));
  const markWidth = maxLength(rows.map((r) => r.mark));
  const tuned = rows.some((r) => r.declares);
  const placed = rows.some((r) => r.declaresWorkspace);
  const warned = rows.some((r) => r.warns);
  // The table columns, each as its header and a cell per row.
  const build = (withTiers: boolean) =>
    [
      ...(tuned && withTiers ? TIERS.map((tier, i) => ({ head: tier, cells: rows.map((r) => r.cells[i]!) })) : []),
      ...(placed ? [{ head: 'workspace', cells: rows.map((r) => r.workspace) }] : []),
    ].map((column) => ({ ...column, width: maxLength([column.head, ...column.cells]) }));
  // What comes before the description, and the room it leaves.
  const prefix = (columns: ReturnType<typeof build>) =>
    2 + nameWidth + 2 + langsWidth + 2 + columns.reduce((sum, c) => sum + c.width + 2, 0) + (warned ? 3 : 0) + (markWidth ? markWidth + 2 : 0);
  let columns = build(true);
  // The cost columns go when they leave the description too little room.
  if (width !== undefined && width - prefix(columns) < 40) columns = build(false);
  const roomBeside = (terminal: number) => (terminal < 70 ? 0 : terminal - prefix(columns));
  const room = width === undefined ? Infinity : roomBeside(width);
  const line = (name: string, langs: string, cells: readonly string[], warn: string, mark: string, description: string): string => {
    const table = columns.map((column, i) => `${cells[i]!.padEnd(column.width)}  `).join('');
    const cut = room >= 12 ? truncate(description, room) : '';
    const warnCell = warned ? `${warn.padEnd(1)}  ` : '';
    const markCell = markWidth ? `${mark.padEnd(markWidth)}  ` : '';
    const text = `  ${name.padEnd(nameWidth)}  ${langs.padEnd(langsWidth)}  ${table}${warnCell}${markCell}${cut}`.trimEnd();
    return width === undefined ? text : truncate(text, width);
  };
  return [
    ...(columns.length && rows.length ? [line('', '', columns.map((c) => c.head), '', '', '')] : []),
    ...rows.map((r, row) => line(r.name, r.langs, columns.map((c) => c.cells[row]!), r.warns ? '⚠' : '', r.mark, r.description)),
  ];
}

export function sourceTag(source: PersonaSource): string {
  return source === 'built-in' ? '' : ` (${source})`;
}

export interface PersonaContext {
  userDir: string;
  projectDir: string;
  /** The project's private personas folder; a generic path when the caller has no project. */
  privateDir?: string;
  catalog: PersonaCatalog;
  /** Text for `{{TEAM}}`: the team this session belongs to. */
  team?: string;
  /**
   * Text for `{{ADR_DIR}}`: where the architect writes ADRs. In repo mode, `docs/adr` when the repository has it, else
   * `.rein/adr`: relative when `.rein/` is committed, absolute in the main checkout when git ignores it. In external
   * mode, the project's private folder. Default: a generic private path.
   */
  adrDir?: string;
  /** The team's board file, for `{{BOARD}}`; outside a team it reads as the team's board in general. */
  board?: string;
  /** The project's short specs folder, for `{{SPECS_DIR}}`; outside a team it reads in general too. */
  specs?: string;
  /** The researcher's reports folder, for `{{RESEARCH_DIR}}`; without one it reads in general. */
  research?: string;
  /** The short spec template, for `{{SPEC_TEMPLATE}}`: the project's own or rein's, which is the default. */
  specTemplate?: string;
  /** Text for `{{REIN_MANUAL}}`: how rein works. */
  manual?: string;
  /** The session's language, for the model and effort each persona would run with (default `en`). */
  lang?: string;
  /** The team's cost tier, for the same (default `medium`). */
  tier?: Tier;
  /** Where the shared blocks are read from (default: the built-in ones). */
  blockDir?: string;
  /** The program a member runs on in place of Claude Code (ADR 0021): `{{CLAUDE_CODE}}` then speaks of that one. */
  program?: string;
  /** Where the guides are found (default: the built-in ones). */
  guideDir?: string;
}

const NO_TEAM = 'This session is not part of a rein team. Start one with `rein team`.';
const NO_ADR_DIR = '~/.config/rein/projects/<key>/adr';
/** What `{{BOARD}}` and `{{SPECS_DIR}}` say outside a team. */
const NO_BOARD: [board: string, specs: string] = ["the team's `board.md` file", "the project's `specs/` folder"];
const NO_RESEARCH = "the project's `.rein/research/` folder";

/**
 * Fills the placeholders a persona can use: `{{USER_PERSONA_DIR}}`, `{{PROJECT_PERSONA_DIR}}`,
 * `{{PERSONAS}}` (one line per existing persona with its languages, source, model and effort, and description), `{{TEAM}}`,
 * `{{REIN_MANUAL}}`, `{{CLAUDE_CODE}}` (the shared guidance on using Claude Code's subagents), `{{EARS_GUIDE}}` (the path of the spec-writing guide), `{{MAINTAINER_GUIDE}}` (the path of the maintainer outline) and
 * `{{ADR_DIR}}` (where the architect writes ADRs: `docs/adr`, `.rein/adr`, or a private folder in external mode), `{{BOARD}}` and `{{SPECS_DIR}}` (where the
 * team's board and short specs are, as the run recorded them; plain words outside a team, as they are not in one), `{{RESEARCH_DIR}}` (where the researcher writes its reports). Blocks go in first, as is, so a placeholder quoted by the text the
 * other placeholders insert is left alone.
 */
export function renderPersona(body: string, context: PersonaContext): string {
  const personas = [...context.catalog.values()]
    .map((p) => {
      const langs = [...p.variants.values()].map((v) => `${v.lang}${sourceTag(v.source)}`).join(', ');
      const description = (p.variants.get('en') ?? [...p.variants.values()][0])?.description;
      const tuning = tuningLabel(personaTuning(p, context.lang ?? DEFAULT_LANG, context.tier));
      const runsOn = tuning ? ` (${tuning})` : '';
      const about = description ? ` — ${description}` : '';
      return `- ${p.name}: ${langs}${runsOn}${about}`;
    })
    .join('\n');
  return body
    .replaceAll('{{CLAUDE_CODE}}', () => readBlock(context.program === 'opencode' ? 'opencode' : 'claude-code', DEFAULT_LANG, context.blockDir))
    .replaceAll('{{EARS_GUIDE}}', () => guidePath('ears-specs', context.guideDir))
    .replaceAll('{{MAINTAINER_GUIDE}}', () => guidePath('maintainer-outline', context.guideDir))
    .replaceAll('{{ADR_DIR}}', () => context.adrDir ?? NO_ADR_DIR)
    .replaceAll('{{BOARD}}', () => (context.board === undefined ? NO_BOARD[0] : `\`${context.board}\``))
    .replaceAll('{{SPECS_DIR}}', () => (context.specs === undefined ? NO_BOARD[1] : `\`${context.specs}/\``))
    .replaceAll('{{RESEARCH_DIR}}', () => (context.research === undefined ? NO_RESEARCH : `\`${context.research}/\``))
    .replaceAll('{{SPEC_TEMPLATE}}', () => `\`${context.specTemplate ?? builtinTemplate('spec', context.lang ?? DEFAULT_LANG)}\``)
    .replaceAll('{{USER_PERSONA_DIR}}', () => context.userDir)
    .replaceAll('{{PRIVATE_PERSONA_DIR}}', () => context.privateDir ?? '~/.config/rein/projects/<project>/personas')
    .replaceAll('{{PROJECT_PERSONA_DIR}}', () => context.projectDir)
    .replaceAll('{{PERSONAS}}', () => personas || '(none)')
    .replaceAll('{{TEAM}}', () => context.team ?? NO_TEAM)
    .replaceAll('{{REIN_MANUAL}}', () => context.manual ?? '');
}
