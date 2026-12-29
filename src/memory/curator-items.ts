/**
 * What waits for the memory curator (ADR 0026, note of 2026-12-28): what a review left and the facts that are to check, each
 * text once. It is asked at every start of a session, so it loads nothing of the call itself (curator-pass.ts).
 */
import { keyLine } from '../notes.js';
import { holdsEnvValue } from '../secret-env.js';
import { clean } from '../shared/clean-text.js';
import { factHash, factsOf } from './accepted.js';
import type { Why } from './apply.js';
import type { Left } from './auto.js';
import { committedCheck, toCheck } from './checks.js';
import type { FactFile } from './facts.js';

/** The most proposals of one run, and so the most items it gets. */
export const MAX_PROPOSALS = 15;

/** One thing the curator looks at: a candidate a review left, or a fact that is to check, and why. */
export interface Item {
  kind: 'candidate' | 'fact';
  file: FactFile;
  why: string;
}

/** What is left of a candidate, in words for the curator. */
export function whyLeft(why: Why): string {
  switch (why.code) {
    case 'said':
      return `the review said: ${why.words}`;
    case 'known':
      return `the review took it for the fact ${why.fact}`;
    case 'unchecked':
      return `rein could not check ${why.file}`;
    case 'program':
      return 'a member on another program wrote it, so no review read it by itself';
    case 'change':
      return 'the review would change a fact with it, which it may not do by itself';
    case 'personal':
      return 'it holds something personal';
    case 'long':
      return 'it is too long';
    default:
      return 'a review left it and gave no reason';
  }
}

/** The id an item has for the curator: a fact and a candidate may have one name. */
export const itemId = ({ kind, file }: Pick<Item, 'kind' | 'file'>): string => `${kind}:${file.name}`;

/** Whether `text` looks like it holds a key, as it is or once what does not show is taken out. */
export const looksLikeKey = (text: string): boolean => keyLine(text) !== undefined || keyLine(clean(text)) !== undefined;

/** The items that may be sent, at most what one run can propose for: none with what looks like a key, or with a value of the project's .env (left out before the slice, so a left-out one takes no turn). */
export const sendableItems = (items: readonly Item[], envValues: readonly string[] = []): Item[] =>
  items.filter((item) => !looksLikeKey(item.file.text) && !holdsEnvValue(item.file.text, envValues)).slice(0, MAX_PROPOSALS);

/** The memory a run is about. */
export interface Memory {
  folder: string;
  key: string;
  env: NodeJS.ProcessEnv;
  /** The repository the facts are about; undefined where there is none, and then nothing can be looked up. */
  repository: string | undefined;
}

/** A text the curator had: a candidate's own words, whatever its name, and the whole of a fact. */
export const mark = (kind: Item['kind'], file: FactFile): string => factHash(kind === 'fact' ? file.text : file.body);

/** What a review left, of the texts the curator has not had yet. */
export function leftItems({ repository }: Memory, left: readonly { candidate: FactFile; left: Left }[], looked: readonly string[], envValues: readonly string[] = []): Item[] {
  if (repository === undefined) return [];
  return sendableItems(
    left.filter(({ candidate }) => !looked.includes(mark('candidate', candidate))).map(({ candidate, left }) => ({ kind: 'candidate', file: candidate, why: whyLeft(left.why) })),
    envValues,
  );
}

/** The accepted facts that are to check, of the texts the curator has not had yet. */
export function factItems({ folder, key, env, repository }: Memory, looked: readonly string[], now: Date, envValues: readonly string[] = []): Item[] {
  if (repository === undefined) return [];
  const facts = factsOf(folder, key, env).accepted.filter((fact) => !looked.includes(mark('fact', fact)));
  const stale = toCheck(facts.map((fact) => fact.note), repository, now);
  return sendableItems(
    facts.flatMap((file): Item[] => {
      const why = stale.get(file.name);
      if (!why) return [];
      const { check } = file.note;
      if (!check) return [{ kind: 'fact', file, why }];
      const found = committedCheck(repository, check)?.found;
      // One rein could not check says nothing of the fact.
      if (found === undefined) return [];
      return [{ kind: 'fact', file, why: found ? `${why}. Its check still holds: leave it when it is still true` : why }];
    }),
    envValues,
  );
}
