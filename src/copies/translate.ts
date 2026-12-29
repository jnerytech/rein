/**
 * Translates documents of the project for the person to read (ADR 0034, sections 4 to 6): piece by piece, each a question of
 * its own to a model with no tools, checked before it is kept. What is not translated stays in English in the copy.
 * Nothing here asks the person or prints; `rein read` does.
 */
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callArgs, callClaude, type Caller } from '../claude-call.js';
import { takeLock } from '../file-lock.js';
import { safeRead } from '../fs-util.js';
import { holdsEnvValue } from '../secret-env.js';
import { keyLine } from '../notes.js';
import { textLang } from '../read/text-lang.js';
import { refused } from '../say.js';
import { clean } from '../shared/clean-text.js';
import { canTranslate, faultsOf } from './check.js';
import { joinPieces } from './join.js';
import { bordersOf, MARKER, piecesOf, putCode, takeCode, type Piece } from './pieces.js';
import { forgetPieces, hasPlace, keepPiece, pieceKey, prepareStore, readCopy, readPiece, writeCopy, type CopySource, type CopyStore, type KeptPiece } from './store.js';

const MODEL = 'sonnet';
const AT_ONCE = 3;
const TRIES = 2;
/** Pieces of one document that fail in a row: more likely a limit than the text. */
const MOST_FAILING = 6;
const CALL_TIMEOUT_MS = 3 * 60 * 1000;
const MAX_ANSWER_BYTES = 1 << 20;

/** The languages rein can check a translation in. */
export type CopyLang = 'pt-BR';

function promptText(lang: CopyLang): string {
  const read = safeRead(fileURLToPath(new URL(`../../guides/en/translate-${lang.toLowerCase()}.md`, import.meta.url)), 1 << 16);
  if (!('text' in read)) throw new Error('rein cannot read its own guide of the translation.');
  return read.text.trim();
}

/** A piece to be sent, once for all the places it is in. */
interface Job {
  key: string;
  /** What is sent: no code, and no empty lines around it. */
  sent: string;
  /** The document it is of. */
  of: string;
}

/** A piece of a document with what is needed to put its translation in place. */
interface Placed extends Job {
  piece: Piece;
  put: (back: string) => string;
}

/** The markers of a piece by their order, so that a piece whose code alone changed is the same one. */
const numbered = (at: number): string => `[[code-${at.toString(16).padStart(8, '0')}]]`;

/** `piece` as it is sent, or itself when it stays as it is. */
function placed(piece: Piece, of: string, lang: CopyLang, prompt: string): Placed | Piece {
  if (piece.kept) return piece;
  const { text, blocks } = takeCode(piece.text);
  const { head, body, tail } = bordersOf(text);
  const markers = [...blocks.keys()];
  const sent = body.replaceAll(MARKER, (marker) => (blocks.has(marker) ? numbered(markers.indexOf(marker)) : marker));
  // Nothing to say in another language: a line across, a number.
  if (!/\p{L}/u.test(sent.replaceAll(MARKER, ''))) return { ...piece, kept: true };
  if (!canTranslate(sent)) return piece;
  const code = new Map(markers.map((marker, at) => [numbered(at), blocks.get(marker)!]));
  return { key: pieceKey([prompt, MODEL, lang, sent]), sent, of, piece, put: (back) => putCode(head + back + tail, code) };
}

/** Why a document is not translated: it is in the person's language, it holds a key, or its copy has no place. */
export type NotSent = 'language' | 'key' | 'place';

export interface PlannedCopy {
  source: CopySource;
  pieces: (Placed | Piece)[];
  /** What is to be asked for: the pieces with no answer kept. */
  jobs: Job[];
}

const isPlaced = (piece: Placed | Piece): piece is Placed => 'sent' in piece;

/** A key split by a character that does not show is found once that is gone. */
const hasKey = (text: string): boolean => keyLine(text) !== undefined || keyLine(clean(text)) !== undefined;

/** Why `source` is never sent; undefined when it may be. */
export function notSent(store: CopyStore, source: CopySource, lang: CopyLang, envValues: readonly string[] = []): NotSent | undefined {
  if (textLang(source.text) === lang) return 'language';
  if (hasKey(source.text) || holdsEnvValue(source.text, envValues)) return 'key';
  return hasPlace(store, source) ? undefined : 'place';
}

/** What the copy of `source` needs; undefined when there is one of its text, or it is never sent. `envValues`: the project's .env values to keep out (ADR 0034). */
export function planCopy(store: CopyStore, source: CopySource, lang: CopyLang, envValues: readonly string[] = []): PlannedCopy | undefined {
  if (notSent(store, source, lang, envValues) !== undefined) return undefined;
  const prompt = promptText(lang);
  const pieces = piecesOf(source.text).map((piece) => placed(piece, source.label, lang, prompt));
  if (readCopy(store, source)) {
    // In use: without this they would be forgotten, and paid for again at the next change.
    for (const { key } of pieces.filter(isPlaced)) readPiece(store, key);
    return undefined;
  }
  const jobs = pieces.filter(isPlaced).filter((piece) => goodPiece(store, piece) === undefined);
  return { source, pieces, jobs };
}

/** The words that `plans` send. */
export function wordsOf(plans: readonly PlannedCopy[]): number {
  const jobs = new Map(plans.flatMap((plan) => plan.jobs).map((job) => [job.key, job.sent]));
  return [...jobs.values()].reduce((sum, sent) => sum + (sent.match(/\S+/g)?.length ?? 0), 0);
}

/** A kept piece that also passes the checks of now. */
function goodPiece(store: CopyStore, { key, sent }: Pick<Job, 'key' | 'sent'>): KeptPiece | undefined {
  const kept = readPiece(store, key);
  return kept && 'back' in kept && faultsOf(sent, kept.back).length > 0 ? undefined : kept;
}

export interface TranslatePorts {
  store: CopyStore;
  lang: CopyLang;
  caller: Caller;
  /** Ends every call at once; the pieces that came are kept. */
  stop: AbortSignal;
  /** After each piece: how many came, and how many are asked for in all. */
  onPiece?: (done: number, all: number) => void;
  now?: Date;
  ask?: typeof callClaude;
}

export interface Translated {
  /** The sources with a new copy. */
  copied: CopySource[];
  /** The copies somebody had changed, where they are now. */
  aside: string[];
  /** The sources with no new copy because a call failed or it could not be written, and why. */
  failed: { source: CopySource; why: string }[];
  /** Why it ended before the end: it was told to, or no call works any more. */
  ended?: { by: 'stop' } | { by: 'call'; why: string };
}

/** The text of the answer; it throws when `claude` says that there is none. */
function answerOf(output: string): string {
  const { result, is_error: isError, stop_reason: reason } = JSON.parse(output) as { result?: unknown; is_error?: unknown; stop_reason?: unknown };
  if (isError === true || typeof result !== 'string') throw Object.assign(new Error('claude gave no translation'), { output });
  // Cut in the middle: no check would see a missing last sentence.
  if (reason === 'max_tokens') return '';
  return result;
}

/** Asks for one piece, twice at most when what comes is refused. */
async function askPiece({ sent }: Pick<Job, 'sent'>, ports: TranslatePorts, prompt: string): Promise<KeptPiece> {
  const { caller, stop, ask = callClaude } = ports;
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    // New in each call, so no text of a document can close it.
    const tag = `document-${randomBytes(6).toString('hex')}`;
    const args = callArgs(caller, MODEL, ['--effort', 'low', '--system-prompt', prompt.replaceAll('{{TAG}}', tag), '--output-format', 'json']);
    const output = await ask(
      // The tag makes each prompt new: a cache would be paid for and never read.
      { ...caller, env: { ...caller.env, DISABLE_PROMPT_CACHING: '1' } },
      { args, input: `<${tag}>\n${sent}\n</${tag}>\n`, timeoutMs: CALL_TIMEOUT_MS, maxBytes: MAX_ANSWER_BYTES, stop },
    );
    const back = bordersOf(answerOf(output).replaceAll('\r\n', '\n')).body;
    if (faultsOf(sent, back, [tag]).length === 0) return { back };
  }
  return { refused: true };
}

interface Asked {
  ended?: NonNullable<Translated['ended']>;
  /** Why there is no answer for a piece, by its key. */
  failures: ReadonlyMap<string, string>;
}

/**
 * Asks for `jobs`, some at once. A document the service will not answer holds back no other: it ends when two documents fail in a
 * row, or too many pieces, or when nothing came at all.
 */
async function askAll(jobs: readonly Job[], ports: TranslatePorts): Promise<Asked> {
  const prompt = promptText(ports.lang);
  const waiting = [...jobs];
  const failures = new Map<string, string>();
  let done = 0;
  /** The documents of the pieces that failed since the last one that came. */
  let failing: string[] = [];
  let ended: Translated['ended'];
  const work = async (): Promise<void> => {
    for (let job = waiting.shift(); job && !ended && !ports.stop.aborted; job = waiting.shift()) {
      try {
        const piece = await askPiece(job, ports, prompt).catch((err: unknown) => {
          if (ports.stop.aborted) throw err;
          return askPiece(job!, ports, prompt);
        });
        keepPiece(ports.store, job.key, piece);
        failing = [];
        done++;
        ports.onPiece?.(done, jobs.length);
      } catch (err) {
        const why = whyOf(err);
        failures.set(job.key, why);
        failing.push(job.of);
        if (new Set(failing).size > 1 || failing.length >= MOST_FAILING) ended ??= { by: 'call', why };
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  if (ports.stop.aborted) return { ended: { by: 'stop' }, failures: new Map() };
  const [why] = failures.values();
  if (done === 0 && why !== undefined) ended ??= { by: 'call', why };
  return { ...(ended ? { ended } : {}), failures };
}

/** Why a call failed, in one line: what `claude` said where it said something, such as that a limit was reached. */
function whyOf(err: unknown): string {
  const { message, output } = err as Error & { output?: string };
  try {
    const { result } = JSON.parse(output ?? '') as { result?: unknown };
    if (typeof result === 'string' && result.trim() !== '') return clean(result).trim().split('\n')[0]!.slice(0, 200);
  } catch {
    // It said nothing that rein can read.
  }
  return message;
}

/**
 * Asks for what `plans` need and writes each copy whose pieces all have an answer, in the order given. One at a time for a
 * project: two would each take the other's record away.
 */
export async function translateCopies(plans: readonly PlannedCopy[], ports: TranslatePorts): Promise<Translated> {
  prepareStore(ports.store);
  const release = takeLock(join(ports.store.folder, 'lock'), () => refused((t) => t.read.translating), { timeoutMs: 0, staleMs: 10_000 });
  try {
    return await translateLocked(plans, ports);
  } finally {
    release();
  }
}

async function translateLocked(plans: readonly PlannedCopy[], ports: TranslatePorts): Promise<Translated> {
  const { store, now = new Date() } = ports;
  // What another terminal asked for between the plan and the lock is here already.
  const jobs = [...new Map(plans.flatMap((plan) => plan.jobs).map((job) => [job.key, job])).values()].filter((job) => goodPiece(store, job) === undefined);
  const { ended, failures } = await askAll(jobs, ports);
  const result: Translated = { copied: [], aside: [], failed: [], ...(ended ? { ended } : {}) };
  for (const { source, pieces } of plans) {
    const kept = pieces.map((piece) => (isPlaced(piece) ? goodPiece(store, piece) : undefined));
    const missing = pieces.filter((piece, at): piece is Placed => isPlaced(piece) && kept[at] === undefined);
    if (missing.length) {
      const why = missing.map(({ key }) => failures.get(key)).find((one) => one !== undefined);
      if (why !== undefined) result.failed.push({ source, why });
      continue;
    }
    const translations = pieces.map((piece, at) => {
      const answer = kept[at];
      return isPlaced(piece) && answer && 'back' in answer ? piece.put(answer.back) : undefined;
    });
    try {
      const { text, english } = joinPieces(pieces.map((piece) => (isPlaced(piece) ? piece.piece : piece)), translations);
      writeCopy(store, source, { text, english }, now.toISOString().slice(0, 10), (aside) => result.aside.push(aside));
      result.copied.push(source);
    } catch (err) {
      result.failed.push({ source, why: (err as Error).message });
    }
  }
  forgetPieces(store, now);
  return result;
}
