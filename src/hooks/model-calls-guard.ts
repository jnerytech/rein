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
 * with the folder, the member's name and the language on the command line, which a project's settings cannot change. It
 * fails open (a damaged file never stops a team) and prints only its own text.
 */
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanCounter, isMemberName, limitsOf, PAUSE_AFTER, TURN_ID, type TurnCounter } from '../shared/model-calls.js';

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
  lang: string;
}

export type ModelCallsKind = 'warn' | 'member' | 'lead' | 'blocked' | 'paused';

/** What the hook tells the model; the numbers are the limits, which rein wrote. */
export function modelCallsText(kind: ModelCallsKind, lang: string, calls: number, limit: number): string {
  const pt = lang === 'pt-BR';
  switch (kind) {
    case 'warn':
      return pt
        ? `Você já fez ${calls} chamadas ao modelo (rodadas do agente) neste turno (o aviso é em ${limit}). Confira se não está num laço: se está repetindo o mesmo passo, pare e diga o que aconteceu.`
        : `You have made ${calls} model calls (rounds of the agent) in this turn (the warning is at ${limit}). Check that you are not in a loop: if you are repeating the same step, stop and say what happened.`;
    case 'member':
      return pt
        ? 'Você passou do limite de chamadas neste turno. Pare. Escreva à líder (SendMessage) o que tentou, o que falhou e por que acha que está preso. Não repita a mesma abordagem.'
        : 'You went past the call limit in this turn. Stop. Write to the lead (SendMessage) what you tried, what failed and why you think you are stuck. Do not repeat the same approach.';
    case 'lead':
      return pt
        ? 'Você passou do limite de chamadas neste turno. Pare e diga ao usuário o que tentou e por que está presa.'
        : 'You went past the call limit in this turn. Stop and tell the user what you tried and why you are stuck.';
    case 'paused':
      return pt
        ? 'Este membro passou do limite de chamadas em turnos seguidos e está em pausa. Neste turno só é possível escrever à líder (SendMessage), dizendo o que tentou e por que está preso.'
        : 'This member went past the call limit in turns in a row and is paused. In this turn you can only write to the lead (SendMessage), saying what you tried and why you are stuck.';
    default:
      return pt ? 'Este turno terminou: o limite de chamadas ao modelo foi passado. Só mensagens à líder (SendMessage) seguem.' : 'This turn ended: the model-call limit was passed. Only messages to the lead (SendMessage) go through.';
  }
}

/** The file at `path` as an object, read as a regular file of a few bytes: never through a link, never blocking. */
function readJson(path: string): unknown {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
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
  try {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat === undefined) mkdirSync(dir, { recursive: true, mode: 0o700 });
    else if (!stat.isDirectory()) return false;
    const file = counterFile(dir, member);
    const tmp = join(dir, `.${member}.${process.pid}.tmp`);
    rmSync(tmp, { force: true });
    writeFileSync(tmp, JSON.stringify(counter), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, file);
    return true;
  } catch {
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
  const same = before !== undefined && before.turn === turn;
  let streak = before?.streak ?? 0;
  let paused = before?.paused === true;
  let pauseTurn = before?.pauseTurn;
  if (!same && before !== undefined) {
    // A turn that did not pass the stop ends the run of stops; a pause is served in the first turn after it began.
    if (before.over === undefined && !paused) streak = 0;
    if (paused && pauseTurn === undefined) pauseTurn = turn;
    else if (paused && pauseTurn !== turn) {
      paused = false;
      pauseTurn = undefined;
      streak = 0;
    }
  }
  const counter: TurnCounter = {
    turn,
    calls: (same ? before.calls : 0) + input.calls,
    ...(same && before.warned ? { warned: true as const } : {}),
    ...(same && before.over !== undefined ? { over: before.over } : {}),
    ...(streak > 0 ? { streak } : {}),
    ...(paused ? { paused: true as const } : {}),
    ...(pauseTurn !== undefined ? { pauseTurn } : {}),
  };
  let out: object | undefined;
  const blocked = (kind: ModelCallsKind): object => ({ decision: 'block', reason: modelCallsText(kind, args.lang, counter.calls, limits.stop) });
  const tell = (kind: ModelCallsKind, limit: number): object => ({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: modelCallsText(kind, args.lang, counter.calls, limit) } });
  if (counter.over !== undefined) {
    // Over the stop in this turn: the lead ends at once; a member may still write to the lead.
    if (lead || !input.onlyMessages) out = blocked(lead ? 'lead' : 'blocked');
  } else if (!lead && paused && pauseTurn === turn && !input.onlyMessages) {
    out = blocked('paused');
  } else if (counter.calls >= limits.stop) {
    counter.over = now;
    counter.streak = streak + 1;
    if (!lead && counter.streak >= PAUSE_AFTER) counter.paused = true;
    out = lead ? blocked('lead') : tell('member', limits.stop);
  } else if (counter.calls >= limits.warn && !counter.warned) {
    counter.warned = true;
    out = tell('warn', limits.warn);
  }
  writeCounter(args.dir, args.member, counter);
  return out;
}

/** The hook's input, up to `INPUT_MAX_BYTES`; empty when stdin cannot be read. */
function readStdin(): string {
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

/** `argv` after the script: the turns folder, the member and the language. */
export function parseArgs(argv: string[]): ModelCallsArgs {
  return { dir: argv[0] ?? '', member: argv[1] ?? '', lang: argv[2] ?? 'en' };
}

function main(): void {
  const out = guard(parseArgs(process.argv.slice(2)), readInput(readStdin()), Date.now());
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
