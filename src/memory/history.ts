/**
 * The person's words that a run of the curator may read (ADR 0026, note of 2026-12-28, section 3): chosen and cut here,
 * with no model. Only from the stretches of a conversation that the account of the run has seen, after the person was
 * told, and with what holds a key or says something of them taken out before anything leaves.
 */
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { dirname } from 'node:path';
import { conversationTurns, type Turn, type Turns } from '../claude-store.js';
import { holdsEnvValue } from '../secret-env.js';
import { clean } from '../shared/clean-text.js';
import { personalLines, type Personal } from './checks.js';
import { looksLikeKey } from './curator-items.js';

/** The most one run reads, the answers around the messages included. */
export const MAX_CHARS = 60_000;
export const BEFORE_CHARS = 1500;
export const AFTER_CHARS = 600;
/** How far back of where a file is read on from the answer before a message is looked for. */
const LOOK_BACK = 256 * 1024;
const LEFT_OUT = '[a line was left out]';

/** A stretch of a conversation between two records of one account, both ends included. */
export interface Span {
  from: number;
  to: number;
}

export interface Conversation {
  /** The transcript, and the folder of this project in the Claude folder where it must be. */
  file: string;
  folder: string;
  /** What the account of this run may read. */
  spans: readonly Span[];
}

/** How far a file was read: the byte after it, and the time of the last message taken, for a file that was written anew. */
export interface Position {
  offset: number;
  at: number;
}

export interface Said {
  file: string;
  at: number;
  said: string;
  /** The end of the answer before it and the start of the one after it, empty where there is none. */
  before: string;
  after: string;
}

export interface Choice {
  /** The newest first. */
  said: Said[];
  read: Record<string, Position>;
  /** Messages left out whole for a key, and those that did not fit. */
  keys: number;
  over: number;
  /** Conversations in which nothing says who wrote a message: nothing of them is read. */
  unmarked: string[];
}

export interface ChoiceOptions {
  /** When the person was told: nothing said before is read. */
  since: number;
  /** Where each file was read up to, by the runs of this account. */
  read?: Readonly<Record<string, Position>>;
  /** Marks of the prompts rein wrote (`promptHash`), which carry the person's mark and are not theirs. */
  own: ReadonlySet<string>;
  who: Personal;
  envValues: readonly string[];
  most?: number;
}

export const promptHash = (text: string): string => createHash('sha256').update(text.replaceAll(/\s+/g, ' ').trim()).digest('hex');

// What Claude Code puts in a message that the person did not write: what they pasted, and what a program adds.
const PASTED = /<pasted_content id="([^"]*)">[\s\S]*?(?:<\/pasted_content id="\1">|$)/g;
const ADDED = /<(system-reminder|ide_[a-z_]{1,40})>[\s\S]*?(?:<\/\1>|$)/g;

/** What the person wrote of a message: of a slash command, what they gave it. */
export function ownWords(text: string): string {
  const command = /^\s*<command-(?:name|message)>/.test(text);
  const typed = command ? (/<command-args>([\s\S]*)<\/command-args>/.exec(text)?.[1] ?? '') : text;
  // What is pasted after a command is no more theirs than what is pasted alone.
  return typed.replaceAll(PASTED, '').replaceAll(ADDED, '').trim();
}

/** Whether `text` holds a key, or a value of the project's `.env`, that no one line shows: also with the indent after a break. */
function holdsSecret(text: string, envValues: readonly string[]): boolean {
  const lines = text.split(/\r?\n/);
  const joins = [lines.join(''), lines.map((line) => line.trim()).join('')];
  return looksLikeKey(text) || joins.some(looksLikeKey) || joins.some((joined) => holdsEnvValue(joined, envValues) && !lines.some((line) => holdsEnvValue(line, envValues)));
}

/** `text` without its lines with something personal or a value of the project's `.env`. */
function lineByLine(text: string, who: Personal, envValues: readonly string[]): string {
  const shown = clean(text);
  const personal = new Set(personalLines(shown, who).map((one) => one.line));
  return shown.split('\n').map((line, i) => (personal.has(i + 1) || holdsEnvValue(line, envValues) ? LEFT_OUT : line)).join('\n').trim();
}

/**
 * The answer of the model as it goes with a message of the stretch `span`: nothing of one that holds a secret, and nothing
 * from before the person was told, or from a stretch that another account may have seen alone.
 */
function answer(turn: Turn | undefined, span: Span, { since, who, envValues }: ChoiceOptions): string {
  if (!turn || turn.at <= since || turn.at < span.from || turn.at > span.to || holdsSecret(turn.text, envValues)) return '';
  return lineByLine(turn.text, who, envValues);
}

/** The first answer of the model after `turns[at]` and before the person's next message. */
function answerAfter(turns: readonly Turn[], at: number): Turn | undefined {
  const next = turns[at + 1];
  return next?.by === 'model' ? next : undefined;
}

/** The file's words from where it was read up to, with what comes just before for the answer there. */
function turnsFrom({ file, folder }: Conversation, position: Position | undefined): (Turns & { offset: number }) | undefined {
  try {
    // A folder that is a link could name another project's conversations.
    if (dirname(file) !== folder || !lstatSync(folder).isDirectory()) return undefined;
  } catch {
    return undefined;
  }
  const offset = position?.offset ?? 0;
  const found = conversationTurns(file, Math.max(0, offset - LOOK_BACK));
  if (!found) return undefined;
  // Shorter than what was read: written anew, and told apart by the time from here on.
  if (found.size >= offset) return { ...found, offset };
  const whole = conversationTurns(file);
  return whole && { ...whole, offset: 0 };
}

interface FromFile {
  said: Said[];
  position: Position;
  keys: number;
}

/** What of one conversation may be read now, and how far that goes. */
function chooseIn(conversation: Conversation, found: Turns & { offset: number }, options: ChoiceOptions): FromFile {
  const { since, own } = options;
  const { file, spans } = conversation;
  const last = Math.max(...spans.map((span) => span.to));
  const before = options.read?.[file];
  const chosen: FromFile = { said: [], position: { offset: found.end, at: before?.at ?? 0 }, keys: 0 };
  let answered: Turn | undefined;
  for (const [i, turn] of found.turns.entries()) {
    if (turn.by === 'model') {
      answered = turn;
      continue;
    }
    if (turn.start < found.offset || turn.at <= (before?.at ?? 0)) continue;
    // Nothing recorded the account after it yet: it waits, with all that follows.
    if (turn.at > last) {
      chosen.position.offset = turn.start;
      break;
    }
    chosen.position.at = turn.at;
    // Said before the person was told, in the stretch of another account, or written by rein.
    const span = spans.find((one) => turn.at >= one.from && turn.at <= one.to);
    if (!span || turn.at <= since || own.has(promptHash(turn.text))) continue;
    const words = ownWords(turn.text);
    if (!words || own.has(promptHash(words))) continue;
    // The whole message: a key in what was pasted says that its neighbours are no safer.
    if (holdsSecret(turn.text, options.envValues)) {
      chosen.keys++;
      continue;
    }
    const said = lineByLine(words, options.who, options.envValues);
    if (said.replaceAll(LEFT_OUT, '').trim() === '') continue;
    chosen.said.push({ file, at: turn.at, said, before: answer(answered, span, options).slice(-BEFORE_CHARS), after: answer(answerAfter(found.turns, i), span, options).slice(0, AFTER_CHARS) });
  }
  return chosen;
}

/**
 * The messages of the person in `conversations` that a run may read now, the newest first and at most `most` characters.
 * One that does not fit is counted and not read again.
 */
export function chooseWords(conversations: readonly Conversation[], options: ChoiceOptions): Choice {
  const choice: Choice = { said: [], read: { ...options.read }, keys: 0, over: 0, unmarked: [] };
  const all: Said[] = [];
  for (const conversation of conversations) {
    if (!conversation.spans.length) continue;
    const position = options.read?.[conversation.file];
    const found = turnsFrom(conversation, position);
    if (!found) continue;
    if (!found.marked && !position && found.turns.length) {
      choice.unmarked.push(conversation.file);
      continue;
    }
    const chosen = chooseIn(conversation, found, options);
    all.push(...chosen.said);
    choice.read[conversation.file] = chosen.position;
    choice.keys += chosen.keys;
  }
  let room = options.most ?? MAX_CHARS;
  const length = ({ said, before, after }: Said): number => said.length + before.length + after.length;
  for (const one of all.sort((a, b) => b.at - a.at)) {
    // Its words matter more than the answers around them.
    const fits = [one, { ...one, before: '', after: '' }].find((form) => length(form) <= room);
    if (!fits) choice.over++;
    else {
      room -= length(fits);
      choice.said.push(fits);
    }
  }
  return choice;
}
