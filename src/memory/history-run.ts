/**
 * The person's words in a run of the curator (ADR 0026, note of 2026-12-28, section 3): which of them a run of this
 * account reads, how far the runs of each account have read, and the words a candidate was taken from, which are kept
 * 90 days.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { safeRead, writeFileAtomic } from '../fs-util.js';
import { factHash } from './accepted.js';
import { thisMachine, type Personal } from './checks.js';
import type { FactFile } from './facts.js';
import { chooseWords, type Choice, type Position, type Said } from './history.js';
import { accountOf, conversationsOf, historyDir, historyState, isRead, ownPrompts, recordedAccounts, recordsFile, SAID_BY } from './history-record.js';

const KEPT_DAYS = 90;
/** With this much said since its last run, a run is due by itself. */
export const TRIGGER_CHARS = 3000;
const MAX_BYTES = 4 * 1024 * 1024;

const positionsFile = (key: string, env: NodeJS.ProcessEnv): string => join(historyDir(key, env), 'positions.json');
const heardFile = (key: string, env: NodeJS.ProcessEnv): string => join(historyDir(key, env), 'heard.json');

interface Reached {
  read: Record<string, Position>;
  /** What the runs had no room for, and what looked like a change of Claude Code's format: for `rein memory status`. */
  over: number;
  unmarked: string[];
}

/** The words a candidate was taken from, by the mark of its file. The mark stays when the words go: it still waits for the person. */
export type Heard = Record<string, { at: number; words?: string }>;

function readJson<T>(file: string): T | Record<string, never> {
  const read = safeRead(file, MAX_BYTES);
  try {
    return 'text' in read ? (JSON.parse(read.text) as T) : {};
  } catch {
    return {};
  }
}

function writeJson(key: string, env: NodeJS.ProcessEnv, file: string, data: object): void {
  mkdirSync(historyDir(key, env), { recursive: true, mode: 0o700 });
  writeFileAtomic(file, `${JSON.stringify(data)}\n`, 0o600);
}

export const heardOf = (key: string, env: NodeJS.ProcessEnv): Heard => readJson<Heard>(heardFile(key, env));

const recent = (heard: Heard, now: Date): Heard =>
  Object.fromEntries(Object.entries(heard).map(([mark, { at, words }]) => [mark, now.getTime() - at > KEPT_DAYS * 24 * 60 * 60 * 1000 || words === undefined ? { at } : { at, words }]));

/** Keeps the words the candidate with `mark` was taken from, and lets go of those kept long enough. */
export function keepHeard(key: string, env: NodeJS.ProcessEnv, mark: string, words: string, now: Date): void {
  writeJson(key, env, heardFile(key, env), recent({ ...heardOf(key, env), [mark]: { at: now.getTime(), words } }, now));
}

/**
 * Whether a candidate came from what the person said: by its mark, and by its source, which stays when its text is
 * edited. Such a one is for the person alone: another run may be of another account.
 */
export const isFromWords = ({ text, note }: FactFile, heard: Readonly<Record<string, unknown>>): boolean => factHash(text) in heard || note.source?.startsWith(SAID_BY) === true;

export function dropOldWords(key: string, env: NodeJS.ProcessEnv, now: Date): void {
  const heard = heardOf(key, env);
  if (Object.keys(heard).length) writeJson(key, env, heardFile(key, env), recent(heard, now));
}

/** Deletes what was kept of the conversations: what the person turns off leaves nothing behind. */
export function forgetHistory(key: string, env: NodeJS.ProcessEnv): void {
  for (const file of [recordsFile(key, env), positionsFile(key, env)]) rmSync(file, { force: true });
  const heard = heardOf(key, env);
  if (Object.keys(heard).length) writeJson(key, env, heardFile(key, env), Object.fromEntries(Object.entries(heard).map(([mark, { at }]) => [mark, { at }])));
}

export interface RunWords {
  said: Said[];
  /** Says that a run had them: the next one of this account goes on from there. */
  done(): void;
}

export interface Asked {
  /** As the call of the run has them: who it asks as, and where. */
  env: NodeJS.ProcessEnv;
  settings?: object;
}

/** How many characters the person said that no run of the account of `env` has read: with many, a run is due. */
export function newWords(key: string, env: NodeJS.ProcessEnv, root: string): number {
  // Nothing to read a transcript for where none is read.
  if (!isRead(historyState(key, env))) return 0;
  const words = wordsForRun(key, { env }, root, thisMachine(root), []);
  return words?.said.reduce((sum, one) => sum + one.said.length, 0) ?? 0;
}

export interface HistoryFigures {
  /** Recorded conversations of another account than this one's. */
  others: number;
  /** Messages no run had room for. */
  over: number;
  /** Conversations rein could not recognise. */
  unmarked: number;
}

/** What `rein memory status` says of the conversations, as a run from here would find them. */
export function historyFigures(key: string, env: NodeJS.ProcessEnv, root: string): HistoryFigures {
  const account = accountOf(env, root);
  const reached = Object.values(readJson<Record<string, Reached>>(positionsFile(key, env)));
  return {
    others: [...recordedAccounts(key, env).values()].filter((accounts) => accounts.size > 0 && !(account && accounts.has(account))).length,
    over: reached.reduce((sum, one) => sum + one.over, 0),
    unmarked: new Set(reached.flatMap((one) => one.unmarked)).size,
  };
}

/**
 * What the person said that a run asking as `asked` reads: none before they were told, while it is off, or where rein
 * cannot tell the account of the run. Only what that same account has seen already.
 */
export function wordsForRun(key: string, { env: processEnv, settings }: Asked, root: string, who: Personal, envValues: readonly string[]): RunWords | undefined {
  const state = historyState(key, processEnv);
  if (!isRead(state)) return undefined;
  const told = state.told!;
  const env = { ...processEnv, ...(settings as { env?: Record<string, string> } | undefined)?.env };
  const account = accountOf(env, root, { settings: settings ? [settings] : [] });
  if (!account) return undefined;
  const reached = readJson<Record<string, Reached>>(positionsFile(key, env))[account];
  const choice: Choice = chooseWords(conversationsOf(key, account, env), { since: told, read: reached?.read, own: ownPrompts(key, env), who, envValues });
  return {
    said: choice.said,
    done: () => {
      // Turned off while the call went on: what was deleted stays deleted.
      if (!isRead(historyState(key, processEnv))) return;
      const all = readJson<Record<string, Reached>>(positionsFile(key, env));
      const before = all[account];
      const next: Reached = { read: { ...before?.read, ...choice.read }, over: (before?.over ?? 0) + choice.over, unmarked: choice.unmarked };
      writeJson(key, env, positionsFile(key, env), { ...all, [account]: next });
    },
  };
}
