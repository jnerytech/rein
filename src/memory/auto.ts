/**
 * When the memory is looked after, by itself or because the user started it (ADR 0026, section 3 and the note of
 * 2026-12-28): the curator, when something waits for it, and then the review; the triggers, one attempt a day,
 * one at a time, the switch, and the line the next start says. What needs the team or the account (the lock, the quota
 * limit, the connection) comes from who calls.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Caller } from '../claude-call.js';
import { insideSession } from '../connection.js';
import { takeLock } from '../file-lock.js';
import { safeRead, writeFileAtomic, writeJsonAtomic } from '../fs-util.js';
import { reinConfigDir } from '../locations.js';
import type { MenuTexts } from '../menu-texts.js';
import type { Message } from '../message.js';
import { factRoot, keyLine, notesProblem } from '../notes.js';
import { lookupProject, mayHaveNotes, notesFolder, projectKeys } from '../project.js';
import { clean } from '../shared/clean-text.js';
import { holdsEnvValue } from '../secret-env.js';
import type { CurateAnswer } from '../shared/memory-progress.js';
import { ignoreState } from '../storage.js';
import type { ReviewFigures } from '../texts/memory.js';
import { factHash, factsOf, keptByHand, reviewDir } from './accepted.js';
import { FACTS, filesOfFacts, type FactFile } from './facts.js';
import { planReview, writePlan, type Decision, type Plan, type Why } from './apply.js';
import { committedCheck, personalLine, thisMachine, toCheck, type Personal } from './checks.js';
import type { askCurator } from './curator.js';
import { factItems, leftItems, MAX_PROPOSALS, type Item, type Memory } from './curator-items.js';
import type { Pass } from './curator-pass.js';
import { historyState, isRead, writeHistoryState } from './history-record.js';
import { dropOldWords, forgetHistory, heardOf, isFromWords, newWords, TRIGGER_CHARS, wordsForRun, type RunWords } from './history-run.js';
import { INBOX, listCandidates, moveSubjects, purgeDone } from './inbox.js';
import { listPreferences, preferencesDir } from './preferences.js';
import { progressOf, type Progress } from './progress.js';
import { askReviewer, checksOf, reviewPrompt, type Look, type Reviewed } from './review.js';
import { keepCopies } from './undo.js';

export const TRIGGER_COUNT = 10;
export const TRIGGER_DAYS = 14;
export const BATCH = 15;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What rein keeps of a candidate a review left for the person, to ask about it (`rein memory`). */
export interface Left {
  /** Of the candidate's file: written again, it is another one, which the next review reads as new. */
  hash: string;
  why: Why;
  /** A model gave a word on its text. */
  read: boolean;
  /** What the review proposed to do with it, when it said anything. */
  proposal?: Decision;
  /** The hash of the fact the proposal names, as the review saw it. */
  target?: string;
  /** Why the curator, which looked in the code, would drop it. */
  look?: string;
}

/** What a run came to, as figures: worded in the user's language where it is said. */
export type Said = ReviewFigures | { failed: string } | { billed: number };

interface State {
  /** The day of the last attempt, failed ones included. */
  day?: string;
  /** `true`: never by itself. `false`: a person said by itself, also where it is billed by use. Left out: only on a plan of fixed price. */
  off?: boolean;
  /** Candidates that a review left for the user, by name: until written again they are not sent again. A string is the hash of one left before reasons were kept. */
  waiting?: Record<string, string | Left>;
  /**
   * What a person kept by `rein memory`, which the next start tells once: a session can open a terminal too. `stayed` are
   * the facts that load and were kept although the curator would drop them: no file changed, so there is no undo.
   */
  kept?: { day: string; count: number; undo: string[]; stayed?: string[] };
  /** When a start last said how many wait for the person. */
  told?: string;
  /** What the next start says, once. */
  say?: Said;
  /** When a start last said that a run waits for the person, as their account may be billed by use. */
  billedAt?: string;
  /** What `rein memory status` counts over all reviews; `known` is the main measure: facts learned again. */
  reviews?: number;
  known?: number;
  undone?: number;
  /** Why the curator looked at nothing the last time it had something to look at. */
  noLook?: { day: string; why: string };
  /** Marks of the texts the curator had (curator-pass.ts), the last ones. */
  looked?: string[];
  /** The day the facts were last checked for it and none was to look at. */
  factsAt?: string;
  /** The runs started from inside a session on a day. */
  asked?: { day: string; count: number };
  /** The person was told once that rein looks after the memory. */
  introduced?: true;
  /** The candidates the curator wrote to replace a fact, by name, until a review had them: a review that failed is asked again. */
  replaces?: Record<string, { hash: string; fact: string }>;
  /** The facts it would drop, which wait for the person. */
  drops?: Pass['drops'];
  /** What the runs of a month cost at list prices, by `YYYY-MM`. */
  usd?: Record<string, number>;
}

/** The most marks kept: an older text may be looked at again. */
const MAX_LOOKED = 500;

const stateFile = (key: string, env: NodeJS.ProcessEnv): string => join(reviewDir(key, env), 'state.json');
const everywhereFile = (env: NodeJS.ProcessEnv): string => join(reinConfigDir(env), 'memory-review.json');

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readState(file: string): State {
  const read = safeRead(file, 1 << 20);
  const data = 'text' in read ? readJson(read.text) : undefined;
  return typeof data === 'object' && data !== null ? (data as State) : {};
}

/** What the runs cost at list prices, by month as `YYYY-MM`, the last ones first. */
export const costByMonth = (key: string, env: NodeJS.ProcessEnv = process.env): [month: string, usd: number][] => Object.entries(readState(stateFile(key, env)).usd ?? {}).toSorted(([a], [b]) => (a < b ? 1 : -1));

export const curatorFailure = (key: string, env: NodeJS.ProcessEnv = process.env): State['noLook'] => readState(stateFile(key, env)).noLook;

/** The reviews of the project that ran, the facts they found already known, and those the user took back. */
export function reviewCounts(key: string, env: NodeJS.ProcessEnv = process.env): { reviews: number; known: number; undone: number } {
  const state = readState(stateFile(key, env));
  return { reviews: state.reviews ?? 0, known: state.known ?? 0, undone: state.undone ?? 0 };
}

const leftOf = (entry: string | Left): Left => (typeof entry === 'string' ? { hash: entry, why: { code: 'old' }, read: false } : entry);

/** Whether a review left `candidate` for the user as it is now. */
const isLeft = (waiting: State['waiting'], candidate: FactFile): boolean => {
  const entry = waiting?.[candidate.name];
  return entry !== undefined && leftOf(entry).hash === factHash(candidate.text);
};

/** The candidates a review left for the user that are still as it left them, the oldest first. */
export function leftFacts(folder: string, key: string, env: NodeJS.ProcessEnv = process.env): { candidate: FactFile; left: Left }[] {
  const { waiting } = readState(stateFile(key, env));
  return listCandidates(folder)
    .filter((candidate) => isLeft(waiting, candidate))
    .map((candidate) => ({ candidate, left: leftOf(waiting![candidate.name]!) }));
}

/** The facts the curator would drop that load and are still as it saw them, with its reason. */
export function leftDrops(folder: string, key: string, env: NodeJS.ProcessEnv = process.env): { fact: FactFile; reason: string }[] {
  const { drops = {} } = readState(stateFile(key, env));
  if (!Object.keys(drops).length) return [];
  return factsOf(folder, key, env).accepted.flatMap((fact) => {
    const drop = Object.hasOwn(drops, fact.name) ? drops[fact.name] : undefined;
    return drop?.hash === factHash(fact.text) ? [{ fact, reason: drop.reason }] : [];
  });
}

/** How many facts wait for the person: what a review left, and what the curator would drop. */
export const waitingFacts = (folder: string, key: string, env: NodeJS.ProcessEnv = process.env): number => leftFacts(folder, key, env).length + leftDrops(folder, key, env).length;

/** What the panel says waits for the person: what `/restart` asks about, whichever run left it. */
export const waitingForPerson = (folder: string, key: string, env: NodeJS.ProcessEnv): number => waitingFacts(folder, key, env) + listPreferences(preferencesDir(key, env), 'waiting').length;

/** Writes down that the person dealt with the candidates `names` and with the facts `dropped` was asked about, and what they changed, for the next start to tell. */
export function noteJudged(key: string, names: readonly string[], dropped: readonly string[], kept: State['kept'], env: NodeJS.ProcessEnv = process.env): void {
  const file = stateFile(key, env);
  const state = readState(file);
  const waiting = Object.fromEntries(Object.entries(state.waiting ?? {}).filter(([name]) => !names.includes(name)));
  const drops = Object.fromEntries(Object.entries(state.drops ?? {}).filter(([name]) => !dropped.includes(name)));
  const before = state.kept;
  // Each run has an entry of its own to undo, the last one first.
  const stayed = [...new Set([...(kept?.stayed ?? []), ...(before?.stayed ?? [])])];
  const all = kept && { ...kept, count: kept.count + (before?.count ?? 0), undo: [...kept.undo, ...(before?.undo ?? [])], ...(stayed.length ? { stayed } : {}) };
  writeJsonAtomic(file, { ...state, waiting, ...(state.drops ? { drops } : {}), ...(all ? { kept: all } : {}) });
}

/**
 * What a start tells a person of the facts that wait for them: what was kept by `rein memory` since the last one, once,
 * and how many wait, with the review's own message (`reviewed`) and then at most every 14 days; 0 when it is not to say.
 */
export function judgeNotices(cwd: string, env: NodeJS.ProcessEnv, reviewed: boolean, now: Date = new Date()): { kept?: NonNullable<State['kept']>; waiting: number } {
  // What was kept is told also once nothing waits, when only the facts are there.
  if (!mayHaveNotes(cwd, env, INBOX) && !mayHaveNotes(cwd, env, FACTS)) return { waiting: 0 };
  const { key } = lookupProject(cwd, env);
  const file = stateFile(key, env);
  const state = readState(file);
  const folder = notesFolder({ cwd, options: {} }, env);
  const count = notesProblem(folder) ? 0 : waitingFacts(folder, key, env);
  // Not a number while none was said.
  const since = now.getTime() - Date.parse(state.told ?? '');
  const due = count > 0 && (reviewed || Number.isNaN(since) || since >= TRIGGER_DAYS * DAY_MS);
  const { kept, ...rest } = state;
  if (kept || due) writeJsonAtomic(file, { ...rest, ...(due ? { told: now.toISOString() } : {}) });
  return { ...(kept ? { kept } : {}), waiting: due ? count : 0 };
}

export function countUndone(key: string, env: NodeJS.ProcessEnv = process.env): void {
  const file = stateFile(key, env);
  const state = readState(file);
  writeJsonAtomic(file, { ...state, undone: (state.undone ?? 0) + 1 });
}

/**
 * `rein memory curate --on` and `--off`, for the project of `cwd` or, `everywhere`, for all. A person's `--on` is also their
 * yes to an account billed by use, so no session's gets here (`switchAuto`). What is read of the conversations goes with
 * it; only a `person`'s `--off` deletes what was kept of them, and true then says that something could be.
 */
export function setAutoReview(on: boolean, cwd: string, env: NodeJS.ProcessEnv = process.env, everywhere = false, person = false): boolean {
  const own = lookupProject(cwd, env).key;
  const file = everywhere ? everywhereFile(env) : stateFile(own, env);
  writeJsonAtomic(file, { ...readState(file), off: !on });
  let forgot = false;
  for (const key of everywhere ? projectKeys(env) : [own]) {
    const history = historyState(key, env);
    // Where the person was never told, nothing was recorded.
    if (history.told === undefined) continue;
    const off = !on || readState(everywhereFile(env)).off === true || readState(stateFile(key, env)).off === true;
    writeHistoryState(key, env, { ...history, off });
    if (on || !person) continue;
    forgetHistory(key, env);
    forgot = true;
  }
  return forgot;
}

/**
 * Where the curator is turned off: for every project, for the project of `cwd` on its own, and for any project on its
 * own. A project runs only when neither applies to it.
 */
export function turnedOff(cwd: string, env: NodeJS.ProcessEnv): { everywhere: boolean; here: boolean; some: boolean } {
  const off = (file: string): boolean => readState(file).off === true;
  const here = off(stateFile(lookupProject(cwd, env).key, env));
  return { everywhere: off(everywhereFile(env)), here, some: here || projectKeys(env).some((key) => off(stateFile(key, env))) };
}

export type MemoryChoice = 'on' | 'without' | 'off';

/** What the person chose for the curator of the project of `cwd`. */
export function memoryChoice(cwd: string, env: NodeJS.ProcessEnv = process.env): MemoryChoice {
  const { key } = lookupProject(cwd, env);
  if (readState(stateFile(key, env)).off === true || readState(everywhereFile(env)).off === true) return 'off';
  return historyState(key, env).without ? 'without' : 'on';
}

/**
 * The person's choice in the menu, where its words say what is read: "on" from there is also their being told. It gives no
 * yes to an account billed by use, which only `--on` does. True when something could have been kept and was deleted.
 */
export function chooseMemory(choice: MemoryChoice, cwd: string, env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): boolean {
  if (choice === 'off') return setAutoReview(false, cwd, env, false, true);
  const { key } = lookupProject(cwd, env);
  const file = stateFile(key, env);
  const state = readState(file);
  if (state.off === true) writeJsonAtomic(file, { ...state, off: undefined });
  const history = historyState(key, env);
  const off = readState(everywhereFile(env)).off === true;
  if (choice === 'on') {
    writeHistoryState(key, env, { told: history.told ?? now.getTime(), off });
    return false;
  }
  writeHistoryState(key, env, { ...history, off, without: true });
  forgetHistory(key, env);
  return history.told !== undefined;
}

/**
 * Whether the line about the conversations is to be shown now, which marks the person as told: they count from here. Only
 * ever asked where a person reads it (ADR 0026, note of 2026-12-28, section 4).
 */
export function consent(cwd: string, env: NodeJS.ProcessEnv, now: Date): boolean {
  const { key } = lookupProject(cwd, env);
  const history = historyState(key, env);
  if (history.told !== undefined || history.without || memoryChoice(cwd, env) === 'off') return false;
  writeHistoryState(key, env, { told: now.getTime() });
  return true;
}

/** What a run came to, for the person: what waits for them is said apart. */
export function wording(said: Said, texts: MenuTexts['memory']): Message {
  if ('failed' in said) return texts.reviewFailed(said.failed);
  return 'billed' in said ? texts.reviewBilled(said.billed) : texts.reviewed(said);
}

/** What the next start says of the last review, once. */
export function takeMessage(cwd: string, env: NodeJS.ProcessEnv = process.env): Said | undefined {
  const file = stateFile(lookupProject(cwd, env).key, env);
  const { say, ...rest } = readState(file);
  if (typeof say !== 'object') return undefined;
  writeJsonAtomic(file, rest);
  return say;
}

export interface ReviewOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
  /** It runs by itself: the triggers, the day, the switch and the price hold. What it may do is the same when a person starts it. */
  auto: boolean;
  /** Asked only when there is something to send. */
  reviewer: () => Caller | Promise<Caller>;
  /** Whether what the reviewer uses is a plan of fixed price: without one, nothing starts by itself unless a person said so. */
  fixedPrice: (caller: Caller) => boolean;
  /** Takes the lock file, for as long as the returned function is not called; it throws when another holds it. */
  lock: (file: string) => () => void;
  /** A team whose quota limit says stop. */
  overQuota?: boolean;
  ask?: typeof askReviewer;
  askCurator?: typeof askCurator;
}

/** Why a run did nothing. `notes`: rein reads no note in the folder, which who calls says. */
export type NotRun = 'notes' | 'off' | 'ci' | 'quota' | 'today' | 'few' | 'billed' | 'running' | 'often';

export type ReviewResult = { ran: false; why: NotRun } | { ran: true; said: Said; plan?: Plan };

/** Whether a run did something a person is to know of; that it cost is one. */
const tells = ({ added, changed, replaced, discarded, left, usd = 0 }: ReviewFigures): boolean => added + changed + replaced + discarded + left + usd > 0;

const figures = (plan: Plan, id: string | undefined, usd: number, shown: boolean, switchOff: boolean): ReviewFigures => ({
  added: plan.added.length,
  changed: plan.merged.length,
  replaced: plan.replaced.length,
  ...(plan.replaced.length ? { names: plan.replaced } : {}),
  discarded: plan.discarded.length + plan.known.length,
  left: plan.left.length,
  ...(id ? { undo: id } : {}),
  ...(usd >= 0.005 ? { usd } : {}),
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

/** Whether something waits for the curator: what a review left, or a fact that is to check. git is asked last. */
function anyToLook(memory: Memory, state: State, now: Date): boolean {
  if (newWords(memory.key, memory.env, memory.repository ?? memory.folder) >= TRIGGER_CHARS) return true;
  const { looked = [] } = state;
  if (leftItems(memory, leftFacts(memory.folder, memory.key, memory.env), looked).length) return true;
  const today = now.toISOString().slice(0, 10);
  if (state.factsAt === today) return false;
  if (factItems(memory, looked, now).length) return true;
  const file = stateFile(memory.key, memory.env);
  writeJsonAtomic(file, { ...readState(file), factsAt: today });
  return false;
}

/** The candidates a review by itself would read. One of a member on another program is never sent by itself, so it calls for no review. */
const unread = (folder: string, state: State): FactFile[] => listCandidates(folder).filter((candidate) => !isLeft(state.waiting, candidate) && !candidate.note.program);

/** How many texts a run would look at. */
const waitingCount = (memory: Memory, state: State, now: Date): number =>
  unread(memory.folder, state).length + leftItems(memory, leftFacts(memory.folder, memory.key, memory.env), state.looked ?? []).length + factItems(memory, state.looked ?? [], now).length;

/**
 * Whether a run by itself stops here, as its account may be billed by use and no person said yes (ADR 0026, note of
 * 2026-12-28). A start then says how many wait, at most every 14 days.
 */
async function waitsForYes(memory: Memory, caller: () => Promise<Caller>, fixedPrice: (caller: Caller) => boolean, now: Date): Promise<boolean> {
  const { key, env } = memory;
  const file = stateFile(key, env);
  const state = readState(file);
  if (state.off === false || readState(everywhereFile(env)).off === false) return false;
  // One that cannot be made is said by the call that needs it.
  const asked = await caller().catch(() => undefined);
  if (!asked || fixedPrice(asked)) return false;
  const count = waitingCount(memory, state, now);
  const since = now.getTime() - Date.parse(state.billedAt ?? '');
  const tell = count > 0 && (Number.isNaN(since) || since >= TRIGGER_DAYS * DAY_MS);
  writeJsonAtomic(file, { ...state, day: now.toISOString().slice(0, 10), ...(tell ? { say: { billed: count }, billedAt: now.toISOString() } : {}) });
  return true;
}

/** The most runs a day started from inside a session: rein cannot tell a person who typed there from the model. It limits cost and accidents, and is no wall. */
export const MAX_ASKED = 3;

const askedToday = ({ asked }: State, now: Date): number => (asked?.day === now.toISOString().slice(0, 10) ? asked.count : 0);

/** Why a run that somebody started does not go on. */
function refused(file: string, { overQuota }: Pick<ReviewOptions, 'overQuota'>, env: NodeJS.ProcessEnv, now: Date): NotRun | undefined {
  if (overQuota) return 'quota';
  if (insideSession(env) && askedToday(readState(file), now) >= MAX_ASKED) return 'often';
  return undefined;
}

/** Counts a run that a session starts. */
export function countAsked(key: string, env: NodeJS.ProcessEnv, now: Date): void {
  const file = stateFile(key, env);
  const state = readState(file);
  writeJsonAtomic(file, { ...state, asked: { day: now.toISOString().slice(0, 10), count: askedToday(state, now) + 1 } });
}

/** Whether a run somebody asks for in the panel would start now, in one word (`/curate`). `running`: another holds the lock. */
export function askedRun(cwd: string, env: NodeJS.ProcessEnv, now: Date, { overQuota, running }: { overQuota: boolean; running: () => boolean }): CurateAnswer {
  if (overQuota) return 'quota';
  const { key } = lookupProject(cwd, env);
  const state = readState(stateFile(key, env));
  if (insideSession(env) && askedToday(state, now) >= MAX_ASKED) return 'often';
  if (running()) return 'running';
  const folder = notesFolder({ cwd, options: {} }, env);
  if (notesProblem(folder)) return 'nothing';
  const repository = factRoot(folder, cwd);
  // What the person said since the last run waits too.
  return waitingCount({ folder, key, env, repository }, state, now) || (repository !== undefined && newWords(key, env, repository) > 0) ? 'started' : 'nothing';
}

/** What the first start of a project in a terminal says, once: that rein looks after its memory, and the switch. False where it is off. */
export function introduce(cwd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const file = stateFile(lookupProject(cwd, env).key, env);
  const state = readState(file);
  if (state.introduced || state.off || readState(everywhereFile(env)).off) return false;
  writeJsonAtomic(file, { ...state, introduced: true });
  return true;
}

/** Why a run by itself does not start now; undefined when it does. */
function notDue(memory: Memory, { overQuota }: Pick<ReviewOptions, 'overQuota'>, now: Date): NotRun | undefined {
  const { folder, key, env } = memory;
  const state = readState(stateFile(key, env));
  const everywhere = readState(everywhereFile(env));
  if (state.off || everywhere.off) return 'off';
  if (env.CI) return 'ci';
  if (overQuota) return 'quota';
  if (state.day === now.toISOString().slice(0, 10)) return 'today';
  const counts = unread(folder, state);
  const old = counts.some((candidate) => now.getTime() - Date.parse(candidate.note.modified) > TRIGGER_DAYS * DAY_MS);
  return counts.length >= TRIGGER_COUNT || old || anyToLook(memory, state, now) ? undefined : 'few';
}

/** Whether a review by itself would run now: asked before a process is started for one. */
export function reviewDue(cwd: string, env: NodeJS.ProcessEnv, now: Date, overQuota?: boolean): boolean {
  const { key } = lookupProject(cwd, env);
  // With no candidate, no fact and no word of the person there is nothing to look after.
  if (!mayHaveNotes(cwd, env, INBOX) && !mayHaveNotes(cwd, env, FACTS) && !isRead(historyState(key, env))) return false;
  const folder = notesFolder({ cwd, options: {} }, env);
  if (notesProblem(folder)) return false;
  return notDue({ folder, key, env, repository: factRoot(folder, cwd) }, { overQuota }, now) === undefined;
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

/** Adds what a call cost to its month. */
function addCost(file: string, now: Date, usd: number | undefined): void {
  if (!usd) return;
  const state = readState(file);
  const month = now.toISOString().slice(0, 7);
  writeJsonAtomic(file, { ...state, usd: { ...state.usd, [month]: (state.usd?.[month] ?? 0) + usd } });
}

/** A candidate written to replace a fact is never added beside it. */
const asReplacement = (decision: Decision, look: Look | undefined): Decision =>
  look && 'replaces' in look && decision.outcome === 'create' ? { ...decision, outcome: 'replace', fact: look.replaces } : decision;

/** Keeps which candidates of `looks` replace a fact, and adds to `looks` those of a run whose review failed. */
function keepReplaces(file: string, folder: string, looks: Pass['looks']): void {
  const state = readState(file);
  const replaces: NonNullable<State['replaces']> = {};
  for (const candidate of listCandidates(folder)) {
    const { name } = candidate;
    const hash = factHash(candidate.text);
    const look = looks.get(name);
    const kept = state.replaces?.[name];
    if (look && 'replaces' in look) replaces[name] = { hash, fact: look.replaces };
    else if (!look && kept?.hash === hash && !isLeft(state.waiting, candidate)) {
      replaces[name] = kept;
      looks.set(name, { replaces: kept.fact });
    }
  }
  if (state.replaces || Object.keys(replaces).length) writeJsonAtomic(file, { ...state, replaces });
}

/** The curator's part of a run, before the review: nothing when no item waits for it. */
interface FirstLook {
  caller: () => Promise<Caller>;
  /** The same one, of a run that may have nothing to send. */
  asks: () => Promise<Caller>;
  progress: Progress;
  now: Date;
  ask?: typeof askCurator;
  envValues: readonly string[];
}

/** What the person said that this run reads. It throws where no call can be made, which the run then says. */
async function words({ key, env, repository }: Memory, who: Personal, { asks, envValues }: FirstLook): Promise<RunWords | undefined> {
  if (repository === undefined || !isRead(historyState(key, env))) return undefined;
  const caller = await asks();
  try {
    return wordsForRun(key, caller, repository, who, envValues);
  } catch {
    // Files of words that cannot be read or written: the run goes on with what the memory has.
    return undefined;
  }
}

/** What the curator read in a run: its items, and how many messages of the person where conversations are read. */
interface Had {
  items: readonly Item[];
  messages?: number;
}

async function lookFirst(memory: Memory, who: Personal, first: FirstLook): Promise<{ looks: Pass['looks']; failed?: string; usd?: number; had?: Had }> {
  const { caller, progress, now, ask, envValues } = first;
  const { folder, key, env, repository } = memory;
  const file = stateFile(key, env);
  const { looked = [] } = readState(file);
  // An item whose text holds a value of the project's .env is left out, as a key-bearing one is (inside sendableItems, before its slice, so a left-out item takes no turn).
  // A candidate from the person's words is theirs: another run may be of another account.
  const mine = heardOf(key, env);
  const left = leftFacts(folder, key, env).filter(({ candidate }) => !isFromWords(candidate, mine));
  const items = [...leftItems(memory, left, looked, envValues), ...factItems(memory, looked, now, envValues)].slice(0, MAX_PROPOSALS);
  dropOldWords(key, env, now);
  let heard: RunWords | undefined;
  let noCall: string | undefined;
  try {
    heard = await words(memory, who, first);
  } catch (err) {
    noCall = (err as Error).message;
  }
  const said = heard?.said ?? [];
  if (repository === undefined || (!items.length && !said.length)) {
    heard?.done();
    if (noCall === undefined) return { looks: new Map(), had: { items: [], ...(heard ? { messages: 0 } : {}) } };
    progress.noLook();
    writeJsonAtomic(file, { ...readState(file), noLook: { day: now.toISOString().slice(0, 10), why: noCall } });
    return { looks: new Map(), failed: noCall };
  }
  // The day is taken before the call: a run that dies is not tried again today.
  const day = now.toISOString().slice(0, 10);
  writeJsonAtomic(file, { ...readState(file), day });
  /** Said on the panel's line now, and by `rein memory status` until a later run looks. */
  const keepWhy = (why: string | undefined): void => {
    if (why) progress.noLook();
    writeJsonAtomic(file, { ...readState(file), noLook: why ? { day, why } : undefined });
  };
  let pass: Pass;
  try {
    // Only a run loads it.
    const { curatorPass } = await import('./curator-pass.js');
    // Before the account, so that one that cannot be used is seen too.
    progress.look(items.length + said.length);
    pass = await curatorPass({ ...memory, repository }, items, who, { caller: await caller(), now, ask, dealt: progress.dealt, envValues, said });
  } catch (err) {
    // The review goes on with what is there.
    keepWhy((err as Error).message);
    return { looks: new Map(), failed: (err as Error).message };
  }
  // One that never began read nothing.
  if (!pass.failed || pass.looked.length) heard?.done();
  addCost(file, now, pass.usd);
  progress.cost(pass.usd);
  keepWhy(pass.failed);
  const state = readState(file);
  writeJsonAtomic(file, { ...state, looked: [...(state.looked ?? []), ...pass.looked].slice(-MAX_LOOKED), drops: { ...state.drops, ...pass.drops } });
  return { looks: pass.looks, failed: pass.failed, usd: pass.usd, ...(!pass.failed || pass.looked.length ? { had: { items, ...(heard ? { messages: said.length } : {}) } } : {}) };
}

/** How much a run read, each note once: the curator may look at one that the review reads too. */
function lookedAt(candidates: readonly FactFile[], had: Had | undefined): NonNullable<ReviewFigures['looked']> {
  const items = had?.items ?? [];
  const notes = new Set([...candidates.map(({ name }) => name), ...items.filter((item) => item.kind === 'candidate').map((item) => item.file.name)]);
  return { notes: notes.size, facts: items.filter((item) => item.kind === 'fact').length, ...(had?.messages === undefined ? {} : { messages: had.messages }) };
}

/** Runs the curator and then one review of the project of `cwd`, or says why not. */
export async function runReview(options: ReviewOptions): Promise<ReviewResult> {
  const { cwd, env = process.env, now = new Date(), auto } = options;
  const { root, key } = lookupProject(cwd, env);
  const folder = notesFolder({ cwd, options: {} }, env);
  const problem = notesProblem(folder);
  if (problem) return { ran: false, why: 'notes' };
  const file = stateFile(key, env);
  const memory: Memory = { folder, key, env, repository: factRoot(folder, cwd) };
  const { repository } = memory;
  const due = (): NotRun | undefined => (auto ? notDue(memory, options, now) : refused(file, options, env, now));
  const early = due();
  if (early) return { ran: false, why: early };
  let release: () => void;
  try {
    mkdirSync(reviewDir(key, env), { recursive: true });
    release = options.lock(join(reviewDir(key, env), 'review.lock'));
  } catch {
    return { ran: false, why: 'running' };
  }
  const progress = progressOf(key, env);
  try {
    // Again under the lock: another may have just run.
    const late = due();
    if (late) return { ran: false, why: late };
    moveSubjects(folder);
    const who = thisMachine(root);
    // Before anything is sent, the exact values of the project's .env that the vault withholds from a session.
    // Loaded only inside a run (it reads the .env), so a plain start stays light.
    const { envSecretValues } = await import('../egress-secrets.js');
    const envValues = envSecretValues(cwd);
    // One caller for both calls, made when the first has something to send.
    let made: Promise<Caller> | undefined;
    const asks = async (): Promise<Caller> => (made ??= Promise.resolve(options.reviewer()));
    let counted = false;
    const callerOnce = async (): Promise<Caller> => {
      // Only a run with something to send counts.
      if (!counted && !auto && insideSession(env)) countAsked(key, env, now);
      counted = true;
      return asks();
    };
    if (auto && (await waitsForYes(memory, callerOnce, options.fixedPrice, now))) return { ran: false, why: 'billed' };
    const reviewOnce = async (prompt: string): Promise<Reviewed> => {
      progress.review();
      return (options.ask ?? askReviewer)(await callerOnce(), prompt);
    };
    const day = now.toISOString().slice(0, 10);
    const { looks, failed: noLook, usd: lookUsd = 0, had } = await lookFirst(memory, who, { caller: callerOnce, asks, progress, now, ask: options.askCurator, envValues });
    keepReplaces(file, folder, looks);
    const state = readState(file);
    const left: Plan['left'] = [];
    const mine = heardOf(key, env);
    /** What holds a key, a value of the project's .env, or something personal is never sent; nor what came from the person's words. */
    const sendable = (candidate: FactFile): boolean => {
      if (isFromWords(candidate, mine)) {
        left.push({ id: candidate.name, why: 'it is from what the person said', code: { code: 'heard' } });
        return false;
      }
      if (keyLine(candidate.text) !== undefined || holdsEnvValue(candidate.text, envValues)) {
        left.push({ id: candidate.name, why: 'it holds what looks like a key', code: { code: 'key' } });
        return false;
      }
      const personal = personalLine(candidate.text, who);
      if (!personal) return true;
      left.push({ id: candidate.name, why: `line ${personal.line} holds ${personal.what}`, code: { code: 'personal' } });
      return false;
    };
    // One of a member on another program is never sent: it waits for the person from the start.
    const others = listCandidates(folder).filter((candidate) => candidate.note.program && !isLeft(state.waiting, candidate));
    const candidates = listCandidates(folder)
      .filter((candidate) => !(isLeft(state.waiting, candidate) && !looks.has(candidate.name)) && !candidate.note.program)
      .filter(sendable)
      // What the curator looked at is judged in the same run.
      .toSorted((a, b) => Number(looks.has(b.name)) - Number(looks.has(a.name)))
      .slice(0, BATCH);
    // The day is taken before the call: a review that dies is not tried again today.
    // Read again: `--off` may have been given while the curator looked.
    writeJsonAtomic(file, { ...readState(file), day });
    const facts = factsOf(folder, key, env).accepted.filter((fact) => !personalLine(fact.text, who) && !holdsEnvValue(fact.text, envValues));
    const checks = checksOf(candidates, repository);
    let decisions: Decision[] = [];
    let usd = lookUsd;
    try {
      const reviewed = candidates.length ? await reviewOnce(reviewPrompt({ candidates, facts, checks, who, looks, envValues })) : undefined;
      decisions = reviewed?.decisions ?? [];
      addCost(file, now, reviewed?.usd);
      usd += reviewed?.usd ?? 0;
      progress.cost(reviewed?.usd);
      if (noLook && !candidates.length) throw new Error(noLook);
    } catch (err) {
      const failed = { failed: (err as Error).message };
      writeJsonAtomic(file, { ...readState(file), say: failed });
      return { ran: true, said: failed };
    }
    const still = stillSent(folder, candidates, facts, decisions.map((decision) => asReplacement(decision, looks.get(decision.id))));
    const byHand = keptByHand(key, env);
    const plan = planReview({
      folder, candidates, facts, decisions: still.decisions, now, auto: true, who,
      passes: (note) => !toCheck([note], repository, now).has(note.name),
      replaceable: (fact) => !byHand(fact) && repository !== undefined && fact.note.check !== undefined && committedCheck(repository, fact.note.check)?.found === false,
      unchecked: new Set([...checks].filter(([, result]) => !result).map(([name]) => name)),
    });
    plan.left.push(...left);
    const id = plan.changes.length ? keepCopies(key, plan, now, env) : undefined;
    writePlan(folder, plan, key, who, env);
    purgeDone(folder, now);
    // After two reviews taken back, the line names the switch too.
    const said: ReviewFigures = { ...figures(plan, id, usd, ignoreState(root) === 'tracked', (state.undone ?? 0) >= 2), looked: lookedAt(candidates, had) };
    const judged = new Map(plan.left.filter((one) => !still.changed.has(one.id)).map((one) => [one.id, one.code]));
    const byProgram = new Set(others.map((candidate) => candidate.name));
    const entry = (candidate: FactFile): string | Left | undefined => {
      const hash = factHash(candidate.text);
      if (byProgram.has(candidate.name)) return { hash, why: { code: 'program', program: candidate.note.program! }, read: false };
      if (!judged.has(candidate.name)) return isLeft(state.waiting, candidate) ? state.waiting![candidate.name] : undefined;
      const found = decisions.find((decision) => decision.id === candidate.name);
      // Without its words, which `why` holds cut and checked.
      const kept: Decision | undefined = found && { ...found };
      delete kept?.reason;
      // None of it with what looks like a key, as it is or once what does not show is taken out.
      const fields = Object.values(kept ?? {}).join('\n');
      const proposal = [fields, clean(fields)].some((text) => keyLine(text) !== undefined) ? undefined : kept;
      const target = facts.find((fact) => fact.name === proposal?.fact);
      return { hash, why: judged.get(candidate.name) ?? { code: 'unfit' }, read: found !== undefined, ...(proposal ? { proposal } : {}), ...(target ? { target: factHash(target.text) } : {}) };
    };
    const waiting = Object.fromEntries(listCandidates(folder).flatMap((candidate) => {
      const kept = entry(candidate);
      const look = looks.get(candidate.name);
      if (kept === undefined) return [];
      return [[candidate.name, look && 'drop' in look ? { ...leftOf(kept), look: look.drop } : kept]];
    }));
    // The user's own review says it as it ends.
    const { say, ...after } = readState(file);
    // A failure not told yet is of an earlier run: said after this one worked, it would read as this one's.
    const untold = typeof say === 'object' && !('failed' in say) ? { say } : {};
    writeJsonAtomic(file, { ...after, ...untold, waiting, reviews: (after.reviews ?? 0) + 1, known: (after.known ?? 0) + plan.known.length, ...(auto && tells(said) ? { say: said } : {}) });
    progress.end({ facts: said.added + said.replaced, discarded: said.discarded, left: waitingForPerson(folder, key, env) });
    return { ran: true, said, plan };
  } finally {
    // Said already where the run came to its end.
    progress.end();
    release();
  }
}
