/**
 * Writing the profile files safely (ADR 0018, section 7): only the lines of one profile change and every other line and
 * comment stays; each value is checked by the function the reader uses and written so the reader reads it back; the file is
 * made with mode 600 through a temporary file nobody can predict, in a folder with mode 700 when rein creates it; and the
 * mode is read back from the open file. The key is a parameter of one call and is never returned, logged or put in a message.
 */
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { LocalizedError } from './errors.js';
import { readDotenvFile } from './dotenv-file.js';
import { checksModes, unprotectedPlace } from './file-place.js';
import { FAMILIES, gitChecks, keyNameOf, parseKeyName, valueProblem, type Family, type Note, type Suffix, type ValueProblem } from './env-profile.js';
import { openPlain, writeFileAtomic } from './fs-util.js';
import { runGit } from './locations.js';
import { formatDotenvValue, parseDotenv } from './shared/dotenv.js';

/** What a profile's lines say. `null` takes a line out; missing leaves it as it is. */
export interface ProfileFields {
  url?: string | null;
  models?: Partial<Record<Family, string | null>>;
  defaultFamily?: Family | null;
  toolSearch?: 'on' | 'off' | null;
  keyMode?: 'helper' | 'token' | null;
  /** `anthropic` is what a missing line means. */
  api?: 'anthropic' | 'openai' | null;
  thinking?: 'on' | 'off' | null;
  /** Only ever written, never read back: it is not part of anything rein returns. */
  key?: string | null;
  /** Only to take the line out, as an overwritten profile has none of the old one's. */
  configDir?: null;
}

/** The file a profile is written in. */
export interface ProfileTarget {
  file: string;
  /** `user`: `~/.config/rein/profiles.env`; `project`: `.env.local` in the repository root. */
  where: 'user' | 'project';
  /** The repository root, for a project's file. */
  root: string;
}

/** The suffix and value of each field a call sets, `null` for a line to take out. */
function changesOf(fields: ProfileFields): Map<Suffix, string | null> {
  const changes = new Map<Suffix, string | null>();
  const set = (suffix: Suffix, value: string | null | undefined): void => {
    if (value === undefined) return;
    changes.set(suffix, value);
  };
  set('GATEWAY_URL', fields.url);
  for (const family of FAMILIES) set(`MODEL_${family.toUpperCase()}` as Suffix, fields.models?.[family]);
  set('MODEL_DEFAULT', fields.defaultFamily);
  set('TOOL_SEARCH', fields.toolSearch);
  // `helper` is what a missing line means.
  set('KEY_MODE', fields.keyMode === 'helper' ? null : fields.keyMode);
  set('GATEWAY_API', fields.api === 'anthropic' ? null : fields.api);
  set('THINKING', fields.thinking);
  set('GATEWAY_KEY', fields.key);
  set('CONFIG_DIR', fields.configDir);
  return changes;
}

/** What is wrong with the values of `fields`, by the function the reader uses: the key that is refused and why. Never the value. */
export function fieldProblems(fields: ProfileFields): Array<{ suffix: Suffix; code: ValueProblem }> {
  const found: Array<{ suffix: Suffix; code: ValueProblem }> = [];
  for (const [suffix, value] of changesOf(fields)) {
    if (value === null || value === '') continue;
    const code = valueProblem(suffix, value) ?? (formatDotenvValue(value) === undefined ? 'bad-key' : undefined);
    if (code) found.push({ suffix, code });
  }
  return found;
}

/** `text` with the lines of profile `name` changed as `changes` say, or all taken out when `changes` is `'remove'`. Everything else stays. */
export function editProfileText(text: string, name: string, changes: Map<Suffix, string | null> | 'remove'): string {
  const lines = text.split('\n');
  const mine = new Map<Suffix, number[]>();
  let last = -1;
  for (const entry of parseDotenv(text).entries) {
    const key = parseKeyName(entry.name);
    if (key.kind !== 'key' || key.profile !== name) continue;
    mine.set(key.suffix, [...(mine.get(key.suffix) ?? []), entry.line - 1]);
    last = Math.max(last, entry.line - 1);
  }
  const { drop, replace, added } = lineEdits(name, mine, changes);
  const out: string[] = [];
  lines.forEach((line, at) => {
    if (!drop.has(at)) out.push(replace.get(at) ?? line);
    if (at === last && added.length) out.push(...added.splice(0));
  });
  if (added.length) {
    // At the end of the file: past the last line that has text, before the empty piece a final newline leaves.
    if (out.at(-1) === '') out.splice(-1, 0, ...added);
    else out.push(...added, '');
  }
  const result = out.join('\n');
  return result === '' || result.endsWith('\n') ? result : `${result}\n`;
}

/** What the changes do to the file's lines: those taken out, those written over, and the ones that are new. `mine` is where each name of the profile is. */
function lineEdits(name: string, mine: Map<Suffix, number[]>, changes: Map<Suffix, string | null> | 'remove'): { drop: Set<number>; replace: Map<number, string>; added: string[] } {
  if (changes === 'remove') return { drop: new Set([...mine.values()].flat()), replace: new Map(), added: [] };
  const drop = new Set<number>();
  const replace = new Map<number, string>();
  const added: string[] = [];
  for (const [suffix, value] of changes) {
    const [first, ...rest] = mine.get(suffix) ?? [];
    for (const extra of rest) drop.add(extra);
    if (value === null) {
      if (first !== undefined) drop.add(first);
      continue;
    }
    const line = `${keyNameOf(name, suffix)}=${formatDotenvValue(value)}`;
    if (first !== undefined) replace.set(first, line);
    else added.push(line);
  }
  return { drop, replace, added };
}

/** A drive of Windows seen from WSL keeps no mode: a file there is never 600. */
function onWindowsDrive(path: string): boolean {
  let at = dirname(path);
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  let real = at;
  try {
    real = realpathSync(at);
  } catch {
    // Not there to resolve: the path as it is.
  }
  return /^\/mnt\/[a-z](\/|$)/.test(real);
}

/** What stopped a write, for the caller to word. */
export type WriteRefusal = { why: 'windows-drive' | 'outside-home' | 'not-regular' | 'not-owner' | 'others-write' | 'mode'; file: string } | { why: 'git'; note: Note };

export class ProfileWriteRefused extends LocalizedError {
  constructor(readonly refusal: WriteRefusal) {
    super(
      `rein did not write: ${refusal.why === 'git' ? refusal.note.code : refusal.why}.`,
      (t) => (refusal.why === 'git' ? t.envProfile.notes[refusal.note.code](refusal.note) : t.profileCmd.writeRefused(refusal.why, refusal.file)),
    );
  }
}

/** The mode of `file` as `fstat` on a descriptor that was opened without following a link says. */
function modeOf(file: string): number {
  const fd = openPlain(file, 'read');
  try {
    return fstatSync(fd).mode & 0o777;
  } finally {
    closeSync(fd);
  }
}

export interface WriteResult {
  /** A project's file that git does not ignore: the caller offers the line for `.git/info/exclude`. */
  notIgnored: boolean;
  warnings: Note[];
}

/** What the file holds now, empty when it is not there; a file that others can change is not rewritten. */
function textToChange(file: string, refuse: (why: 'not-regular' | 'not-owner' | 'others-write') => never): string {
  const read = readDotenvFile(file);
  if ('unreadable' in read) {
    if (read.unreadable !== 'missing') refuse('not-regular');
    return '';
  }
  if (typeof process.getuid === 'function' && read.uid !== process.getuid()) refuse('not-owner');
  if (checksModes() && read.mode & 0o022) refuse('others-write');
  return read.text;
}

/**
 * Changes the lines of profile `name` in `target.file`, creating the file (mode 600, in a folder with mode 700 that rein
 * creates) when it is not there. A project's file that git tracks, or that git cannot be asked about, is refused, as are a
 * link, a file of another owner or one that others can write, and a drive of Windows.
 */
export function writeProfile(target: ProfileTarget, name: string, edit: ProfileFields | 'remove', env?: NodeJS.ProcessEnv): WriteResult {
  const { file, where, root } = target;
  const refuse = (why: Exclude<WriteRefusal, { why: 'git' }>['why']): never => {
    throw new ProfileWriteRefused({ why, file });
  };
  if (onWindowsDrive(file)) refuse('windows-drive');
  if (where === 'user' && unprotectedPlace(file)) refuse('outside-home');
  let warnings: Note[] = [];
  if (where === 'project') {
    const git = gitChecks({ root, env }, file.slice(root.length + 1), file);
    if (git.refuse) throw new ProfileWriteRefused({ why: 'git', note: git.refuse });
    warnings = git.warnings;
  }
  const text = textToChange(file, refuse);
  const next = editProfileText(text, name, edit === 'remove' ? 'remove' : changesOf(edit));
  const dir = dirname(file);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileAtomic(file, next, 0o600);
  if (checksModes() && modeOf(file) !== 0o600) refuse('mode');
  return { notIgnored: warnings.some((note) => note.code === 'not-ignored'), warnings };
}

/** Why the line for `.git/info/exclude` was not added. */
export type ExcludeResult = 'added' | 'present' | 'refused' | 'no-git';

/**
 * Adds `/<name>` to `.git/info/exclude` of the repository of `root` (in a worktree `.git` is a file: git says where), when it is
 * not there already. A link in `info` or in `exclude` is refused. It never touches `.gitignore`.
 */
export function addToExclude(root: string, name: string, env?: NodeJS.ProcessEnv): ExcludeResult {
  const run = runGit(root, ['rev-parse', '--git-path', 'info/exclude'], { env, timeout: 5000 });
  if (!run.ok || !run.out.trim()) return 'no-git';
  const path = resolve(root, run.out.trim());
  const isLink = (p: string): boolean => {
    try {
      return lstatSync(p).isSymbolicLink();
    } catch {
      return false;
    }
  };
  if (isLink(dirname(path)) || isLink(path)) return 'refused';
  let text = '';
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    // Not there yet: it is made below.
  }
  const line = `/${name}`;
  if (text.split(/\r?\n/).some((existing) => existing.trim() === line)) return 'present';
  mkdirSync(dirname(path), { recursive: true });
  writeFileAtomic(path, `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`);
  return 'added';
}
