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
 * Standalone, run from `dist/hooks/quota-guard.js` with the flag file, the member's name, the member's checkpoint
 * file and the language as arguments. They come from the command line rein built, which a project's settings
 * cannot change; the same four values are in the hook's `env` for a person to read, and are the fallback
 * only when an argument is missing. It prints only its own text and never anything it read.
 */
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The flag is a few dozen bytes; anything bigger is not ours. */
const FLAG_MAX_BYTES = 4096;
const MEMBER = /^[a-z0-9][a-z0-9-]{0,62}$/;
const LEVELS = ['ok', 'resuming', 'warn', 'checkpoint', 'checkpointed', 'stopped'] as const;
type Level = (typeof LEVELS)[number];

export const GUARD_ENV = { flag: 'REIN_QUOTA_FLAG', member: 'REIN_QUOTA_MEMBER', checkpoint: 'REIN_QUOTA_CHECKPOINT', lang: 'REIN_QUOTA_LANG' } as const;

export interface GuardArgs {
  flag: string;
  member: string;
  /** Where this member writes its checkpoint; the text names it. */
  checkpoint: string;
  lang: string;
}

/** What the hook tells the model, per level and language. The checkpoint path is rein's own, from the member's name. */
export function guardText(level: 'checkpoint' | 'stopped', lang: string, checkpoint: string): string {
  const pt = lang === 'pt-BR';
  if (level === 'checkpoint') {
    return pt
      ? `Cota de uso perto do limite da equipe. Escreva agora um ponto de salvamento em ${checkpoint} (o que foi feito, o que falta, onde parou) e então pare e fique ocioso. Não comece trabalho novo.`
      : `The team's usage quota is near its limit. Now write a checkpoint to ${checkpoint} (what is done, what is left, where you stopped), then stop and stay idle. Do not start new work.`;
  }
  return pt
    ? 'O limite de cota da equipe foi atingido. Este turno terminou. Não há mais trabalho até a cota ser liberada.'
    : 'The team\'s quota limit was reached. This turn ended. There is no more work until the quota is released.';
}

/** The level the flag says, or undefined when the file is missing, not a regular file, too big or not a flag. */
export const readLevel = (flag: string): Level | undefined => readFlagState(flag)?.level;

/** The level and the time it began (milliseconds; 0 when the flag has none). */
export function readFlagState(flag: string): { level: Level; since: number } | undefined {
  let fd: number;
  try {
    // Never through a link and never blocking on a named pipe.
    fd = openSync(flag, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > FLAG_MAX_BYTES) return undefined;
    const buffer = Buffer.alloc(stat.size);
    const n = readSync(fd, buffer, 0, buffer.length, 0);
    const parsed = JSON.parse(buffer.subarray(0, n).toString('utf8')) as { level?: unknown; since?: unknown } | null;
    const level = parsed?.level;
    if (typeof level !== 'string' || !(LEVELS as readonly string[]).includes(level)) return undefined;
    const since = parsed?.since;
    return { level: level as Level, since: typeof since === 'number' && Number.isSafeInteger(since) && since >= 0 ? since : 0 };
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
function firstTime(flag: string, member: string, level: Level, since: number): boolean {
  try {
    const seen = join(dirname(flag), 'seen');
    const stat = lstatSync(seen, { throwIfNoEntry: false });
    if (stat === undefined) mkdirSync(seen, { mode: 0o700 });
    else if (!stat.isDirectory()) return false;
    writeFileSync(join(seen, `${member}-${level}-${since}`), '1', { flag: 'wx', mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

/** What the hook prints for the flag at `args`, or undefined to say nothing. */
export function guard(args: GuardArgs): object | undefined {
  if (!isAbsolute(args.flag) || !MEMBER.test(args.member)) return undefined;
  const state = readFlagState(args.flag);
  const level = state?.level;
  if (level === 'stopped') return { decision: 'block', reason: guardText('stopped', args.lang, args.checkpoint) };
  if (state && level === 'checkpoint' && firstTime(args.flag, args.member, level, state.since)) {
    return { hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: guardText('checkpoint', args.lang, args.checkpoint) } };
  }
  return undefined;
}

/** `argv` after the script: flag file, member, checkpoint file, language; the environment fills what is missing. */
export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): GuardArgs {
  return {
    flag: argv[0] ?? env[GUARD_ENV.flag] ?? '',
    member: argv[1] ?? env[GUARD_ENV.member] ?? '',
    checkpoint: argv[2] ?? env[GUARD_ENV.checkpoint] ?? '',
    lang: argv[3] ?? env[GUARD_ENV.lang] ?? 'en',
  };
}

function main(): void {
  // The batch's input is not read: what it holds is the model's and the tools' text, not ours.
  const out = guard(parseArgs(process.argv.slice(2)));
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
