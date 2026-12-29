/**
 * Taking a review back (ADR 0026, section 1): before it writes, rein keeps in its private folder what each file was and
 * what it will be, for the last 10 reviews. Undo puts back only files that are still as the review left them, so it works
 * the same after a commit and with no git.
 */
import { chmodSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { removeFile, safeRead, writeFileAtomic } from '../fs-util.js';
import { NOTE_NAME } from '../notes.js';
import { factHash, recordAccepted, reviewDir } from './accepted.js';
import { ARCHIVE, FACTS, writeFactIndex } from './facts.js';
import { factFolder, type Change, type Plan } from './apply.js';
import type { Personal } from './checks.js';

const KEPT = 10;
const ID = /^\d{4}-\d{2}-\d{2}(?:-\d+)?$/;

/** Whether `name` is written as the name of a review is. */
export const isReviewName = (name: string): boolean => ID.test(name);

export interface Review {
  id: string;
  /** As ISO 8601. */
  at: string;
  changes: Change[];
  report: Omit<Plan, 'changes' | 'closed'>;
  undone?: boolean;
  /** A person kept it in `rein memory`: taking it back says nothing of the review that runs by itself. */
  person?: boolean;
}

const copiesDir = (key: string, env: NodeJS.ProcessEnv): string => join(reviewDir(key, env), 'undo');
const copyFile = (key: string, env: NodeJS.ProcessEnv, id: string): string => join(copiesDir(key, env), `${id}.json`);

const save = (key: string, env: NodeJS.ProcessEnv, review: Review): void => writeFileAtomic(copyFile(key, env, review.id), `${JSON.stringify(review)}\n`, 0o600);

/** A path a review may have changed; what a record says otherwise is not followed. */
function changedPath(path: unknown): path is string {
  const [dir, file, more] = typeof path === 'string' ? path.split('/') : [];
  return more === undefined && (dir === FACTS || dir === ARCHIVE) && !!file?.endsWith('.md') && NOTE_NAME.test(file.slice(0, -3));
}

/** The reviews rein has copies of, the oldest first. */
export function listReviews(key: string, env: NodeJS.ProcessEnv = process.env): Review[] {
  const dir = copiesDir(key, env);
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(dir)
    .flatMap((name) => {
      const read = safeRead(join(dir, name), 8 << 20);
      try {
        const review = JSON.parse('text' in read ? read.text : '') as Review;
        return ID.test(review.id) && `${review.id}.json` === name && Array.isArray(review.changes) && review.changes.every((change) => changedPath(change.path)) ? [review] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** Keeps what `plan` is about to change, before it does, and returns the review's name: the day, and a number after the first. */
export function keepCopies(key: string, plan: Plan, now: Date, env: NodeJS.ProcessEnv = process.env, person = false): string {
  const dir = copiesDir(key, env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const before = listReviews(key, env);
  const day = now.toISOString().slice(0, 10);
  let id = day;
  let n = 2;
  while (before.some((review) => review.id === id)) id = `${day}-${n++}`;
  const { changes, closed: _, ...report } = plan;
  save(key, env, { id, at: now.toISOString(), changes, report, ...(person ? { person } : {}) });
  for (const old of before.slice(0, Math.max(0, before.length + 1 - KEPT))) removeFile(copyFile(key, env, old.id));
  return id;
}

export interface Undone {
  id: string;
  person: boolean;
  restored: string[];
  /** Changed since the review, or no longer a plain file: they stay. */
  left: string[];
}

/** What is at `path`: its text, null when nothing is, undefined when it is not a plain file rein reads. */
export function fileAt(folder: string, path: string): string | null | undefined {
  const file = join(folder, path);
  const dir = lstatSync(join(folder, path.split('/')[0]!), { throwIfNoEntry: false });
  if (dir && !dir.isDirectory()) return undefined;
  const read = safeRead(file, 64 * 1024);
  if ('text' in read) return read.text;
  return read.unreadable === 'missing' ? null : undefined;
}

export const same = (a: string | null, b: string | null): boolean => (a === null || b === null ? a === b : factHash(a) === factHash(b));

/** Takes back the review `id`, the last one not yet undone when none is named; undefined when there is none to take back. */
export function undoReview(folder: string, key: string, who: Personal, id?: string, env: NodeJS.ProcessEnv = process.env): Undone | undefined {
  const reviews = listReviews(key, env).filter((review) => !review.undone && review.changes.length);
  const review = id === undefined ? reviews.at(-1) : reviews.find((one) => one.id === id);
  if (!review) return undefined;
  const undone: Undone = { id: review.id, person: review.person === true, restored: [], left: [] };
  const accepted = new Map<string, string | undefined>();
  // Backwards, so that what a later change of the same review made room for comes back last.
  for (const { path, before, after } of [...review.changes].reverse()) {
    const current = fileAt(folder, path);
    if (current === undefined || !same(current, after)) {
      undone.left.push(path);
      continue;
    }
    if (before === null) removeFile(join(folder, path));
    else {
      factFolder(folder, path);
      writeFileAtomic(join(folder, path), before);
    }
    undone.restored.push(path);
    if (path.startsWith(`${FACTS}/`)) accepted.set(path.slice(FACTS.length + 1, -3), before === null ? undefined : factHash(before));
  }
  if (accepted.size) {
    recordAccepted(key, accepted, env);
    writeFactIndex(folder, who);
  }
  // With nothing restored it can still be taken back, once the files are as it left them.
  if (undone.restored.length) save(key, env, { ...review, undone: true });
  return undone;
}
