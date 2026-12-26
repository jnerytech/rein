/**
 * `rein profile import <file>` (ADR 0018, section 7b): copies the profiles of a `.env` file or of a Claude Code `settings.json`
 * into the user file. It takes only the few fields a profile has, from a file it reads with the same checks as the reader
 * (never a link, a regular file, up to 64 KB, not tracked by git); what else the file holds is never read as an instruction
 * and never run. Nothing here sends anything: the key goes from one file of the user to another.
 */
import { lstatSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { readDotenvFile, type DotenvFile } from './dotenv-file.js';
import { unprotectedPlace } from './file-place.js';
import { FAMILIES, ENV_PROFILE, gitChecks, originOf, parseKeyName, statProblem, valueProblem, type Family, type Note, type Suffix } from './env-profile.js';
import { writeFileAtomic } from './fs-util.js';
import { realRoot, runGit } from './locations.js';
import { MODEL_IDS, PREVIOUS_MODEL_IDS } from './shared/model-ids.js';
import { parseDotenv } from './shared/dotenv.js';
import { editProfileText, type ProfileFields } from './profile-write.js';

/** What a profile of the source has, by key suffix. Values are never printed. */
export type ProfileValues = Map<Suffix, string>;

export interface SourceProfile {
  /** The name the source gives it (`env` for unnamed keys, which need `--as`). */
  name: string;
  values: ProfileValues;
}

/** Why a source cannot be read at all. */
export type SourceRefusal = 'missing' | 'link' | 'not-file' | 'too-big' | 'unreadable' | 'not-owner' | 'others-write' | 'not-json' | 'tracked' | 'git-unknown';

export interface Source {
  kind: 'env' | 'json';
  profiles: SourceProfile[];
  /** Names of keys that were ignored, each said by name (never a value). */
  ignored: string[];
  /** The file as it was read, for the offer to delete it. */
  file: DotenvFile & { text: string };
  /** Whether the source is in a git repository (else the question is the only defense). */
  inRepository: boolean;
  /** What to tell the user before the file is copied: on native Windows, that it is outside their user folder. */
  warnings: Note[];
}

const MODEL_ID_FAMILY = new Map<string, Family>(Object.entries(MODEL_IDS).map(([family, id]) => [id, family as Family]));
const PREVIOUS_ID_FAMILY = new Map<string, Family>(Object.entries(PREVIOUS_MODEL_IDS));

/** A name from the file as one the terminal only prints: control, format (bidi, zero width) and line separator characters become spaces. */
const printable = (name: string): string => name.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');

/** `on` or `off` for what `ENABLE_TOOL_SEARCH` says; anything else is not taken. */
function toolSearchOf(value: unknown): 'on' | 'off' | undefined {
  const text = String(value).toLowerCase();
  if (['true', 'on', '1', 'auto'].includes(text)) return 'on';
  if (['false', 'off', '0'].includes(text)) return 'off';
  return undefined;
}

const text1 = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** The `modelOverrides` of a settings file: each names a model for the family of its id; the rest goes to `ignored`. */
function readOverrides(overrides: Record<string, unknown>, values: ProfileValues, ignored: string[]): void {
  const earlier: [string, Suffix, string][] = [];
  for (const [id, name] of Object.entries(overrides)) {
    const current = MODEL_ID_FAMILY.get(id);
    const family = current ?? PREVIOUS_ID_FAMILY.get(id);
    const given = text1(name);
    if (!family || !given) ignored.push(`modelOverrides.${id}`);
    else if (current) values.set(`MODEL_${family.toUpperCase()}` as Suffix, given);
    else earlier.push([id, `MODEL_${family.toUpperCase()}` as Suffix, given]);
  }
  // An earlier id only fills a family nothing else named: the current id and the alias variable are the newer word.
  for (const [id, suffix, given] of earlier) {
    if (!values.has(suffix)) values.set(suffix, given);
    else if (values.get(suffix) !== given) ignored.push(`modelOverrides.${id}`);
  }
}

function fromJson(text: string): { profiles: SourceProfile[]; ignored: string[] } | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return undefined;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const root = data as Record<string, unknown>;
  const env = root.env && typeof root.env === 'object' && !Array.isArray(root.env) ? (root.env as Record<string, unknown>) : {};
  const values: ProfileValues = new Map();
  const ignored: string[] = [];
  const url = text1(env.ANTHROPIC_BASE_URL);
  if (url) values.set('GATEWAY_URL', url);
  const key = text1(env.ANTHROPIC_AUTH_TOKEN) ?? text1(env.ANTHROPIC_API_KEY);
  if (key) values.set('GATEWAY_KEY', key);
  for (const family of FAMILIES) {
    const name = text1(env[`ANTHROPIC_DEFAULT_${family.toUpperCase()}_MODEL`]);
    if (name) values.set(`MODEL_${family.toUpperCase()}` as Suffix, name);
  }
  const overrides = root.modelOverrides;
  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) readOverrides(overrides as Record<string, unknown>, values, ignored);
  const search = env.ENABLE_TOOL_SEARCH === undefined ? undefined : toolSearchOf(env.ENABLE_TOOL_SEARCH);
  if (search) values.set('TOOL_SEARCH', search);
  // Everything else a settings file holds (apiKeyHelper, hooks, permissions, availableModels, model, ...) is left alone.
  return { profiles: values.size ? [{ name: ENV_PROFILE, values }] : [], ignored };
}

function fromEnv(text: string): { profiles: SourceProfile[]; ignored: string[] } {
  const parsed = parseDotenv(text);
  const found = new Map<string, ProfileValues>();
  const ignored: string[] = [];
  for (const entry of parsed.entries) {
    const key = parseKeyName(entry.name);
    if (key.kind === 'key' && key.suffix !== 'CONFIG_DIR') {
      const values = found.get(key.profile) ?? new Map<Suffix, string>();
      values.set(key.suffix, entry.value);
      found.set(key.profile, values);
      // A variable of the application is not rein's to name.
    } else if (key.kind !== 'unknown' || entry.name.startsWith('REIN_')) ignored.push(entry.name);
  }
  return { profiles: [...found].map(([name, values]) => ({ name, values })), ignored };
}

/** The git repository a file is in: its top folder, or undefined outside git. */
function repositoryOf(file: string, env?: NodeJS.ProcessEnv): string | undefined {
  const run = runGit(dirname(file), ['rev-parse', '--show-toplevel'], { env, timeout: 5000 });
  return run.ok && run.out.trim() ? run.out.trim() : undefined;
}

/** Reads a source with the reader's checks. Returns why it is refused, or the profiles it holds. */
export function readSource(file: string, env?: NodeJS.ProcessEnv): Source | { refused: SourceRefusal; note?: Note } {
  const read = readDotenvFile(file);
  if ('unreadable' in read) return { refused: read.unreadable };
  const problem = statProblem(read);
  if (problem) return { refused: problem };
  const root = repositoryOf(file, env);
  if (root) {
    // git gives the real path of its folder: one typed through a link is compared by its own, or it would look outside.
    const checked = gitChecks({ root, env }, relative(root, join(realRoot(dirname(file)), basename(file))), file);
    if (checked.refuse) return { refused: checked.refuse.code === 'tracked' ? 'tracked' : 'git-unknown', note: checked.refuse };
  }
  const json = file.endsWith('.json') || read.text.trimStart().startsWith('{');
  const taken = json ? fromJson(read.text) : fromEnv(read.text);
  if (!taken) return { refused: 'not-json' };
  return { kind: json ? 'json' : 'env', ...taken, ignored: taken.ignored.map(printable), file: read, inRepository: root !== undefined, warnings: unprotectedPlace(file) ? [{ code: 'outside-home', file }] : [] };
}

/** The key names of a profile that stop it from being copied: names only, never values. */
export function brokenKeys(profile: SourceProfile, as: string): string[] {
  const broken: string[] = [];
  const name = (suffix: Suffix): string => (as === ENV_PROFILE ? `REIN_${suffix}` : `REIN_${as.toUpperCase().replaceAll('-', '_')}_${suffix}`);
  for (const [suffix, value] of profile.values) if (valueProblem(suffix, value)) broken.push(name(suffix));
  if (!profile.values.has('GATEWAY_URL')) broken.push(name('GATEWAY_URL'));
  if (!profile.values.has('GATEWAY_KEY')) broken.push(name('GATEWAY_KEY'));
  // The two names that do not go together (ADR 0019, section 1): they are not copied, as a file with them would not be used.
  const openai = profile.values.get('GATEWAY_API') === 'openai';
  if (openai && profile.values.get('KEY_MODE')) broken.push(name('KEY_MODE'));
  if (!openai && profile.values.get('THINKING')) broken.push(name('THINKING'));
  const fam = profile.values.get('MODEL_DEFAULT');
  if (fam && !profile.values.has(`MODEL_${fam.toUpperCase()}` as Suffix)) broken.push(name('MODEL_DEFAULT'));
  return broken;
}

/** The profile of `values` as the fields the writer sets: every line of the old profile of that name goes away. */
export function wholeProfile(values: ProfileValues): ProfileFields {
  const get = (suffix: Suffix): string | null => values.get(suffix) ?? null;
  const models: Partial<Record<Family, string | null>> = {};
  for (const family of FAMILIES) models[family] = get(`MODEL_${family.toUpperCase()}` as Suffix);
  const search = get('TOOL_SEARCH');
  const mode = get('KEY_MODE');
  const api = get('GATEWAY_API');
  const thinking = get('THINKING');
  return {
    url: get('GATEWAY_URL'),
    key: get('GATEWAY_KEY'),
    models,
    defaultFamily: get('MODEL_DEFAULT') as Family | null,
    toolSearch: search as 'on' | 'off' | null,
    keyMode: mode as 'helper' | 'token' | null,
    api: api as 'anthropic' | 'openai' | null,
    thinking: thinking as 'on' | 'off' | null,
    configDir: null,
  };
}

/** Whether `origin` of the old profile and of the new one are the same address, whole. */
export function sameOrigin(oldUrl: string | undefined, newUrl: string | undefined): boolean {
  const a = oldUrl ? originOf(oldUrl) : undefined;
  const b = newUrl ? originOf(newUrl) : undefined;
  return a !== undefined && a.text === b?.text;
}

export type CleanupResult = 'deleted' | 'trimmed' | 'changed' | 'gone';

/** What was not copied: the names of the variables, and the numbers of the lines rein could not read. */
export interface LeftInSource {
  names: string[];
  lines: number[];
}

/** The text of the source without the lines of the profiles in `imported`. */
const withoutProfiles = (text: string, imported: readonly string[]): string => imported.reduce((left, name) => editProfileText(left, name, 'remove'), text);

/**
 * What the source still holds without the imported profiles, for the question before it is cleaned: never a value.
 * With nothing left the file can go whole.
 */
export function leftInSource(source: Source, imported: readonly string[]): LeftInSource {
  const { entries } = parseDotenv(withoutProfiles(source.file.text, imported));
  // The numbers are those of the file as it is now.
  const { errors } = parseDotenv(source.file.text);
  return { names: [...new Set(entries.map((entry) => printable(entry.name)))], lines: errors.map((error) => error.line) };
}

export const isLeft = ({ names, lines }: LeftInSource): boolean => names.length + lines.length > 0;

/**
 * Takes the source away after the user said yes: the whole file only when nothing but the imported profiles is in it, else only their
 * lines (the rewrite keeps the mode). Nothing is done when the file is not the one that was read: a changed text, another file at the
 * path, or a link. A plain delete: it does not promise to erase the bytes from the disk or from git's history.
 */
export function cleanSource(file: string, source: Source, imported: string[]): CleanupResult {
  let stat;
  try {
    stat = lstatSync(file);
  } catch {
    return 'gone';
  }
  const again = readDotenvFile(file);
  if (!stat.isFile() || 'unreadable' in again || again.text !== source.file.text || again.dev !== source.file.dev || again.ino !== source.file.ino) return 'changed';
  if (isLeft(leftInSource(source, imported))) {
    writeFileAtomic(file, withoutProfiles(source.file.text, imported), source.file.mode & 0o777);
    return 'trimmed';
  }
  unlinkSync(file);
  return 'deleted';
}

/** The name a file is shown by in messages. */
export function shownName(file: string): string {
  return basename(file);
}

export { isProfileName } from './env-profile.js';
