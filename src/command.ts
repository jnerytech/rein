import { LocalizedError, UsageError } from './args.js';
import { shownSettings } from './connection.js';
import type { LaunchOptions } from './options.js';
import { parseAutocompact } from './shared/session-record.js';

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

/** Forwarded flags that open a conversation that already exists. */
const RESUME_FLAGS = ['-c', '--continue', '-r', '--resume', '--from-pr'];

/** Whether the session goes on with a saved conversation, by rein's choice or a forwarded flag. */
export function resumesConversation(options: LaunchOptions): boolean {
  return options.session !== 'new' || forwardsFlag(options.passthrough, ...RESUME_FLAGS);
}

/**
 * Auto-compact window rein passes to every session: how full the context gets before Claude Code
 * compacts it. 400K is Claude Code's own default on models with a native 1M window, and Claude Code
 * caps the value at the model's own window, so it applies to every model.
 * See https://code.claude.com/docs/en/model-config#set-the-auto-compact-window
 */
export const DEFAULT_AUTOCOMPACT = '400000';

/** Values that turn one of rein's defaults off (`REIN_AUTOCOMPACT`, `REIN_REMOTE_CONTROL`, `REIN_HUB`). */
const OFF_VALUES = new Set(['off', 'none', '0', 'false']);

/** The window rein sets, from `REIN_AUTOCOMPACT` or the default; `undefined` to set none. */
export function autocompactWindow(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.REIN_AUTOCOMPACT?.trim();
  if (!value) return DEFAULT_AUTOCOMPACT;
  return OFF_VALUES.has(value.toLowerCase()) ? undefined : value;
}

/** The smallest window Claude Code takes. */
const MIN_AUTOCOMPACT = 100_000;

export const AUTOCOMPACT_FORMATS = 'tokens from 100k (e.g. 200000, 500k, 1M), auto, or off (leave it to Claude Code)';

/**
 * A window as rein records and passes it: tokens as written, 'auto', or 'off'. Anything else is a
 * UsageError that says where it came from (`source`) and what is accepted.
 */
export function parseWindow(value: unknown, source: string): string {
  const text = String(value).trim();
  const lower = text.toLowerCase();
  if (OFF_VALUES.has(lower)) return 'off';
  if (lower === 'auto') return 'auto';
  // Claude Code reads a number under 1000 as thousands.
  const written = /^\d{1,3}$/.test(text) ? `${text}k` : text;
  const tokens = parseAutocompact(written);
  if (typeof tokens === 'number' && tokens >= MIN_AUTOCOMPACT) return written;
  throw new UsageError(`Invalid auto-compact window "${text}" ${source}. Use ${AUTOCOMPACT_FORMATS}.`);
}

/**
 * The window a team session starts with: the first of `chosen` that is set (its own, then the
 * team's), else REIN_AUTOCOMPACT, else the default.
 */
export function resolveWindow(env: NodeJS.ProcessEnv, ...chosen: (string | undefined)[]): string {
  const set = chosen.find((window) => window !== undefined);
  if (set !== undefined) return parseWindow(set, 'in the team');
  const fromEnv = env.REIN_AUTOCOMPACT?.trim();
  if (!fromEnv) return DEFAULT_AUTOCOMPACT;
  try {
    return parseWindow(fromEnv, 'in REIN_AUTOCOMPACT');
  } catch (err) {
    throw new LocalizedError((err as Error).message, (t) => t.problems.badWindow(fromEnv, t.problems.windowInEnv));
  }
}

/**
 * Whether a team lead loads the rein hub, the table above its prompt that shows the team.
 * On by default; `REIN_HUB=off` turns it off.
 */
export function hubEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.REIN_HUB?.trim().toLowerCase();
  return !value || !OFF_VALUES.has(value);
}

/**
 * Whether rein starts sessions with Remote Control, so they can also be driven from claude.ai or
 * the Claude app. On by default; `REIN_REMOTE_CONTROL=off` turns it off. Team members never get it.
 * See https://code.claude.com/docs/en/remote-control
 */
export function remoteControlEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.REIN_REMOTE_CONTROL?.trim().toLowerCase();
  return !value || !OFF_VALUES.has(value);
}

/** Whether rein's arguments, before any `--`, include one of these flags (also as `--flag=value`). */
export function forwardsFlag(passthrough: string[], ...flags: string[]): boolean {
  for (const arg of passthrough) {
    if (arg === '--') return false;
    if (flags.some((flag) => arg === flag || arg.startsWith(`${flag}=`))) return true;
  }
  return false;
}

/** The flags of `claude` that leave the session running after rein has ended, when rein has deleted its files. */
export const DETACH_FLAGS = ['--bg', '--background', '--tmux'];

/** In the environment of a `claude`, it turns off agent view, `/bg` and `--bg`, for that one and for the ones it starts. */
export const NO_BACKGROUND_ENV = 'CLAUDE_CODE_DISABLE_AGENT_VIEW';

/** The first of them that is forwarded, before any `--`. */
export function detachFlag(passthrough: string[]): string | undefined {
  return DETACH_FLAGS.find((flag) => forwardsFlag(passthrough, flag));
}

/**
 * Adds `--remote-control` where it cannot swallow an argument: its session name is optional, so
 * claude would read a prompt right after it as that name. It goes before the first flag (or `--`),
 * or last when there is none. The remote session takes its title from `--name`.
 */
function withRemoteControl(args: string[]): string[] {
  const at = args.findIndex((arg) => arg.startsWith('-'));
  return at === -1 ? [...args, '--remote-control'] : [...args.slice(0, at), '--remote-control', ...args.slice(at)];
}

/** rein names new persona sessions; resumed, continued, print-mode or already named ones are left alone. */
export function shouldNameSession(options: LaunchOptions): boolean {
  if (!options.persona || options.name) return false;
  if (options.session !== 'new') return false;
  return !hasBlocker(options.passthrough);
}

/**
 * The value of `--append-system-prompt-file` as `buildClaudeArgs` gives it: the text itself, which is written to a file when the session
 * starts (`withPromptFile`). A command line of Windows holds 32,767 characters, and the text can be longer (ADR 0003, section 5).
 */
export const PROMPT_FILE_PREFIX = 'rein-prompt:';

/**
 * rein's system prompt, as claude takes it. A forwarded `--append-system-prompt` takes the place of rein's, as a repeated flag does in
 * claude. Beside a forwarded `--append-system-prompt-file`, claude reads both texts only when rein's is the inline flag. With `--bg`
 * or `--tmux`, claude exits at once and starts the session on its own, which reads a file after rein would have deleted it.
 */
function systemPromptArgs(prompt: string, passthrough: string[]): string[] {
  if (forwardsFlag(passthrough, '--append-system-prompt')) return [];
  if (forwardsFlag(passthrough, '--append-system-prompt-file', ...DETACH_FLAGS)) return ['--append-system-prompt', prompt];
  return ['--append-system-prompt-file', PROMPT_FILE_PREFIX + prompt];
}

/**
 * Builds the `claude` argv. rein's flags come first; forwarded arguments keep their order at the end.
 * `settings` is the one `--settings` of the session (ADR 0012, section 10): a JSON text, or a file's
 * (`SETTINGS_FILE_PREFIX`); it stays out of the forwarded arguments, which hold none.
 */
export function buildClaudeArgs(
  options: LaunchOptions,
  personaPrompt?: string,
  sessionName?: string,
  env: NodeJS.ProcessEnv = process.env,
  settings?: string,
): string[] {
  const args: string[] = [];

  // A forwarded permission flag decides alone: claude runs in bypass whenever it also sees
  // --dangerously-skip-permissions, whatever the order.
  if (!forwardsFlag(options.passthrough, '--permission-mode', '--dangerously-skip-permissions')) {
    if (options.permission === 'yolo') args.push('--dangerously-skip-permissions');
    else if (options.permission !== 'default') args.push('--permission-mode', options.permission);
  }

  if (personaPrompt) args.push(...systemPromptArgs(personaPrompt, options.passthrough));
  if (options.model) args.push('--model', options.model);
  if (options.effort) args.push('--effort', options.effort);

  // A forwarded --autocompact wins over rein's window.
  const window = autocompactWindow(options.autocompact === undefined ? env : { REIN_AUTOCOMPACT: options.autocompact });
  if (window && !forwardsFlag(options.passthrough, '--autocompact')) args.push('--autocompact', window);

  if (options.session === 'continue') args.push('--continue');
  else if (options.session === 'resume') args.push('--resume', ...(options.resumeId ? [options.resumeId] : []));
  // A forwarded --system-prompt-snapshot wins, as --autocompact does.
  if (options.refreshPrompt && resumesConversation(options) && !forwardsFlag(options.passthrough, '--system-prompt-snapshot')) {
    args.push('--system-prompt-snapshot', 'off');
  }

  const name = options.name ?? sessionName;
  if (name) args.push('--name', name);

  if (settings !== undefined) {
    // `--mcp-config` takes several values: a flag follows it, so a message after it is not read as one more.
    if (options.mcpConfig) args.push('--mcp-config', options.mcpConfig);
    args.push('--settings', settings);
  }

  args.push(...options.passthrough);

  // Remote Control is for interactive sessions: not with -p, and not twice when the user asked for it.
  const print = forwardsFlag(options.passthrough, '-p', '--print');
  const asked = forwardsFlag(options.passthrough, '--remote-control', '--rc');
  if (options.remoteControl !== false && remoteControlEnabled(env) && !print && !asked) return withRemoteControl(args);
  return args;
}

export function shellQuote(arg: string): string {
  if (/^[\w@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * Renders the command for display. The system prompt that goes in a file is shown as a
 * placeholder, named by `promptLabel`; with `settingsLabel`, so is the inline `--settings` JSON.
 */
export function formatCommand(bin: string, args: string[], promptLabel?: string, settingsLabel?: string): string {
  // rein's text is inline only beside a user's `--append-system-prompt-file`.
  const inline = args.includes('--append-system-prompt-file');
  const shown = args.map((arg, i) =>
    arg.startsWith(PROMPT_FILE_PREFIX) || (promptLabel && inline && args[i - 1] === '--append-system-prompt')
      ? `<${promptLabel ?? 'system prompt'}>`
      : settingsLabel && args[i - 1] === '--settings'
        ? `<${settingsLabel}>`
        : args[i - 1] === '--settings'
          ? shellQuote(shownSettings(arg))
          : shellQuote(arg),
  );
  return [shellQuote(bin), ...shown].join(' ');
}
