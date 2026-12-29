/**
 * The candidates of a project's memory (ADR 0026, section 1): what sessions learned and no review decided yet, one fact
 * each in `inbox/`, never loaded. One that was dealt with stays in `inbox/done/` for 90 days.
 */
import { lstatSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { removeFile, safeRead, writeFileAtomic } from '../fs-util.js';
import { listFacts, noteBody, noteFile, noteText, readNote, UNSOURCED, writeIndex, type Note } from '../notes.js';
import { filesOfFacts, type FactFile } from './facts.js';

export const INBOX = 'inbox';
const DONE = 'done';
const DONE_DAYS = 90;

export const inboxDir = (folder: string): string => join(folder, INBOX);
const doneDir = (folder: string): string => join(folder, INBOX, DONE);

/** Makes `inbox/` or `inbox/done/`, refusing a link or a file that has the name of either. */
function folderFor(folder: string, done: boolean): string {
  for (const dir of done ? [inboxDir(folder), doneDir(folder)] : [inboxDir(folder)]) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error(`rein writes nothing in ${dir}: it is not a plain folder.`);
    if (!stat) mkdirSync(dir, { recursive: true });
  }
  return done ? doneDir(folder) : inboxDir(folder);
}

/** `name`, or the first of `name-2`, `name-3`… that `taken` does not refuse. */
export function freeName(name: string, taken: (name: string) => boolean): string {
  let free = name;
  let n = 2;
  while (taken(free)) free = `${name}-${n++}`;
  return free;
}

const there = (dir: string, name: string): boolean => lstatSync(noteFile(dir, name), { throwIfNoEntry: false }) !== undefined;

/** Every candidate, the oldest first. */
export const listCandidates = (folder: string): FactFile[] => filesOfFacts(inboxDir(folder)).sort((a, b) => a.note.modified.localeCompare(b.note.modified) || a.name.localeCompare(b.name));

/** How many of the candidates were dealt with: a second one of a name must not take its file. */
function finished(folder: string, name: string): boolean {
  return there(doneDir(folder), name);
}

/** Keeps a candidate and returns its name. A writer replaces its own; another's name, or one already dealt with, is kept. */
export function addCandidate(folder: string, note: Note, text: string): string {
  const dir = folderFor(folder, false);
  const own = (name: string): boolean => note.author !== undefined && readNote(dir, name)?.author === note.author;
  const name = freeName(note.name, (name) => finished(folder, name) || (there(dir, name) && !own(name)));
  writeFileAtomic(noteFile(dir, name), noteText({ ...note, name }, text));
  return name;
}

/** Puts a new text in the place of a candidate, whose text goes to `done/` beside those that were dealt with. */
export function reworkCandidate(folder: string, old: FactFile, note: Note, text: string): void {
  const done = folderFor(folder, true);
  writeFileAtomic(noteFile(done, freeName(`${old.name}-before`, (name) => there(done, name))), old.text);
  writeFileAtomic(noteFile(folderFor(folder, false), old.name), noteText({ ...note, name: old.name }, text));
}

/** Moves a candidate to `done/`: a review dealt with it, or its writer took it back. */
export function closeCandidate(folder: string, name: string): void {
  const from = noteFile(inboxDir(folder), name);
  const read = safeRead(from, 64 * 1024);
  if (!('text' in read)) return;
  writeFileAtomic(noteFile(folderFor(folder, true), name), read.text);
  removeFile(from);
}

/** Removes what was dealt with more than 90 days ago. */
export function purgeDone(folder: string, now: Date): void {
  const dir = doneDir(folder);
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (now.getTime() - statSync(file).mtimeMs > DONE_DAYS * 24 * 60 * 60 * 1000) removeFile(file);
  }
}

/**
 * The notes with a subject written before there were reviews become candidates, and none is deleted: each keeps its text
 * and says it was written before them. Returns their names in `inbox/`.
 */
export function moveSubjects(folder: string): string[] {
  const moved = listFacts(folder).flatMap((note) => {
    const file = noteFile(folder, note.name);
    const read = safeRead(file, 64 * 1024);
    if (!('text' in read)) return [];
    const name = addCandidate(folder, { ...note, source: note.source ?? UNSOURCED }, noteBody(read.text));
    removeFile(file);
    return [name];
  });
  // Or the index, and what sessions load of it, would go on naming files that left.
  if (moved.length) writeIndex(folder);
  return moved;
}
