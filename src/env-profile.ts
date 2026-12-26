import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { readDotenvFile, type DotenvUnreadable } from './dotenv-file.js';
import { checksModes, unprotectedPlace } from './file-place.js';
import { parseDotenv, type DotenvEntry } from './shared/dotenv.js';
import { runGit } from './locations.js';
import type { EnvProfileTexts } from './menu-texts.js';
import { shWord } from './claude-settings.js';

// Profiles from `.env` files (ADR 0018, steps 1): which files are read, which names count, what a profile is
// and what is checked before a project's file is believed. Nothing here starts a session, asks a question or
// writes a file. The key is never held: a profile says only that it has one, and whoever needs it reads the file again.

export const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable'] as const;
export type Family = (typeof FAMILIES)[number];

/** The profile that the unnamed keys make. */
export const ENV_PROFILE = 'env';

/** Names that are no profile: `default` is `~/.claude` (ADR 0012), the rest are words of the key names. */
const RESERVED = new Set(['env', 'default', 'gateway', 'model', 'tool', 'config', 'profile']);

/** The key names after `REIN_` (and an optional `<NAME>_`), longest first, so the longest known one matches. */
export const SUFFIXES = ['GATEWAY_URL', 'GATEWAY_KEY', 'MODEL_OPUS', 'MODEL_SONNET', 'MODEL_HAIKU', 'MODEL_FABLE', 'MODEL_DEFAULT', 'TOOL_SEARCH', 'KEY_MODE', 'GATEWAY_API', 'THINKING', 'CONFIG_DIR'] as const;
export type Suffix = (typeof SUFFIXES)[number];
const BY_LENGTH = [...SUFFIXES].sort((a, b) => b.length - a.length);

/** What a key name of a file means. */
export type KeyName = { kind: 'choice' } | { kind: 'key'; profile: string; suffix: Suffix } | { kind: 'bad-profile-name' } | { kind: 'unknown' };

/** Reads `REIN_COMPANY_A_GATEWAY_URL` as profile `company-a` and `GATEWAY_URL`. */
export function parseKeyName(name: string): KeyName {
  if (name === 'REIN_PROFILE') return { kind: 'choice' };
  if (!name.startsWith('REIN_')) return { kind: 'unknown' };
  const rest = name.slice('REIN_'.length);
  for (const suffix of BY_LENGTH) {
    if (rest === suffix) return { kind: 'key', profile: ENV_PROFILE, suffix };
    if (!rest.endsWith(`_${suffix}`)) continue;
    const prefix = rest.slice(0, -(suffix.length + 1));
    const profile = prefix.toLowerCase().replaceAll('_', '-');
    if (!/^[A-Z0-9]+(_[A-Z0-9]+)*$/.test(prefix) || RESERVED.has(profile)) return { kind: 'bad-profile-name' };
    return { kind: 'key', profile, suffix };
  }
  return { kind: 'unknown' };
}

/** A profile name: lowercase letters, digits and hyphens, as for teams. */
export function isProfileName(name: string): boolean {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && !RESERVED.has(name);
}

/** The key's name for a profile, as `REIN_COMPANY_A_GATEWAY_URL`: for a writer to build the lines of a profile. */
export function keyNameOf(profile: string, suffix: Suffix | 'PROFILE'): string {
  if (suffix === 'PROFILE') return 'REIN_PROFILE';
  return profile === ENV_PROFILE ? `REIN_${suffix}` : `REIN_${profile.toUpperCase().replaceAll('-', '_')}_${suffix}`;
}

export interface Origin {
  scheme: 'https' | 'http';
  /** In punycode when it is not ASCII; an IPv6 address has its brackets. */
  host: string;
  port: number;
  /** `scheme://host:port`: what a person is asked about and what is recorded. */
  text: string;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The origin of a gateway address, from `new URL()`; `undefined` for a value that is no address rein accepts. */
export function originOf(value: string): Origin | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\\]/.test(value)) return undefined;
  if (value.includes('?') || value.includes('#')) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.username || url.password || !url.hostname) return undefined;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  const scheme = url.protocol === 'https:' ? 'https' : 'http';
  if (scheme === 'http' && !LOOPBACK.has(url.hostname)) return undefined;
  const standard = scheme === 'https' ? 443 : 80;
  const port = url.port ? Number(url.port) : standard;
  return { scheme, host: url.hostname, port, text: `${scheme}://${url.hostname}:${port}` };
}

/** Why a value is refused. */
export type ValueProblem = 'bad-url' | 'bad-key' | 'bad-model' | 'bad-default' | 'bad-tool-search' | 'bad-key-mode' | 'bad-api' | 'bad-thinking' | 'bad-config-dir';

const CHECKS: Record<'GATEWAY_URL' | 'GATEWAY_KEY' | 'MODEL' | 'MODEL_DEFAULT' | 'TOOL_SEARCH' | 'KEY_MODE' | 'GATEWAY_API' | 'THINKING' | 'CONFIG_DIR', (value: string) => ValueProblem | undefined> = {
  GATEWAY_URL: (v) => (originOf(v) ? undefined : 'bad-url'),
  GATEWAY_KEY: (v) => (/^[\x21-\x7e]{1,4096}$/.test(v) ? undefined : 'bad-key'),
  MODEL: (v) => (/^[A-Za-z0-9._:/@-]{1,128}$/.test(v) ? undefined : 'bad-model'),
  MODEL_DEFAULT: (v) => ((FAMILIES as readonly string[]).includes(v) ? undefined : 'bad-default'),
  TOOL_SEARCH: (v) => (v === 'on' || v === 'off' ? undefined : 'bad-tool-search'),
  KEY_MODE: (v) => (v === 'helper' || v === 'token' ? undefined : 'bad-key-mode'),
  GATEWAY_API: (v) => (v === 'anthropic' || v === 'openai' ? undefined : 'bad-api'),
  THINKING: (v) => (v === 'on' || v === 'off' ? undefined : 'bad-thinking'),
  CONFIG_DIR: (v) => (isAbsolute(v) && !/[\u0000-\u001f\u007f-\u009f]/.test(v) ? undefined : 'bad-config-dir'),
};

/**
 * What is wrong with `value` for the key `suffix`, or `undefined` when it is fine. An empty value means the key is not
 * set and is never asked here. The writer of the profile files uses this same function, so what it writes is what
 * the reader accepts.
 */
export function valueProblem(suffix: Suffix, value: string): ValueProblem | undefined {
  const kind = suffix.startsWith('MODEL_') && suffix !== 'MODEL_DEFAULT' ? 'MODEL' : (suffix as Exclude<Suffix, `MODEL_${'OPUS' | 'SONNET' | 'HAIKU' | 'FABLE'}`>);
  return CHECKS[kind](value);
}

/** What a line of the output says: a code, and where it is. Never a value. */
export type NoteCode =
  // A file that is not believed.
  | 'tracked' // in git: refused
  | 'git-unknown' // git could not say: refused
  | 'not-owner'
  | 'others-write'
  | 'user-outside-home' // the user's file outside the home folder, on native Windows: refused
  | 'syntax'
  // A warning; the file is still read.
  | 'not-ignored'
  | 'no-git'
  | 'chmod'
  | 'outside-home' // a file with rein's names outside the home folder, on native Windows
  // A key that is left out.
  | 'unknown-name'
  | 'bad-profile-name'
  | 'config-dir-ignored'
  | 'shadowed'
  // A profile that has a problem.
  | ValueProblem
  | 'no-url'
  | 'no-key'
  | 'default-without-model'
  // Two lines of the profile that do not go together (ADR 0019, section 1).
  | 'thinking-needs-openai'
  | 'key-mode-with-openai';

export interface Note {
  code: NoteCode;
  /** The path of the file. */
  file: string;
  line?: number;
  /** The key's name (`REIN_X_GATEWAY_KEY`). */
  name?: string;
  profile?: string;
  /** `tracked`: the file's name in the repository; `not-ignored`: the line for `.git/info/exclude`; `chmod`: the command; `git-unknown`: what git said; `syntax`: what is wrong. */
  detail?: string;
}

export interface Profile {
  name: string;
  /** The file that the whole profile comes from. */
  file: string;
  source: 'user' | 'project';
  /** The address as written, when it is valid. */
  url?: string;
  origin?: Origin;
  /** Whether the file has a key line. The key itself is never held here. */
  hasKey: boolean;
  models: Partial<Record<Family, string>>;
  defaultFamily?: Family;
  toolSearch?: 'on' | 'off';
  keyMode: 'helper' | 'token';
  /** Which API the gateway speaks (ADR 0019, section 1): `openai` goes through rein's translator. */
  api: 'anthropic' | 'openai';
  /** Whether the model is asked to reason; only with `openai`, and `off` when the file does not say. */
  thinking?: 'on' | 'off';
  /** Only from the user's file. */
  configDir?: string;
  /** Not empty: the profile is listed but a session that uses it stops. */
  problems: Note[];
}

/** A question the first use of a profile needs; the question itself is not here (ADR 0018, section 3). */
export interface Acceptance {
  profile: string;
  origin: Origin;
  /** The file that sets the address, or, for `choice`, the one whose `REIN_PROFILE` picks a profile of the user's file. */
  file: string;
  via: 'address' | 'choice';
}

export interface FileSkipped {
  file: string;
  why: Exclude<DotenvUnreadable, 'missing'>;
}

export interface EnvProfiles {
  profiles: Profile[];
  /** `REIN_PROFILE` of the project's files, then of the user's. */
  choice: { project?: { name: string; file: string }; user?: { name: string; file: string } };
  /** Files that set a name of the list and are not believed: nothing of them is used. */
  refused: Note[];
  /** Files that are not read, a link or over 64 KB. */
  skipped: FileSkipped[];
  /** Bad lines of the files that are read. A session that uses a file with one stops. */
  errors: Note[];
  warnings: Note[];
  acceptances: Acceptance[];
}

export interface EnvProfileOptions {
  /** The repository root where the command runs (outside git, the current folder). */
  root: string;
  /** `~/.config/rein/profiles.env`. */
  userFile: string;
  /** The environment of the `git` that is asked, for tests; `process.env` otherwise. */
  env?: NodeJS.ProcessEnv;
  /** Read only `userFile`: for a file that `rein profile import` is given, which is no project's. */
  onlyUserFile?: boolean;
}

/** A time limit for each `git` of the checks: the check blocks `claude` when the helper runs it. */
const GIT_TIMEOUT_MS = 5000;

interface Located {
  file: string;
  entry: DotenvEntry;
  parsed: ReturnType<typeof parseKeyName>;
}

function hasGitDir(root: string): boolean {
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return true;
    if (dirname(dir) === dir) return false;
  }
}

const gitAnswer = (status: number | null | undefined): string => (status === null ? 'git did not answer' : `git exited with ${status}`);

/**
 * The git checks of item 3 of ADR 0018 for `name`, a file of `opts.root`: `refuse` is why git's answer means the file must not
 * be used (it is tracked, or git cannot tell); a file that git does not ignore, or outside git, gives a warning. Fails closed.
 */
export function gitChecks(opts: Pick<EnvProfileOptions, 'root' | 'env'>, name: string, file: string): { refuse?: Note; warnings: Note[] } {
  const warnings: Note[] = [];
  const refuse = (code: NoteCode, detail?: string) => ({ refuse: { code, file, ...(detail ? { detail } : {}) }, warnings });
  if (!hasGitDir(opts.root)) return { warnings: [{ code: 'no-git', file }] };
  const ask = (...args: string[]) => runGit(opts.root, args, { env: opts.env, timeout: GIT_TIMEOUT_MS });
  // Exit 1 is the only answer that says "not tracked"; anything else (128, no git, a time limit) is "cannot tell".
  const tracked = ask('ls-files', '--error-unmatch', '--', name);
  if (tracked.status === 0) return refuse('tracked', name);
  if (tracked.status !== 1) return refuse('git-unknown', gitAnswer(tracked.status));
  // A file taken out of the index and not yet committed still goes to whoever clones.
  const head = ask('rev-parse', '--verify', '--quiet', 'HEAD');
  if (head.status === 0) {
    const inHead = ask('ls-tree', '--name-only', 'HEAD', '--', name);
    if (inHead.status !== 0) return refuse('git-unknown', gitAnswer(inHead.status));
    if (inHead.out.trim()) return refuse('tracked', name);
  } else if (head.status !== 1) {
    return refuse('git-unknown', gitAnswer(head.status));
  }
  if (ask('check-ignore', '--quiet', '--', name).status !== 0) warnings.push({ code: 'not-ignored', file, detail: `/${name}` });
  return { warnings };
}

/** Item 3 of ADR 0018 for a project's file that sets a name of the list: `refuse` is why it is not believed. */
function checkProjectFile(opts: EnvProfileOptions, name: string, file: string, hasKey: boolean, stat: { uid: number; mode: number }): { refuse?: Note; warnings: Note[] } {
  const fileProblem = statProblem(stat);
  if (fileProblem) return { refuse: { code: fileProblem, file, ...(fileProblem === 'others-write' ? { detail: `chmod go-w ${shWord(file)}` } : {}) }, warnings: [] };
  const git = gitChecks(opts, name, file);
  if (git.refuse) return git;
  if (checksModes() && hasKey && stat.mode & 0o044) git.warnings.push({ code: 'chmod', file, detail: `chmod 600 ${shWord(file)}` });
  if (unprotectedPlace(file)) git.warnings.push({ code: 'outside-home', file });
  return git;
}

/** What is wrong with who owns the file or who can write it. */
export function statProblem(stat: { uid: number; mode: number }): 'not-owner' | 'others-write' | undefined {
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) return 'not-owner';
  if (checksModes() && stat.mode & 0o022) return 'others-write';
  return undefined;
}

interface FileValues {
  file: string;
  source: 'user' | 'project';
  suffixes: Map<Suffix, { value: string; line: number }>;
  names: Map<Suffix, string>;
}

/** One of the files profiles are read from. */
interface KeyFile {
  file: string;
  name: string;
  source: 'user' | 'project';
}

/** A `REIN_PROFILE` line. */
interface Choice {
  source: 'user' | 'project';
  name: string;
  file: string;
  line: number;
}

/** Whether what `from` sets is believed (item 3 of ADR 0018). Why it is not, and the warnings, go to `result`. */
function believed(opts: EnvProfileOptions, { file, name, source }: KeyFile, stat: { uid: number; mode: number }, hasKey: boolean, result: EnvProfiles): boolean {
  if (source === 'project') {
    const checked = checkProjectFile(opts, name, file, hasKey, stat);
    if (checked.refuse) {
      result.refused.push(checked.refuse);
      return false;
    }
    result.warnings.push(...checked.warnings);
    return true;
  }
  // The user's file gives its address without a question, so it must be where only the user writes.
  const problem = statProblem(stat) ?? (unprotectedPlace(file) ? 'user-outside-home' : undefined);
  if (problem) {
    result.refused.push({ code: problem, file, ...(problem === 'others-write' ? { detail: `chmod go-w ${shWord(file)}` } : {}) });
    return false;
  }
  if (checksModes() && hasKey && stat.mode & 0o044) result.warnings.push({ code: 'chmod', file, detail: `chmod 600 ${shWord(file)}` });
  return true;
}

/** The lines of one file that is read and believed; none when the file is not looked at. */
function readKeyFile(opts: EnvProfileOptions, from: KeyFile, result: EnvProfiles): Located[] {
  const { file, source } = from;
  const read = readDotenvFile(file);
  if ('unreadable' in read) {
    if (read.unreadable !== 'missing') result.skipped.push({ file, why: read.unreadable });
    return [];
  }
  const parsed = parseDotenv(read.text);
  const located: Located[] = parsed.entries.map((entry) => ({ file, entry, parsed: parseKeyName(entry.name) }));
  const ofList = located.filter((l) => l.parsed.kind !== 'unknown');
  // A broken line of rein's counts too: a file whose only REIN_ line does not parse must not vanish without a word.
  if (source === 'project' && ofList.length === 0 && !parsed.errors.some((e) => e.rein)) return [];
  const hasKey = ofList.some((l) => l.parsed.kind === 'key' && l.parsed.suffix === 'GATEWAY_KEY' && l.entry.value !== '');
  if (!believed(opts, from, read, hasKey, result)) return [];
  for (const e of parsed.errors) if (e.rein) result.errors.push({ code: 'syntax', file, line: e.line, detail: e.problem });
  return located;
}

/** Sorts the lines of one file: what each profile gets from it, the profiles it picks, and what is wrong. */
function sortLines({ file, source }: KeyFile, located: readonly Located[], result: EnvProfiles, choices: Choice[]): Map<string, FileValues> {
  const perProfile = new Map<string, FileValues>();
  for (const { entry, parsed: key } of located) {
    if (key.kind === 'unknown') {
      if (entry.name.startsWith('REIN_')) result.warnings.push({ code: 'unknown-name', file, line: entry.line, name: entry.name });
    } else if (key.kind === 'bad-profile-name') {
      result.errors.push({ code: 'bad-profile-name', file, line: entry.line, name: entry.name });
    } else if (key.kind === 'choice') {
      addChoiceLine(entry, { file, source }, result, choices);
    } else if (key.suffix === 'CONFIG_DIR' && source !== 'user') {
      result.warnings.push({ code: 'config-dir-ignored', file, line: entry.line, name: entry.name });
    } else {
      let values = perProfile.get(key.profile);
      if (!values) {
        values = { file, source, suffixes: new Map(), names: new Map() };
        perProfile.set(key.profile, values);
      }
      values.suffixes.set(key.suffix, { value: entry.value, line: entry.line }); // A name set twice: the last counts.
      values.names.set(key.suffix, entry.name);
    }
  }
  return perProfile;
}

/** A `REIN_PROFILE` line: an empty one picks nothing. */
function addChoiceLine(entry: DotenvEntry, { file, source }: Pick<KeyFile, 'file' | 'source'>, result: EnvProfiles, choices: Choice[]): void {
  if (entry.value === '') return;
  if (!isProfileName(entry.value) && entry.value !== ENV_PROFILE) result.errors.push({ code: 'bad-profile-name', file, line: entry.line, name: entry.name });
  else choices.push({ source, name: entry.value, file, line: entry.line });
}

/** The profile as its winning file gives it; what the other files set for it is said to be shadowed. */
function mergedProfile(name: string, files: readonly FileValues[], result: EnvProfiles): Profile {
  // The last file that sets the address gives the whole profile; without one, the last file that says anything.
  let winner = files.at(-1)!;
  for (const f of files) if (f.suffixes.get('GATEWAY_URL')?.value) winner = f;
  for (const f of files) {
    if (f === winner) continue;
    for (const [suffix, { line }] of f.suffixes) result.warnings.push({ code: 'shadowed', file: f.file, line, name: f.names.get(suffix)!, profile: name });
  }
  return profileOf(name, winner);
}

/** The profile each source picks, and the addresses the user is to accept before a session sends anything there. */
function addChoices(result: EnvProfiles, choices: readonly Choice[]): void {
  const last = (source: 'user' | 'project') => choices.findLast((c) => c.source === source);
  const project = last('project');
  const user = last('user');
  if (project) result.choice.project = { name: project.name, file: project.file };
  if (user) result.choice.user = { name: user.name, file: user.file };

  for (const p of result.profiles) {
    if (p.source === 'project' && p.origin) result.acceptances.push({ profile: p.name, origin: p.origin, file: p.file, via: 'address' });
  }
  // A project's file that picks a profile of the user's file can send this project's code to another of the user's accounts.
  const picked = project && result.profiles.find((p) => p.name === project.name);
  if (project && picked?.source === 'user' && picked.origin) result.acceptances.push({ profile: picked.name, origin: picked.origin, file: project.file, via: 'choice' });
}

/**
 * Reads the user's file, then the project's `.env` and `.env.local`, and works out the profiles. A later file wins
 * for a whole profile: it comes from the last file that sets its address, key included. A project's file that sets
 * no name of the list is not looked at any further: no note, no warning, nothing kept.
 */
export function readEnvProfiles(opts: EnvProfileOptions): EnvProfiles {
  const result: EnvProfiles = { profiles: [], choice: {}, refused: [], skipped: [], errors: [], warnings: [], acceptances: [] };
  const all: KeyFile[] = [
    { file: opts.userFile, name: 'profiles.env', source: 'user' },
    { file: join(opts.root, '.env'), name: '.env', source: 'project' },
    { file: join(opts.root, '.env.local'), name: '.env.local', source: 'project' },
  ];
  // Per profile, the values of each file in reading order.
  const byProfile = new Map<string, FileValues[]>();
  const choices: Choice[] = [];
  for (const from of all.filter(({ source }) => source === 'user' || !opts.onlyUserFile)) {
    const perProfile = sortLines(from, readKeyFile(opts, from, result), result, choices);
    for (const [profile, values] of perProfile) byProfile.set(profile, [...(byProfile.get(profile) ?? []), values]);
  }
  for (const [name, files] of byProfile) result.profiles.push(mergedProfile(name, files, result));
  result.profiles.sort((a, b) => a.name.localeCompare(b.name));
  addChoices(result, choices);
  return result;
}

function setModels(profile: Profile, value: (suffix: Suffix) => string | undefined, problem: (code: NoteCode, suffix: Suffix) => void): void {
  for (const family of FAMILIES) {
    const model = value(`MODEL_${family.toUpperCase()}` as Suffix);
    if (model) profile.models[family] = model;
  }
  const def = value('MODEL_DEFAULT');
  if (!def) return;
  if (profile.models[def as Family]) profile.defaultFamily = def as Family;
  else problem('default-without-model', 'MODEL_DEFAULT');
}

function profileOf(name: string, values: FileValues): Profile {
  const profile: Profile = { name, file: values.file, source: values.source, hasKey: false, models: {}, keyMode: 'helper', api: 'anthropic', problems: [] };
  const problem = (code: NoteCode, suffix: Suffix): void => {
    const line = values.suffixes.get(suffix)?.line;
    profile.problems.push({ code, file: values.file, ...(line ? { line } : {}), name: keyNameOf(name, suffix), profile: name });
  };
  const value = (suffix: Suffix): string | undefined => {
    const v = values.suffixes.get(suffix)?.value;
    if (v === undefined || v === '') return undefined;
    const bad = valueProblem(suffix, v);
    if (bad) {
      problem(bad, suffix);
      return undefined;
    }
    return v;
  };
  const url = value('GATEWAY_URL');
  if (url) {
    profile.url = url;
    profile.origin = originOf(url);
  } else if (!values.suffixes.get('GATEWAY_URL')?.value) {
    problem('no-url', 'GATEWAY_URL');
  }
  const key = value('GATEWAY_KEY');
  profile.hasKey = key !== undefined;
  if (url && !values.suffixes.get('GATEWAY_KEY')?.value) problem('no-key', 'GATEWAY_KEY');
  setModels(profile, value, problem);
  const search = value('TOOL_SEARCH');
  if (search) profile.toolSearch = search as 'on' | 'off';
  if (value('KEY_MODE') === 'token') profile.keyMode = 'token';
  if (value('GATEWAY_API') === 'openai') profile.api = 'openai';
  const thinking = value('THINKING');
  if (thinking) profile.thinking = thinking as 'on' | 'off';
  // The two names only one of the APIs takes: the key never goes to `claude` with `openai`, and `thinking` is the translator's.
  if (profile.api === 'openai') {
    profile.thinking ??= 'off';
    if (values.suffixes.get('KEY_MODE')?.value) problem('key-mode-with-openai', 'KEY_MODE');
  } else if (thinking) {
    problem('thinking-needs-openai', 'THINKING');
  }
  const dir = value('CONFIG_DIR');
  if (dir) profile.configDir = dir;
  return profile;
}

/** Where the profile of a session came from, item 4 of ADR 0018, for the parts that depend on the files. */
export type ProfileSource = 'flag' | 'saved' | 'project-file' | 'user-file' | 'env';

export type Chosen = { name: string; source: ProfileSource } | { name?: undefined } | { unknown: string; known: string[] };

/** The profile that the first place to name one names, in the order `chooseProfile` gives. */
function namedProfile(read: EnvProfiles, given: { flag?: string; saved?: string }, known: readonly string[]) {
  if (given.flag) return { name: given.flag, source: 'flag' as const };
  if (given.saved) return { name: given.saved, source: 'saved' as const };
  if (read.choice.project) return { name: read.choice.project.name, source: 'project-file' as const };
  if (read.choice.user) return { name: read.choice.user.name, source: 'user-file' as const };
  return known.includes(ENV_PROFILE) ? { name: ENV_PROFILE, source: 'env' as const } : undefined;
}

/**
 * The profile a session uses: `--profile`, the project's saved profile (both come as parameters), `REIN_PROFILE` of
 * the project's files, `REIN_PROFILE` of the user's file, the profile `env`, none. A name that no file defines is
 * returned with the names that exist.
 */
export function chooseProfile(read: EnvProfiles, given: { flag?: string; saved?: string } = {}): Chosen {
  const known = read.profiles.map((p) => p.name);
  const pick = namedProfile(read, given, known);
  if (!pick) return {};
  return known.includes(pick.name) ? pick : { unknown: pick.name, known };
}

/** The file whose `REIN_PROFILE` picks the profile when nothing else does: a project's file before the user's. */
export const choiceFile = (read: EnvProfiles): string => (read.choice.project ?? read.choice.user)?.file ?? '';

/** A note in the user's language. It carries names, files and line numbers, never a value. */
export function describeNote(note: Note, texts: EnvProfileTexts): string {
  return texts.notes[note.code](note);
}
