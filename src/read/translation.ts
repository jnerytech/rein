/**
 * The translation `rein read` does after its page is written (ADR 0034, section 3): names where the text goes, asks where the
 * person has not said yes, and stops at a key. What it does without asking is what they were told of. It writes copies, not
 * the page.
 */
import { placeOf, isNewPlace, type TextPlace } from '../copies/place.js';
import type { CopySource, CopyStore } from '../copies/store.js';
import { planCopy, translateCopies, wordsOf, type CopyLang, type PlannedCopy, type Translated } from '../copies/translate.js';
import type { Caller } from '../claude-call.js';
import { envSecretValues } from '../egress-secrets.js';
import { MenuCancelled, UsageError } from '../errors.js';
import { plain } from '../fs-util.js';
import type { MenuTexts } from '../menu-texts.js';
import { saveTranslation, translationChoice } from '../project-answers.js';
import type { Question } from '../question-screen.js';
import { saidIn } from '../say.js';
import type { StopKeys } from '../stop-keys.js';

/** Above this many words at once the person is asked, wherever they go. */
export const MANY_WORDS = 20_000;
/** What 1,000 words took at the list price of the API (tester-01's trial, 2026-12-28). */
const DOLLARS_PER_WORD = 0.036 / 1000;
/** The first time in a project, before the first text is sent. */
const FIRST_WAIT_MS = 5000;

type Answer = 'yes' | 'no' | 'never';

/** What the translation needs of a terminal and of an account; there are none where nobody can answer. */
export interface TranslationPorts {
  /** Who the call is made as. It may ask about a profile the project never used. */
  connect(): Promise<{ caller: Caller; origin?: string; close?: () => Promise<void> }>;
  /** Whether a team of the project is at the stop level of its usage limit. */
  overLimit(): boolean;
  ask(question: Question<Answer>): Promise<Answer | 'leave' | 'cancel'>;
  keys(): StopKeys;
  out(line: string): void;
  /** Writes over the last line; an empty text takes it away. */
  progress(line: string): void;
  translate?: typeof translateCopies;
  firstWaitMs?: number;
}

export interface Translation {
  cwd: string;
  env: NodeJS.ProcessEnv;
  store: CopyStore;
  lang: CopyLang;
  texts: MenuTexts;
  ports: TranslationPorts;
}

/** The copies that take only pieces rein has: a document that was renamed, say. They are written at once, and nothing is sent. `sayKnown` tells what the person has to know of it. */
export async function writeKnownCopies(sources: readonly CopySource[], { cwd, store, lang, texts, ports }: Translation): Promise<{ plans: PlannedCopy[]; sayKnown: () => void }> {
  const envValues = envSecretValues(cwd);
  const plans = sources.flatMap((source) => planCopy(store, source, lang, envValues) ?? []);
  const known = plans.filter((plan) => plan.jobs.length === 0);
  let result: Translated | undefined;
  if (known.length) {
    try {
      result = await (ports.translate ?? translateCopies)(known, { store, lang, caller: { program: '', env: {} }, stop: new AbortController().signal });
    } catch {
      // Another rein is at it: these are in its next page.
    }
  }
  return { plans: plans.filter((plan) => plan.jobs.length > 0), sayKnown: () => result && sayProblems(result, texts.read.translation, ports) };
}

/** Asks for what `plans` need, if the person lets it. True when there are new copies to show. */
export async function translateForReading(plans: readonly PlannedCopy[], { cwd, env, store, lang, texts, ports }: Translation): Promise<boolean> {
  const t = texts.read.translation;
  if (ports.overLimit()) {
    ports.out(t.overLimit);
    return false;
  }
  let account: Awaited<ReturnType<TranslationPorts['connect']>>;
  try {
    account = await ports.connect();
  } catch (err) {
    // The page is there already: what cannot be translated stays in English.
    if (err instanceof MenuCancelled || !(err instanceof UsageError)) throw err;
    ports.out(t.notDone(saidIn(err, texts)));
    return false;
  }
  try {
    const { places } = translationChoice(cwd, env);
    const place = placeOf(account.caller, account.origin);
    const words = wordsOf(plans);
    const where = t.where[place.kind](plain(place.name), words * DOLLARS_PER_WORD);
    const asks = isNewPlace(place, places) || words > MANY_WORDS;
    if (asks && !(await agreed({ plans, words, where, place, cwd, env, texts, ports }))) return false;
    // Said even after a question: it is what tells how to stop.
    ports.out(t.starts(plans.length, words, where));
    const result = await work({ plans, first: !asks && places.length === 0, account: account.caller, store, lang, texts, ports, begin: () => keepPlace(cwd, env, place) });
    if (!result) return false;
    sayResult(result, t, ports);
    return result.copied.length > 0;
  } finally {
    await account.close?.();
  }
}

function keepPlace(cwd: string, env: NodeJS.ProcessEnv, { id }: TextPlace): void {
  const { places } = translationChoice(cwd, env);
  if (!places.includes(id)) saveTranslation(cwd, { places: [...places, id] }, env);
}

async function agreed({ plans, words, where, place, cwd, env, texts, ports }: Pick<Translation, 'cwd' | 'env' | 'texts' | 'ports'> & { plans: readonly PlannedCopy[]; words: number; where: string; place: TextPlace }): Promise<boolean> {
  const t = texts.read.translation;
  const answer = await ports.ask({
    about: 'translate',
    parts: [t.question(plans.length, words), t.goesTo(where), ...(place.kind === 'key' ? [t.anyKey(plain(place.name))] : [])],
    options: [
      { value: 'no', label: t.answers.no },
      { value: 'yes', label: t.answers.yes },
      { value: 'never', label: t.answers.never },
    ],
    initialValue: 'no',
    keys: texts.keys,
  });
  if (answer === 'never') {
    saveTranslation(cwd, { off: true }, env);
    ports.out(t.off);
  }
  return answer === 'yes';
}

interface Work extends Pick<Translation, 'store' | 'lang' | 'texts' | 'ports'> {
  plans: readonly PlannedCopy[];
  /** Whether to wait before the first text is sent: this project never had a translation. */
  first: boolean;
  account: Caller;
  /** Called when the first text is about to go. */
  begin: () => void;
}

/** The calls, until they end or a key stops them; undefined when it was stopped before the first. */
async function work({ plans, first, account, store, lang, texts, ports, begin }: Work): Promise<Translated | undefined> {
  const t = texts.read.translation;
  const keys = ports.keys();
  try {
    if (first) {
      const wait = ports.firstWaitMs ?? FIRST_WAIT_MS;
      ports.out(t.firstTime(Math.round(wait / 1000)));
      await waited(wait, keys.signal);
    }
    if (keys.signal.aborted) {
      ports.out(t.nothingSent);
      return undefined;
    }
    begin();
    return await (ports.translate ?? translateCopies)(plans, { store, lang, caller: account, stop: keys.signal, onPiece: (done, all) => ports.progress(t.progress(done, all)) });
  } finally {
    ports.progress('');
    await keys.end();
  }
}

/** Waits `ms`, or until `stop`. */
const waited = (ms: number, stop: AbortSignal): Promise<void> =>
  new Promise((done) => {
    const timer = setTimeout(done, ms);
    stop.addEventListener('abort', () => {
      clearTimeout(timer);
      done();
    }, { once: true });
  });

function sayResult(result: Translated, t: MenuTexts['read']['translation'], ports: TranslationPorts): void {
  if (result.copied.length) ports.out(t.done(result.copied.length));
  sayProblems(result, t, ports);
}

function sayProblems({ aside, failed, ended }: Translated, t: MenuTexts['read']['translation'], { out }: TranslationPorts): void {
  for (const path of aside) out(t.aside(plain(path)));
  if (ended?.by === 'stop') out(t.stopped);
  else if (ended) out(t.ended(plain(ended.why)));
  // When the run ended for one reason, each document would only say it again.
  else for (const { source, why } of failed) out(t.failed(plain(source.label), plain(why)));
}
