/**
 * The user's yes to the facts that wait (ADR 0026, sections 5 and 6): a fact that came with git, was written by hand or
 * changed since loads only once the user says yes on this machine. One question for all of them. No answer changes or
 * deletes a fact's file, which may be a colleague's in git: it says what this machine loads.
 */
import { join } from 'node:path';
import { insideSession } from '../connection.js';
import { safeRead, writeJsonAtomic } from '../fs-util.js';
import { git, runGit } from '../locations.js';
import type { MenuTexts } from '../menu-texts.js';
import { keyLine, notesProblem, oneLine, summary } from '../notes.js';
import { lookupProject, notesFolder } from '../project.js';
import { factHash, readAccepted, recordAccepted, reviewDir } from './accepted.js';
import { thisMachine } from './checks.js';
import { FACTS, filesOfFacts, writeFactIndex, type FactFile } from './facts.js';
import { type Answer, LATER_DAYS } from './preferences.js';

/** `tell`: yes, and from now on load what changes and only say so. */
export type FactsAnswer = Answer | 'tell';

export interface AskFacts {
  texts: MenuTexts['memory'];
  say(line: string): void;
  /** Left out: nobody to ask. */
  ask?: (question: string) => Promise<FactsAnswer>;
  /** `rein memory`: the user came to answer, so what was said no to or left for later is asked too. */
  all?: boolean;
  now?: Date;
}

interface Answers {
  /** The user's "only tell me what changed", for this repository. */
  tell?: boolean;
  /** What was said of a fact as it was then: no, or left since `later`. */
  facts?: Record<string, { hash: string; no?: boolean; later?: string }>;
}

const answersFile = (key: string, env: NodeJS.ProcessEnv): string => join(reviewDir(key, env), 'answers.json');

function readAnswers(key: string, env: NodeJS.ProcessEnv): Answers {
  const read = safeRead(answersFile(key, env), 1 << 20);
  try {
    const data: unknown = JSON.parse('text' in read ? read.text : '{}');
    return typeof data === 'object' && data !== null ? (data as Answers) : {};
  } catch {
    return {};
  }
}

/**
 * With "only tell me" on, offers in `rein memory` to ask again before what is new or changed loads. What loaded already
 * stays accepted. True when the user cancelled.
 */
export async function offerAsking(cwd: string, env: NodeJS.ProcessEnv, io: Pick<AskFacts, 'texts' | 'say'> & { ask?: (question: string) => Promise<Answer> }): Promise<boolean> {
  const { key } = lookupProject(cwd, env);
  const { tell, ...rest } = readAnswers(key, env);
  if (!tell || !io.ask) return false;
  const answer = await io.ask(io.texts.facts.stopTelling);
  if (answer === 'yes') {
    writeJsonAtomic(answersFile(key, env), rest);
    io.say(io.texts.facts.asking);
  }
  return answer === 'cancel';
}

/** Where a fact comes from, by git where it has it: the author a file names is only what the file says. */
function origin(folder: string, fact: FactFile, texts: MenuTexts['memory']['facts']): string {
  const path = `${FACTS}/${fact.name}.md`;
  const committer = oneLine(git(folder, '-c', 'log.showSignature=false', 'log', '-1', '--format=%an', '--', path));
  if (!committer) return texts.local(oneLine(fact.note.author ?? '?'));
  // Not `git status`, which runs the `clean` filter a repository's config names. By hash, with no filter: standard input
  // with no `--path` gets none. As the file is, or with the line ends a checkout may have given it.
  const committed = git(folder, 'rev-parse', `HEAD:./${path}`);
  const same = (text: string): boolean => runGit(folder, ['hash-object', '--stdin'], { input: text }).out.trim() === committed;
  return same(fact.text) || same(fact.text.replace(/\r\n/g, '\n')) ? texts.committed(committer) : texts.edited(committer);
}

/** Asks about the facts of the project of `cwd` that wait. True when the user cancelled, and what asked should stop. */
export async function askFacts(cwd: string, env: NodeJS.ProcessEnv, io: AskFacts): Promise<boolean> {
  const folder = notesFolder({ cwd, options: {} }, env);
  if (notesProblem(folder)) return false;
  const { root, key } = lookupProject(cwd, env);
  const accepted = readAccepted(key, env);
  // One with a key loads by no yes: `rein memory status` names it.
  let pending = filesOfFacts(join(folder, FACTS)).filter((fact) => accepted.get(fact.name) !== factHash(fact.text) && keyLine(fact.text) === undefined);
  if (!pending.length) return false;
  const texts = io.texts.facts;
  const answers = readAnswers(key, env);
  const accept = (facts: readonly FactFile[]): void => {
    // What was shown, not the files as they are now.
    recordAccepted(key, new Map(facts.map((fact) => [fact.name, factHash(fact.text)])), env);
    writeFactIndex(folder, thisMachine(root));
  };
  const said = (fact: FactFile) => {
    const answer = answers.facts?.[fact.name];
    return answer?.hash === factHash(fact.text) ? answer : undefined;
  };
  // Not from inside a session, which could have changed the files by its shell and would then accept them itself.
  if (answers.tell && !insideSession(env)) {
    // What was answered of a text as it is now stands: "only tell me" is no yes to it.
    const fresh = pending.filter((fact) => !said(fact));
    if (fresh.length) {
      accept(fresh);
      io.say(texts.loaded(fresh.map((fact) => fact.name).join(', ')));
    }
    pending = pending.filter(said);
    if (!pending.length) return false;
  }
  const now = io.now ?? new Date();
  const isDue = (fact: FactFile): boolean => {
    const answer = said(fact);
    return !answer?.no && (!answer?.later || !(now.getTime() - Date.parse(answer.later) < LATER_DAYS * 24 * 60 * 60 * 1000));
  };
  const open = pending.filter((fact) => !said(fact)?.no);
  const due = io.all ? pending : pending.filter(isDue);
  if (!io.ask || !due.length) {
    if (open.length) io.say(texts.waiting(open.length));
    return false;
  }
  const lines = due.map((fact) => texts.line({ name: fact.name, about: oneLine(summary(fact.note)), from: origin(folder, fact, texts), changed: accepted.has(fact.name) }));
  const answer = await io.ask(texts.question(lines, join(folder, FACTS)));
  const facts = { ...answers.facts };
  if (answer === 'yes' || answer === 'tell') {
    accept(due);
    // A yes takes back what was said before, or an old no would return with the old text.
    for (const fact of due) delete facts[fact.name];
    writeJsonAtomic(answersFile(key, env), { ...answers, facts, ...(answer === 'tell' ? { tell: true } : {}) });
    io.say(answer === 'tell' ? texts.telling : texts.accepted);
    return false;
  }
  // Leaving a refused fact for later takes nothing back: no start asks of that text again.
  const refused = (fact: FactFile): boolean => answer === 'no' || !!said(fact)?.no;
  for (const fact of due) facts[fact.name] = { hash: factHash(fact.text), ...(refused(fact) ? { no: true } : { later: now.toISOString() }) };
  writeJsonAtomic(answersFile(key, env), { ...answers, facts });
  io.say(due.every(refused) ? texts.declined : texts.later);
  return answer === 'cancel';
}
