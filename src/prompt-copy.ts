/**
 * The reading copy (ADR 0016, section 3): a translation of a context file or of a built-in persona that the user asks
 * for to read in their own language. It is never sent to a model. It lives where no loader reads, and rein, not the
 * model, owns its first line: the hash of the English file it was made from, so a later change is noticed.
 *
 * - context: `<config>/projects/<key>/copies/<lang>/context/<name>.md`, private, outside the repository;
 * - built-in persona: `<config>/copies/<lang>/personas/<name>.md`, a sibling of `personas/`.
 */
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { RefusedError } from './errors.js';
import { copyHardChars, splitLines } from './text-lines.js';
import { safeRead, writeFileAtomic } from './fs-util.js';
import { languageName, normalizeLang } from './lang.js';
import type { MenuTexts } from './menu-texts.js';
import { isUnder } from './file-place.js';
import { realRoot, reinConfigDir } from './locations.js';
import { builtinPersonaDir, PERSONA_NAME } from './personas.js';
import { contextFiles, projectPrivateDir } from './project.js';

export type CopyKind = 'context' | 'persona';

/** The most a copy may hold, as for a context file. */
const MAX_BYTES = 64 * 1024;

/** The tag of a copy for a session in `tag`: undefined for English, which needs none, and for text that is no language. */
export function copyLang(tag: string | undefined): string | undefined {
  if (tag === undefined) return undefined;
  const lang = normalizeLang(tag);
  if (languageName(lang) === undefined || lang.toLowerCase().split('-')[0] === 'en') return undefined;
  return lang;
}

/** `all` is a context file's name as well as a persona's. */
function assertName(kind: CopyKind, name: string): void {
  if (!PERSONA_NAME.test(name)) throw new RefusedError(`${JSON.stringify(name)} is not the name of a ${kind === 'context' ? 'context file' : 'persona'}. Nothing changed.`);
}

function assertLang(lang: string): void {
  if (copyLang(lang) !== lang) throw new RefusedError(`${JSON.stringify(lang)} is not a language a copy can be in. Nothing changed.`);
}

/** Where the copy of the context file `name` goes, for the project `cwd` is in. */
export function contextCopyPath(cwd: string, name: string, lang: string, env: NodeJS.ProcessEnv = process.env): string {
  assertName('context', name);
  assertLang(lang);
  return join(projectPrivateDir(cwd, env), 'copies', lang, 'context', `${name}.md`);
}

/** Where the copy of the built-in persona `name` goes. */
export function personaCopyPath(name: string, lang: string, env: NodeJS.ProcessEnv = process.env): string {
  assertName('persona', name);
  assertLang(lang);
  return join(reinConfigDir(env), 'copies', lang, 'personas', `${name}.md`);
}

/**
 * The paths a guided session may write for `names` in `lang`: what goes into the edit guard's list. Empty for English
 * (or a tag that is no language), since there is nothing to copy.
 */
export function copyPaths(kind: CopyKind, names: readonly string[], lang: string | undefined, cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): string[] {
  const tag = copyLang(lang);
  if (tag === undefined) return [];
  return names.map((name) => (kind === 'context' ? contextCopyPath(cwd, name, tag, env) : personaCopyPath(name, tag, env)));
}

/**
 * Refuses a link or a real path outside the config folder along `path`, up to the folder of copies: a copy is written
 * where rein says, and a link put there beforehand would send the write somewhere else (ADR 0007, section 4).
 */
export function assertCopyPath(path: string, env: NodeJS.ProcessEnv = process.env): void {
  const root = reinConfigDir(env);
  const top = realRoot(root);
  // Written without `..` or `.`: the walk below looks at each folder the write will go through.
  if (path !== normalize(path) || !isUnder(root, path)) throw new RefusedError(`${path} is outside ${root}, and rein does not write copies there. Nothing changed.`);
  let at = root;
  for (const part of relative(root, path).split(sep).filter(Boolean)) {
    at = join(at, part);
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (!stat) return; // Nothing below what is not there.
    if (stat.isSymbolicLink()) throw new RefusedError(`${at} is a symbolic link, and rein does not write through one. Nothing changed.`);
    const real = realpathSync(at);
    if (!isUnder(top, real)) throw new RefusedError(`${at} leaves ${root} (it is ${real}), and rein does not write there. Nothing changed.`);
  }
}

/** The first 12 hex digits of the SHA-256 of `text`. */
export const sourceHash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12);

const MARK = /^<!-- rein copy of (\S+); source sha256 ([0-9a-f]{12}); (\d{4}-\d{2}-\d{2}); translated by a model; it may differ from what is sent -->$/;
/** Any first line a model could write to look like rein's. */
const LOOKS_LIKE_MARK = /^\s*<!--.*rein copy.*-->\s*$/i;

/** The first line of a copy of `source` (a name such as `project/all.md`) as it stood when `text` was its content. */
export function copyFirstLine(source: string, text: string, date: string): string {
  return `<!-- rein copy of ${source}; source sha256 ${sourceHash(text)}; ${date}; translated by a model; it may differ from what is sent -->`;
}

/** What rein's first line of a copy says: which file, and the hash of its text. Undefined when the line is not rein's. */
export function readMark(copyText: string): { source: string; hash: string } | undefined {
  const match = MARK.exec(copyText.split('\n', 1)[0] ?? '');
  return match ? { source: match[1]!, hash: match[2]! } : undefined;
}

/** What became of a copy at the end of a session. */
export type Stamped = 'stamped' | 'missing' | 'refused' | 'no-source';

/**
 * Finishes the copy at `path` after the session and the review: checks the whole text against the hard set of ADR 0015
 * (no flags, no diff), and replaces or puts rein's first line, made from `source` (the English file as the review left
 * it). A copy that fails the check, or whose English file is gone, is deleted. Nothing is written for a copy the session
 * did not make.
 */
export function stampCopy(path: string, source: { name: string; text: string } | undefined, date: string, env: NodeJS.ProcessEnv = process.env): { result: Stamped; chars?: string[] } {
  assertCopyPath(path, env);
  const read = safeRead(path, MAX_BYTES);
  if ('unreadable' in read) {
    if (read.unreadable === 'missing') return { result: 'missing' };
    rmSync(path, { force: true });
    return { result: 'refused' };
  }
  if (source === undefined) {
    rmSync(path, { force: true });
    return { result: 'no-source' };
  }
  const lines = splitLines(read.text);
  if (lines.length && LOOKS_LIKE_MARK.test(lines[0]!)) lines.shift();
  const chars = [...new Set(lines.flatMap(copyHardChars))];
  if (chars.length || read.text.includes('\0')) {
    rmSync(path, { force: true });
    return { result: 'refused', chars };
  }
  writeFileAtomic(path, `${copyFirstLine(source.name, source.text, date)}\n${lines.join('\n')}\n`, 0o600);
  return { result: 'stamped' };
}

/**
 * Removes what a session left at a copy path in place of a file. Only a path that passes `assertCopyPath` is touched, so a
 * link in a folder above it is never followed and nothing outside the config folder is deleted. A link at the path itself
 * is removed as a link; a real folder goes with what is in it (`rmSync` does not follow links inside). Anything else stays.
 */
export function removeUnusable(path: string, env: NodeJS.ProcessEnv = process.env): void {
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isSymbolicLink()) {
      assertCopyPath(dirname(path), env);
      unlinkSync(path);
    } else {
      assertCopyPath(path, env);
      rmSync(path, { recursive: stat.isDirectory(), force: true });
    }
  } catch {
    // Left as it is; the caller says so.
  }
}

/** Deletes the copy at `path`, when the user undid the English file it was made from. */
export function dropCopy(path: string, env: NodeJS.ProcessEnv = process.env): boolean {
  assertCopyPath(path, env);
  if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return false;
  rmSync(path, { force: true });
  return true;
}

/** A copy against the English text now: `current`, `stale` (the English changed), or `unmarked` (rein did not mark it). */
export type CopyState = 'current' | 'stale' | 'unmarked';

export function copyState(copyText: string, english: string | undefined): CopyState {
  const mark = readMark(copyText);
  if (!mark) return 'unmarked';
  return english !== undefined && sourceHash(english) === mark.hash ? 'current' : 'stale';
}

/** The languages that have a copy under `dir/copies` (folders named by tag), for the marks of a list. */
export function copyLangs(base: string): string[] {
  try {
    return readdirSync(join(base, 'copies')).filter((entry) => copyLang(entry) === entry);
  } catch {
    return [];
  }
}

/** The text of the English file at `path` as the hash is made from it; undefined when it cannot be read. */
export function englishAt(path: string): string | undefined {
  const read = safeRead(path, MAX_BYTES);
  return 'text' in read ? read.text : undefined;
}

/** A copy that is not current, for a list: the language of the copy and what is wrong with it. */
export interface CopyMark {
  lang: string;
  state: Exclude<CopyState, 'current'>;
  /** For a context copy: the layer of the English file it names. */
  layer?: string;
}

/** The copies of the context file `name` of this project that are not current. A copy is compared with the layer its first line names. */
export function contextCopyMarks(cwd: string, name: string, env: NodeJS.ProcessEnv = process.env): CopyMark[] {
  const marks: CopyMark[] = [];
  try {
    const paths = contextFiles(cwd, name, env).paths as Record<string, string>;
    for (const lang of copyLangs(projectPrivateDir(cwd, env))) {
      const text = englishAt(contextCopyPath(cwd, name, lang, env));
      if (text === undefined) continue;
      const source = readMark(text)?.source.split('/')[0];
      const english = source !== undefined && paths[source] !== undefined ? englishAt(paths[source]!) : undefined;
      const state = copyState(text, english);
      if (state !== 'current') marks.push({ lang, state, ...(source !== undefined ? { layer: source } : {}) });
    }
  } catch {
    // A list must not fail for a copy or a project it cannot read.
  }
  return marks;
}

/** The copies of the built-in persona `name` that are not current. */
export function personaCopyMarks(name: string, env: NodeJS.ProcessEnv = process.env): CopyMark[] {
  const marks: CopyMark[] = [];
  try {
    const english = englishAt(join(builtinPersonaDir(), 'en', `${name}.md`));
    for (const lang of copyLangs(reinConfigDir(env))) {
      const text = englishAt(personaCopyPath(name, lang, env));
      if (text === undefined) continue;
      const state = copyState(text, english);
      if (state !== 'current') marks.push({ lang, state });
    }
  } catch {
    // As above.
  }
  return marks;
}

/** Makes the folders the copies will be written in, private, after refusing a link on the way. */
export function prepareCopyDirs(paths: readonly string[], env: NodeJS.ProcessEnv = process.env): void {
  for (const path of paths) {
    assertCopyPath(path, env);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  }
}

/** A copy at the end of a session, with the English file it was made from as the review left it. */
export interface FinishedCopy {
  path: string;
  /** The English file: its label in the first line and its text; undefined when it is not there. */
  source: { name: string; text: string } | undefined;
  /** The user undid the English file: the copy goes. */
  undone?: boolean;
  /** With `undone`: the review is still pending (no terminal), the English file is as the session left it. */
  pending?: boolean;
}

/** Deletes the copy of an English file the user undid. */
function dropUndone(item: FinishedCopy, texts: MenuTexts['promptCopy'], out: (line: string) => void, env: NodeJS.ProcessEnv): void {
  try {
    if (dropCopy(item.path, env)) out(item.pending ? texts.pending(item.path) : texts.dropped(item.path));
  } catch {
    out(texts.unusable(item.path));
  }
}

/** Checks and marks one copy, or deletes it; says what it did, and whether a copy is saved. */
function finishCopy(item: FinishedCopy, texts: MenuTexts['promptCopy'], out: (line: string) => void, date: string, env: NodeJS.ProcessEnv): boolean {
  let done: ReturnType<typeof stampCopy>;
  try {
    done = stampCopy(item.path, item.source, date, env);
  } catch {
    // A folder or a link the session left in the place of the copy: it is not a copy, so it goes, and the others are still checked.
    removeUnusable(item.path, env);
    out(texts.unusable(item.path));
    return false;
  }
  const { result, chars } = done;
  if (result === 'stamped') out(texts.stamped(item.path));
  else if (result === 'refused') out(texts.refused(item.path, (chars ?? []).join(' ') || '?'));
  else if (result === 'no-source') out(texts.noSource(item.path));
  return result === 'stamped';
}

/**
 * The end of a session that may have made copies, in the order of ADR 0016, section 3: the session and the review are
 * over, so each English file is as the review left it. A copy of an undone file is deleted; the others are checked and
 * marked, or deleted when they fail. Says what it did, and what a copy is.
 */
export function finishCopies(items: readonly FinishedCopy[], texts: MenuTexts['promptCopy'], out: (line: string) => void, date: string = new Date().toISOString().slice(0, 10), env: NodeJS.ProcessEnv = process.env): void {
  let saved = false;
  for (const item of items) {
    if (item.undone) dropUndone(item, texts, out, env);
    else if (finishCopy(item, texts, out, date, env)) saved = true;
  }
  if (saved) out(texts.note);
}

/** What a session changes in the copies and in the English files: read before it, and again after the review. */
export interface CopyWatch {
  /** The English file and its copy, for each target, as they were before the session. */
  before: { english: string | undefined; copy: string | undefined }[];
}

/** Reads the English files and their copies before a session. `pairs` are `[english path, copy path]`. */
export function watchCopies(pairs: readonly (readonly [string, string])[]): CopyWatch {
  return { before: pairs.map(([english, copy]) => ({ english: englishAt(english), copy: englishAt(copy) })) };
}

/**
 * The copies to finish after a session and its review (ADR 0016, section 3). Only a copy the session wrote is touched: an
 * older one keeps its mark, and shows as out of date when the English file changed. `written` is the English file when
 * the session ended, before the review; the review may keep it (`kept`), undo it, or, with no terminal, leave it undecided.
 * An English file that is not as it was before the session and was not kept gets no current copy.
 */
export function copyItems(
  entries: readonly { english: string; copy: string; label: string }[],
  watch: CopyWatch,
  written: readonly (string | undefined)[],
  kept: ReadonlySet<string>,
): FinishedCopy[] {
  const items: FinishedCopy[] = [];
  entries.forEach((entry, i) => {
    const before = watch.before[i]!;
    const copy = englishAt(entry.copy);
    if (copy === undefined || copy === before.copy) return;
    const now = englishAt(entry.english);
    const decided = written[i] === before.english || kept.has(entry.english);
    items.push({ path: entry.copy, source: now === undefined ? undefined : { name: entry.label, text: now }, ...(decided ? {} : { undone: true, ...(now === written[i] ? { pending: true } : {}) }) });
  });
  return items;
}

/** A mark as the lists print it, in the language of the list. */
export function markLabel(mark: CopyMark, texts: MenuTexts['promptCopy']): string {
  return mark.state === 'stale' ? texts.outOfDate(mark.lang) : texts.unmarked(mark.lang);
}
