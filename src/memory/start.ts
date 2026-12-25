/**
 * What the user is told and asked about the memory in a terminal (ADR 0026, section 2): at the start of a session with a
 * persona, or of a team, and by `rein memory`.
 */
import { createInterface } from 'node:readline';
import { forwardsFlag } from '../command.js';
import { insideSession } from '../connection.js';
import { dropTypedInput, terminalReviewIo, type ReviewIo } from '../context-review.js';
import type { MenuTexts } from '../menu-texts.js';
import { lookupProject } from '../project.js';
import { askFacts, type FactsAnswer } from './fact-question.js';
import { sayNativeMemory } from './native.js';
import { type Answer, askPreferences, listPreferences, preferencesDir } from './preferences.js';

type Texts = MenuTexts['memory'];

export interface MemoryIo extends Pick<ReviewIo, 'interactive' | 'out'> {
  /** Asks about a preference: only `y` is yes and only `n` is no. Ctrl+C is cancel; anything else is later. */
  ask(question: string): Promise<Answer>;
  /** The same for the facts that wait, where `t` is a yes to what changes later too. */
  askFacts(question: string): Promise<FactsAnswer>;
}

const YES_NO = { y: 'yes', yes: 'yes', n: 'no', no: 'no' } as const;

/** Asks `question` and takes the word of `words` that was typed; `later` for anything else, `cancel` for Ctrl+C. */
async function askTerminal<T extends FactsAnswer>(question: string, hint: string, words: Readonly<Record<string, T>>): Promise<T | 'later' | 'cancel'> {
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
      rl.question(`${question} [${hint}] `, resolve);
    });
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

export function terminalMemoryIo(): MemoryIo {
  const review = terminalReviewIo();
  return {
    get interactive() {
      return review.interactive;
    },
    out: review.out,
    ask: (question) => askTerminal<'yes' | 'no'>(question, 'y/n', YES_NO),
    askFacts: (question) => askTerminal<'yes' | 'no' | 'tell'>(question, 'y/t/n', { ...YES_NO, t: 'tell' }),
  };
}

/** The questions of this terminal, where a person can answer them: never in a session, nor under `-p`. */
function asking(env: NodeJS.ProcessEnv, texts: Texts, io: MemoryIo, passthrough: string[]) {
  const person = io.interactive && !insideSession(env) && !forwardsFlag(passthrough, '-p', '--print');
  const say = (line: string): void => io.out(`rein: ${line}`);
  return {
    preferences: { texts, say, ask: person ? (question: string) => io.ask(question) : undefined },
    facts: { texts, say, ask: person ? (question: string) => io.askFacts(question) : undefined },
  };
}

/**
 * Before a session of `cwd` that reads rein's memory alone, started with `passthrough` for claude. True when the user
 * cancelled the start.
 */
export async function startMemory(cwd: string, env: NodeJS.ProcessEnv, texts: Texts, passthrough: string[] = [], io: MemoryIo = terminalMemoryIo()): Promise<boolean> {
  const ask = asking(env, texts, io, passthrough);
  // Said once, so not where only a session would read it.
  if (!insideSession(env)) sayNativeMemory(cwd, env, (count, folder) => ask.preferences.say(texts.native(count, folder)));
  return (await askPreferences(cwd, env, ask.preferences)) || askFacts(cwd, env, ask.facts);
}

/**
 * `rein memory`: asks about the preferences and the facts that wait, or says that no preference does and where the
 * accepted ones are. True when the user cancelled.
 */
export async function reviewPreferences(cwd: string, env: NodeJS.ProcessEnv, texts: Texts, io: MemoryIo = terminalMemoryIo()): Promise<boolean> {
  const dir = preferencesDir(lookupProject(cwd, env).key, env);
  const ask = asking(env, texts, io, []);
  let cancelled = false;
  if (listPreferences(dir, 'waiting').length) cancelled = await askPreferences(cwd, env, { ...ask.preferences, all: true });
  else ask.preferences.say(texts.none(listPreferences(dir, 'accepted').length, dir));
  return cancelled || askFacts(cwd, env, { ...ask.facts, all: true });
}
