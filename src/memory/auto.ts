/**
 * When a review runs, by itself or because the user started it (ADR 0026, section 3): the triggers, one attempt a day,
 * one at a time, the switch, and the line the next start says. What needs the team or the account (the lock, the quota
 * limit, the connection) comes from who calls.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { takeLock } from '../file-lock.js';
import { safeRead, writeFileAtomic, writeJsonAtomic } from '../fs-util.js';
import { reinConfigDir } from '../locations.js';
import { MENU_TEXTS, type MenuTexts } from '../menu-texts.js';
import { factRoot, keyLine, notesProblem, NOTES_PROBLEMS } from '../notes.js';
import { lookupProject, mayHaveNotes, notesFolder } from '../project.js';
import { ignoreState } from '../storage.js';
import type { ReviewFigures } from '../texts/memory.js';
import { factHash, factsOf, reviewDir } from './accepted.js';
import { FACTS, filesOfFacts, type FactFile } from './facts.js';
import { planReview, writePlan, type Decision, type Plan, type PlanInput } from './apply.js';
import { personalLine, thisMachine, toCheck } from './checks.js';
import { INBOX, listCandidates, moveSubjects, purgeDone } from './inbox.js';
import { askReviewer, checksOf, reviewPrompt, type Reviewer } from './review.js';
import { keepCopies } from './undo.js';

export const TRIGGER_COUNT = 10;
export const TRIGGER_DAYS = 14;
export const BATCH = 15;
const DAY_MS = 24 * 60 * 60 * 1000;

interface State {
  /** The day of the last attempt, failed ones included. */
  day?: string;
  off?: boolean;
  /** Candidates that a review left for the user, each with the hash of its text: until written again they do not count. */
  waiting?: Record<string, string>;
  /** What the next start says, once: kept as figures, and worded then in the user's language. */
  say?: ReviewFigures | { failed: string };
  /** What `rein memory status` counts over all reviews; `known` is the main measure: facts learned again. */
  reviews?: number;
  known?: number;
  undone?: number;
}

const stateFile = (key: string, env: NodeJS.ProcessEnv): string => join(reviewDir(key, env), 'state.json');
const everywhereFile = (env: NodeJS.ProcessEnv): string => join(reinConfigDir(env), 'memory-review.json');

function readState(file: string): State {
  const read = safeRead(file, 1 << 20);
  try {
    const data: unknown = JSON.parse('text' in read ? read.text : '{}');
    return typeof data === 'object' && data !== null ? (data as State) : {};
  } catch {
    return {};
  }
}

/** The reviews of the project that ran, the facts they found already known, and those the user took back. */
export function reviewCounts(key: string, env: NodeJS.ProcessEnv = process.env): { reviews: number; known: number; undone: number; waiting: number } {
  const state = readState(stateFile(key, env));
  return { reviews: state.reviews ?? 0, known: state.known ?? 0, undone: state.undone ?? 0, waiting: Object.keys(state.waiting ?? {}).length };
}

export function countUndone(key: string, env: NodeJS.ProcessEnv = process.env): void {
  const file = stateFile(key, env);
  const state = readState(file);
  writeJsonAtomic(file, { ...state, undone: (state.undone ?? 0) + 1 });
}

/** `rein memory review --on` and `--off`, for the project of `cwd` or, `everywhere`, for all. */
export function setAutoReview(on: boolean, cwd: string, env: NodeJS.ProcessEnv = process.env, everywhere = false): void {
  const file = everywhere ? everywhereFile(env) : stateFile(lookupProject(cwd, env).key, env);
  writeJsonAtomic(file, { ...readState(file), off: !on });
}

const wording = (said: NonNullable<State['say']>, texts: MenuTexts['memory']): string => ('failed' in said ? texts.reviewFailed(said.failed) : texts.reviewed(said));

/** The line the next start says of the last review, once; '' when there is none. */
export function takeMessage(cwd: string, env: NodeJS.ProcessEnv = process.env, texts: MenuTexts['memory'] = MENU_TEXTS.en.memory): string {
  const file = stateFile(lookupProject(cwd, env).key, env);
  const { say, ...rest } = readState(file);
  if (typeof say !== 'object') return '';
  writeJsonAtomic(file, rest);
  return wording(say, texts);
}

export interface ReviewOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
  /** It runs by itself: the triggers, the day and the switch hold, and it only adds, discards or marks as known. */
  auto: boolean;
  /** Asked only when there is something to send. */
  reviewer: () => Reviewer | Promise<Reviewer>;
  /** Takes the lock file, for as long as the returned function is not called; it throws when another holds it. */
  lock: (file: string) => () => void;
  /** A team whose quota limit says stop. */
  overQuota?: boolean;
  /** Of a review the user started: their yes to a line with something personal, before it is sent and before it is written. */
  allowPersonal?: NonNullable<PlanInput['allowPersonal']>;
  ask?: typeof askReviewer;
}

export type ReviewResult = { ran: false; why: string } | { ran: true; line: string; plan?: Plan };

const figures = (plan: Plan, id: string | undefined, shown: boolean, switchOff: boolean): ReviewFigures => ({
  added: plan.added.length,
  changed: plan.merged.length,
  replaced: plan.replaced.length,
  discarded: plan.discarded.length + plan.known.length,
  left: plan.left.length,
  ...(id ? { undo: id } : {}),
  uncommitted: id !== undefined && shown,
  switchOff,
});

/**
 * The decisions about what stayed as it was sent. The call takes minutes, and a candidate or a fact that its writer or
 * the user changed meanwhile is not what was judged: that candidate stays, and nothing is written over the change.
 */
function stillSent(folder: string, candidates: readonly FactFile[], facts: readonly FactFile[], decisions: readonly Decision[]): { decisions: Decision[]; changed: Set<string> } {
  const read = (files: readonly FactFile[]): Map<string, string> => new Map(files.map((file) => [file.name, file.text]));
  const [sent, inbox, known, kept] = [read(candidates), read(listCandidates(folder)), read(facts), read(filesOfFacts(join(folder, FACTS)))];
  const changed = new Set<string>();
  const still = decisions.map((decision): Decision => {
    const fact = decision.fact === undefined ? undefined : known.get(decision.fact);
    if (!sent.has(decision.id) || (inbox.get(decision.id) === sent.get(decision.id) && (fact === undefined || kept.get(decision.fact!) === fact))) return decision;
    changed.add(decision.id);
    return { id: decision.id, outcome: 'leave', reason: 'it changed during the review' };
  });
  return { decisions: still, changed };
}

/** Whether a review left `candidate` for the user as it is now. */
const isLeft = (waiting: State['waiting'], candidate: FactFile): boolean => waiting?.[candidate.name] === factHash(candidate.text);

/** Why a review by itself does not run now; undefined when it does. */
function notDue(state: State, everywhere: State, candidates: readonly FactFile[], options: Pick<ReviewOptions, 'env' | 'overQuota'>, now: Date): string | undefined {
  if (state.off || everywhere.off) return 'the review by itself is off';
  if ((options.env ?? process.env).CI) return 'this is CI';
  if (options.overQuota) return 'the team is over its quota limit';
  if (state.day === now.toISOString().slice(0, 10)) return 'it already ran today';
  // One of a member on another program is never sent by itself, so it calls for no review.
  const counts = candidates.filter((candidate) => !isLeft(state.waiting, candidate) && !candidate.note.program);
  const old = counts.some((candidate) => now.getTime() - Date.parse(candidate.note.modified) > TRIGGER_DAYS * DAY_MS);
  return counts.length >= TRIGGER_COUNT || old ? undefined : `fewer than ${TRIGGER_COUNT} candidates, and none older than ${TRIGGER_DAYS} days`;
}

/** Whether a review by itself would run now: asked before a process is started for one. */
export function reviewDue(cwd: string, env: NodeJS.ProcessEnv, now: Date, overQuota?: boolean): boolean {
  // With no candidate no review is due.
  if (!mayHaveNotes(cwd, env, INBOX)) return false;
  const { key } = lookupProject(cwd, env);
  const folder = notesFolder({ cwd, options: {} }, env);
  if (notesProblem(folder)) return false;
  return notDue(readState(stateFile(key, env)), readState(everywhereFile(env)), listCandidates(folder), { env, overQuota }, now) === undefined;
}

/** How long a review that was started has to mark its day, before another may be started in its place. */
export const START_MS = 5 * 60_000;

/**
 * Whether the one who asks starts the review that is due: of many at once, one (ADR 0026, section 3). The review marks
 * its day only when its own process runs, and until then every note written would start one more.
 */
export function claimStart(cwd: string, env: NodeJS.ProcessEnv, now: Date): boolean {
  const dir = reviewDir(lookupProject(cwd, env).key, env);
  mkdirSync(dir, { recursive: true });
  const mark = join(dir, 'started');
  // Held only while the mark is read and written: whoever has it is claiming this same review.
  const release = takeLock(`${mark}.lock`, () => new Error('another is starting the review'), { timeoutMs: 0, staleMs: 10_000 });
  try {
    const read = safeRead(mark, 64);
    const at = 'text' in read ? Date.parse(read.text.trim()) : Number.NaN;
    if (Math.abs(now.getTime() - at) < START_MS) return false;
    writeFileAtomic(mark, `${now.toISOString()}\n`);
    return true;
  } finally {
    release();
  }
}

/** Runs one review of the project of `cwd`, or says why not. */
export async function runReview(options: ReviewOptions): Promise<ReviewResult> {
  const { cwd, env = process.env, now = new Date(), auto } = options;
  const { root, key } = lookupProject(cwd, env);
  const folder = notesFolder({ cwd, options: {} }, env);
  const problem = notesProblem(folder);
  if (problem) return { ran: false, why: `rein reads no note in ${folder}: ${NOTES_PROBLEMS[problem]}` };
  const file = stateFile(key, env);
  const due = (): string | undefined => (auto ? notDue(readState(file), readState(everywhereFile(env)), listCandidates(folder), options, now) : undefined);
  const early = due();
  if (early) return { ran: false, why: early };
  let release: () => void;
  try {
    mkdirSync(reviewDir(key, env), { recursive: true });
    release = options.lock(join(reviewDir(key, env), 'review.lock'));
  } catch {
    return { ran: false, why: 'another review of this project is running' };
  }
  try {
    // Again under the lock: another may have just run.
    const late = due();
    if (late) return { ran: false, why: late };
    moveSubjects(folder);
    const state = readState(file);
    const who = thisMachine(root);
    const left: Plan['left'] = [];
    /** What holds a key is never sent; something personal only with the user's yes. */
    const sendable = (candidate: FactFile): boolean => {
      if (keyLine(candidate.text) !== undefined) {
        left.push({ id: candidate.name, why: 'it holds what looks like a key' });
        return false;
      }
      const personal = personalLine(candidate.text, who);
      if (!personal || (!auto && options.allowPersonal?.(candidate.name, personal.line, personal.what))) return true;
      left.push({ id: candidate.name, why: `line ${personal.line} holds ${personal.what}` });
      return false;
    };
    const candidates = listCandidates(folder)
      .filter((candidate) => !(auto && (isLeft(state.waiting, candidate) || candidate.note.program)))
      .filter(sendable)
      .slice(0, BATCH);
    // The day is taken before the call: a review that dies is not tried again today.
    // Read again: `--off` may have been given while a question waited.
    writeJsonAtomic(file, { ...readState(file), day: now.toISOString().slice(0, 10) });
    const facts = factsOf(folder, key, env).accepted.filter((fact) => !personalLine(fact.text, who));
    const repository = factRoot(folder, cwd);
    const checks = checksOf(candidates, repository);
    let decisions;
    try {
      decisions = candidates.length ? await (options.ask ?? askReviewer)(await options.reviewer(), reviewPrompt(candidates, facts, checks, who)) : [];
    } catch (err) {
      const failed = { failed: (err as Error).message };
      writeJsonAtomic(file, { ...readState(file), say: failed });
      return { ran: true, line: wording(failed, MENU_TEXTS.en.memory) };
    }
    const still = stillSent(folder, candidates, facts, decisions);
    const plan = planReview({
      folder, candidates, facts, decisions: still.decisions, now, auto, who,
      passes: (note) => !toCheck([note], repository, now).has(note.name),
      unchecked: new Set([...checks].filter(([, result]) => !result).map(([name]) => name)),
      ...(options.allowPersonal ? { allowPersonal: options.allowPersonal } : {}),
    });
    plan.left.push(...left);
    const id = plan.changes.length ? keepCopies(key, plan, now, env) : undefined;
    writePlan(folder, plan, key, who, env);
    purgeDone(folder, now);
    // After two reviews taken back, the line names the switch too.
    const said = figures(plan, id, ignoreState(root) === 'tracked', (state.undone ?? 0) >= 2);
    const judged = new Set(plan.left.map((one) => one.id).filter((name) => !still.changed.has(name)));
    const kept = listCandidates(folder).filter((candidate) => judged.has(candidate.name) || isLeft(state.waiting, candidate));
    const waiting = Object.fromEntries(kept.map((candidate) => [candidate.name, factHash(candidate.text)]));
    // The user's own review says it as it ends.
    const after = readState(file);
    writeJsonAtomic(file, { ...after, waiting, reviews: (after.reviews ?? 0) + 1, known: (after.known ?? 0) + plan.known.length, ...(auto ? { say: said } : {}) });
    return { ran: true, line: wording(said, MENU_TEXTS.en.memory), plan };
  } finally {
    release();
  }
}
