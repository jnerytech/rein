import { spawnSync } from 'node:child_process';
import { UsageError } from './errors.js';
import { claudeProgram } from './claude-bin.js';
import { resumesConversation } from './command.js';
import type { MenuTexts } from './menu-texts.js';
import type { LaunchOptions } from './options.js';

/** The program to probe for `bin`; undefined when there is none to start (native Windows): the launch says why. */
function probed(bin: string): string | undefined {
  try {
    return claudeProgram(bin);
  } catch {
    return undefined;
  }
}

/** `claude --help` per binary (undefined: it did not run): read once per rein process. */
const helps = new Map<string, string | undefined>();

/**
 * Whether the `claude` at `bin` takes `flag`, as its `--help` lists it; undefined when `--help`
 * does not run (no such binary): nothing is known, and the launch reports the binary itself.
 */
export function claudeSupports(bin: string, flag: string): boolean | undefined {
  if (!helps.has(bin)) {
    const program = probed(bin);
    const result = program === undefined ? undefined : spawnSync(program, ['--help'], { encoding: 'utf8', timeout: 10_000 });
    helps.set(bin, result?.status === 0 ? `${result.stdout}` : undefined);
  }
  const help = helps.get(bin);
  if (help === undefined) return undefined;
  const literal = flag.replaceAll('-', String.raw`\-`);
  return new RegExp(String.raw`(^|\s)${literal}(\s|=|$)`, 'm').test(help);
}

/** The version `claude --version` at `bin` prints (`2.1.349 (Claude Code)` gives `2.1.349`); undefined when it does not run or prints none. */
export function claudeVersion(bin: string, timeout = 3_000): string | undefined {
  const program = probed(bin);
  if (program === undefined) return undefined;
  const result = spawnSync(program, ['--version'], { encoding: 'utf8', timeout });
  if (result.error || result.status !== 0) return undefined;
  return /^\s*(\d+\.\d+\.\d+)/.exec(`${result.stdout}`)?.[1];
}

/** The first Claude Code with `onFailure`, which makes a hook that cannot run refuse the tool (ADR 0004). */
export const GUARD_CLAUDE_VERSION = '2.1.295';

const older = (version: string, than: string): boolean => version.localeCompare(than, 'en', { numeric: true }) < 0;

/**
 * Stops a guided session on Windows when the `claude` at `bin` is older than the one its
 * guard needs; elsewhere the hook's command blocks by itself. Returns the line to say when no version could be read.
 */
export function checkGuardVersion(bin: string, texts: MenuTexts, platform: NodeJS.Platform = process.platform): string | undefined {
  if (platform !== 'win32') return undefined;
  // A first start on Windows may take longer than the few seconds a passing note waits.
  const installed = claudeVersion(bin, 10_000);
  if (installed === undefined) return texts.guard.versionUnread(GUARD_CLAUDE_VERSION);
  if (older(installed, GUARD_CLAUDE_VERSION)) throw new UsageError(texts.guard.versionOld(installed, GUARD_CLAUDE_VERSION));
  return undefined;
}

/**
 * Whether the Claude Code folder `dir` has a claude.ai sign-in, by `claude auth status` run in that folder (not the project's)
 * with `env`, which has no account variable: a key in the terminal cannot answer for the folder (ADR 0012, section 10). Only
 * `claude.ai` as the method counts: another tool's account is not the user's. Nothing of what it prints is kept.
 * Undefined when `claude` did not run (no such binary, too slow, an answer that is not JSON): that says nothing about the sign-in.
 */
export function claudeSignedIn(bin: string, dir: string, env: NodeJS.ProcessEnv): boolean | undefined {
  // Here the reason is told: a team stops on this answer.
  const result = spawnSync(claudeProgram(bin, env), ['auth', 'status'], { encoding: 'utf8', timeout: 20_000, cwd: dir, env });
  if (result.error || (result.status !== 0 && !result.stdout)) return undefined;
  try {
    const data: unknown = JSON.parse(`${result.stdout}`);
    if (typeof data !== 'object' || data === null) return undefined;
    return (data as { authMethod?: unknown }).authMethod === 'claude.ai';
  } catch {
    return undefined;
  }
}

/** The flag that makes a resumed conversation see the system prompt of this launch (Claude Code 2.1.345+). */
export const SNAPSHOT_FLAG = '--system-prompt-snapshot';

/**
 * A solo persona launch that resumes a conversation (`--last`, `--continue`, `--resume`, the menu)
 * renders the system prompt anew when the `claude` at `bin` can: otherwise it would keep the one
 * recorded when the conversation began, without today's project context. Without the flag it goes
 * on as before, quietly.
 */
export function withPromptRefresh(options: LaunchOptions, bin: string): LaunchOptions {
  if (!options.persona || !resumesConversation(options)) return options;
  return { ...options, refreshPrompt: claudeSupports(bin, SNAPSHOT_FLAG) === true };
}
