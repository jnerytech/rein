/**
 * The quota guard of a team's session (ADR 0013, decision 5): a `PostToolBatch` hook, run by Claude Code after
 * every batch of tool calls and before the next request to the model. It reads the flag file
 * `<run>/quota/state.json` that rein's watchers keep and does one of three things:
 *
 * - at the checkpoint level: tells the member, once per stretch of that level (the flag's `since`), to write its checkpoint and stop (the text is
 *   rein's own; the flag holds no text);
 * - at the stop level: ends the turn (`decision: "block"`), every time;
 * - anywhere else, or when the flag is missing, unreadable or invalid: lets the work go on. A guard that
 *   fails closed would stop a team over a damaged file, which the watchers repair on their next tick.
 *
 * At each batch of the member's own (not a subagent's, which draws no status line) it also notes the batch beside the
 * session's last saved cost, so an amount that stopped coming is noticed (`quota-marks.ts`).
 *
 * Standalone, run from `dist/hooks/quota-guard.js` with the flag file, the member's name, the member's checkpoint
 * file as arguments. They come from the command line rein built, which a project's settings
 * cannot change; the same three values are in the hook's `env` for a person to read, and are the fallback
 * only when an argument is missing. It prints only its own text and never anything it read.
 */
import { closeSync, fstatSync, lstatSync, mkdirSync, readSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPlain, writeNewFile } from '../fs-util.js';
import { noteBatch, SESSION } from '../quota-marks.js';
import { readStdin } from './model-calls-guard.js';
import { logEvent } from '../log.js';

/** The flag is a few dozen bytes; anything bigger is not ours. */
const FLAG_MAX_BYTES = 4096;
const MEMBER = /^[a-z0-9][a-z0-9-]{0,62}$/;
const LEVELS = ['ok', 'resuming', 'warn', 'checkpoint', 'checkpointed', 'stopped'] as const;
type Level = (typeof LEVELS)[number];

export const GUARD_ENV = { flag: 'REIN_QUOTA_FLAG', member: 'REIN_QUOTA_MEMBER', checkpoint: 'REIN_QUOTA_CHECKPOINT' } as const;

export interface GuardArgs {
  flag: string;
  member: string;
  /** Where this member writes its checkpoint; the text names it. */
  checkpoint: string;
}

/** What the hook tells the model, per level: English always (ADR 0016). The checkpoint path is rein's own, from the member's name. */
export function guardText(level: 'checkpoint' | 'stopped', checkpoint: string): string {
  if (level === 'checkpoint') {
    return `The team's usage quota is near its limit. Now write a checkpoint to ${checkpoint} (what is done, what is left, where you stopped), then stop and stay idle. Do not start new work.`;
  }
  return 'The team\'s quota limit was reached. This turn ended. There is no more work until the quota is released.';
}

/** The level the flag says, or undefined when the file is missing, not a regular file, too big or not a flag. */
export const readLevel = (flag: string): Level | undefined => readFlagState(flag)?.level;

/** What the lead is told when some of the team's sessions show no amount. A number only: nothing read is repeated. */
export const uncountedText = (sessions: number): string =>
  `The team's dollar limit does not count all it spends: rein sees no new amount from ${sessions} of its sessions, so the team can spend more than the limit before it stops. Run \`rein team status\` to see which, and tell the user.`;

/** The level, the time it began (milliseconds; 0 when the flag has none) and the sessions that show no amount. */
export function readFlagState(flag: string): { level: Level; since: number; uncounted?: string[] } | undefined {
  let fd: number;
  try {
    // Never through a link and never blocking on a named pipe.
    fd = openPlain(flag, 'read');
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > FLAG_MAX_BYTES) return undefined;
    const buffer = Buffer.alloc(stat.size);
    const n = readSync(fd, buffer, 0, buffer.length, 0);
    const parsed = JSON.parse(buffer.subarray(0, n).toString('utf8')) as { level?: unknown; since?: unknown; uncounted?: unknown } | null;
    const level = parsed?.level;
    if (typeof level !== 'string' || !(LEVELS as readonly string[]).includes(level)) return undefined;
    const since = parsed?.since;
    const list = Array.isArray(parsed?.uncounted) ? parsed.uncounted.filter((name): name is string => typeof name === 'string' && MEMBER.test(name)).slice(0, 32) : [];
    const uncounted = list.length ? { uncounted: list } : {};
    return { level: level as Level, since: typeof since === 'number' && Number.isSafeInteger(since) && since >= 0 ? since : 0, ...uncounted };
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

/**
 * Marks that this member heard of `level` in the stretch that began at `since`; true when it had not. A new stretch
 * (the level went down and came back) is told again. Any failure counts as heard: a text is never repeated every batch.
 * A `seen` that is a link or a file is not written through.
 */
function firstTime(flag: string, member: string, what: Level | `uncounted-${string}`, since: number): boolean {
  try {
    const seen = join(dirname(flag), 'seen');
    const stat = lstatSync(seen, { throwIfNoEntry: false });
    if (stat === undefined) mkdirSync(seen, { mode: 0o700 });
    else if (!stat.isDirectory()) return false;
    writeNewFile(join(seen, `${member}-${what}-${since}`), '1', 0o600);
    return true;
  } catch {
    return false;
  }
}

const context = (additionalContext: string): object => ({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext } });

/**
 * The session whose own batch this is: none for a subagent's. Nothing else of the input is used: what it holds is the
 * model's and the tools' text.
 */
export function batchSession(input: string): string | undefined {
  try {
    const parsed = JSON.parse(input) as { agent_id?: unknown; session_id?: unknown } | null;
    const id = parsed?.session_id;
    return typeof parsed?.agent_id !== 'string' && typeof id === 'string' && SESSION.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

/** What the hook prints for the flag at `args`, or undefined to say nothing. */
export function guard(args: GuardArgs, session?: string, now = Date.now()): object | undefined {
  if (!isAbsolute(args.flag) || !MEMBER.test(args.member)) return undefined;
  if (session !== undefined) noteBatch(dirname(args.flag), args.member, session, now);
  const state = readFlagState(args.flag);
  const level = state?.level;
  if (level === 'stopped') return { decision: 'block', reason: guardText('stopped', args.checkpoint) };
  if (state && level === 'checkpoint' && firstTime(args.flag, args.member, level, state.since)) return context(guardText('checkpoint', args.checkpoint));
  // Every name is marked, so the line comes back only for a session not told of yet.
  const unheard = args.member === 'lead' ? (state?.uncounted ?? []).filter((name) => firstTime(args.flag, args.member, `uncounted-${name}`, 0)) : [];
  return unheard.length ? context(uncountedText(state!.uncounted!.length)) : undefined;
}

/** `argv` after the script: flag file, member, checkpoint file; the environment fills what is missing. */
export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): GuardArgs {
  return {
    flag: argv[0] ?? env[GUARD_ENV.flag] ?? '',
    member: argv[1] ?? env[GUARD_ENV.member] ?? '',
    checkpoint: argv[2] ?? env[GUARD_ENV.checkpoint] ?? '',
  };
}

function main(): void {
  const out = guard(parseArgs(process.argv.slice(2)), batchSession(readStdin()));
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  // A refusal, not a warning (ADR 0035).
  if (out && 'decision' in out) logEvent('hook', { hook: 'quota', why: 'stopped' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
