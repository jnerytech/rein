/**
 * What rein makes of a review's answer (ADR 0026, section 3): the reviewer only says what each candidate is, and rein
 * writes. It refuses what does not fit, and that candidate stays in the inbox. A review that runs by itself only adds a
 * fact, discards a candidate or marks one as already known.
 */
import { lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { removeFile, writeFileAtomic } from '../fs-util.js';
import { clean } from '../shared/clean-text.js';
import { keyLine, MAX_NOTE_BYTES, NOTE_NAME, noteText, oneLine, type Note } from '../notes.js';
import { factHash, recordAccepted } from './accepted.js';
import { ARCHIVE, FACTS, writeFactIndex, type FactFile } from './facts.js';
import { personalLine, type Personal } from './checks.js';
import { closeCandidate, freeName } from './inbox.js';

export const OUTCOMES = ['discard', 'create', 'merge', 'replace', 'known', 'leave'] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** What the reviewer says of one candidate. */
export interface Decision {
  id: string;
  outcome: Outcome;
  /** The new fact's name, of `create` and `replace`. */
  name?: string;
  /** The fact it merges into, replaces or repeats. */
  fact?: string;
  /** Of `merge`: the piece of the fact's text to replace, as it is, and what goes in its place. */
  find?: string;
  with?: string;
  reason?: string;
}

/** A file under the memory folder, `facts/<name>.md` or `archive/<name>.md`, as it was and as the review leaves it. */
export interface Change {
  path: string;
  before: string | null;
  after: string | null;
  /** The candidate it came of, in a plan. */
  of?: string;
}

/** Why a candidate stays for the person, as the question about it says it in their language (`rein memory`). */
export type Why =
  | { code: 'key' | 'personal' | 'discard' | 'change' | 'silent' | 'long' | 'unfit' | 'twice' }
  | { code: 'known'; fact: string }
  | { code: 'unchecked'; file: string }
  /** The review's own words, or the program of the member that wrote it. */
  | { code: 'said'; words: string }
  /** From what the person said, and nothing but their words shows it. */
  | { code: 'heard' }
  | { code: 'program'; program: string }
  /** Left before reasons were kept. */
  | { code: 'old' };

export interface Plan {
  changes: Change[];
  added: string[];
  merged: string[];
  replaced: string[];
  discarded: string[];
  known: string[];
  /** The candidates that stay, and why: `why` in words of the review's report, `code` for the question to the person. */
  left: { id: string; why: string; code?: Why }[];
  /** The candidates that were dealt with. */
  closed: string[];
}

export interface PlanInput {
  folder: string;
  candidates: readonly FactFile[];
  /** The facts the review was given: accepted ones only. */
  facts: readonly FactFile[];
  decisions: readonly Decision[];
  now: Date;
  /** It runs by itself: nobody is there to be asked. */
  auto: boolean;
  who: Personal;
  /** Whether rein's own check of the note passes now. */
  passes: (note: Note) => boolean;
  /** The candidates whose check rein could not make: none of them is discarded, as its text was not looked for. */
  unchecked?: ReadonlySet<string>;
  /** By itself: whether a fact may be replaced with no person, as its own check fails now and no person kept it. */
  replaceable?: (fact: FactFile) => boolean;
  /** Of a review the user started: their yes to a line with something personal. */
  allowPersonal?: (id: string, line: number, what: string) => boolean;
}

const isFactName = (name: string): boolean => NOTE_NAME.test(name) && !name.includes('_') && name.length <= 80;

class Refused extends Error {
  constructor(
    message: string,
    readonly code: Why,
  ) {
    super(message);
  }
}
const refuse = (why: string, code?: Why): never => {
  throw new Refused(why, code ?? { code: 'unfit' });
};

/** The review's words about one candidate: the model's go to a terminal, and are steered by the text they are about. */
function wordsOf(reason: string | undefined): string {
  const words = oneLine(clean(reason ?? '')).slice(0, 200);
  return keyLine(words) === undefined ? words : '';
}

/** Works out the files a review changes; writes nothing. */
export function planReview(input: PlanInput): Plan {
  const { folder, now, auto, who } = input;
  const plan: Plan = { changes: [], added: [], merged: [], replaced: [], discarded: [], known: [], left: [], closed: [] };
  const facts = new Map(input.facts.map((fact) => [fact.name, fact]));
  const onDisk = (path: string): boolean => lstatSync(join(folder, path), { throwIfNoEntry: false }) !== undefined;
  const planned = (path: string): boolean => plan.changes.some((change) => change.path === path);
  // A name is never taken twice, nor over a file rein was not given: one may wait there for the user's yes.
  const free = (dir: string, name: string): string => freeName(name, (name) => onDisk(`${dir}/${name}.md`) || planned(`${dir}/${name}.md`));
  /** A fact the review may change: one it was given, that no earlier decision of this answer touched. */
  const given = (name: string | undefined): FactFile => {
    const fact = name === undefined ? undefined : facts.get(name);
    if (!fact) return refuse('the review names a fact it was not given');
    return planned(`${FACTS}/${fact.name}.md`) ? refuse('the fact was already changed by this review', { code: 'twice' }) : fact;
  };
  const named = (name: string): string => (isFactName(name) ? name : refuse('the review gave a bad name'));
  const verified = (note: Note, was: string | undefined): { verified?: string } => {
    const at = note.check && input.passes(note) ? now.toISOString() : was;
    return at ? { verified: at } : {};
  };
  /** The text of a fact's file, unless it holds what rein does not write. */
  const fileOf = (id: string, note: Note, body: string): string => {
    const text = noteText(note, body);
    if (Buffer.byteLength(body) > MAX_NOTE_BYTES) refuse('the text would be too long', { code: 'long' });
    if (keyLine(text) !== undefined) refuse('it holds what looks like a key', { code: 'key' });
    const personal = personalLine(text, who);
    if (personal && (auto || !input.allowPersonal?.(id, personal.line, personal.what))) refuse(`line ${personal.line} holds ${personal.what}`, { code: 'personal' });
    return text;
  };
  /** A candidate as a new fact's note: its own text, author and source. */
  const created = (candidate: FactFile, name: string): string => {
    const { verified: _, ...note } = candidate.note;
    return fileOf(candidate.name, { ...note, name, ...verified(note, undefined) }, candidate.body);
  };

  /** One piece of a fact's text, replaced by the candidate's. */
  const merge = (id: string, decision: Decision): void => {
    if (auto) refuse('a change to a fact waits for the user: rein memory', { code: 'change' });
    const fact = given(decision.fact);
    const { find, with: put = '' } = decision;
    if (!find || fact.body.split(find).length !== 2) refuse('the piece to replace is not once in the fact');
    const body = fact.body.replace(find!, () => put);
    const note = { ...fact.note, modified: now.toISOString(), ...verified(fact.note, fact.note.verified) };
    plan.changes.push({ path: `${FACTS}/${fact.name}.md`, before: fact.text, after: fileOf(id, note, body) });
    plan.merged.push(fact.name);
  };
  /** The candidate in place of a fact, which goes to the archive. */
  const replace = (candidate: FactFile, decision: Decision): void => {
    const old = given(decision.fact);
    // That the new one passes is not enough: its writer chose both the text and the check.
    if (auto && !(input.replaceable?.(old) && candidate.note.check && input.passes(candidate.note))) refuse('replacing a fact waits for the user: rein memory', { code: 'change' });
    const name = named(decision.name ?? old.name);
    // The old one leaves its name free for the new one.
    const taken = name === old.name ? name : free(FACTS, name);
    const after = created(candidate, taken);
    plan.changes.push({ path: `${ARCHIVE}/${free(ARCHIVE, old.name)}.md`, before: null, after: old.text });
    if (taken !== old.name) plan.changes.push({ path: `${FACTS}/${old.name}.md`, before: old.text, after: null });
    plan.changes.push({ path: `${FACTS}/${taken}.md`, before: taken === old.name ? old.text : null, after });
    plan.replaced.push(old.name);
  };

  const decide = (candidate: FactFile, decision: Decision): void => {
    const id = candidate.name;
    if (auto && candidate.note.program) refuse(`a member on ${candidate.note.program} wrote it`, { code: 'program', program: candidate.note.program });
    switch (decision.outcome) {
      case 'discard':
        if (input.unchecked?.has(id)) refuse(`rein could not check ${candidate.note.check!.file}`, { code: 'unchecked', file: candidate.note.check!.file });
        plan.discarded.push(id);
        break;
      case 'known':
        given(decision.fact);
        plan.known.push(id);
        break;
      case 'leave': {
        const words = wordsOf(decision.reason);
        refuse(words || 'the review leaves it for you', words ? { code: 'said', words } : { code: 'silent' });
        break;
      }
      case 'create': {
        const name = free(FACTS, named(decision.name ?? candidate.note.name));
        plan.changes.push({ path: `${FACTS}/${name}.md`, before: null, after: created(candidate, name) });
        plan.added.push(name);
        break;
      }
      case 'merge':
        merge(id, decision);
        break;
      case 'replace':
        replace(candidate, decision);
        break;
    }
    plan.closed.push(id);
  };

  const seen = new Set<string>();
  for (const decision of input.decisions) {
    const candidate = input.candidates.find((one) => one.name === decision.id);
    // An id rein did not send, or a second word on one: nothing to do with it.
    if (!candidate || seen.has(candidate.name)) continue;
    seen.add(candidate.name);
    const from = plan.changes.length;
    try {
      decide(candidate, decision);
      for (const change of plan.changes.slice(from)) change.of = candidate.name;
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      plan.left.push({ id: candidate.name, why: err.message, code: err.code });
    }
  }
  // One with no word on it is left too: an old one would otherwise be asked about every day.
  for (const candidate of input.candidates) if (!seen.has(candidate.name)) plan.left.push({ id: candidate.name, why: 'the review said nothing of it', code: { code: 'silent' } });
  return plan;
}

/** The folder of a change, made when it is not there; a link or a file of that name is refused. */
export function factFolder(folder: string, path: string): void {
  const dir = join(folder, path.slice(0, path.indexOf('/')));
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error(`rein writes nothing in ${dir}: it is not a plain folder.`);
  if (!stat) mkdirSync(dir, { recursive: true });
}

/** Writes what `planReview` worked out, records the facts as accepted here and writes the index. */
export function writePlan(folder: string, plan: Plan, key: string, who: Personal, env: NodeJS.ProcessEnv = process.env): void {
  const accepted = new Map<string, string | undefined>();
  for (const { path, after } of plan.changes) {
    factFolder(folder, path);
    const file = join(folder, path);
    if (after === null) removeFile(file);
    else writeFileAtomic(file, after);
    if (path.startsWith(`${FACTS}/`)) accepted.set(path.slice(FACTS.length + 1, -3), after === null ? undefined : factHash(after));
  }
  if (accepted.size) {
    recordAccepted(key, accepted, env);
    writeFactIndex(folder, who);
  }
  for (const id of plan.closed) closeCandidate(folder, id);
}

