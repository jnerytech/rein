/**
 * The model-call guard of a team's session (ADR 0014): a `PostToolBatch` hook that counts the model calls of the
 * session's current turn (a batch of tools is one call to the model, however many tools it holds; a subagent's batches are not counted) and acts on two numbers it reads from `<run>/turns/limits.json`:
 *
 * - at the warning: tells the session, once in that turn, to check that it is not in a loop;
 * - at the stop, for a member: tells it, in rein's fixed words, to stop and write the lead (SendMessage) what it tried,
 *   what failed and why it thinks it is stuck. From then on in that turn only a batch of `SendMessage` goes through;
 *   anything else ends the turn (`decision: "block"`). A new turn starts from zero: no person has to release a member;
 * - at the stop, for the lead: ends the turn at once, with the words "stop and tell the user"; a new message of the user is a new turn;
 * - the third stop in a row of a member pauses it: in its next turn only `SendMessage` goes through, and the lead's process tells the person;
 * - without a limit file the defaults count; with `{"off":true}`, nothing counts; a damaged file counts as missing.
 *
 * The turn is the `prompt_id` that Claude Code puts in the hook's input, so no other hook is needed. The count lives in
 * `<run>/turns/member-<member>.json`: a turn id and numbers, never text. Standalone, run from `dist/hooks/model-calls-guard.js`
 * with the folder and the member's name on the command line, which a project's settings cannot change. It
 * fails open (a damaged file never stops a team) and prints only its own text.
 */
import { closeSync, fstatSync, lstatSync, mkdirSync, readSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPlain, replaceFile, writeNewFile } from '../fs-util.js';
import { cleanCounter, isMemberName, limitsOf, PAUSE_AFTER, TURN_ID, type TurnCounter } from '../shared/model-calls.js';
import { logEvent } from '../log.js';

/** The counter and the limits are a few dozen bytes; anything bigger is not ours. */
const FILE_MAX_BYTES = 4096;
/** The hook's input holds the tools' results: more than this is read as one call of an unknown turn. */
const INPUT_MAX_BYTES = 16 * 1024 * 1024;

export const LIMITS_FILE = 'limits.json';
/** A counter's file name starts with this, so that no member's name can be the limits file's. */
export const COUNTER_PREFIX = 'member-';

export interface ModelCallsArgs {
  /** `<run>/turns`. */
  dir: string;
  member: string;
}

export type ModelCallsKind = 'warn' | 'member' | 'lead' | 'blocked' | 'paused';

/** What the hook tells the model: English always (ADR 0016); the numbers are the limits, which rein wrote. */
export function modelCallsText(kind: ModelCallsKind, calls: number, limit: number): string {
  switch (kind) {
    case 'warn':
      return `You have made ${calls} model calls (rounds of the agent) in this turn (the warning is at ${limit}). Check that you are not in a loop: if you are repeating the same step, stop and say what happened.`;
    case 'member':
      return 'You went past the call limit in this turn. Stop. Write to the lead (SendMessage) what you tried, what failed and why you think you are stuck. Do not repeat the same approach.';
    case 'lead':
      return 'You went past the call limit in this turn. Stop and tell the user what you tried and why you are stuck.';
    case 'paused':
      return 'This member went past the call limit in turns in a row and is paused. In this turn you can only write to the lead (SendMessage), saying what you tried and why you are stuck.';
    default:
      return 'This turn ended: the model-call limit was passed. Only messages to the lead (SendMessage) go through.';
  }
}

/** The file at `path` as an object, read as a regular file of a few bytes: never through a link, never blocking. */
function readJson(path: string): unknown {
  let fd: number;
  try {
    fd = openPlain(path, 'read');
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > FILE_MAX_BYTES) return undefined;
    const buffer = Buffer.alloc(stat.size);
    const n = readSync(fd, buffer, 0, buffer.length, 0);
    return JSON.parse(buffer.subarray(0, n).toString('utf8'));
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

/** Where the counter of `member` lives. */
export const counterFile = (dir: string, member: string): string => join(dir, `${COUNTER_PREFIX}${member}.json`);

/** The counter of `member` in `dir`; undefined when it is missing or not one. */
export const readCounter = (dir: string, member: string): TurnCounter | undefined => cleanCounter(readJson(counterFile(dir, member)));

/** Writes the counter by `rename`, so a reader never sees half of it. `dir` must be a real folder (or missing, and then it is made). */
export function writeCounter(dir: string, member: string, counter: TurnCounter): boolean {
  const tmp = join(dir, `.${member}.${process.pid}.tmp`);
  try {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat === undefined) mkdirSync(dir, { recursive: true, mode: 0o700 });
    else if (!stat.isDirectory()) return false;
    const file = counterFile(dir, member);
    rmSync(tmp, { force: true });
    writeNewFile(tmp, JSON.stringify(counter), 0o600);
    replaceFile(tmp, file);
    return true;
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // A folder at that name, say: the hook still has to answer.
    }
    return false;
  }
}

/** What the hook's input says: the turn it belongs to, how many model calls the batch is (always one) and whether all were messages to the lead. */
export function readInput(text: string): { turn?: string; calls: number; onlyMessages: boolean } {
  try {
    const parsed = JSON.parse(text) as { prompt_id?: unknown; tool_calls?: unknown; agent_id?: unknown } | null;
    // A batch of a subagent is not the member's: it is not counted (and it must not reset the member's counter).
    if (typeof parsed?.agent_id === 'string') return { calls: 1, onlyMessages: false };
    const turn = typeof parsed?.prompt_id === 'string' && TURN_ID.test(parsed.prompt_id) ? parsed.prompt_id : undefined;
    const list = Array.isArray(parsed?.tool_calls) ? (parsed.tool_calls as unknown[]) : [];
    const onlyMessages = list.length > 0 && list.every((c) => (c as { tool_name?: unknown } | null)?.tool_name === 'SendMessage');
    return { ...(turn !== undefined ? { turn } : {}), calls: 1, onlyMessages };
  } catch {
    return { calls: 1, onlyMessages: false };
  }
}

export interface BatchInput {
  turn?: string;
  calls: number;
  onlyMessages: boolean;
}

/** The run of stops and the pause as `turn` finds them. */
function runOfStops(before: TurnCounter | undefined, turn: string): { streak: number; paused: boolean; pauseTurn: string | undefined } {
  let streak = before?.streak ?? 0;
  let paused = before?.paused === true;
  let pauseTurn = before?.pauseTurn;
  if (before !== undefined && before.turn !== turn) {
    // A turn that did not pass the stop ends the run of stops; a pause is served in the first turn after it began.
    if (before.over === undefined && !paused) streak = 0;
    if (paused && pauseTurn === undefined) pauseTurn = turn;
    else if (paused && pauseTurn !== turn) {
      paused = false;
      pauseTurn = undefined;
      streak = 0;
    }
  }
  return { streak, paused, pauseTurn };
}

/** The counter of `turn` with this batch in it: what the turns before it leave of a run of stops and of a pause. */
function countedTurn(before: TurnCounter | undefined, turn: string, calls: number): TurnCounter {
  const same = before?.turn === turn ? before : undefined;
  const { streak, paused, pauseTurn } = runOfStops(before, turn);
  return {
    turn,
    calls: (same ? same.calls : 0) + calls,
    ...(same?.warned ? { warned: true as const } : {}),
    ...(same?.over !== undefined ? { over: same.over } : {}),
    ...(streak > 0 ? { streak } : {}),
    ...(paused ? { paused: true as const } : {}),
    ...(pauseTurn !== undefined ? { pauseTurn } : {}),
  };
}

/** Notes the stop in the counter; a member that reaches it turn after turn is paused. */
function markStop(counter: TurnCounter, lead: boolean, now: number): void {
  counter.over = now;
  counter.streak = (counter.streak ?? 0) + 1;
  if (!lead && counter.streak >= PAUSE_AFTER) counter.paused = true;
}

/** What to print for the turn as `counter` has it; a stop or a warning reached now is noted in `counter`. */
function judge(
  counter: TurnCounter,
  { lead, onlyMessages, limits, now }: { lead: boolean; onlyMessages: boolean; limits: NonNullable<ReturnType<typeof limitsOf>>; now: number },
): object | undefined {
  const blocked = (kind: ModelCallsKind): object => ({ decision: 'block', reason: modelCallsText(kind, counter.calls, limits.stop) });
  const tell = (kind: ModelCallsKind, limit: number): object => ({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: modelCallsText(kind, counter.calls, limit) } });
  // Over the stop in this turn: the lead ends at once; a member may still write to the lead.
  if (counter.over !== undefined) {
    if (lead) return blocked('lead');
    return onlyMessages ? undefined : blocked('blocked');
  }
  if (!lead && counter.paused && counter.pauseTurn === counter.turn && !onlyMessages) return blocked('paused');
  if (counter.calls >= limits.stop) {
    markStop(counter, lead, now);
    return lead ? blocked('lead') : tell('member', limits.stop);
  }
  if (counter.calls >= limits.warn && !counter.warned) {
    counter.warned = true;
    return tell('warn', limits.warn);
  }
  return undefined;
}

/** What the hook prints for one batch, or undefined to say nothing. `now` is the time a stop is recorded. */
export function guard(args: ModelCallsArgs, input: BatchInput, now: number): object | undefined {
  if (!isAbsolute(args.dir) || !isMemberName(args.member)) return undefined;
  const limits = limitsOf(readJson(join(args.dir, LIMITS_FILE)) ?? undefined);
  if (limits === undefined) return undefined;
  const before = readCounter(args.dir, args.member);
  const lead = args.member === 'lead';
  // A batch with no turn id is not counted: the turn would never end, and a guard that cannot tell turns apart must not hold anyone.
  if (input.turn === undefined) return undefined;
  const turn = input.turn;
  const counter = countedTurn(before, turn, input.calls);
  const out = judge(counter, { lead, onlyMessages: input.onlyMessages, limits, now });
  writeCounter(args.dir, args.member, counter);
  return out;
}

/** The hook's input, up to `INPUT_MAX_BYTES`; empty when stdin cannot be read. */
export function readStdin(): string {
  const chunks: Buffer[] = [];
  let size = 0;
  const chunk = Buffer.alloc(64 * 1024);
  try {
    for (;;) {
      const n = readSync(0, chunk, 0, chunk.length, null);
      if (n === 0) break;
      size += n;
      if (size > INPUT_MAX_BYTES) return '';
      chunks.push(Buffer.from(chunk.subarray(0, n)));
    }
  } catch {
    // EOF on some platforms, or no stdin: what was read counts.
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** `argv` after the script: the turns folder and the member. */
export function parseArgs(argv: string[]): ModelCallsArgs {
  return { dir: argv[0] ?? '', member: argv[1] ?? '' };
}

function main(): void {
  const out = guard(parseArgs(process.argv.slice(2)), readInput(readStdin()), Date.now());
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  // A refusal, not a warning (ADR 0035).
  if (out && 'decision' in out) logEvent('hook', { hook: 'model-calls', why: 'limit' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
