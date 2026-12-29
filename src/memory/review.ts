/**
 * The one call a review makes (ADR 0026, section 3), as src/claude-call.ts makes it: given the candidates and the facts as
 * data, and answering in a fixed format. It writes nothing: src/memory/apply.ts does.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { callArgs, callClaude, costOf, type Caller } from '../claude-call.js';
import { holdsEnvValue } from '../secret-env.js';
import { safeRead } from '../fs-util.js';
import { keyLine, summary } from '../notes.js';
import type { FactFile } from './facts.js';
import { OUTCOMES, type Decision } from './apply.js';
import { committedCheck, personalLine, type Checked, type Personal } from './checks.js';

const MODEL = 'sonnet';
export const REVIEW_TIMEOUT_MS = 5 * 60 * 1000;
/** The most facts given whole; the others are one line each. */
const MAX_WHOLE_FACTS = 20;
const MAX_ANSWER_BYTES = 1 << 20;

const string = { type: 'string' };
export const ANSWER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['decisions'],
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'outcome'],
        properties: { id: string, outcome: { type: 'string', enum: [...OUTCOMES] }, name: string, fact: string, find: string, with: string, reason: string },
      },
    },
  },
};

const words = (fact: FactFile): Set<string> => new Set(`${fact.name} ${fact.note.description}`.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);

/** The facts closest to the candidates: shared paths and words. */
function related(candidates: readonly FactFile[], facts: readonly FactFile[]): Set<string> {
  const said = new Set(candidates.flatMap((candidate) => [...words(candidate)]));
  const paths = new Set(candidates.flatMap((candidate) => candidate.note.paths ?? []));
  const names = new Set(candidates.map((candidate) => candidate.name));
  const score = (fact: FactFile): number =>
    [...words(fact)].filter((word) => said.has(word)).length + 3 * (fact.note.paths?.filter((path) => paths.has(path)).length ?? 0) + (names.has(fact.name) ? 10 : 0);
  return new Set(
    facts
      .map((fact) => ({ name: fact.name, score: score(fact) }))
      .filter((fact) => fact.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_WHOLE_FACTS)
      .map((fact) => fact.name),
  );
}

/** The check of each candidate that has one, made once: the question and what rein writes go by the same answer. */
export function checksOf(candidates: readonly FactFile[], root: string | undefined): Map<string, Checked | undefined> {
  return new Map(candidates.flatMap((candidate) => (candidate.note.check ? [[candidate.name, committedCheck(root, candidate.note.check)]] : [])));
}

/** What the check of a candidate found, with the lines around only when rein may send them. */
function checked(candidate: FactFile, checks: ReadonlyMap<string, Checked | undefined>, who: Personal, values: readonly string[]): string {
  const { check } = candidate.note;
  if (!check) return 'no check';
  const result = checks.get(candidate.name);
  if (!result) return `rein could not check ${check.file}, which says nothing about the text`;
  const { found, lines } = result;
  if (!found) return `the text was NOT found in ${check.file} as committed`;
  const send = lines !== undefined && keyLine(lines) === undefined && !personalLine(lines, who) && !holdsEnvValue(lines, values);
  const shown = send ? `:\n${lines}` : '';
  return `the text was found in ${check.file} as committed${shown}`;
}

/** What the curator, which looked in the code, says of a candidate: a fact it is to take the place of, or why to drop it. */
export type Look = { replaces: string } | { drop: string } | { preference: string } | { heard: true };

function lookLine(look: Look | undefined): string[] {
  if (!look) return [];
  if ('replaces' in look) return [`a look in the code: written to replace the fact ${look.replaces}, which is to check now`];
  if ('drop' in look) return [`a look in the code: proposes to discard it: ${look.drop}`];
  if ('heard' in look) return ['a look in the code: written from what the person said, and its check holds'];
  return [`a look in the code: the preference in it waits for the person already, as ${look.preference}`];
}

/** What a review is asked about. `checks` is `checksOf` the candidates. */
export interface ReviewAsked {
  candidates: readonly FactFile[];
  facts: readonly FactFile[];
  checks: ReadonlyMap<string, Checked | undefined>;
  who: Personal;
  looks?: ReadonlyMap<string, Look>;
  /** The values of the project's .env to keep out of what is sent (ADR 0026). */
  envValues?: readonly string[];
}

/** The whole question, as it is sent on standard input. */
export function reviewPrompt({ candidates, facts, checks, who, looks, envValues = [] }: ReviewAsked, guide: string = builtinGuide()): string {
  // Not guessable by who wrote a candidate, so no text of theirs can close a tag.
  const tag = randomBytes(4).toString('hex');
  const near = related(candidates, facts);
  for (const look of looks?.values() ?? []) if ('replaces' in look) near.add(look.replaces);
  const whole = facts.filter((fact) => near.has(fact.name)).map((fact) => `<fact-${tag} name="${fact.name}">\n${fact.body}\n</fact-${tag}>`);
  const listed = facts.filter((fact) => !near.has(fact.name)).map((fact) => `- ${fact.name} — ${summary(fact.note)}`);
  const asked = candidates.map((candidate) => {
    const about = [`source: ${candidate.note.source ?? 'none'}`, `type: ${candidate.note.type ?? 'learning'}`, `check: ${checked(candidate, checks, who, envValues)}`, ...lookLine(looks?.get(candidate.name))];
    return `<candidate-${tag} id="${candidate.name}">\n${candidate.note.description}\n${about.join('\n')}\n\n${candidate.body}\n</candidate-${tag}>`;
  });
  return [guide.trim(), '## Facts', ...(whole.length || listed.length ? [...whole, ...listed] : ['None yet.']), '## Candidates', ...asked].join('\n\n');
}

export function builtinGuide(): string {
  const read = safeRead(fileURLToPath(new URL('../../guides/en/memory-review.md', import.meta.url)), 1 << 16);
  if (!('text' in read)) throw new Error('rein cannot read its own guide of the memory review.');
  return read.text;
}

export const reviewArgs = (reviewer: Caller): string[] => callArgs(reviewer, MODEL, ['--output-format', 'json', '--json-schema', JSON.stringify(ANSWER_SCHEMA)]);

const isDecision = (value: unknown): value is Decision => {
  const entry = value as Record<string, unknown> | null;
  return (
    typeof entry === 'object' && entry !== null && typeof entry.id === 'string' && (OUTCOMES as readonly unknown[]).includes(entry.outcome) &&
    ['name', 'fact', 'find', 'with', 'reason'].every((key) => entry[key] === undefined || typeof entry[key] === 'string')
  );
};

/** The decisions of what `claude` printed; it throws when the answer is not one rein asked for. */
export function readAnswer(output: string): Decision[] {
  const answer = JSON.parse(output) as { is_error?: boolean; structured_output?: { decisions?: unknown } };
  const decisions = answer.structured_output?.decisions;
  if (answer.is_error || !Array.isArray(decisions)) throw new Error('claude gave no answer in the format asked for');
  return decisions.filter(isDecision);
}

/** What a review answered, and what the call cost at list prices, when claude said. */
export interface Reviewed {
  decisions: Decision[];
  usd?: number;
}

/** Asks `reviewer` and returns its decisions. */
export async function askReviewer(reviewer: Caller, prompt: string, timeoutMs: number = REVIEW_TIMEOUT_MS): Promise<Reviewed> {
  const output = await callClaude(reviewer, { args: reviewArgs(reviewer), input: prompt, timeoutMs, maxBytes: MAX_ANSWER_BYTES });
  try {
    return { decisions: readAnswer(output), usd: costOf(output) };
  } catch {
    throw new Error('claude gave no answer in the format asked for');
  }
}
