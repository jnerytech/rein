/**
 * The setup's part `bring` (ADR 0036, section 5): what a plan brings of the person's own into the project's isolated sessions. A
 * plan carries names and a reason, never a text. It is checked against what the person has, shown in rein's words, and written on
 * their yes as the first-start screen writes an answer, which that yes then is.
 */
import { join } from 'node:path';
import { type CopyDraft, draftFor } from '../bring-copy.js';
import { FOR_EVERYONE, refusedWords } from '../bring-draft.js';
import { bringDir, type BringKind, COPIED_KINDS, isNamed, isSame, NAMED_KINDS } from '../bring.js';
import { type Found, foundFor, type ToBring } from '../bring-found.js';
import { UsageError } from '../errors.js';
import { plain } from '../fs-util.js';
import { whyNotIsolated } from '../isolation.js';
import { keyLine } from '../notes.js';
import { refused, refusedWhole, saidIn } from '../say.js';
import { clean } from '../shared/clean-text.js';
import { MENU_TEXTS } from '../menu-texts.js';
import type { PlanWorld, Say } from './plan.js';

export interface PlannedBring {
  kind: BringKind;
  name: string;
  for: 'me' | 'everyone';
  /** Why the project needs it, in the words of the model that wrote the plan. Empty for a guard rein put there. */
  why: string;
}

/** One thing the person's yes brings, as their screen shows it. */
export interface Bringing extends PlannedBring {
  thing: Found;
  /** It comes in by a copy that is not there yet: where it is written. */
  to?: string;
  /** Of a copy for everyone: the text as it goes into the repository, and its files. */
  text?: string;
  files?: CopyDraft['files'];
  /** What looks personal in it. */
  personal?: CopyDraft['personal'];
  /** What of it stays out of the copy. */
  left?: CopyDraft['left'];
  /** Files of a copy of the person's own that are deleted with what they changed in them. */
  dropped: string[];
}

export interface BringPreview {
  entries: Bringing[];
  /** Guards of the person's that this yes leaves out. */
  leftGuards: Found[];
  /** The person's variables that pass with a hook or a plugin, by name. */
  variables: string[];
  /** The project has no answer yet: the yes is it, and the first-start screen does not come. */
  isAnswer: boolean;
  /** The list it is written in. */
  list: string;
}

const KINDS: ReadonlySet<string> = new Set([...NAMED_KINDS, ...COPIED_KINDS]);
const FIELDS: ReadonlySet<string> = new Set(['kind', 'name', 'for', 'why']);
const MOST_THINGS = 200;
const LONGEST_REASON = 200;
const LINE = 'Each line is one thing, as {"kind": "server", "name": "postgres", "for": "me", "why": "the tests read from it"}.';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const quoted = (value: unknown): string => plain(String(JSON.stringify(value))).slice(0, 60);

/** The lines of the section `bring`, each one thing. */
export function bringOf(text: string, say: Say): unknown[] {
  return text.split('\n').flatMap((line, index) => {
    if (!line.trim()) return [];
    try {
      const one: unknown = JSON.parse(line);
      if (isObject(one)) return [{ for: 'me', ...one }];
    } catch {
      // Said below.
    }
    say('bring', LINE, index + 1);
    return [];
  });
}

/** What the person has that could come in; undefined where the project is not isolated, so that all of it does. */
function ofThePerson({ cwd, env }: Pick<PlanWorld, 'cwd' | 'env'>): ToBring | undefined {
  return whyNotIsolated({ cwd, env }) === undefined ? foundFor(cwd, env) : undefined;
}

function problemOf(one: unknown, found: ToBring, seen: readonly PlannedBring[]): string | undefined {
  if (!isObject(one) || typeof one.name !== 'string' || typeof one.why !== 'string' || !KINDS.has(one.kind as string) || Object.keys(one).some((field) => !FIELDS.has(field))) return LINE;
  const { why } = one;
  const thing = { kind: one.kind as BringKind, name: one.name };
  const said = `${thing.kind} ${quoted(thing.name)}`;
  if (one.for !== 'me' && one.for !== 'everyone') return `${said}: "for" is me or everyone.`;
  if (why.length > LONGEST_REASON || why.includes('\n')) return `${said}: "why" is one line of at most ${LONGEST_REASON} characters.`;
  if ((keyLine(why) ?? keyLine(clean(why))) !== undefined) return `${said}: "why" holds what looks like a key.`;
  if (!found.things.some((other) => isSame(other, thing) && !other.gone)) return `The person has no ${said}. Bring only what the facts have in isolation.things.`;
  if (one.for === 'everyone' && !FOR_EVERYONE.has(thing.kind)) return `${said} comes in for the person alone.`;
  return seen.some((other) => isSame(other, thing)) ? `${said} is there twice.` : undefined;
}

/**
 * Why rein would not write the copy of `one`, so that the session that wrote the plan can still correct it. Whether git leaves the
 * project's instructions out is for the review: the plan may change that.
 */
function uncopiable(one: PlannedBring, found: ToBring, { cwd, env }: PlanWorld): string | undefined {
  const thing = found.things.find((other) => isSame(other, one))!;
  if (!isCopied(one) || thing.for === one.for) return undefined;
  const { refused: why } = draftFor(cwd, env, thing, one.for);
  if (!why || (why.why === 'ignored' && one.kind === 'claude-md')) return undefined;
  return `${one.kind} ${quoted(one.name)}: ${refusedWords(why, MENU_TEXTS.en.bring)}`;
}

/** Says what of the part `bring` of a plan rein would not apply. */
export function checkBring(value: unknown, world: PlanWorld, say: Say): void {
  if (!Array.isArray(value) || value.length > MOST_THINGS) return say('bring', `It is a list of at most ${MOST_THINGS} things.`);
  let found: ToBring | undefined;
  try {
    found = ofThePerson(world);
  } catch (err) {
    // A settings file that is not JSON: an isolated start stops on it too.
    if (!(err instanceof UsageError)) throw err;
    return say('bring', saidIn(err, MENU_TEXTS.en));
  }
  if (!found) return say('bring', 'This project is not isolated, so all of the person\'s setup comes in: leave the part out.');
  const seen: PlannedBring[] = [];
  for (const one of value as unknown[]) {
    const problem = problemOf(one, found, seen) ?? uncopiable(one as PlannedBring, found, world);
    if (problem) say('bring', problem);
    else seen.push(one as PlannedBring);
  }
}

/** A thing comes in by its name for the person alone, and by a copy otherwise. */
const isCopied = ({ kind, for: who }: PlannedBring): boolean => who === 'everyone' || !isNamed(kind);

/** What writing the copy of `one` would do; throws where rein does not write it. */
function copyOf(one: PlannedBring, thing: Found, { cwd, env }: PlanWorld, leftOut?: (to: string) => boolean): Pick<Bringing, 'to' | 'text' | 'files' | 'personal' | 'left' | 'dropped'> {
  if (!isCopied(one) || thing.for === one.for) return { dropped: [] };
  const draft = draftFor(cwd, env, thing, one.for, leftOut);
  const { refused: why } = draft;
  if (why) throw refused(({ bring }) => `${thing.kind} ${plain(thing.name)}: ${refusedWords(why, bring)}`);
  return { to: draft.to, dropped: draft.dropped, left: draft.left, ...(one.for === 'everyone' ? { text: draft.text, files: draft.files, personal: draft.personal } : {}) };
}

/** What a yes to the plan would bring, or undefined where it changes nothing that comes in. `leftOut`: as `draftFor` takes it. */
export function previewBring(planned: readonly PlannedBring[] | undefined, world: PlanWorld, leftOut?: (to: string) => boolean): BringPreview | undefined {
  const found = ofThePerson(world);
  if (!found) return undefined;
  const things = found.things.filter((thing) => !thing.gone);
  const isAnswer = !found.answered;
  if (things.length === 0 || (!isAnswer && !planned?.length)) return undefined;
  // A guard with no answer comes in, as with Enter on the first-start screen.
  const guards = things.filter((thing) => thing.isGuard && thing.decision !== 'out');
  const asked = planned ?? guards.map(({ kind, name }): PlannedBring => ({ kind, name, for: 'me', why: '' }));
  const entries = asked.flatMap((one): Bringing[] => {
    const thing = things.find((other) => isSame(other, one));
    return thing ? [{ ...one, thing, ...copyOf(one, thing, world, leftOut) }] : [];
  });
  const leftGuards = isAnswer ? guards.filter((guard) => guard.for === undefined && !entries.some((one) => isSame(one, guard))) : [];
  return { entries, leftGuards, variables: found.variables, isAnswer, list: join(bringDir(world.cwd, world.env), 'list.json') };
}

/** Writes what `previewBring` showed, as the first-start screen writes an answer. Throws where it cannot. */
export function applyBring({ entries, isAnswer }: BringPreview, { cwd, env }: PlanWorld): void {
  const found = foundFor(cwd, env);
  const named = entries.filter((one) => !isCopied(one) && one.thing.for === undefined).map((one) => one.thing);
  const notKept = () => refusedWhole((t) => t.bring.notKept(plain(bringDir(cwd, env))));
  if (isAnswer) {
    const already = found.things.filter((thing) => isNamed(thing.kind) && thing.for === 'me' && !thing.gone);
    if (!found.answer([...already, ...named])) throw notKept();
  } else if (!named.every((thing) => found.add(thing))) throw notKept();
  for (const one of entries) {
    if (!isCopied(one) || one.thing.for === one.for) continue;
    const draft = draftFor(cwd, env, one.thing, one.for);
    const why = draft.refused ?? draft.write();
    if (why) throw refused(({ bring }) => `${one.kind} ${plain(one.name)}: ${refusedWords(why, bring)}`);
  }
}
