/**
 * What a review left for the person (ADR 0026, note of 2026-12-28): which candidates are asked about, the file each
 * would become, planned once before the first question so that the bytes shown are the bytes written, and the writing
 * of the answers, under the review's lock and the project's.
 */
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { takeLock } from '../file-lock.js';
import { isUnder, tildePath } from '../file-place.js';
import { removeFile } from '../fs-util.js';
import type { MenuTexts } from '../menu-texts.js';
import type { Message } from '../message.js';
import { factRoot, keyLine, noteBody, noteFile, noteText, notesProblem, parsedNote, type Note } from '../notes.js';
import { lookupProject, mayHaveNotes, notesFolder } from '../project.js';
import { withProjectLock } from '../project-storage.js';
import { ignoreState } from '../storage.js';
import { clean } from '../shared/clean-text.js';
import { factHash, factsOf, recordByHand, reviewDir } from './accepted.js';
import { planReview, writePlan, type Change, type Decision, type Plan, type Why } from './apply.js';
import { leftDrops, leftFacts, noteJudged, waitingFacts, type Left } from './auto.js';
import { thisMachine, toCheck, type Personal } from './checks.js';
import { ARCHIVE, FACTS, type FactFile } from './facts.js';
import { heardOf, isFromWords } from './history-run.js';
import { freeName, INBOX, inboxDir, listCandidates } from './inbox.js';
import type { JudgeAnswer, JudgeAsked } from './judge-question.js';
import { fileAt, keepCopies, same } from './undo.js';

/** A fact's file as the person is shown it. */
export interface Shown {
  name: string;
  note: Note;
  body: string;
}

export interface Question {
  /** The candidate's name in the inbox, and the hash of its file as it was asked about. */
  id: string;
  hash: string;
  /** `key`: nothing of it is shown and it can only be deleted. `refused`: shown, but rein cannot write it as a fact. `drop`: a fact that loads, which the curator would take out; `id` is its name. */
  kind: 'offer' | 'key' | 'refused' | 'drop';
  /** The file that Keep writes; of `refused`, the candidate; of `drop`, the fact; none of `key`. */
  file?: Shown;
  /** What Keep writes; of `drop`, what Discard does. */
  changes: Change[];
  outcome: 'create' | 'merge' | 'replace';
  why: Why;
  /** Why the curator, which looked in the code, would drop it. */
  look?: string;
  /** It was taken from what the person said: their words, while they are kept. */
  heard?: { words?: string };
  /** Of `refused`: what rein says against it, or the size of its text. */
  against?: { why: string; bytes: number };
  read: boolean;
  /** Characters that do not show, taken out of what is written. */
  removed: number;
  /** The fact it replaces or changes, as it is now, and the piece a change takes out and puts in. */
  old?: Shown;
  change?: { find: string; put: string };
  /** The fact the review meant to change is not as it saw it: this would be a new one. */
  targetChanged?: boolean;
}

/** `text` with only what a person sees, and how many characters that took out. */
function cleaned(text: string): { text: string; removed: number } {
  const lines = text.replaceAll('\r\n', '\n');
  const out = clean(lines);
  return { text: out, removed: [...lines].length - [...out].length };
}

/** A fact with every value of it cleaned: a hidden character written as an escape in its front matter shows only once read. */
function cleanedFact(fact: FactFile): { fact: FactFile; removed: number } {
  let removed = 0;
  const value = (text: string): string => {
    const out = cleaned(text);
    removed += out.removed;
    return out.text;
  };
  const { note } = fact;
  const body = value(fact.body);
  return {
    fact: {
      ...fact,
      body,
      note: {
        ...note,
        description: value(note.description),
        ...(note.source === undefined ? {} : { source: value(note.source) }),
        ...(note.author === undefined ? {} : { author: value(note.author) }),
        ...(note.program === undefined ? {} : { program: value(note.program) }),
        ...(note.paths ? { paths: note.paths.map(value) } : {}),
        ...(note.check ? { check: { file: value(note.check.file), text: value(note.check.text) } } : {}),
      },
    },
    removed,
  };
}

/** Whether the file holds what looks like a key, as it is or once what does not show is taken out, which can put one together. */
const holdsKey = (raw: FactFile, shown: FactFile): boolean =>
  [raw.text, clean(raw.text), noteText(shown.note, shown.body)].some((text) => keyLine(text) !== undefined);

/** The curator's words, as they are shown: they are steered by the text they are about. */
function lookOf(words: string | undefined): string | undefined {
  const shown = cleaned(words ?? '').text;
  return shown && keyLine(shown) === undefined ? shown : undefined;
}

const shownAs = (name: string, text: string): Shown => ({ name, note: parsedNote(name, text), body: noteBody(text) });

interface Item {
  id: string;
  left: Left;
  fact: FactFile;
  decision: Decision;
  targetChanged?: boolean;
  /** What the review proposed could not be written, so it is offered as a new fact. */
  unfit?: boolean;
}

/** The decision that stands for what the review proposed, on what is accepted now. */
function decisionOf(left: Left, fact: FactFile, accepted: ReadonlyMap<string, FactFile>): { decision: Decision; targetChanged?: boolean } {
  const { proposal } = left;
  const id = fact.name;
  const plain = (text: string | undefined): string | undefined => (text === undefined ? undefined : clean(text));
  const asNew = { id, outcome: 'create' as const, ...(proposal?.name === undefined ? {} : { name: clean(proposal.name) }) };
  if (proposal?.outcome === 'create') return { decision: asNew };
  if (proposal?.outcome !== 'merge' && proposal?.outcome !== 'replace') return { decision: { id, outcome: 'create' } };
  const target = accepted.get(proposal.fact ?? '');
  // One the review was not given: said as a proposal that did not fit, by the plan.
  if (!target) return { decision: proposal, targetChanged: left.target !== undefined };
  if (left.target !== undefined && factHash(target.text) !== left.target) return { decision: asNew, targetChanged: true };
  const find = plain(proposal.find);
  const put = plain(proposal.with);
  return { decision: { ...proposal, ...(find === undefined ? {} : { find }), ...(put === undefined ? {} : { with: put }), ...(proposal.name === undefined ? {} : { name: clean(proposal.name) }) } };
}

/**
 * The questions about what a review of the project of `cwd` left, the oldest first. All the files that Keep writes come
 * of one plan, so no two take one name; a second proposal for one fact is left for the next time.
 */
export function questionsOf(cwd: string, folder: string, key: string, env: NodeJS.ProcessEnv, who: Personal, now: Date): Question[] {
  const accepted = new Map(factsOf(folder, key, env).accepted.map((one) => [one.name, one]));
  // Planned on clean text; `text` stays as the file is, which is what a change is checked against.
  const facts = [...accepted.values()].map((one) => cleanedFact(one).fact);
  const left = leftFacts(folder, key, env).map(({ candidate, left }) => {
    const { fact, removed } = cleanedFact(candidate);
    // In the file as it is, or written as an escape in its front matter: whichever finds more.
    return { candidate, left, fact, removed: Math.max(removed, cleaned(candidate.text).removed) };
  });
  const items: Item[] = left
    .filter(({ candidate, fact }) => !holdsKey(candidate, fact))
    .map(({ left, fact }) => ({ id: fact.name, left, fact, ...decisionOf(left, fact, accepted) }));
  const repository = factRoot(folder, cwd);
  const plan = (): Plan =>
    planReview({
      folder,
      candidates: items.map((item) => item.fact),
      facts,
      decisions: items.map((item) => item.decision),
      now,
      auto: false,
      who,
      passes: (note) => !toCheck([note], repository, now).has(note.name),
      // The person decides of a personal line: the question marks it.
      allowPersonal: () => true,
    });
  let planned = plan();
  // What cannot be written as proposed is offered as a new fact, planned with all the others again; a new one with the
  // name the review chose is offered again under its own.
  const unfit = planned.left.filter((one) => one.code?.code === 'unfit' || one.code?.code === 'key' || one.code?.code === 'long');
  const asProposed = (decision: Decision): boolean => decision.outcome !== 'create' || decision.name !== undefined;
  const retried = items.filter((item) => asProposed(item.decision) && unfit.some((one) => one.id === item.id));
  if (retried.length) {
    for (const item of retried) Object.assign(item, { decision: { id: item.id, outcome: 'create' }, unfit: true });
    planned = plan();
  }
  const refused = new Map(planned.left.map((one) => [one.id, one]));
  const mine = heardOf(key, env);
  return left.flatMap(({ candidate, left, fact, removed }): Question[] => {
    const look = lookOf(left.look);
    const words = mine[factHash(candidate.text)]?.words;
    const base = { ...(look ? { look } : {}), ...(isFromWords(candidate, mine) ? { heard: words === undefined ? {} : { words: cleaned(words).text } } : {}), id: candidate.name, hash: factHash(candidate.text), changes: [], outcome: 'create' as const, why: left.why, read: left.read, removed };
    const item = items.find((one) => one.id === candidate.name);
    if (!item) return [{ ...base, kind: 'key', why: { code: 'key' } }];
    const no = refused.get(item.id);
    // Another proposal for the same fact is asked first: this one waits, to be planned on what is there then.
    if (no?.code?.code === 'twice') return [];
    // `key` here is of the proposal, not of the candidate: a key in that one has a screen of its own.
    const why: Why = item.unfit || ['unfit', 'twice', 'key'].includes(left.why.code) ? { code: 'unfit' } : left.why;
    if (no) return [{ ...base, kind: 'refused', why: no.code ?? why, against: { why: no.why, bytes: Buffer.byteLength(fact.body) }, file: { name: fact.name, note: fact.note, body: fact.body } }];
    const changes = planned.changes.filter((change) => change.of === item.id);
    const written = changes.findLast((change) => change.path.startsWith('facts/') && change.after !== null)!;
    const outcome = item.decision.outcome as Question['outcome'];
    const target = outcome === 'create' ? undefined : accepted.get(item.decision.fact!);
    const old = target ? cleanedFact(target).fact : undefined;
    return [{
      ...base,
      kind: 'offer',
      why,
      outcome,
      changes,
      file: shownAs(written.path.slice('facts/'.length, -'.md'.length), written.after!),
      ...(old ? { old: { name: old.name, note: old.note, body: old.body } } : {}),
      ...(outcome === 'merge' ? { change: { find: item.decision.find!, put: item.decision.with ?? '' } } : {}),
      ...(item.targetChanged ? { targetChanged: true } : {}),
    }];
  });
}

/** The questions about the facts the curator would drop. One that an answer to `others` would change waits for the next time. */
export function dropQuestions(folder: string, key: string, env: NodeJS.ProcessEnv, others: readonly Question[]): Question[] {
  const planned = new Set(others.flatMap((one) => one.changes.map((change) => change.path)));
  return leftDrops(folder, key, env)
    .filter(({ fact }) => !planned.has(`${FACTS}/${fact.name}.md`))
    .map(({ fact: raw, reason }): Question => {
      const { fact, removed } = cleanedFact(raw);
      const taken = (name: string): boolean => planned.has(`${ARCHIVE}/${name}.md`) || fileAt(folder, `${ARCHIVE}/${name}.md`) !== null;
      const look = lookOf(reason);
      return {
        id: raw.name,
        hash: factHash(raw.text),
        kind: 'drop',
        outcome: 'create',
        why: { code: 'silent' },
        ...(look ? { look } : {}),
        read: true,
        removed,
        file: { name: fact.name, note: fact.note, body: fact.body },
        changes: [
          { path: `${ARCHIVE}/${freeName(raw.name, taken)}.md`, before: null, after: raw.text },
          { path: `${FACTS}/${raw.name}.md`, before: raw.text, after: null },
        ],
      };
    });
}

/** `delete` is of a file with a key; `discard` keeps the candidate 90 days in `inbox/done/`. */
export interface Answered {
  question: Question;
  answer: 'keep' | 'discard' | 'delete';
}

export interface Written {
  kept: number;
  discarded: number;
  /** Some were candidates, which stay for a while in `inbox/done/`. */
  filed: boolean;
  /** Those whose answer was not applied: their files changed while the question was open. */
  changed: string[];
  /** The name `rein memory undo` takes for what was kept. */
  undo?: string;
}

const reviewLock = (key: string, env: NodeJS.ProcessEnv): string => join(reviewDir(key, env), 'review.lock');

/** The review's lock, or undefined while a review holds it. */
function holdReview(key: string, env: NodeJS.ProcessEnv): (() => void) | undefined {
  mkdirSync(reviewDir(key, env), { recursive: true });
  try {
    return takeLock(reviewLock(key, env), () => new Error('a memory review is running'), { timeoutMs: 0, staleMs: 10_000 });
  } catch {
    return undefined;
  }
}

/** Whether a review of the project runs now: then nothing is asked, as nothing could be written. */
export function reviewRuns(key: string, env: NodeJS.ProcessEnv): boolean {
  const release = holdReview(key, env);
  release?.();
  return !release;
}

/** Whether `answer` can still be applied: the candidate is the one that was shown and each file is as the plan read it. */
function stillHolds(folder: string, { question, answer }: Answered, candidates: ReadonlyMap<string, FactFile>): boolean {
  const candidate = candidates.get(question.id);
  if (question.kind !== 'drop' && (!candidate || factHash(candidate.text) !== question.hash)) return false;
  return (question.kind !== 'drop' && answer !== 'keep') || question.changes.every(({ path, before }) => {
    const there = fileAt(folder, path);
    return there !== undefined && same(there, before);
  });
}

/**
 * Writes the answers of one run, as one entry for `rein memory undo`. Undefined while a review runs: then none is
 * applied. The two locks are taken only here, the review's first, so none is held while a question is open.
 */
export function writeAnswers(folder: string, key: string, env: NodeJS.ProcessEnv, who: Personal, answers: readonly Answered[], now: Date): Written | undefined {
  const release = holdReview(key, env);
  if (!release) return undefined;
  try {
    return withProjectLock(key, env, () => {
      const candidates = new Map(listCandidates(folder).map((one) => [one.name, one]));
      const applied = answers.filter((one) => stillHolds(folder, one, candidates));
      const drops = applied.filter((one) => one.question.kind === 'drop');
      const judged = applied.filter((one) => one.question.kind !== 'drop');
      const kept = judged.filter((one) => one.answer === 'keep');
      const dropped = drops.filter((one) => one.answer === 'discard');
      const of = (outcome: Question['outcome']): string[] => kept.filter((one) => one.question.outcome === outcome).map((one) => one.question.file!.name);
      const plan: Plan = {
        changes: [...kept, ...dropped].flatMap((one) => one.question.changes),
        added: of('create'),
        merged: of('merge'),
        replaced: of('replace'),
        discarded: applied.filter((one) => one.answer !== 'keep').map((one) => one.question.id),
        known: [],
        left: [],
        closed: judged.filter((one) => one.answer !== 'delete').map((one) => one.question.id),
      };
      const undo = plan.changes.length ? keepCopies(key, plan, now, env, true) : undefined;
      writePlan(folder, plan, key, who, env);
      const written = plan.changes.flatMap(({ path, after }) => (after !== null && path.startsWith('facts/') ? [[path.slice('facts/'.length, -'.md'.length), factHash(after)] as const] : []));
      // A fact the person wants to stay is theirs from then on: no review changes it by itself.
      const stays = drops.filter((one) => one.answer === 'keep').map(({ question }) => [question.id, question.hash] as const);
      recordByHand(key, new Map([...written, ...stays]), env);
      // A key stays in no copy.
      for (const one of applied) if (one.answer === 'delete') removeFile(noteFile(inboxDir(folder), one.question.id));
      const stayed = stays.map(([name]) => name);
      const told = { day: now.toISOString().slice(0, 10), count: undo ? kept.length + dropped.length : 0, undo: undo ? [undo] : [], ...(stayed.length ? { stayed } : {}) };
      noteJudged(
        key,
        judged.map((one) => one.question.id),
        drops.map((one) => one.question.id),
        undo || stayed.length ? told : undefined,
        env,
      );
      return {
        kept: applied.filter((one) => one.answer === 'keep').length,
        discarded: applied.filter((one) => one.answer !== 'keep').length,
        filed: judged.length > 0,
        changed: answers.filter((one) => !applied.includes(one)).map((one) => one.question.id),
        ...(undo ? { undo } : {}),
      };
    });
  } finally {
    release();
  }
}

export interface JudgeIo {
  texts: MenuTexts['memory'];
  show(message: Message): void | Promise<void>;
  /** Left out: nobody to ask. */
  ask?: (asked: JudgeAsked) => Promise<JudgeAnswer>;
}

/** What is said after the answers: how many of each, how to take back what was kept, and where the rest is. */
async function summed(io: JudgeIo, written: Written, waiting: number, folder: string): Promise<void> {
  const t = io.texts.judge;
  for (const name of written.changed) await io.show({ mark: 'attention', title: t.changed(keyLine(name) === undefined ? name : t.noName), text: [t.changedText] });
  await io.show({
    mark: 'done',
    title: t.summary(written.kept, written.discarded, waiting),
    next: [
      ...(written.undo ? [{ say: t.undo, commands: [`rein memory undo ${written.undo}`] }] : []),
      // A sentence with nothing to type, between the two that have a command.
      ...(written.filed ? [{ say: t.gone(tildePath(join(folder, INBOX, 'done'), homedir())), commands: [] }] : []),
      ...(waiting ? [{ say: t.seeWaiting, commands: ['rein memory'] }] : []),
    ],
  });
}

/**
 * Asks a person about what a review left, one screen each, and writes the answers at the end, those given before Esc or
 * Ctrl+C too. True when they cancelled.
 */
export async function judgeLeft(cwd: string, env: NodeJS.ProcessEnv, io: JudgeIo, now: Date = new Date()): Promise<boolean> {
  if (!io.ask || (!mayHaveNotes(cwd, env, INBOX) && !mayHaveNotes(cwd, env, FACTS))) return false;
  const folder = notesFolder({ cwd, options: {} }, env);
  if (notesProblem(folder)) return false;
  const { root, key } = lookupProject(cwd, env);
  if (!waitingFacts(folder, key, env)) return false;
  const t = io.texts.judge;
  if (reviewRuns(key, env)) {
    await io.show({ mark: 'attention', title: t.running, next: [{ say: t.runningNext, commands: ['rein memory'] }] });
    return false;
  }
  const who = thisMachine(root);
  const left = questionsOf(cwd, folder, key, env, who, now);
  const questions = [...left, ...dropQuestions(folder, key, env, left)];
  if (!questions.length) return false;
  const seen = ignoreState(root) === 'tracked' && isUnder(root, folder);
  const answers: Answered[] = [];
  let stopped: JudgeAnswer | undefined;
  for (const [i, question] of questions.entries()) {
    const answer = await io.ask({ question, index: i + 1, total: questions.length, who, seen });
    if (answer === 'leave' || answer === 'cancel') {
      stopped = answer;
      break;
    }
    if (answer !== 'later') answers.push({ question, answer });
  }
  const written = answers.length ? writeAnswers(folder, key, env, who, answers, now) : { kept: 0, discarded: 0, filed: false, changed: [] };
  if (written) await summed(io, written, waitingFacts(folder, key, env), folder);
  else await io.show({ mark: 'attention', title: t.runningAtAnswer, next: [{ say: t.runningAtAnswerNext, commands: ['rein memory'] }] });
  return stopped === 'cancel';
}
