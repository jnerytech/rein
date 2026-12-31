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
import { byCode } from './by-code.js';
import { RefusedError } from './errors.js';
import { type Flag, flagsOf } from './context-flags.js';
import { numbered, warnings, wrappedBehind } from './context-view.js';
import { type ContextLayer, CONTEXT_SEGMENTS, contextDirs, MAX_CONTEXT_LINES } from './context.js';
import { configPathProblem } from './rein-path.js';
import { isBelow, isUnder } from './file-place.js';
import { readPlain, replaceFile, safeRead, tempPathOf, writeFileAtomic } from './fs-util.js';
import { quietStatus } from './git-status.js';
import { checkoutRoot, repositoryRoot } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import type { Message } from './message.js';
import { ALL_COMPLEMENT, complementNames, DEFAULT_WORKSPACE, parsePersonaFile, projectPersonaDir, userPersonaDir } from './personas.js';
import { refused, drawnRefused } from './say.js';
import { contextText } from './shared/context-digest.js';
import { contextFiles, lookupProject } from './project.js';
import { contextPrevDir, markContextSeen, markPersonaSeen, refuseContextWrite, type ContextTarget } from './context-command.js';
import { assertReinPath } from './storage.js';
import { printErr, showMessage } from './terminal.js';
import { atTerminal, dropTypedInput } from './typed-input.js';
import { diffLines, escaped, hardChars, type Op, splitLines } from './text-lines.js';

type Texts = MenuTexts['contextReview'];

/** The largest context file the review reads, and the most files it watches. */
const MAX_BYTES = 64 * 1024;
const MAX_WATCHED = 300;

/** The question of one file: what keeping it and what not keeping it do. */
export type KeepQuestion = Texts['question']['new'];

/** What the review needs from a terminal. */
export interface ReviewIo {
  /** Whether a person can answer. Without one a review stays pending. */
  interactive: boolean;
  /** The columns a line of a file may take. */
  readonly width: number;
  out(line: string): void;
  show(message: Message): Promise<void>;
  /** Asks what to do with one file. True only when the person chose to keep what the session left; the choice starts on no. */
  keep(question: KeepQuestion): Promise<boolean>;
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
  if (hasPendingReview(cwd, env)) {
    throw drawnRefused(
      (t) => t.contextErrors.reviewPending,
      (t) => ({ mark: 'failed', title: t.contextSay.reviewPending, next: [{ say: t.contextSay.reviewFirst, commands: ['rein context review'] }] }),
    );
  }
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

/** What the check of a text found: lines it refuses, lines that only warn, and the flags. */
export interface Findings {
  refused: { n: number; chars: string[] }[];
  warned: { n: number; chars: string[] }[];
  flags: Flag[];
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
  }
  const added = new Set(ops.flatMap((op) => (op.t === '+' ? [op.at!] : [])));
  findings.flags = flagsOf(lines(after), added, (before ?? '').replaceAll('\r\n', '\n'));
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

type PersonaTexts = MenuTexts['contextReview'];

/** What is asked first, as the box above a maintainer's text has it; `item` sets one line of the file under it, `say` one of rein's. */
export function askBeforeLines(text: string, name: string, texts: PersonaTexts, item: (line: string) => string[], say: (line: string) => string[] = (line) => [line]): string[] {
  const section = askBeforeSection(text);
  if (section === undefined) return name === 'maintainer' ? say(texts.askBeforeMissing(ASK_BEFORE_HEADING)) : [];
  return [...say(texts.askBeforeTitle), ...section.flatMap(item), ...say(texts.askBeforeNote)];
}

/** How rein reads the front lines of a persona file, in plain words, each part that changed marked, then what it does not use. */
export function personaLines(text: string, before: string | undefined, texts: PersonaTexts): string[] {
  const now = parsePersonaFile(text);
  const old = before === undefined ? undefined : parsePersonaFile(before);
  const own = (workspace: string | undefined): boolean => (workspace ?? DEFAULT_WORKSPACE) === 'worktree';
  const marked = (said: string, was: string | undefined): string => `${said}${was !== undefined && was !== said ? texts.changedMark : ''}`;
  const safe = (value: string | undefined): string | undefined => (value === undefined ? undefined : escaped(value));
  const place = (parsed: typeof now): string => texts.personaInTeam(own(parsed.workspace), parsed.workspace !== undefined);
  const model = (parsed: typeof now): string => texts.personaModel(safe(parsed.model), safe(parsed.effort));
  const tier = (parsed: typeof now, name: string): string => {
    const tuning = parsed.tiers?.[name as keyof typeof parsed.tiers];
    return texts.personaTier(name, safe(tuning?.model), safe(tuning?.effort));
  };
  const said = [
    marked(place(now), old && place(old)),
    texts.personaAlone,
    marked(model(now), old && model(old)),
    ...Object.keys(now.tiers ?? {}).map((name) => marked(tier(now, name), old && tier(old, name))),
  ].join(' ');
  const toMain = old !== undefined && own(old.workspace) && !own(now.workspace);
  return [said, ...(toMain ? [texts.workspaceToMain] : []), ...now.invalid.map((problem) => texts.personaInvalid(escaped(problem)))];
}

/** What the review adds for a persona file: the box of what is asked first, then (after the diff) how rein reads it. */
function showAskBefore(text: string, name: string, io: ReviewIo, texts: Texts): void {
  for (const line of askBeforeLines(text, name, texts, (one) => wrappedBehind('  ', one, io.width))) io.out(line);
}

function showPersona(text: string, before: string | undefined, io: ReviewIo, texts: Texts): void {
  for (const line of personaLines(text, before, texts)) io.out(line);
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
async function showText(item: Item, text: string, io: ReviewIo, texts: Texts): Promise<boolean> {
  const label = escaped(item.path);
  if (/\0/.test(text)) {
    io.out(texts.unusable(label, 'it holds a NUL'));
    return false;
  }
  const before = item.before?.kind === 'file' ? item.before.text : undefined;
  const { findings, ops } = checkText(before, text);
  if (item.persona) showAskBefore(text, basename(item.path, '.md'), io, texts);
  for (const line of numbered(ops, io.width)) io.out(line);
  const lines = splitLines(text).length;
  io.out(texts.total(lines, lines > MAX_CONTEXT_LINES ? MAX_CONTEXT_LINES : undefined));
  if (item.persona) showPersona(text, before, io, texts);
  const look = warnings(findings.flags, findings.warned, texts);
  if (look) await io.show(look);
  if (!findings.refused.length) return true;
  const chars = [...new Set(findings.refused.flatMap((one) => one.chars))];
  io.out(texts.refused(texts.lines(findings.refused.map((one) => one.n)), chars.join(' ')));
  return false;
}

/** Which of how many a file is, in the review of one session. */
interface Place {
  index: number;
  total: number;
}

/** What a session did to an item, which is `now`. */
function stateOf(item: Item, now: Entry | undefined): 'new' | 'changed' | 'removed' {
  if (now === undefined) return 'removed';
  return item.before === undefined ? 'new' : 'changed';
}

/** Puts an item back as it was before the session, and says when it could not. */
function putBack(item: Item, io: ReviewIo, texts: Texts): Outcome {
  const label = escaped(item.path);
  try {
    restore(item.path, item.before);
    return item.before === undefined ? 'removed' : 'restored';
  } catch (err) {
    io.out(item.before?.kind === 'big' ? texts.cannotRestoreBig(label) : texts.cannotRestore(label, (err as Error).message));
    return 'stuck';
  }
}

/**
 * Shows what a session did to one item, which is `now`. `gone`: a file that came and went, with nothing to decide.
 * `refused`: what is there cannot be kept. Else the user is asked.
 */
async function showItem(item: Item, now: Entry | undefined, { index, total }: Place, io: ReviewIo, texts: Texts): Promise<'ask' | 'refused' | 'gone'> {
  const label = escaped(item.path);
  if (now === undefined && item.before === undefined) return 'gone';
  io.out('');
  io.out(texts.title(index, total, stateOf(item, now), !item.target && !item.expected, label));
  io.out('');
  if (now === undefined) {
    if (item.before?.kind === 'file') for (const line of numbered(diffLines(splitLines(item.before.text), []), io.width)) io.out(line);
    return 'ask';
  }
  if (now.kind !== 'file') {
    io.out(texts.unusable(label, unusableWhy(now)));
    return 'refused';
  }
  return (await showText(item, now.text, io, texts)) ? 'ask' : 'refused';
}

/** How a file ends: as the session left it, or left removed; gone, as it was, or one rein could not put back. */
type Outcome = 'kept' | 'leftRemoved' | 'removed' | 'restored' | 'stuck';

interface Decided {
  item: Item;
  outcome: Outcome;
}

/** Marks what the person kept as seen; one left removed is forgotten, and one that cannot be used stays as it was. */
function markKept(target: NonNullable<Item['target']>, left: ReturnType<typeof entryAt>, io: ReviewIo, cwd: string, env: NodeJS.ProcessEnv): void {
  const text = left?.kind === 'file' ? contextText(left.text) : undefined;
  if (left === undefined || text !== undefined) markContextSeen(cwd, [{ layer: target.layer, name: target.name, text }], env, io.out);
}

/**
 * Decides one item: checks it, shows it, asks, and keeps or restores. The hash of what was shown is checked again before
 * the file is marked as seen.
 */
async function decide(item: Item, place: Place, io: ReviewIo, texts: Texts, cwd: string, env: NodeJS.ProcessEnv): Promise<Outcome | undefined> {
  for (let round = 0; round < 3; round++) {
    const now = entryAt(item.path);
    const shown = await showItem(item, now, place, io, texts);
    // It came and went: there is nothing to put back, and nothing to say of it.
    if (shown === 'gone') return undefined;
    if (shown === 'refused' || !(await io.keep(texts.question[stateOf(item, now)]))) return putBack(item, io, texts);
    // The text that was shown must be the text that is marked: a session or another program may have written since.
    const again = entryAt(item.path);
    if (!same(again, now)) {
      io.out(texts.changedWhileReading);
      continue;
    }
    if (item.target) markKept(item.target, again, io, cwd, env);
    else if (item.persona) markPersonaSeen(cwd, item.path, again?.kind === 'file' ? again.text : undefined, env, io.out);
    return again === undefined ? 'leftRemoved' : 'kept';
  }
  io.out(texts.changedAgain);
  return putBack(item, io, texts);
}

/** Decides every item in turn, then says once what became of each. */
async function decideAll(items: readonly Item[], io: ReviewIo, texts: Texts, cwd: string, env: NodeJS.ProcessEnv): Promise<Decided[]> {
  const done: Decided[] = [];
  for (const [i, item] of items.entries()) {
    const outcome = await decide(item, { index: i + 1, total: items.length }, io, texts, cwd, env);
    if (outcome) done.push({ item, outcome });
  }
  if (!done.length) return done;
  const count = (outcome: Outcome): number => done.filter((one) => one.outcome === outcome).length;
  const counts = { kept: count('kept'), leftRemoved: count('leftRemoved'), restored: count('restored'), removed: count('removed'), stuck: count('stuck') };
  await io.show({
    mark: counts.stuck ? 'attention' : 'done',
    title: texts.summary(counts),
    rows: done.map(({ item, outcome }) => ({ cells: [texts.outcome[outcome], escaped(item.path)] })),
  });
  return done;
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
  const done = await decideAll(items, io, texts, cwd, env);
  showGitChanges(snapshot.git, snapshot.dirs, cwd, io, texts);
  endReview(stuckOf(done), snapshot.pending, io, texts, cwd, env, snapshot);
  // A removal the person kept is a yes about that target too.
  return done.flatMap(({ item, outcome }) => ((outcome === 'kept' || outcome === 'leftRemoved') && item.target ? [item.target] : []));
}

/** Those that could not be put back. */
const stuckOf = (done: readonly Decided[]): Item[] => done.flatMap(({ item, outcome }) => (outcome === 'stuck' ? [item] : []));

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

/** The targets of a review left in `dir` that are not as their copies. */
function pendingTargets(targets: Pending['targets'], dir: string): Item[] {
  const items: Item[] = [];
  for (const target of targets) {
    let before: Entry | undefined;
    if (typeof target.copy === 'string') {
      before = fileEntry(join(dir, target.copy), pendingMode(target));
      if (!before) continue; // The copy is gone: there is nothing to compare with, and nothing to restore.
    }
    if (!same(entryAt(target.path), before)) items.push({ path: target.path, target: { layer: target.layer, name: target.name }, before });
  }
  return items;
}

/** The mode a file of the manifest had; private when it does not say. */
const pendingMode = ({ mode }: { mode?: number }): number => (typeof mode === 'number' ? mode & 0o777 : 0o600);

/** What a file of the manifest was; `null` when its copy is gone, so there is nothing to restore it from. */
function pendingBefore(file: Pending['files'][number] | undefined, dir: string): Entry | undefined | null {
  // A file rein kept no copy of (a link, a folder, a big file) is told as changed, and never restored.
  if (file?.copy === undefined) return file && { kind: 'big', sig: file.sig };
  return fileEntry(join(dir, file.copy), pendingMode(file)) ?? null;
}

/** The other files of the watched folders that changed, appeared or went away since a review left in `dir` began. */
function pendingFiles(manifest: Pending, now: ReturnType<typeof scan>, dir: string, cwd: string, env: NodeJS.ProcessEnv): Item[] {
  const items: Item[] = [];
  const targetPaths = new Set(manifest.targets.map((target) => target.path));
  const was = new Map(manifest.files.map((file) => [file.path, file]));
  for (const path of [...new Set([...was.keys(), ...now.tree.keys()])].toSorted(byCode)) {
    if (targetPaths.has(path)) continue;
    const file = was.get(path);
    const entry = now.tree.get(path);
    if (file?.sig === (entry && signature(entry))) continue;
    const before = pendingBefore(file, dir);
    if (before === null) continue;
    items.push({ path, before, ...(isPersonaFile(path, cwd, env) ? { persona: true } : {}) });
  }
  return items;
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
  const now = scan(dirs);
  if (now.truncated) io.out(texts.truncated(MAX_WATCHED));
  const done = await decideAll([...pendingTargets(manifest.targets, dir), ...pendingFiles(manifest, now, dir, cwd, env)], io, texts, cwd, env);
  showGitChanges(manifest.git, dirs, cwd, io, texts);
  endReview(stuckOf(done), manifest, io, texts, cwd, env);
  return true;
}

/** The review on this terminal. */
export function terminalReviewIo(): ReviewIo {
  let shown = false;
  return {
    // Read when it is asked, after the session: a terminal closed during it is no terminal to ask.
    get interactive() {
      return atTerminal();
    },
    get width() {
      return process.stderr.columns || 80;
    },
    out: (line) => printErr(line),
    async show(message) {
      // Set apart from the lines before it; from the second message on, `showMessage` does that.
      if (!shown) printErr('');
      shown = true;
      showMessage(message);
    },
    async keep({ title, yes, yesHint, no, noHint, keys }) {
      // What was typed during the session, a Ctrl+C too, answers nothing.
      await dropTypedInput();
      // The screen is loaded by the reviews that have something to ask.
      const { askOnScreen, explained } = await import('./question-screen.js');
      const answer = await askOnScreen<'keep' | 'undo'>({
        about: 'review',
        parts: [title],
        options: explained([
          { value: 'keep', label: yes, hint: yesHint },
          { value: 'undo', label: no, hint: noHint },
        ]),
        initialValue: 'undo',
        keys,
      });
      return answer === 'keep';
    },
  };
}
