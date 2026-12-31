/**
 * What the user is told and asked about the memory in a terminal (ADR 0026, section 2): at the start of a session with a
 * persona, or of a team, and by `rein memory`. That start also installs rein's memory files in the repository (section 4).
 */
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { forwardsFlag } from '../command.js';
import { insideSession } from '../connection.js';
import { plain } from '../fs-util.js';
import type { Message } from '../message.js';
import { printErr, showAside, showMessage, visible, withPath } from '../terminal.js';
import { atTerminal, dropTypedInput, stopReading } from '../typed-input.js';
import type { MenuTexts } from '../menu-texts.js';
import { listFacts, notesProblem } from '../notes.js';
import { ignoreReinDir, lookupProject, mayHaveNotes, notesFolder } from '../project.js';
import { withProjectLock } from '../project-storage.js';
import { prepareSelfIgnored, REIN_DIR } from '../storage.js';
import { factsOf } from './accepted.js';
import { consent, introduce, judgeNotices, takeMessage, waitingFacts, waitingForPerson, wording } from './auto.js';
import { type ReviewAccount, reviewWhenDue, type StartReview } from './background.js';
import { FACTS } from './facts.js';
import { askFacts, type FactsAnswer, type FactsAsked, offerAsking } from './fact-question.js';
import { INBOX, moveSubjects } from './inbox.js';
import type { JudgeAnswer, JudgeAsked } from './judge-question.js';
import { installMemory, tellOldSkills, unknownScript } from './install.js';
import { sayNativeMemory } from './native.js';
import { type Answer, askPreferences, duePreferences, listPreferences, type PreferenceAnswer, type PreferenceAsked, preferencesBlock, preferencesDir, takeKept } from './preferences.js';
import { noteStillWaiting } from './progress.js';

type Texts = MenuTexts['memory'];

export interface MemoryIo {
  /** Whether a person can answer. */
  interactive: boolean;
  out(line: string): void;
  /** Asks a yes or no question: only the yes words of the language are yes, and only `n` or `no` is no. Ctrl+C is cancel; anything else is later. */
  ask(question: string): Promise<Answer>;
  /** Asks about a preference, on its own screen. */
  askPreference(asked: PreferenceAsked): Promise<PreferenceAnswer>;
  /** Asks about the facts that came with git, or by hand, all of them in one question. */
  askFacts(asked: FactsAsked): Promise<FactsAnswer>;
  /** Asks whether to ask again before what is new or changed loads. */
  askAgain(): Promise<Answer>;
  /** Asks about one candidate a review left for the person. */
  askJudge(asked: JudgeAsked): Promise<JudgeAnswer>;
  show(message: Message): void;
}

/** Asks `question` and takes the word of `words` that was typed; `later` for anything else, `cancel` for Ctrl+C. */
async function askTerminal<T extends Answer>(question: string, hint: string, words: Readonly<Record<string, T>>): Promise<T | 'later' | 'cancel'> {
  await dropTypedInput();
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  let cancelled = false;
  // Without a listener Ctrl+C only closes, as the end of the input does.
  rl.once('SIGINT', () => {
    cancelled = true;
    rl.close();
  });
  // readline does nothing with Esc, which leaves the question here.
  const leave = (_input: unknown, key?: { name?: string }): void => {
    if (key?.name === 'escape') rl.close();
  };
  process.stdin.on('keypress', leave);
  try {
    const typed = await new Promise<string | undefined>((resolve) => {
      rl.once('close', () => resolve(undefined));
      rl.question(`${visible(question)} [${hint}] `, resolve);
    });
    await stopReading();
    // What is printed next would share the line of the question.
    if (typed === undefined) process.stderr.write('\n');
    if (cancelled) return 'cancel';
    const word = typed?.trim().toLowerCase() ?? '';
    return Object.hasOwn(words, word) ? words[word]! : 'later';
  } finally {
    process.stdin.off('keypress', leave);
    rl.close();
  }
}

export function terminalMemoryIo(texts: Texts, print: MemoryIo['show'] = showMessage): MemoryIo {
  const { yes, hint } = texts.answers;
  const yesNo: Record<string, 'yes' | 'no'> = { ...Object.fromEntries(['y', 'yes', ...yes].map((word) => [word, 'yes' as const])), n: 'no', no: 'no' };
  // A question leaves no line after it, and a message right after one is set apart from it.
  let asked = false;
  const after = async <T>(answer: Promise<T>): Promise<T> => {
    const got = await answer;
    asked = true;
    return got;
  };
  return {
    get interactive() {
      return atTerminal();
    },
    out: (line) => printErr(line),
    ask: (question) => askTerminal<'yes' | 'no'>(question, hint, yesNo),
    // The screens are loaded by the few starts that have something to ask on one.
    askPreference: async (about) => after((await import('./preference-question.js')).askPreferenceTerminal(texts, about)),
    askFacts: async (about) => after((await import('./fact-screen.js')).askFactsTerminal(texts, about)),
    askAgain: async () => after((await import('./fact-screen.js')).askAgainTerminal(texts)),
    askJudge: async (about) => after((await import('./judge-question.js')).askJudgeTerminal(texts, about)),
    show: (message) => {
      if (asked) process.stderr.write('\n');
      asked = false;
      print(message);
    },
  };
}

/** The questions of this terminal, where a person can answer them: never in a session, nor under `-p`. */
function asking(env: NodeJS.ProcessEnv, texts: Texts, io: MemoryIo, passthrough: string[]) {
  const person = io.interactive && !insideSession(env) && !forwardsFlag(passthrough, '-p', '--print');
  const say = (line: string): void => io.out(`rein: ${line}`);
  const show = (message: Message): void => io.show(message);
  return {
    person,
    show,
    yesNo: { texts, say, ask: person ? (question: string) => io.ask(question) : undefined },
    preferences: { texts, say, show, ask: person ? (asked: PreferenceAsked) => io.askPreference(asked) : undefined },
    again: { texts, say, ask: person ? () => io.askAgain() : undefined },
    judge: { texts, show, ask: person ? (asked: JudgeAsked) => io.askJudge(asked) : undefined },
    facts: { texts, say, show, ask: person ? (asked: FactsAsked) => io.askFacts(asked) : undefined },
  };
}

/**
 * The notes with a subject from before there were reviews become candidates, as a session starts: from then on only
 * reviewed facts load. Whatever fails here, the start goes on and the next one tries again.
 */
function moveOldSubjects(cwd: string, env: NodeJS.ProcessEnv): void {
  try {
    if (!mayHaveNotes(cwd, env, '')) return;
    const folder = notesFolder({ cwd, options: {} }, env);
    if (notesProblem(folder) || !listFacts(folder).length) return;
    const { root, key } = lookupProject(cwd, env);
    withProjectLock(key, env, () => {
      // git must leave the inbox out before anything is in it.
      if (folder === join(root, REIN_DIR, 'memory')) {
        ignoreReinDir(root, env);
        prepareSelfIgnored(root, 'memory');
      }
      moveSubjects(folder);
    });
  } catch {
    // The notes stay where they are.
  }
}

/**
 * A script of the repository that runs at each start of a session there, and that this machine does not know (ADR 0026,
 * section 5), is named before the session opens, and a person is asked whether to go on. True when they do not say yes.
 */
async function stopAtUnknownScript(cwd: string, env: NodeJS.ProcessEnv, { texts, say, ask }: { texts: Texts; say(line: string): void; ask?: (question: string) => Promise<Answer> }): Promise<boolean> {
  const unknown = unknownScript(cwd, { env });
  if (!unknown) return false;
  // A folder's name may hold what a terminal would obey.
  const path = plain(unknown.path);
  if (!ask) say(texts.script.unknown(path));
  else if ((await ask(texts.script.question(path))) === 'yes') unknown.accept();
  else {
    say(texts.script.stopped);
    return true;
  }
  return false;
}

/**
 * Writes rein's memory files in the repository of `cwd` as a session with a persona, or a team, starts or resumes (ADR
 * 0026, section 4): with no question, also where nobody can answer, once for a project on this machine. Never for a run
 * that only prints, nor in CI. Whatever fails here, one line says so and the start goes on.
 */
export function installAtStart(cwd: string, env: NodeJS.ProcessEnv, texts: Texts, passthrough: string[] = [], show: MemoryIo['show'] = showAside): void {
  if (env.CI || forwardsFlag(passthrough, '-p', '--print')) return;
  try {
    const done = installMemory(cwd, { env });
    if ('skipped' in done) return;
    if (done.written.length) show(texts.install.done());
    if (done.left.length) show(texts.install.left(done.left.map(({ path, why }) => [withPath((shown) => shown, path), texts.install.why[why]])));
  } catch (err) {
    show(texts.install.failed(err instanceof Error ? err.message : String(err)));
  }
}

/**
 * What the last review did, what was kept by hand since a start last said so, and how many facts wait for the person: the
 * first two once, and a start asks of none.
 */
function sayReviewed(cwd: string, env: NodeJS.ProcessEnv, texts: Texts, show: MemoryIo['show']): void {
  const said = takeMessage(cwd, env);
  const { kept, waiting } = judgeNotices(cwd, env, said !== undefined);
  if (said) {
    const message = wording(said, texts);
    show({ ...message, next: [...(message.next ?? []), ...(waiting ? [{ say: texts.toDecide(waiting), commands: ['rein memory'] }] : [])] });
  }
  const preferences = takeKept(preferencesDir(lookupProject(cwd, env).key, env));
  if (preferences) show(texts.preference.keptSince(preferences));
  if (kept?.count) show(texts.judge.keptSince(kept));
  if (kept?.stayed?.length) {
    const { stayed } = kept;
    // No file changed, so there is nothing for `rein memory undo`: taking the fact out is deleting it.
    const facts = join(notesFolder({ cwd, options: {} }, env), FACTS);
    show({ ...texts.judge.stayedSince(kept.day, stayed), text: [withPath((path) => texts.judge.stayedFiles(stayed.length, path), facts)] });
  }
  if (waiting && !said) show(texts.judge.waiting(waiting));
}

/**
 * Says, to a person and once for each version of rein, that the memory skills of the repository are older. After
 * `installAtStart`, which writes anew what git does not track: what is still old takes `rein memory install`.
 */
export function sayOldSkills(cwd: string, env: NodeJS.ProcessEnv, texts: Texts, passthrough: string[] = [], io: MemoryIo = terminalMemoryIo(texts, showAside)): void {
  const ask = asking(env, texts, io, passthrough);
  if (ask.person && tellOldSkills(cwd, env)) ask.preferences.say(texts.skills.start);
}

/**
 * Before a session of `cwd` that reads rein's memory alone, started with `passthrough` for claude. With `account`, a
 * review that is due starts by itself; a team asks for its own once its profiles are known. True when the user cancelled
 * the start, or did not go on with a script rein does not know.
 */
export async function startMemory(
  cwd: string,
  env: NodeJS.ProcessEnv,
  texts: Texts,
  passthrough: string[] = [],
  io: MemoryIo = terminalMemoryIo(texts, showAside),
  account?: ReviewAccount,
  start?: StartReview,
): Promise<boolean> {
  const ask = asking(env, texts, io, passthrough);
  const { say } = ask.preferences;
  // First: a "no" opens nothing, and leaves the other questions for later.
  if (await stopAtUnknownScript(cwd, env, ask.yesNo)) return true;
  // Said once, so not where only a session would read it.
  if (!insideSession(env)) sayNativeMemory(cwd, env, (count, folder) => say(texts.native(count, folder)));
  if (ask.person) {
    if (introduce(cwd, env)) ask.show(texts.looksAfter());
    // Its own line, also where the first was shown long ago: until it was, no conversation is read.
    if (consent(cwd, env, new Date())) ask.show(texts.readsToo());
    sayReviewed(cwd, env, texts, ask.show);
  }
  if ((await askPreferences(cwd, env, ask.preferences)) || (await askFacts(cwd, env, ask.facts))) return true;
  // Not for a run that only prints, nor from inside a session.
  if (insideSession(env) || forwardsFlag(passthrough, '-p', '--print') || env.CI) return false;
  moveOldSubjects(cwd, env);
  if (account) reviewWhenDue(cwd, env, account, undefined, start);
  return false;
}

/**
 * `rein memory`: asks about the preferences and the facts that wait, or says that no preference does and where the
 * accepted ones are. It is also where "only tell me" about facts is turned off. True when the user cancelled.
 */
export async function reviewPreferences(cwd: string, env: NodeJS.ProcessEnv, texts: Texts, io: MemoryIo = terminalMemoryIo(texts)): Promise<boolean> {
  const dir = preferencesDir(lookupProject(cwd, env).key, env);
  const ask = asking(env, texts, io, []);
  // Loaded by this command alone.
  const { factsHeld, oldFiles } = await import('./holds.js');
  oldFiles(cwd, env, texts).forEach(ask.show);
  let cancelled = false;
  if (listPreferences(dir, 'waiting').length) cancelled = await askPreferences(cwd, env, { ...ask.preferences, all: true });
  else {
    const preferences = listPreferences(dir, 'accepted').length;
    ask.show(texts.none([...factsHeld(cwd, env, texts.holds), withPath((path) => texts.holds.preferences(preferences, path), dir)]));
  }
  // Loaded by this command alone: no start asks of what a review left.
  const { judgeLeft } = await import('./judge.js');
  cancelled ||= await judgeLeft(cwd, env, ask.judge);
  sayStillWaiting(cwd, env);
  return cancelled || (await offerAsking(cwd, env, ask.again)) || askFacts(cwd, env, { ...ask.facts, all: true });
}

/** The project's notes folder, where it has candidates or facts and rein may read them. */
function readableNotes(cwd: string, env: NodeJS.ProcessEnv): string | undefined {
  if (!mayHaveNotes(cwd, env, INBOX) && !mayHaveNotes(cwd, env, FACTS)) return undefined;
  const folder = notesFolder({ cwd, options: {} }, env);
  return notesProblem(folder) ? undefined : folder;
}

/** The panel's line, after the answers. */
function sayStillWaiting(cwd: string, env: NodeJS.ProcessEnv): void {
  const folder = readableNotes(cwd, env);
  const { key } = lookupProject(cwd, env);
  noteStillWaiting(key, env, folder === undefined ? listPreferences(preferencesDir(key, env), 'waiting').length : waitingForPerson(folder, key, env));
}

/** What the next session here loads of the preferences and the facts, to tell whether the answers changed it. */
function loadedNow(folder: string | undefined, key: string, env: NodeJS.ProcessEnv): string {
  const facts = folder === undefined ? [] : factsOf(folder, key, env).accepted;
  return JSON.stringify([preferencesBlock(key, env), facts.map((fact) => [fact.name, fact.text])]);
}

/** Whether a preference is to be asked about before a terminal goes to a lead. One put off waits its days, and a fact a review left waits for `/restart`. */
export const hasDuePreference = (cwd: string, env: NodeJS.ProcessEnv): boolean => duePreferences(preferencesDir(lookupProject(cwd, env).key, env)).length > 0;

/**
 * What a lead that is to open again asks of the memory (ADR 0033, section 5): with `all`, as `/restart` does, each
 * preference and each fact a review left; else the preferences that are due. Facts that came with git are asked about by
 * `rein memory` and by a start alone. `yes` when a session that starts now loads something else than before.
 */
export async function askWaiting(cwd: string, env: NodeJS.ProcessEnv, texts: Texts, all: boolean, io: MemoryIo = terminalMemoryIo(texts)): Promise<'none' | 'yes' | 'later' | 'cancel'> {
  const { key } = lookupProject(cwd, env);
  const folder = readableNotes(cwd, env);
  const preferences = all ? listPreferences(preferencesDir(key, env), 'waiting').length > 0 : hasDuePreference(cwd, env);
  const facts = all && folder !== undefined && waitingFacts(folder, key, env) > 0;
  if (!preferences && !facts) return 'none';
  const ask = asking(env, texts, io, []);
  const before = loadedNow(folder, key, env);
  const cancelled = (preferences && (await askPreferences(cwd, env, { ...ask.preferences, all }))) || (facts && (await (await import('./judge.js')).judgeLeft(cwd, env, ask.judge)));
  sayStillWaiting(cwd, env);
  if (cancelled) return 'cancel';
  return loadedNow(folder, key, env) === before ? 'later' : 'yes';
}
