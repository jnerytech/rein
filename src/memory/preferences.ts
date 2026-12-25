/**
 * The user's preferences (ADR 0026, section 2): what a lead or a single session proposes waits, and loads into later
 * sessions only after the user's yes, in a terminal, to its exact text. They are rein's private files of the project,
 * never in git.
 */
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readBlock } from '../blocks.js';
import { removeFile, safeRead, writeFileAtomic } from '../fs-util.js';
import type { MenuTexts } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import { lookupProject, projectKeyDir } from '../project.js';
import { clean } from '../shared/clean-text.js';

export const MAX_RULE = 150;
/** The most characters all the accepted rules have together. */
export const MAX_RULES = 3000;
export const MAX_WAITING = 20;
const MAX_FILE_BYTES = 4 * 1024;
const FILE_NAME = /^([a-z0-9][a-z0-9-]*)\.json$/;

export interface Preference {
  name: string;
  rule: string;
  /** Where the session that proposed it says it knows it from. */
  source: string;
  author: string;
}

export type PreferenceState = 'waiting' | 'accepted';

export const preferencesDir = (key: string, env: NodeJS.ProcessEnv): string => join(projectKeyDir(key, env), 'preferences');
export const preferenceFile = (dir: string, state: PreferenceState, name: string): string => join(dir, state, `${name}.json`);

/** One line with nothing that does not show: what the user is asked about is what loads. */
export const ruleLine = (text: string): string => clean(text).replace(/\s+/g, ' ').trim();

function readOne(dir: string, state: PreferenceState, name: string): Preference | undefined {
  const read = safeRead(preferenceFile(dir, state, name), MAX_FILE_BYTES);
  if (!('text' in read)) return undefined;
  try {
    const stored = JSON.parse(read.text) as Partial<Preference>;
    const rule = ruleLine(String(stored.rule ?? ''));
    if (!rule || [...rule].length > MAX_RULE) return undefined;
    return { name, rule, source: ruleLine(String(stored.source ?? '')).slice(0, MAX_RULE), author: ruleLine(String(stored.author ?? '')).slice(0, MAX_RULE) };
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
  return names.sort().flatMap((file) => {
    const name = FILE_NAME.exec(file)?.[1];
    return (name && readOne(dir, state, name)) || [];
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

export interface AskPreferences {
  texts: MenuTexts['memory'];
  say(line: string): void;
  /** Asks the user a yes/no question, default no. Left out where nobody can give a yes: a session, `-p`, no terminal. */
  confirm?: (question: string) => Promise<boolean>;
}

/** Asks the user about each preference that waits in the project of `cwd`, or, where nobody can answer, says how many do. */
export async function askPreferences(cwd: string, env: NodeJS.ProcessEnv, io: AskPreferences): Promise<void> {
  const dir = preferencesDir(lookupProject(cwd, env).key, env);
  const waiting = listPreferences(dir, 'waiting');
  if (!waiting.length) return;
  if (!io.confirm) {
    io.say(io.texts.waiting(waiting.length));
    return;
  }
  for (const preference of waiting) {
    const accepted = listPreferences(dir, 'accepted');
    const others = accepted.filter((one) => one.name !== preference.name);
    const replaced = accepted.find((one) => one.name === preference.name)?.rule;
    if (others.reduce((sum, one) => sum + one.rule.length, preference.rule.length) > MAX_RULES) {
      io.say(io.texts.full(preference.name, join(dir, 'accepted')));
      continue;
    }
    if (await io.confirm(io.texts.question(preference, replaced))) {
      // The text that was shown, not the file as it is now.
      savePreference(dir, 'accepted', preference);
      io.say(io.texts.accepted);
    } else io.say(io.texts.discarded);
    answered(dir, preference);
  }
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
