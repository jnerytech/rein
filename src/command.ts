import type { LaunchOptions } from './options.js';

/** Forwarded flags that mean the session already has a name or is not a new interactive one. */
const NAMING_BLOCKERS = new Set(['-n', '--name', '-c', '--continue', '-r', '--resume', '--from-pr', '-p', '--print']);

function hasBlocker(passthrough: string[]): boolean {
  for (const arg of passthrough) {
    if (arg === '--') return false;
    const flag = arg.startsWith('--') ? arg.split('=')[0]! : arg;
    if (NAMING_BLOCKERS.has(flag)) return true;
  }
  return false;
}

/** rein names new persona sessions; resumed, continued, print-mode or already named ones are left alone. */
export function shouldNameSession(options: LaunchOptions): boolean {
  if (!options.persona || options.name) return false;
  if (options.session !== 'new') return false;
  return !hasBlocker(options.passthrough);
}

/** Builds the `claude` argv. rein's flags come first; forwarded arguments keep their order at the end. */
export function buildClaudeArgs(
  options: LaunchOptions,
  personaPrompt?: string,
  sessionName?: string,
): string[] {
  const args: string[] = [];

  if (options.permission === 'yolo') args.push('--dangerously-skip-permissions');
  else if (options.permission !== 'default') args.push('--permission-mode', options.permission);

  if (personaPrompt) args.push('--append-system-prompt', personaPrompt);
  if (options.model) args.push('--model', options.model);
  if (options.effort) args.push('--effort', options.effort);

  if (options.session === 'continue') args.push('--continue');
  else if (options.session === 'resume') args.push('--resume', ...(options.resumeId ? [options.resumeId] : []));

  const name = options.name ?? sessionName;
  if (name) args.push('--name', name);

  args.push(...options.passthrough);
  return args;
}

function shellQuote(arg: string): string {
  if (/^[\w@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * Renders the command for display. With `promptLabel`, the (long) persona prompt is
 * shown as a short placeholder instead of its full text.
 */
export function formatCommand(bin: string, args: string[], promptLabel?: string): string {
  const shown = args.map((arg, i) =>
    promptLabel && args[i - 1] === '--append-system-prompt' ? `<${promptLabel}>` : shellQuote(arg),
  );
  return [shellQuote(bin), ...shown].join(' ');
}
