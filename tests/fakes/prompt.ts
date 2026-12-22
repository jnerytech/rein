import { PROMPT_FILE_PREFIX } from '../../src/command.js';

/** The system prompt that rein's arguments carry to the prompt file, or undefined without one. */
export function systemPrompt(args: readonly string[]): string | undefined {
  const at = args.indexOf('--append-system-prompt-file');
  return at === -1 ? undefined : args[at + 1]!.slice(PROMPT_FILE_PREFIX.length);
}
