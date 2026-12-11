import { spawnSync } from 'node:child_process';
import { resumesConversation } from './command.js';
import type { LaunchOptions } from './options.js';

/** `claude --help` per binary (undefined: it did not run): read once per rein process. */
const helps = new Map<string, string | undefined>();

/**
 * Whether the `claude` at `bin` takes `flag`, as its `--help` lists it; undefined when `--help`
 * does not run (no such binary): nothing is known, and the launch reports the binary itself.
 */
export function claudeSupports(bin: string, flag: string): boolean | undefined {
  if (!helps.has(bin)) {
    const result = spawnSync(bin, ['--help'], { encoding: 'utf8', timeout: 10_000 });
    helps.set(bin, result.status === 0 ? `${result.stdout}` : undefined);
  }
  const help = helps.get(bin);
  if (help === undefined) return undefined;
  return new RegExp(`(^|\\s)${flag.replace(/[-]/g, '\\-')}(\\s|=|$)`, 'm').test(help);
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
