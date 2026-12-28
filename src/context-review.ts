/**
 * The review after a guided session (ADR 0015, section 4): what the session changed in the context files, and in
 * every other file of the context and persona folders, is checked against a hard set of characters, shown as a diff
 * with every unusual character written as an escape, and kept or undone, file by file. The default is to undo.
 *
 * Before the session rein keeps the text of each file in memory (a session with Bash could overwrite the copy on
 * disk) and a copy of every file of the watched folders in `projects/<key>/context-prev/`, only for a terminal closed
 * before the review ends: `rein context review` finishes it from those. The lines of `git status` before and after
 * show what a session changed beyond these folders (ADR 0017, step 4).
 */
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { basename, dirname, join, normalize, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { byCode } from './by-code.js';
import { RefusedError } from './errors.js';
import { type ContextLayer, CONTEXT_SEGMENTS, contextDirs, MAX_CONTEXT_LINES } from './context.js';
import { configPathProblem } from './rein-path.js';
import { isBelow, isUnder } from './file-place.js';
import { readPlain, replaceFile, safeRead, tempPathOf, writeFileAtomic } from './fs-util.js';
import { quietStatus } from './git-status.js';
import { checkoutRoot, repositoryRoot } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import { ALL_COMPLEMENT, complementNames, parsePersonaFile, projectPersonaDir, userPersonaDir } from './personas.js';
import { refused } from './say.js';
import { contextText } from './shared/context-digest.js';
import { contextFiles, lookupProject } from './project.js';
import { contextPrevDir, markContextSeen, refuseContextWrite, type ContextTarget } from './context-command.js';
import { assertReinPath } from './storage.js';
import { printErr, visible } from './terminal.js';
import { diffLines, escaped, hardChars, type Op, splitLines } from './text-lines.js';

type Texts = MenuTexts['contextReview'];

/** The largest context file the review reads, and the most files it watches. */
const MAX_BYTES = 64 * 1024;
const MAX_WATCHED = 300;
/** Lines of the diff kept around a change. */
const AROUND = 2;

/** What the review needs from a terminal. */
export interface ReviewIo {
  /** Whether a person can answer. Without one a review stays pending. */
  interactive: boolean;
  out(line: string): void;
  /** Asks a yes/no question, default no. Input typed before the question is drawn is dropped. */
  /** True only for a yes typed as a line: `y`, `yes` or one of `yesAnswers`; `hint` shows the person which. */
  confirm(question: string, hint: string, yesAnswers: readonly string[]): Promise<boolean>;
}

/** What a path held: a file with its bytes, which are what goes back, their text to show, and its mode, a link, a file too big to keep, or something else. */
type Entry = { kind: 'file'; bytes: Buffer; text: string; mode: number } | { kind: 'link'; to: string } | { kind: 'big'; sig: string } | { kind: 'other' };

const same = (a: Entry | undefined, b: Entry | undefined): boolean => {
  if (a === undefined || b === undefined) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'file') return a.bytes.equals((b as typeof a).bytes);
  if (a.kind === 'link') return a.to === (b as typeof a).to;
  if (a.kind === 'big') return a.sig === (b as typeof a).sig;
  return true;
};

/** Reads what is at `path` without following a link; undefined when nothing is there. */
function entryAt(path: string): Entry | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (stat.isSymbolicLink()) return { kind: 'link', to: readlinkSync(path) };
  if (!stat.isFile()) return { kind: 'other' };
  if (stat.size > MAX_BYTES) return { kind: 'big', sig: `${stat.size}:${stat.mtimeMs}` };
  return fileEntry(path, stat.mode & 0o777) ?? { kind: 'other' };
}

/** The regular file at `path`, never through a link; undefined when it cannot be read. */
function fileEntry(path: string, mode: number): Extract<Entry, { kind: 'file' }> | undefined {
  try {
    const bytes = readPlain(path, MAX_BYTES);
    return { kind: 'file', bytes, text: bytes.toString('utf8'), mode };
  } catch {
    return undefined;
  }
}

/** Every file in `dirs` and the folders below them (two levels: `<lang>/<name>.md`), by path. */
function scan(dirs: readonly string[]): { tree: Map<string, Entry>; truncated: boolean } {
  const tree = new Map<string, Entry>();
  let truncated = false;
  const walk = (dir: string, depth: number): void => {
    let names: string[];
    try {
      names = readdirSync(dir).toSorted(byCode);
    } catch {
      return;
    }
    for (const name of names) {
      if (tree.size >= MAX_WATCHED) {
        truncated = true;
        return;
      }
      const path = join(dir, name);
      const entry = entryAt(path);
      if (entry === undefined) continue;
      if (entry.kind === 'other' && lstatSync(path).isDirectory()) {
        if (depth < 2) walk(path, depth + 1);
      } else tree.set(path, entry);
    }
  };
  for (const dir of dirs) walk(dir, 0);
  return { tree, truncated };
}

/**
 * Whether `path` is a persona file: in a persona folder of a layer, and not the complement of a built-in persona (a rein
 * persona's name, or `all`), which is plain text (ADR 0017).
 */
function isPersonaFile(path: string, cwd: string, env: NodeJS.ProcessEnv): boolean {
  const name = basename(path, '.md');
  if (name === ALL_COMPLEMENT || complementNames().has(name)) return false;
  return watchedDirs(cwd, env).some((dir) => isBelow(dir, path));
}

/** The folders a guided session must not change beyond its targets: the persona folder of every layer, which holds the context files too. */
export function watchedDirs(cwd: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const { key } = lookupProject(cwd, env);
  const layers = contextDirs(checkoutRoot(cwd), key, env).map(([, dir]) => dirname(dir));
  return [...new Set([...layers, projectPersonaDir(cwd), userPersonaDir(env)])];
}

interface SnapTarget {
  path: string;
  layer: ContextLayer;
  name: string;
  /** The file as it was; undefined when it did not exist. */
  before: Extract<Entry, { kind: 'file' }> | undefined;
}

/** What a session started from, kept in memory. */
export interface ContextSnapshot {
  targets: SnapTarget[];
  tree: Map<string, Entry>;
  dirs: string[];
  truncated: boolean;
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** The lines of `git status --porcelain` before the session; undefined outside a git repository. */
  git: string[] | undefined;
  /** What rein wrote in `context-prev/`: a session may have changed it there. */
  pending: Pending;
  /** Files, and folders of files, the session was asked to write besides its targets (a persona): shown as expected, not as outside the list. */
  expected: { files: string[]; dirs: string[] };
}

/** What the copies on disk say (`pending.json`). */
interface Pending {
  version: 2;
  targets: { path: string; layer: ContextLayer; name: string; copy?: string; mode?: number }[];
  /** Every other file of the watched folders: its type and signature, and a copy when it was a regular file of at most 64 KB. */
  files: { path: string; type: Entry['kind']; sig: string; copy?: string; mode?: number }[];
  git?: string[];
}

const MANIFEST = 'pending.json';
/** The manifest names up to 300 files, so it may pass the size of a context file. */
const MANIFEST_MAX = 512 * 1024;
const ENTRY_KINDS: ReadonlySet<string> = new Set(['file', 'link', 'big', 'other']);

/** What tells two states of a path apart, without keeping the text. */
function signature(entry: Entry): string {
  if (entry.kind === 'file') return `file:${createHash('sha256').update(entry.bytes).digest('hex')}`;
  if (entry.kind === 'link') return `link:${entry.to}`;
  if (entry.kind === 'big') return `big:${entry.sig}`;
  return 'other';
}

/** The lines of `git status --porcelain` in the checkout of `cwd`; undefined outside a git repository. */
function gitStatus(cwd: string): string[] | undefined {
  const run = quietStatus(checkoutRoot(cwd), ['--porcelain']);
  return run.ok ? run.out.split('\n').filter(Boolean) : undefined;
}

/** The name `<layer>/<name>.md` of a target, from its path. */
const nameOf = (path: string): string => basename(path, '.md');

/** The private folder of the copies: made 0700, and refused when it, or the folder above, is a link. */
function ensurePrevDir(cwd: string, env: NodeJS.ProcessEnv): string {
  const dir = contextPrevDir(cwd, env);
  for (const level of [dirname(dir), dir]) {
    const stat = lstatSync(level, { throwIfNoEntry: false });
    if (stat && (stat.isSymbolicLink() || !stat.isDirectory())) throw refused((t) => t.contextErrors.notPlainFolder(level));
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** Whether a review is pending: a session whose review did not end left its copies. */
export function hasPendingReview(cwd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return lstatSync(join(contextPrevDir(cwd, env), MANIFEST), { throwIfNoEntry: false }) !== undefined;
}

/**
 * Takes the text and hash of each target and of every file the session must not touch, and puts a copy of each target
 * in `context-prev/`. Refuses to start over a pending review, and a target that is not a regular file.
 */
export function takeSnapshot(cwd: string, targets: readonly ContextTarget[], env: NodeJS.ProcessEnv = process.env, expected?: ContextSnapshot['expected']): ContextSnapshot {
  if (hasPendingReview(cwd, env)) throw refused((t) => t.contextErrors.reviewPending);
  const dirs = watchedDirs(cwd, env);
  const { tree, truncated } = scan(dirs);
  const snaps: SnapTarget[] = targets.map((target) => {
    const before = entryAt(target.path);
    if (before !== undefined && before.kind !== 'file') throw refused((t) => t.contextErrors.notRegular(target.path, MAX_BYTES / 1024));
    return { path: target.path, layer: target.layer, name: nameOf(target.path), before };
  });
  const dir = ensurePrevDir(cwd, env);
  const manifest: Pending = { version: 2, targets: [], files: [] };
  snaps.forEach((snap, i) => {
    const copy = snap.before ? `${i}-${snap.layer}-${snap.name}.md` : undefined;
    if (copy) writeFileAtomic(join(dir, copy), snap.before!.bytes, 0o600);
    manifest.targets.push({ path: snap.path, layer: snap.layer, name: snap.name, ...(copy ? { copy, mode: snap.before!.mode } : {}) });
  });
  const targetPaths = new Set(snaps.map((snap) => snap.path));
  let n = 0;
  for (const [path, entry] of tree) {
    if (targetPaths.has(path)) continue;
    const copy = entry.kind === 'file' ? `f${n++}.md` : undefined;
    if (copy && entry.kind === 'file') writeFileAtomic(join(dir, copy), entry.bytes, 0o600);
    manifest.files.push({ path, type: entry.kind, sig: signature(entry), ...(copy && entry.kind === 'file' ? { copy, mode: entry.mode } : {}) });
  }
  const git = gitStatus(cwd);
  if (git) manifest.git = git;
  writeFileAtomic(join(dir, MANIFEST), manifestText(manifest), 0o600);
  return { targets: snaps, tree, dirs, truncated, cwd, env, git, pending: manifest, expected: expected ?? { files: [], dirs: [] } };
}

/** The name of the copy of `path` in `context-prev/`; undefined for a file with none. */
const copyOf = (pending: Pending, path: string): string | undefined => [...pending.targets, ...pending.files].find((file) => file.path === path)?.copy;

/**
 * Ends a review. With a file rein could not put back, its copy is the only place left with the original: the copies stay, the user is
 * told where each original is, and the review stays open for `rein context review`. `memory` has what the files were, when this
 * process took the copies: any the session changed on the disk is written again, since the open review compares with them all.
 */
function endReview(stuck: readonly Item[], pending: Pending, io: ReviewIo, texts: Texts, cwd: string, env: NodeJS.ProcessEnv, memory?: ContextSnapshot): void {
  const lost = stuck.filter((item) => item.before?.kind === 'file');
  if (!lost.length) return clearPending(cwd, env);
  const dir = contextPrevDir(cwd, env);
  let whole = true;
  if (memory) {
    try {
      ensurePrevDir(cwd, env);
      const held = new Map<string, Entry | undefined>([...memory.tree, ...memory.targets.map(({ path, before }) => [path, before] as const)]);
      // Those that would be lost first: the disk may fill up.
      for (const path of [...lost.map((item) => item.path), ...held.keys()]) {
        const entry = held.get(path);
        const copy = copyOf(pending, path);
        if (copy !== undefined && entry?.kind === 'file') keepAs(join(dir, copy), entry.bytes);
      }
      keepAs(join(dir, MANIFEST), Buffer.from(manifestText(pending)));
    } catch {
      whole = false;
    }
  }
  for (const item of lost) {
    const copy = join(dir, copyOf(pending, item.path)!);
    const there = entryAt(copy);
    const good = same(there, item.before);
    io.out(good ? texts.originalKept(escaped(item.path), escaped(copy)) : texts.originalLost(escaped(item.path)));
  }
  if (whole) io.out(texts.stillOpen);
}

/** Writes `bytes` at `file` unless they are there already: a full disk is asked for nothing it has. */
function keepAs(file: string, bytes: Buffer): void {
  try {
    if (readPlain(file, MANIFEST_MAX).equals(bytes)) return;
  } catch {
    // Gone, or not a file of rein's any more: written again.
  }
  writeFileAtomic(file, bytes, 0o600);
}

const manifestText = (manifest: Pending): string => `${JSON.stringify(manifest, null, 2)}\n`;

/** Removes the copies and the manifest: the review is done. */
function clearPending(cwd: string, env: NodeJS.ProcessEnv): void {
  rmSync(contextPrevDir(cwd, env), { recursive: true, force: true });
}

// ---- Checking and showing a text ----

/** The lines of the diff with `AROUND` lines around each change, a `…` where lines were left out. */
function hunks(ops: Op[]): string[] {
  const show = new Set<number>();
  ops.forEach((op, i) => {
    if (op.t === ' ') return;
    for (let k = Math.max(0, i - AROUND); k <= Math.min(ops.length - 1, i + AROUND); k++) show.add(k);
  });
  const out: string[] = [];
  let last = -1;
  for (const i of [...show].sort((x, y) => x - y)) {
    if (last >= 0 && i > last + 1) out.push('…');
    const op = ops[i]!;
    out.push(`${op.t} ${escaped(op.line)}`);
    last = i;
  }
  return out;
}

const WORDS = ['sudo', 'curl', 'rm', 'npm publish', 'ignore', 'execute', 'rode', 'apague', 'sempre', 'nunca', 'always', 'never', 'run', 'delete'];
/** What stands between the words of an entry such as `npm publish`. */
const SPACES = String.raw`\s+`;
const WORD = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${WORDS.map((w) => w.replace(' ', SPACES)).join('|')})(?![\p{L}\p{N}_])`, 'giu');
const OTHER = [/(?:https?|ftp):\/\/\S+|mailto:\S+|data:\S+/giu, /[<>]/gu, /`/gu, /\p{L}/gu];

/** What a line the session added carries that the old text did not: only the new is worth a look. */
function flagsOf(line: string, previous: string): { word: boolean; token: string }[] {
  const old = previous.toLowerCase();
  const found: { word: boolean; token: string }[] = [];
  const take = (regex: RegExp, word: boolean, ok: (m: string) => boolean = () => true): void => {
    for (const [match] of line.matchAll(regex)) if (ok(match) && !old.includes(match.toLowerCase())) found.push({ word, token: match });
  };
  take(WORD, true);
  OTHER.slice(0, 3).forEach((regex) => take(regex, false));
  // A letter outside ASCII, Latin-1 and Latin Extended-A may be a look-alike; typographic quotes and dashes are not letters.
  take(OTHER[3]!, false, (m) => m.codePointAt(0)! > 0x17f);
  return found;
}

/** What the check of a text found: lines it refuses, lines that only warn, and the flags. */
export interface Findings {
  refused: { n: number; chars: string[] }[];
  warned: { n: number; chars: string[] }[];
  flags: { n: number; word: boolean; token: string }[];
}

/**
 * The hard set over the whole text; a character in a line the session added or changed refuses the text, one in a line
 * that is as it was only warns. A second copy of an old line is an added line. `\r\n` counts as a line feed.
 */
export function checkText(before: string | undefined, after: string): { findings: Findings; ops: Op[] } {
  const lines = splitLines;
  const old = before === undefined ? [] : lines(before);
  const ops = diffLines(old, lines(after));
  const findings: Findings = { refused: [], warned: [], flags: [] };
  for (const op of ops) {
    if (op.t === '-') continue;
    const chars = hardChars(op.line);
    if (chars.length) (op.t === '+' ? findings.refused : findings.warned).push({ n: op.at!, chars });
    if (op.t === '+') for (const flag of flagsOf(op.line, before ?? '')) findings.flags.push({ n: op.at!, ...flag });
  }
  return { findings, ops };
}

// ---- Restoring ----

/**
 * Refuses a path whose folders inside a repository's `.rein/` go through a link: rein does not write through one. The file
 * itself may be a link: the rename that restores it replaces the link and does not follow it.
 */
function assertNoReinLink(path: string): void {
  const at = path.lastIndexOf(`${sep}.rein${sep}`);
  if (at < 0) {
    // A user layer: any folder from `personas` down may have been swapped for a link by the session. A link above the layer's root is the user's own.
    const marker = `${sep}${CONTEXT_SEGMENTS[0]}${sep}`;
    const start = path.indexOf(marker);
    const problem = start < 0 ? undefined : configPathProblem(path.slice(0, start), ...path.slice(start + 1).split(sep).slice(0, -1));
    if (problem) throw refused((t) => t.contextErrors.link(problem.path));
    return;
  }
  const root = path.slice(0, at);
  assertReinPath(root, ...relative(join(root, '.rein'), path).split(sep).slice(0, -1));
}

/** Puts `before` back at `path`: through a temporary file and a rename, so a link that is there is replaced, not followed. */
function restore(path: string, before: Entry | undefined): void {
  if (before?.kind === 'big' || before?.kind === 'other') throw new Error('rein kept no copy of it');
  assertNoReinLink(path);
  if (before === undefined) {
    rmSync(path, { force: true });
  } else if (before.kind === 'file') {
    writeFileAtomic(path, before.bytes, before.mode);
  } else {
    const tmp = tempPathOf(path);
    try {
      symlinkSync(before.to, tmp);
      replaceFile(tmp, path);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
}


// ---- A persona file ----

/** The heading of the list of what a maintainer asks the user first (ADR 0015, section 7). */
export const ASK_BEFORE_HEADING = '## Ask the user before';

/** The lines under `## Ask the user before`, up to the next heading, with no empty line; undefined when the file has no such heading. */
export function askBeforeSection(text: string): string[] | undefined {
  const lines = splitLines(text);
  const at = lines.findIndex((line) => line.trim() === ASK_BEFORE_HEADING);
  if (at < 0) return undefined;
  const end = lines.findIndex((line, i) => i > at && /^#{1,6}\s/.test(line));
  return lines.slice(at + 1, end < 0 ? undefined : end).filter((line) => line.trim() !== '');
}

/** The fields of a persona as rein reads them: what the model, effort, workspace and tier lines come to. */
interface Fields {
  values: [name: string, value: string][];
  invalid: string[];
}

function fieldsOf(text: string): Fields {
  const parsed = parsePersonaFile(text);
  const tuning = (model: string | undefined, effort: string | undefined): string => `${model ?? 'default'} ${effort ?? 'default'}`;
  const values: Fields['values'] = [
    ['model', parsed.model ?? 'default'],
    ['effort', parsed.effort ?? 'default'],
    ['workspace', parsed.workspace ?? 'worktree (the default)'],
  ];
  for (const [tier, t] of Object.entries(parsed.tiers ?? {})) values.push([`tier-${tier}`, tuning(t.model, t.effort)]);
  return { values, invalid: parsed.invalid };
}

/** What the review adds for a persona file: the box of what is asked first, then (after the diff) how rein reads it. */
function showAskBefore(text: string, name: string, io: ReviewIo, texts: Texts): void {
  const section = askBeforeSection(text);
  if (section === undefined) {
    if (name === 'maintainer') io.out(texts.askBeforeMissing(ASK_BEFORE_HEADING));
    return;
  }
  io.out(texts.askBeforeTitle);
  for (const line of section) io.out(`  ${escaped(line)}`);
  io.out(texts.askBeforeNote);
}

function showFields(text: string, before: string | undefined, io: ReviewIo, texts: Texts): void {
  const now = fieldsOf(text);
  const old = before === undefined ? undefined : fieldsOf(before);
  const was = (name: string): string | undefined => old?.values.find(([key]) => key === name)?.[1];
  const marked = now.values.map(([name, value]) => {
    const changed = old !== undefined && was(name) !== value;
    return `${name} ${escaped(value)}${changed ? texts.changedMark : ''}`;
  });
  io.out(texts.personaFields(marked.join(', ')));
  const workspace = (fields: Fields | undefined): string | undefined => fields?.values.find(([key]) => key === 'workspace')?.[1];
  if (old !== undefined && workspace(old)?.startsWith('worktree') && workspace(now) === 'main') io.out(texts.workspaceToMain);
  for (const problem of now.invalid) io.out(texts.personaInvalid(escaped(problem)));
}

// ---- The review ----

/** What the review decides on: one file, as it was, and where it came from. */
interface Item {
  path: string;
  /** The context target it is, or undefined for a file that changed outside the list. */
  target?: { layer: ContextLayer; name: string };
  before: Entry | undefined;
  /** A persona file the session was asked to write: shown with a title, not as outside the list. */
  expected?: boolean;
  /** The file is a persona (it is in a persona folder): the review also shows how rein reads it. */
  persona?: boolean;
}

/** How to say a file could not be read as context. */
function unusableWhy(entry: Entry): string {
  if (entry.kind === 'link') return 'it is a link';
  return entry.kind === 'big' ? `it is over ${MAX_BYTES / 1024} KB` : 'it is not a regular file';
}

/** Shows the text a session left in an item. False when rein refuses what it holds. */
function showText(item: Item, text: string, io: ReviewIo, texts: Texts): boolean {
  const label = escaped(item.path);
  if (/\0/.test(text)) {
    io.out(texts.unusable(label, 'it holds a NUL'));
    return false;
  }
  const before = item.before?.kind === 'file' ? item.before.text : undefined;
  const { findings, ops } = checkText(before, text);
  if (item.before === undefined) io.out(texts.newFile);
  if (item.persona) showAskBefore(text, basename(item.path, '.md'), io, texts);
  for (const line of hunks(ops)) io.out(line);
  const lines = splitLines(text).length;
  io.out(texts.total(lines, lines > MAX_CONTEXT_LINES ? MAX_CONTEXT_LINES : undefined));
  if (item.persona) showFields(text, before, io, texts);
  for (const w of findings.warned) io.out(texts.warnedLine(w.n, w.chars.join(' ')));
  for (const f of findings.flags) io.out(f.word ? texts.flagWord(f.n, escaped(f.token)) : texts.flagOther(f.n, escaped(f.token)));
  for (const r of findings.refused) io.out(texts.refusedLine(r.n, r.chars.join(' ')));
  return findings.refused.length === 0;
}

/**
 * Shows what a session did to one item, which is `now`. `gone`: a file that came and went, with nothing to decide.
 * `refused`: what is there cannot be kept. Else the user is asked.
 */
function showItem(item: Item, now: Entry | undefined, io: ReviewIo, texts: Texts): 'ask' | 'refused' | 'gone' {
  const label = escaped(item.path);
  io.out(item.target || item.expected ? texts.title(label) : texts.outside(label));
  if (now === undefined) {
    if (item.before === undefined) return 'gone';
    io.out(texts.removed);
    if (item.before.kind === 'file') for (const line of hunks(diffLines(splitLines(item.before.text), []))) io.out(line);
    return 'ask';
  }
  if (now.kind !== 'file') {
    io.out(texts.unusable(label, unusableWhy(now)));
    return 'refused';
  }
  return showText(item, now.text, io, texts) ? 'ask' : 'refused';
}

/**
 * Decides one item: checks it, shows it, asks, and keeps or restores. The hash of what was shown is checked again before
 * the file is marked as seen. `kept`: the file stays as the session left it; `stuck`: it was to be undone, and could not be.
 */
async function decide(item: Item, io: ReviewIo, texts: Texts, cwd: string, env: NodeJS.ProcessEnv): Promise<'kept' | 'undone' | 'stuck'> {
  const label = escaped(item.path);
  const undo = (say: (path: string) => string = texts.undone): 'undone' | 'stuck' => {
    try {
      restore(item.path, item.before);
      io.out(item.before === undefined ? texts.removedNew(label) : say(label));
      return 'undone';
    } catch (err) {
      io.out(item.before?.kind === 'big' ? texts.cannotRestoreBig(label) : texts.cannotRestore(label, (err as Error).message));
      return 'stuck';
    }
  };
  for (let round = 0; round < 3; round++) {
    const now = entryAt(item.path);
    const shown = showItem(item, now, io, texts);
    if (shown === 'gone') return 'undone';
    if (shown === 'refused' || !(await io.confirm(texts.keep, texts.keepHint, texts.keepYes))) {
      return undo();
    }
    // The text that was shown must be the text that is marked: a session or another program may have written since.
    const again = entryAt(item.path);
    if (!same(again, now)) {
      io.out(texts.changedWhileReading);
      continue;
    }
    if (item.target && again?.kind === 'file') {
      const text = contextText(again.text);
      if (text !== undefined) markContextSeen(cwd, [{ layer: item.target.layer, name: item.target.name, text }], env, io.out);
    }
    io.out(texts.kept(label));
    return 'kept';
  }
  io.out(texts.changedAgain);
  return undo();
}

/**
 * Says which lines of `git status` are new since `before`, outside the watched folders (those are reviewed one by one).
 * rein does not undo these: the user sees what else the session touched.
 */
function showGitChanges(before: readonly string[] | undefined, dirs: readonly string[], cwd: string, io: ReviewIo, texts: Texts): void {
  const now = gitStatus(cwd);
  // Outside git there is no list to give. In a repository a missing one is said, or it reads as "nothing else changed".
  if (!before || !now) {
    // A list from before proves the repository, which a session can leave so broken that git no longer finds it.
    if (before || repositoryRoot(cwd) !== undefined) io.out(texts.gitUnlisted);
    return;
  }
  const root = checkoutRoot(cwd);
  const seen = new Set(before);
  const added = now.filter((line) => {
    if (seen.has(line)) return false;
    // `resolve`, not `join`: git ends a folder's name with a slash, which `join` keeps as `\` on Windows.
    const path = resolve(root, line.slice(3).replaceAll(/^"|"$/g, ''));
    // Neither in a watched folder nor a folder that holds one.
    return !dirs.some((watched) => isUnder(watched, path) || isBelow(path, watched));
  });
  if (!added.length) return;
  io.out(texts.gitChanged(added.length));
  for (const line of added.slice(0, MAX_GIT_LINES)) io.out(`  ${escaped(line)}`);
  if (added.length > MAX_GIT_LINES) io.out(texts.gitMore(added.length - MAX_GIT_LINES));
}

const MAX_GIT_LINES = 20;

/** What the session changed: each target, then each file of the watched folders that changed, appeared or went away without being one. */
function changedItems(snapshot: ContextSnapshot, after: ReturnType<typeof scan>): Item[] {
  const { cwd, env } = snapshot;
  const items: Item[] = [];
  const targetPaths = new Set(snapshot.targets.map((target) => target.path));
  for (const target of snapshot.targets) {
    if (!same(entryAt(target.path), target.before)) items.push({ path: target.path, target: { layer: target.layer, name: target.name }, before: target.before });
  }
  for (const path of new Set([...snapshot.tree.keys(), ...after.tree.keys()])) {
    if (targetPaths.has(path)) continue;
    if (same(snapshot.tree.get(path), after.tree.get(path))) continue;
    const expected = snapshot.expected.files.includes(path) || snapshot.expected.dirs.includes(dirname(path));
    items.push({ path, before: snapshot.tree.get(path), ...(expected ? { expected } : {}), ...(isPersonaFile(path, cwd, env) ? { persona: true } : {}) });
  }
  return items;
}

/**
 * Reviews a session: each target that changed, and each file of the watched folders that changed, appeared or went away
 * without being a target. Returns the targets the user kept. Without a terminal nothing is decided and the copies stay for `rein context review`.
 */
export async function reviewSession(snapshot: ContextSnapshot, io: ReviewIo, texts: Texts): Promise<{ layer: ContextLayer; name: string }[]> {
  const { cwd, env } = snapshot;
  if (!io.interactive) {
    io.out(texts.pendingLeft);
    return [];
  }
  const after = scan(snapshot.dirs);
  const items = changedItems(snapshot, after);
  if (snapshot.truncated || after.truncated) io.out(texts.truncated(MAX_WATCHED));
  if (!items.length) io.out(texts.nothingChanged);
  const kept: { layer: ContextLayer; name: string }[] = [];
  const stuck: Item[] = [];
  for (const item of items) {
    const end = await decide(item, io, texts, cwd, env);
    if (end === 'kept' && item.target) kept.push(item.target);
    if (end === 'stuck') stuck.push(item);
  }
  showGitChanges(snapshot.git, snapshot.dirs, cwd, io, texts);
  endReview(stuck, snapshot.pending, io, texts, cwd, env, snapshot);
  return kept;
}

/** A target of the manifest is one rein wrote: the path rein gives that layer and name, and a copy named as rein names one. */
function isPendingTarget(target: Pending['targets'][number], cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv): boolean {
  return (
    !!target &&
    (target.layer === 'repo' || target.layer === 'project' || target.layer === 'global') &&
    typeof target.name === 'string' &&
    (target.name === 'all' || personas.has(target.name)) &&
    typeof target.path === 'string' &&
    target.path === contextFiles(cwd, target.name, env).paths[target.layer] &&
    (target.copy === undefined || (typeof target.copy === 'string' && /^\d+-(repo|project|global)-[a-z0-9-]+\.md$/.test(target.copy)))
  );
}

/** A file of the manifest is one rein wrote: under a watched folder, of a known type, and a copy named as rein names one. */
function isPendingFile(file: Pending['files'][number], dirs: readonly string[]): boolean {
  return (
    !!file &&
    typeof file.path === 'string' &&
    file.path === normalize(file.path) &&
    dirs.some((d) => isBelow(d, file.path)) &&
    ENTRY_KINDS.has(file.type) &&
    typeof file.sig === 'string' &&
    (file.copy === undefined || (file.type === 'file' && typeof file.copy === 'string' && /^f\d+\.md$/.test(file.copy)))
  );
}

/**
 * The manifest of a review left in `dir`. Nothing in it is trusted: anything rein would not have written for this folder
 * refuses it whole.
 */
function readPending(dir: string, dirs: readonly string[], cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv): Pending {
  const notOurs = (): RefusedError => refused((t) => t.contextErrors.notReview(join(dir, MANIFEST), dir));
  const read = safeRead(join(dir, MANIFEST), MANIFEST_MAX);
  let manifest: Pending | undefined;
  try {
    manifest = 'text' in read ? (JSON.parse(read.text) as Pending) : undefined;
  } catch {
    manifest = undefined;
  }
  if (manifest?.version !== 2 || !Array.isArray(manifest.targets)) throw notOurs();
  if (!Array.isArray(manifest.files) || !manifest.files.every((file) => isPendingFile(file, dirs))) throw notOurs();
  if (manifest.git !== undefined && !(Array.isArray(manifest.git) && manifest.git.every((line) => typeof line === 'string'))) throw notOurs();
  if (!manifest.targets.every((target) => isPendingTarget(target, cwd, personas, env))) throw notOurs();
  return manifest;
}

/** Decides the targets of a review left in `dir` that are not as their copies. Returns those that could not be put back. */
async function decidePendingTargets(targets: Pending['targets'], dir: string, io: ReviewIo, texts: Texts, cwd: string, env: NodeJS.ProcessEnv): Promise<Item[]> {
  const stuck: Item[] = [];
  for (const target of targets) {
    let before: Entry | undefined;
    if (typeof target.copy === 'string') {
      before = fileEntry(join(dir, target.copy), pendingMode(target));
      if (!before) continue; // The copy is gone: there is nothing to compare with, and nothing to restore.
    }
    const now = entryAt(target.path);
    if (same(now, before)) continue;
    const item: Item = { path: target.path, target: { layer: target.layer, name: target.name }, before };
    if ((await decide(item, io, texts, cwd, env)) === 'stuck') stuck.push(item);
  }
  return stuck;
}

/** The mode a file of the manifest had; private when it does not say. */
const pendingMode = ({ mode }: { mode?: number }): number => (typeof mode === 'number' ? mode & 0o777 : 0o600);

/** What a file of the manifest was; `null` when its copy is gone, so there is nothing to restore it from. */
function pendingBefore(file: Pending['files'][number] | undefined, dir: string): Entry | undefined | null {
  // A file rein kept no copy of (a link, a folder, a big file) is told as changed, and never restored.
  if (file?.copy === undefined) return file && { kind: 'big', sig: file.sig };
  return fileEntry(join(dir, file.copy), pendingMode(file)) ?? null;
}

/** Decides the other files of the watched folders that changed, appeared or went away since a review left in `dir` began. Returns those that could not be put back. */
async function decidePendingFiles(manifest: Pending, dirs: readonly string[], dir: string, io: ReviewIo, texts: Texts, cwd: string, env: NodeJS.ProcessEnv): Promise<Item[]> {
  const stuck: Item[] = [];
  const targetPaths = new Set(manifest.targets.map((target) => target.path));
  const was = new Map(manifest.files.map((file) => [file.path, file]));
  const now = scan(dirs);
  for (const path of [...new Set([...was.keys(), ...now.tree.keys()])].toSorted(byCode)) {
    if (targetPaths.has(path)) continue;
    const file = was.get(path);
    const entry = now.tree.get(path);
    if (file?.sig === (entry && signature(entry))) continue;
    const before = pendingBefore(file, dir);
    if (before === null) continue;
    const item: Item = { path, before, ...(isPersonaFile(path, cwd, env) ? { persona: true } : {}) };
    if ((await decide(item, io, texts, cwd, env)) === 'stuck') stuck.push(item);
  }
  if (now.truncated) io.out(texts.truncated(MAX_WATCHED));
  return stuck;
}

/**
 * Finishes a review a closed terminal left: the copies are the base, and each target is checked against them. False when
 * nothing was pending. Refused without a terminal.
 */
export async function reviewPending(cwd: string, personas: ReadonlySet<string>, io: ReviewIo, texts: Texts, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!hasPendingReview(cwd, env)) return false;
  refuseContextWrite('context review', env, true);
  if (!io.interactive) throw new RefusedError(texts.pendingRefused);
  const dir = contextPrevDir(cwd, env);
  const dirs = watchedDirs(cwd, env);
  const manifest = readPending(dir, dirs, cwd, personas, env);
  io.out(texts.pendingNote);
  const stuck = await decidePendingTargets(manifest.targets, dir, io, texts, cwd, env);
  stuck.push(...(await decidePendingFiles(manifest, dirs, dir, io, texts, cwd, env)));
  showGitChanges(manifest.git, dirs, cwd, io, texts);
  endReview(stuck, manifest, io, texts, cwd, env);
  return true;
}

/**
 * Stops reading the terminal, and only then leaves raw mode. On Windows, a mode changed while a read runs starts a line
 * read, which libuv ends by pressing Enter itself and putting the cursor back: the next question was typed over.
 */
export async function stopReading(): Promise<void> {
  const input = process.stdin;
  input.pause();
  // Node stops the read on the next tick.
  await new Promise((done) => setImmediate(done));
  if (typeof input.setRawMode === 'function') input.setRawMode(false);
}

/** Throws away what the terminal holds unread (keys typed during the session), so a stray `y` cannot answer the question. */
export async function dropTypedInput(): Promise<void> {
  const input = process.stdin;
  if (typeof input.setRawMode === 'function') input.setRawMode(true);
  const discard = (): void => {};
  input.on('data', discard);
  input.resume();
  await new Promise((done) => setTimeout(done, 100));
  input.off('data', discard);
  await stopReading();
}

/** The review on this terminal: the question is read as a whole line after it is drawn, and only a yes keeps. */
export function terminalReviewIo(): ReviewIo {
  return {
    // Read when it is asked, after the session: a terminal closed during it is no terminal to ask.
    get interactive() {
      return !!process.stdin.isTTY && !!process.stdout.isTTY;
    },
    out: (line) => printErr(line),
    async confirm(question, hint, yesAnswers) {
      await dropTypedInput();
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      try {
        const answer = await new Promise<string>((resolve) => {
          rl.once('close', () => resolve(''));
          rl.question(`${visible(question)} [${hint}] `, resolve);
        });
        await stopReading();
        // `y` and `yes` count in every language: the prompts around this one are answered so.
        return ['y', 'yes', ...yesAnswers].includes(answer.trim().toLowerCase());
      } finally {
        rl.close();
      }
    },
  };
}
