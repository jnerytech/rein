/** The questions of the facts that came with git, or by hand, on a screen (ADR 0026, sections 5 and 6). */
import { homedir } from 'node:os';
import { tildePath } from '../file-place.js';
import type { MenuTexts } from '../menu-texts.js';
import type { FactsAnswer, FactsAsked } from './fact-question.js';
import type { Answer } from './preferences.js';
import { askOnScreen, quoted, wrapped } from '../question-screen.js';

type Texts = MenuTexts['memory'];

/** One question for all the facts that wait. Enter alone decides nothing: the choice starts on "later". */
export async function askFactsTerminal(texts: Texts, { facts, folder }: FactsAsked): Promise<FactsAnswer> {
  const t = texts.facts;
  const lines = facts.flatMap((fact) => [
    ...wrapped(t.item(fact)),
    ...quoted(fact.summary, texts.judge.empties),
    ...(fact.hidden ? wrapped(t.hidden(fact.hidden)) : []),
  ]);
  const answer = await askOnScreen<'yes' | 'tell' | 'no' | 'later'>({
    about: 'fact',
    parts: [t.title(facts.length), '', t.before, '', { lines, above: t.above(facts.length) }, '', t.folder(tildePath(folder, homedir()))],
    options: [
      { value: 'yes', label: t.load },
      { value: 'tell', label: t.tell },
      { value: 'no', label: t.no },
      { value: 'later', label: t.notNow },
    ],
    initialValue: 'later',
    keys: t.keys,
  });
  return answer === 'leave' ? 'later' : answer;
}

/** With "only tell me" on: whether to ask again. It starts on no, which changes nothing. */
export async function askAgainTerminal(texts: Texts): Promise<Answer> {
  const t = texts.facts;
  const answer = await askOnScreen<'yes' | 'no'>({
    about: 'fact',
    parts: [t.again.title, '', t.again.now],
    options: [
      { value: 'yes', label: t.again.yes },
      { value: 'no', label: t.again.no },
    ],
    initialValue: 'no',
    keys: t.keys,
  });
  return answer === 'leave' ? 'later' : answer;
}
