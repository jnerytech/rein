/**
 * The user's preferences (ADR 0026, section 2): what a lead or a single session proposes waits, and loads into later
 * sessions only after the user's yes, in a terminal, to its exact text. A no discards it; a question left unanswered
 * keeps it waiting. They are rein's private files of the project, never in git.
 */
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { byCode } from '../by-code.js';
import { readBlock } from '../blocks.js';
import { removeFile, safeRead, writeFileAtomic } from '../fs-util.js';
import type { MenuTexts } from '../menu-texts.js';
import type { Message } from '../message.js';
import { DEFAULT_LANG } from '../options.js';
import { lookupProject, projectKeyDir } from '../project.js';
import { clean } from '../shared/clean-text.js';

export const MAX_RULE = 150;
/** The most characters all the accepted rules have together. */
export const MAX_RULES = 3000;
export const MAX_WAITING = 20;
/** How long a start leaves a preference alone after the user left its question (section 6, "not now"). */
export const LATER_DAYS = 14;
const MAX_FILE_BYTES = 4 * 1024;
const FILE_NAME = /^([a-z0-9][a-z0-9-]*)\.json$/;

export interface Preference {
  name: string;
  rule: string;
  /** Where the session that proposed it says it knows it from. */
  source: string;
  author: string;
  /** When the user last left its question without a yes or a no. */
  later?: string;
  /** When the user kept it, until a start said so: a session can open a terminal too. */
  kept?: string;
  /** What it replaced, for `rein memory undo <name>`. */
  was?: { rule: string; source: string; author: string };
}

/** `cancel` is `later` from a user who also leaves what the question was part of (Ctrl+C). */
export type Answer = 'yes' | 'no' | 'later' | 'cancel';
/** `later` leaves this preference waiting and goes on; `leave` leaves it and the ones not asked yet (Esc). */
export type PreferenceAnswer = Answer | 'leave';

/** One preference to ask about, the `index`th of `total`; `replaced` is the accepted rule of the same name. */
export interface PreferenceAsked {
  preference: Preference;
  replaced?: string;
  index: number;
  total: number;
  /** Of one written from what the person said: their words, while they are kept. */
  heard?: { words?: string };
}

export type PreferenceState = 'waiting' | 'accepted';

export const preferencesDir = (key: string, env: NodeJS.ProcessEnv): string => join(projectKeyDir(key, env), 'preferences');
export const preferenceFile = (dir: string, state: PreferenceState, name: string): string => join(dir, state, `${name}.json`);

/** One line with nothing that does not show: what the user is asked about is what loads. */
export const ruleLine = (text: string): string => clean(text).replaceAll(/\s+/g, ' ').trim();

/** The rule, the source and the author of a stored preference, each as one line. */
function wordsOf(stored: Partial<Preference>): { rule: string; source: string; author: string } | undefined {
  const rule = ruleLine(String(stored.rule ?? ''));
  if (!rule || [...rule].length > MAX_RULE) return undefined;
  const short = (text: string | undefined): string => ruleLine(String(text ?? '')).slice(0, MAX_RULE);
  return { rule, source: short(stored.source), author: short(stored.author) };
}

function readOne(dir: string, state: PreferenceState, name: string): Preference | undefined {
  const read = safeRead(preferenceFile(dir, state, name), MAX_FILE_BYTES);
  if (!('text' in read)) return undefined;
  try {
    const stored = JSON.parse(read.text) as Partial<Preference>;
    const words = wordsOf(stored);
    if (!words) return undefined;
    const was = stored.was && wordsOf(stored.was);
    return {
      name,
      ...words,
      ...(typeof stored.later === 'string' && { later: stored.later }),
      ...(typeof stored.kept === 'string' && { kept: stored.kept }),
      ...(was && { was }),
    };
  } catch {
    return undefined;
  }
}

/** The preferences of one state, by name. A file that is not one is passed over. */
export function listPreferences(dir: string, state: PreferenceState): Preference[] {
  let names: string[];
  try {
    names = readdirSync(join(dir, state));
  } catch {
    return [];
  }
  return names.toSorted(byCode).flatMap((file) => {
    const name = FILE_NAME.exec(file)?.[1];
    return (name ? readOne(dir, state, name) : undefined) ?? [];
  });
}

export function savePreference(dir: string, state: PreferenceState, preference: Preference): void {
  const { name, ...stored } = preference;
  mkdirSync(join(dir, state), { recursive: true, mode: 0o700 });
  writeFileAtomic(preferenceFile(dir, state, name), `${JSON.stringify(stored, null, 2)}\n`);
}

/** Takes the proposal that was asked about off the waiting ones; one that changed meanwhile waits to be asked. */
function answered(dir: string, asked: Preference): void {
  const now = readOne(dir, 'waiting', asked.name);
  if (now?.rule === asked.rule) removeFile(preferenceFile(dir, 'waiting', asked.name));
}

/** Notes that the question of `asked` was left, unless the proposal changed meanwhile. */
function postpone(dir: string, asked: Preference, now: Date): void {
  const stored = readOne(dir, 'waiting', asked.name);
  if (stored?.rule === asked.rule) savePreference(dir, 'waiting', { ...stored, later: now.toISOString() });
}

const isDue = ({ later }: Preference, now: Date): boolean => !later || !(now.getTime() - Date.parse(later) < LATER_DAYS * 24 * 60 * 60 * 1000);

/** The preferences that wait and were not put off in the last days. */
export const duePreferences = (dir: string, now: Date = new Date()): Preference[] => listPreferences(dir, 'waiting').filter((one) => isDue(one, now));

export interface AskPreferences {
  texts: MenuTexts['memory'];
  say(line: string): void;
  show(message: Message): void;
  /** Asks the user. Left out where nobody can give a yes: a session, `-p`, no terminal. */
  ask?: (asked: PreferenceAsked) => Promise<PreferenceAnswer>;
  /** Asks about those left unanswered too, as `rein memory` does. */
  all?: boolean;
  now?: Date;
}

/**
 * Asks the user about each preference of the project of `cwd` that is due, or else says how many wait. True when the user
 * cancelled, and what asked should stop.
 */
export async function askPreferences(cwd: string, env: NodeJS.ProcessEnv, io: AskPreferences): Promise<boolean> {
  const { key } = lookupProject(cwd, env);
  const dir = preferencesDir(key, env);
  const waiting = listPreferences(dir, 'waiting');
  if (!waiting.length) return false;
  const now = io.now ?? new Date();
  const due = io.all ? waiting : waiting.filter((one) => isDue(one, now));
  if (!io.ask || !due.length) {
    io.show(io.texts.waiting(waiting.length));
    return false;
  }
  const count = { kept: 0, discarded: 0, later: 0, full: 0 };
  let left: PreferenceAnswer | undefined;
  for (const [i, preference] of due.entries()) {
    const got = await askOne(dir, preference, { index: i + 1, total: due.length }, { texts: io.texts, say: io.say, ask: io.ask }, now, { key, env });
    if (got === 'leave' || got === 'cancel') {
      // Whoever leaves here is not asked the next ones.
      for (const one of due.slice(i)) postpone(dir, one, now);
      left = got;
      break;
    }
    // Said once, not at each start and attach until there is room.
    if (got === 'full' && !io.all) postpone(dir, preference, now);
    count[got]++;
  }
  // Nothing to sum up where none was asked.
  if (left || count.kept + count.discarded + count.later > 0) io.say(io.texts.preference.summary(count.kept, count.discarded, listPreferences(dir, 'waiting').length));
  return left === 'cancel';
}

/** What the screen shows beside one written from the person's words. */
async function theirWords(preference: Preference, key: string, env: NodeJS.ProcessEnv): Promise<Pick<PreferenceAsked, 'heard'>> {
  // Loaded only for one: a plain start asks of no words.
  const [{ factHash }, { SAID_BY }, { heardOf }] = await Promise.all([import('./accepted.js'), import('./history-record.js'), import('./history-run.js')]);
  if (!preference.source.startsWith(SAID_BY)) return {};
  const words = heardOf(key, env)[factHash(preference.rule)]?.words;
  return { heard: words === undefined ? {} : { words: clean(words) } };
}

/** Asks about `preference`, unless the accepted ones leave it no room, and writes what was answered of it. */
async function askOne(
  dir: string,
  preference: Preference,
  at: { index: number; total: number },
  io: Required<Pick<AskPreferences, 'texts' | 'say' | 'ask'>>,
  now: Date,
  { key, env }: { key: string; env: NodeJS.ProcessEnv },
): Promise<'kept' | 'discarded' | 'later' | 'full' | 'leave' | 'cancel'> {
  const accepted = listPreferences(dir, 'accepted');
  const others = accepted.filter((one) => one.name !== preference.name);
  const old = accepted.find((one) => one.name === preference.name);
  const replaced = old?.rule;
  if (others.reduce((sum, one) => sum + one.rule.length, preference.rule.length) > MAX_RULES) {
    io.say(io.texts.full(preference.name, join(dir, 'accepted')));
    return 'full';
  }
  const answer = await io.ask({ preference, replaced, ...at, ...(await theirWords(preference, key, env)) });
  if (answer === 'leave' || answer === 'cancel') return answer;
  if (answer === 'later') {
    postpone(dir, preference, now);
    return 'later';
  }
  // The text that was shown, not the file as it is now.
  if (answer === 'yes') savePreference(dir, 'accepted', { ...preference, later: undefined, kept: now.toISOString(), ...(old ? { was: { rule: old.rule, source: old.source, author: old.author } } : {}) });
  answered(dir, preference);
  return answer === 'yes' ? 'kept' : 'discarded';
}

/** The preferences kept since a start last said so, by name, and the day of the last one. Said once: they are marked as told. */
export function takeKept(dir: string): { day: string; names: string[] } | undefined {
  const kept = listPreferences(dir, 'accepted').filter((one) => one.kept);
  if (!kept.length) return undefined;
  for (const one of kept) savePreference(dir, 'accepted', { ...one, kept: undefined });
  return { day: kept.map((one) => one.kept!).toSorted(byCode).at(-1)!.slice(0, 10), names: kept.map((one) => one.name) };
}

export const isKept = (dir: string, name: string): boolean => FILE_NAME.test(`${name}.json`) && readOne(dir, 'accepted', name) !== undefined;

/** Takes back the yes to `name`: it waits again, unless a newer proposal of the name does, and what it replaced loads again. */
export function takeBack(dir: string, name: string): { before: boolean } {
  const one = readOne(dir, 'accepted', name)!;
  const { was } = one;
  if (!readOne(dir, 'waiting', name)) savePreference(dir, 'waiting', { ...one, was: undefined, kept: undefined });
  if (was) savePreference(dir, 'accepted', { name, ...was });
  else removeFile(preferenceFile(dir, 'accepted', name));
  return { before: was !== undefined };
}

/** Whether `rule` is the accepted text of the preference `name` already. */
export const isAccepted = (dir: string, name: string, rule: string): boolean => readOne(dir, 'accepted', name)?.rule === rule;

/** What a session's prompt says of the accepted preferences of the project `key`; '' when there is none. */
export function preferencesBlock(key: string, env: NodeJS.ProcessEnv): string {
  let room = MAX_RULES;
  // A file added by hand can pass the limit: the rest is left out.
  const rules = listPreferences(preferencesDir(key, env), 'accepted').filter(({ rule }) => (room -= rule.length) >= 0);
  return rules.length ? readBlock('preferences', DEFAULT_LANG).replace('{{RULES}}', () => rules.map(({ rule }) => `- ${rule}`).join('\n')) : '';
}
