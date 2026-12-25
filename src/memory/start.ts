/**
 * What the user is told and asked about the memory in a terminal (ADR 0026, section 2): at the start of a session with a
 * persona, or of a team, and by `rein memory`.
 */
import { forwardsFlag } from '../command.js';
import { insideSession } from '../connection.js';
import { terminalReviewIo, type ReviewIo } from '../context-review.js';
import type { MenuTexts } from '../menu-texts.js';
import { lookupProject } from '../project.js';
import { sayNativeMemory } from './native.js';
import { askPreferences, listPreferences, preferencesDir } from './preferences.js';

type Texts = MenuTexts['memory'];

/** The questions of this terminal, where a person can answer them: never in a session, nor under `-p`. */
function asking(env: NodeJS.ProcessEnv, texts: Texts, io: ReviewIo, passthrough: string[]) {
  const person = io.interactive && !insideSession(env) && !forwardsFlag(passthrough, '-p', '--print');
  return { texts, say: (line: string) => io.out(`rein: ${line}`), confirm: person ? (question: string) => io.confirm(question) : undefined };
}

/** Before a session of `cwd` that reads rein's memory alone, started with `passthrough` for claude. */
export async function startMemory(cwd: string, env: NodeJS.ProcessEnv, texts: Texts, passthrough: string[] = [], io: ReviewIo = terminalReviewIo()): Promise<void> {
  const ask = asking(env, texts, io, passthrough);
  // Said once, so not where only a session would read it.
  if (!insideSession(env)) sayNativeMemory(cwd, env, (count, folder) => ask.say(texts.native(count, folder)));
  await askPreferences(cwd, env, ask);
}

/** `rein memory`: asks about the preferences that wait, or says that none does and where the accepted ones are. */
export async function reviewPreferences(cwd: string, env: NodeJS.ProcessEnv, texts: Texts, io: ReviewIo = terminalReviewIo()): Promise<void> {
  const dir = preferencesDir(lookupProject(cwd, env).key, env);
  const ask = asking(env, texts, io, []);
  if (listPreferences(dir, 'waiting').length) await askPreferences(cwd, env, ask);
  else ask.say(texts.none(listPreferences(dir, 'accepted').length, dir));
}
