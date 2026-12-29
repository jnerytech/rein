/**
 * Where the reading copies are (ADR 0034, sections 1, 2 and 4): `copies/<lang>/<group>/<name>.md` in the project's private
 * folder, the translated pieces they are made of beside them, and a record of what rein wrote. A copy that somebody changed
 * is moved aside and never overwritten; a piece that is not as rein kept it is made again.
 */
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, rmSync, unlinkSync, utimesSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { copyNewFile, safeRead, writeFileAtomic, writeJsonAtomic } from '../fs-util.js';
import { assertCopyPath, copyFirstLine, readMark, sourceHash } from '../prompt-copy.js';

/**
 * The groups of documents that have copies, each a folder. The files of a project's personas folders are in two layers, which
 * may hold the same name. `context` is where a session of the persona-creator writes: rein reads it and writes nothing there.
 */
export type CopyGroup = 'specs' | 'research' | 'notes' | 'facts' | 'context' | 'context-private' | 'context-repo' | 'persona-private' | 'persona-repo';

/** A stretch of a text: where it starts, and where the next one does. */
export type Stretch = readonly [from: number, to: number];

export interface CopySource {
  group: CopyGroup;
  /** The file's name, with `.md`. */
  name: string;
  /** What the first line of the copy calls the source, such as `project/all.md`. */
  label: string;
  text: string;
}

/** The copies of one project in one language. */
export interface CopyStore {
  /** `projects/<key>/copies/<lang>`. */
  folder: string;
  env: NodeJS.ProcessEnv;
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

const RECORD = 'record.json';
const PIECES = 'pieces';
/** Above any document `rein read` takes, whose translation is at most 1.4 times as long. */
const MAX_COPY_BYTES = 4 * 1024 * 1024;

interface Written {
  /** The hash of the whole file as rein wrote it. */
  hash: string;
  /** What stayed in English, in the text without rein's first line. */
  english: Stretch[];
  /** The hash of the copy this one took the place of: the record is written first, and rein may be stopped in between. */
  was?: string;
}

/** Where the copy of `source` is. The name comes from a folder of the project's, and is one name. */
export function copyFile(store: CopyStore, { group, name }: Pick<CopySource, 'group' | 'name'>): string {
  if (!name.endsWith('.md') || /[/\\\p{C}]/u.test(name) || name.startsWith('.')) throw new Error(`no copy is kept under the name ${JSON.stringify(name)}`);
  return join(store.folder, group, name);
}

function readJson(store: CopyStore, file: string): Record<string, unknown> {
  try {
    assertCopyPath(file, store.env);
    const read = safeRead(file, MAX_COPY_BYTES);
    const value = 'text' in read ? (JSON.parse(read.text) as unknown) : undefined;
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const entryOf = ({ group, name }: Pick<CopySource, 'group' | 'name'>): string => `${group}/${name}`;

const isStretch = (one: unknown): one is Stretch => Array.isArray(one) && one.length === 2 && one.every((at) => Number.isInteger(at));

/** What rein wrote for a source, by its record; undefined when the record does not say. */
function writtenFor(store: CopyStore, source: CopySource): Written | undefined {
  const all = readJson(store, join(store.folder, RECORD));
  const one = (Object.hasOwn(all, entryOf(source)) ? all[entryOf(source)] : undefined) as Partial<Written> | undefined;
  return typeof one?.hash === 'string' && Array.isArray(one.english) && one.english.every(isStretch) ? { hash: one.hash, english: one.english, ...(typeof one.was === 'string' ? { was: one.was } : {}) } : undefined;
}

/** Whether rein would write the copy of `source`: not under a name it does not take, nor through a link. */
export function hasPlace(store: CopyStore, source: Pick<CopySource, 'group' | 'name'>): boolean {
  try {
    assertCopyPath(copyFile(store, source), store.env);
    return true;
  } catch {
    return false;
  }
}

export interface CopyText {
  /** The copy without rein's first line. */
  text: string;
  /** What stayed in English. */
  english: Stretch[];
}

/**
 * The copy of `source` when it is of the text as it is now and as rein left it. A copy with no record is one a session of
 * the persona-creator wrote and rein marked (ADR 0016).
 */
export function readCopy(store: CopyStore, source: CopySource): CopyText | undefined {
  return copyAt(store, source) ?? (source.group.startsWith('context-') ? copyAt(store, { ...source, group: 'context' }) : undefined);
}

/** Whether there is a copy of `source` as it was before a change. */
export function hasOldCopy(store: CopyStore, source: CopySource): boolean {
  return isOldAt(store, source) || (source.group.startsWith('context-') && isOldAt(store, { ...source, group: 'context' }));
}

function isOldAt(store: CopyStore, source: CopySource): boolean {
  if (!hasPlace(store, source)) return false;
  const read = safeRead(copyFile(store, source), MAX_COPY_BYTES);
  const mark = 'text' in read ? readMark(read.text) : undefined;
  return mark !== undefined && mark.hash !== sourceHash(source.text);
}

function copyAt(store: CopyStore, source: CopySource): CopyText | undefined {
  if (!hasPlace(store, source)) return undefined;
  const read = safeRead(copyFile(store, source), MAX_COPY_BYTES);
  if (!('text' in read)) return undefined;
  const written = writtenFor(store, source);
  if (written && written.hash !== sha256(read.text)) return undefined;
  if (readMark(read.text)?.hash !== sourceHash(source.text)) return undefined;
  return { text: read.text.slice(read.text.indexOf('\n') + 1), english: written?.english ?? [] };
}

/** The most copies of one document that somebody changed and rein moved aside. */
const MOST_EDITED = 99;

/** Moves the copy at `file` to a name beside it that nothing has. */
function moveAside(file: string): string {
  for (let count = 1; count <= MOST_EDITED; count++) {
    const aside = file.replace(/\.md$/, count === 1 ? '.edited.md' : `.edited-${count}.md`);
    if (lstatSync(aside, { throwIfNoEntry: false })) continue;
    copyNewFile(file, aside);
    unlinkSync(file);
    return aside;
  }
  throw new Error(`${file} was changed ${MOST_EDITED} times, and rein keeps no more of them`);
}

/** What is at `file`: nothing, a copy as rein wrote it with its hash, or something else. */
function stateAt(store: CopyStore, source: CopySource, file: string): { own: boolean; hash?: string } {
  const read = safeRead(file, MAX_COPY_BYTES);
  if ('unreadable' in read) return { own: read.unreadable === 'missing' };
  const written = writtenFor(store, source);
  const hash = sha256(read.text);
  return written?.hash === hash || written?.was === hash ? { own: true, hash } : { own: false };
}

/** A name in the first line, which is a comment: no space, and nothing that would end it. */
const labelOf = (label: string): string => label.replaceAll(/[\s<>\p{C}]/gu, (char) => encodeURIComponent(char));

/** Writes the copy of `source`, with what stayed in English in it. `moved` is told where a copy that somebody had changed went. */
export function writeCopy(store: CopyStore, source: CopySource, { text, english }: CopyText, date: string, moved: (aside: string) => void = () => {}): void {
  const file = copyFile(store, source);
  assertCopyPath(file, store.env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const { own, hash: was } = stateAt(store, source, file);
  if (!own) moved(moveAside(file));
  const whole = `${copyFirstLine(labelOf(source.label), source.text, date)}\n${text}`;
  const record = join(store.folder, RECORD);
  writeJsonAtomic(record, { ...readJson(store, record), [entryOf(source)]: { hash: sha256(whole), english, ...(was ? { was } : {}) } satisfies Written });
  // Not to be edited: the next change of the source writes it again. Windows would not let rein do that.
  writeFileAtomic(file, whole, process.platform === 'win32' ? 0o600 : 0o400);
}

/** A piece as it is kept: its translation, or that two answers were refused, so that the same text is not paid for again. */
export type KeptPiece = { back: string } | { refused: true };

/** The name a piece is kept under: what made it. */
export const pieceKey = (made: readonly string[]): string => sha256(JSON.stringify(made));

const pieceFile = (store: CopyStore, key: string): string => join(store.folder, PIECES, `${key}.json`);

/** Makes the folders of the copies and their pieces, and refuses a link in their place: before anything is paid for. */
export function prepareStore(store: CopyStore): void {
  const pieces = join(store.folder, PIECES);
  assertCopyPath(pieces, store.env);
  mkdirSync(pieces, { recursive: true, mode: 0o700 });
}

function keptIn({ back, hash, refused }: Record<string, unknown>): KeptPiece | undefined {
  if (refused === true) return { refused };
  return typeof back === 'string' && hash === sha256(back) ? { back } : undefined;
}

/** The piece `key`, when it is as rein kept it. Reading it says that a document uses it. */
export function readPiece(store: CopyStore, key: string, now: Date = new Date()): KeptPiece | undefined {
  const file = pieceFile(store, key);
  const kept = keptIn(readJson(store, file));
  if (kept) utimesSync(file, now, now);
  return kept;
}

export function keepPiece(store: CopyStore, key: string, piece: KeptPiece): void {
  const file = pieceFile(store, key);
  assertCopyPath(file, store.env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileAtomic(file, `${JSON.stringify('back' in piece ? { ...piece, hash: sha256(piece.back) } : piece)}\n`, 0o600);
}

const UNUSED_MS = 30 * 24 * 60 * 60 * 1000;

/** Deletes the pieces no document has used for 30 days. */
export function forgetPieces(store: CopyStore, now: Date = new Date()): void {
  const folder = join(store.folder, PIECES);
  assertCopyPath(folder, store.env);
  if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const name of readdirSync(folder)) {
    if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
    const file = join(folder, name);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat?.isFile() && now.getTime() - stat.mtimeMs > UNUSED_MS) rmSync(file, { force: true });
  }
}
