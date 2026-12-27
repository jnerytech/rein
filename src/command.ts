import { LocalizedError, type Worded } from './errors.js';
import { shownSettings } from './connection.js';
import type { LaunchOptions, PermissionMode } from './options.js';
import { parseAutocompact } from './shared/session-record.js';
import { HIDDEN, shellQuote } from './fs-util.js';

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

/** Values that turn one of rein's defaults off (`REIN_AUTOCOMPACT`, `REIN_REMOTE_CONTROL`, `REIN_HUB`, `REIN_UPDATE_NOTICE`). */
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
export function parseWindow(value: unknown, source: string, said: Worded = () => source): string {
  const text = String(value).trim();
  const lower = text.toLowerCase();
  if (OFF_VALUES.has(lower)) return 'off';
  if (lower === 'auto') return 'auto';
  // Claude Code reads a number under 1000 as thousands.
  const written = /^\d{1,3}$/.test(text) ? `${text}k` : text;
  const tokens = parseAutocompact(written);
  if (typeof tokens === 'number' && tokens >= MIN_AUTOCOMPACT) return written;
  // Not `usage` of say.ts: the texts import this file.
  throw new LocalizedError(`Invalid auto-compact window "${text}" ${source}. Use ${AUTOCOMPACT_FORMATS}.`, (t) => t.problems.badWindow(text, said(t)));
}

/**
 * The window a team session starts with: the first of `chosen` that is set (its own, then the
 * team's), else REIN_AUTOCOMPACT, else the default.
 */
export function resolveWindow(env: NodeJS.ProcessEnv, ...chosen: (string | undefined)[]): string {
  const set = chosen.find((window) => window !== undefined);
  if (set !== undefined) return parseWindow(set, 'in the team', (t) => t.commandErrors.inTheTeam);
  const fromEnv = env.REIN_AUTOCOMPACT?.trim();
  if (!fromEnv) return DEFAULT_AUTOCOMPACT;
  return parseWindow(fromEnv, 'in REIN_AUTOCOMPACT', (t) => t.problems.windowInEnv);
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

/** Whether rein says that a newer version is out (`update-notice.ts`). On by default; `REIN_UPDATE_NOTICE=off` turns it off, the question to npm too. */
export function updateNoticeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.REIN_UPDATE_NOTICE?.trim().toLowerCase();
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

/** The value a forwarded flag is given before `--`, as `--flag value` or `--flag=value`. */
export function flagValue(passthrough: readonly string[], flag: string): string | undefined {
  const end = passthrough.indexOf('--');
  const args = end === -1 ? passthrough : passthrough.slice(0, end);
  const at = args.findLastIndex((arg) => arg === flag || arg.startsWith(`${flag}=`));
  if (at === -1) return undefined;
  return args[at] === flag ? args[at + 1] : args[at]!.slice(flag.length + 1);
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

/** The mark of a `--mcp-config` with the repository's servers in it (ADR 0028, section 4): a file of mode 600 as claude starts. */
export const MCP_PRIVATE_PREFIX = 'rein-mcp-private:';
/** The names of rein's own server in a session, which no server of the repository may share, as a tool's name writes it. */
export const RESERVED_SERVER = /^rein-team(?:-|$)/;

/** What a command line shows of a marked `--mcp-config`: rein's server, and of the repository's the name alone. */
function shownMcpConfig(value: string): string {
  const { mcpServers } = JSON.parse(value.slice(MCP_PRIVATE_PREFIX.length)) as { mcpServers: Record<string, unknown> };
  const shown = Object.entries(mcpServers).map(([name, definition]): [string, unknown] => [name.replaceAll(/[\p{C}\p{Zl}\p{Zp}]/gu, '?'), RESERVED_SERVER.test(name) ? definition : '<hidden>']);
  return JSON.stringify({ mcpServers: Object.fromEntries(shown) });
}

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

/** The permission mode of a single session: one forwarded to claude decides over rein's own. */
export function modeOf(permission: PermissionMode, passthrough: readonly string[]): string {
  const end = passthrough.indexOf('--');
  const args = end === -1 ? passthrough : passthrough.slice(0, end);
  if (args.includes('--dangerously-skip-permissions')) return 'yolo';
  const at = args.findLastIndex((arg) => arg === '--permission-mode' || arg.startsWith('--permission-mode='));
  if (at === -1) return permission;
  return args[at] === '--permission-mode' ? (args[at + 1] ?? permission) : args[at]!.slice('--permission-mode='.length);
}

function permissionArgs({ permission, passthrough }: LaunchOptions): string[] {
  // A forwarded permission flag decides alone: claude runs in bypass whenever it also sees
  // --dangerously-skip-permissions, whatever the order.
  if (forwardsFlag(passthrough, '--permission-mode', '--dangerously-skip-permissions')) return [];
  // `default` is said too: with no flag claude takes the user's `permissions.defaultMode`, or its own, which may not ask.
  return permission === 'yolo' ? ['--dangerously-skip-permissions'] : ['--permission-mode', permission];
}

/**
 * Where Claude Code takes settings and MCP servers from under `--repo-only` (ADR 0028, section 2). With a company's file of MCP
 * servers it takes no option about them, and that file decides.
 */
function repoOnlyArgs({ repoOnly }: LaunchOptions, companyMcp: boolean): string[] {
  if (!repoOnly) return [];
  return ['--setting-sources', 'project', '--no-chrome', ...(companyMcp ? [] : ['--strict-mcp-config'])];
}

/** Which conversation the session takes, and whether it reads its system prompt again. */
function conversationArgs(options: LaunchOptions): string[] {
  const args: string[] = [];
  if (options.session === 'continue') args.push('--continue');
  else if (options.session === 'resume') args.push('--resume', ...(options.resumeId ? [options.resumeId] : []));
  // A forwarded --system-prompt-snapshot wins, as --autocompact does.
  if (options.refreshPrompt && resumesConversation(options) && !forwardsFlag(options.passthrough, '--system-prompt-snapshot')) {
    args.push('--system-prompt-snapshot', 'off');
  }
  return args;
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
  companyMcp = false,
): string[] {
  const args: string[] = [];

  args.push(...permissionArgs(options), ...repoOnlyArgs(options, companyMcp));
  if (personaPrompt) args.push(...systemPromptArgs(personaPrompt, options.passthrough));
  if (options.model) args.push('--model', options.model);
  if (options.effort) args.push('--effort', options.effort);

  // A forwarded --autocompact wins over rein's window.
  const window = autocompactWindow(options.autocompact === undefined ? env : { REIN_AUTOCOMPACT: options.autocompact });
  if (window && !forwardsFlag(options.passthrough, '--autocompact')) args.push('--autocompact', window);

  args.push(...conversationArgs(options));
  if (options.sessionId) args.push('--session-id', options.sessionId);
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

/** `folder` in a command a message suggests. A Windows path (`C:\\…`, `\\\\server\\…`) with no space stays bare: its backslashes need no quoting there. */
export function quotedFolder(folder: string): string {
  return /^(?:[A-Za-z]:)?\\/.test(folder) && !/\s/.test(folder) ? folder : shellQuote(folder);
}

/** The shell a printed command is pasted in. Git Bash sets MSYSTEM on Windows, and its lines are those of a Unix shell. */
export type Shell = 'posix' | 'powershell';

export function terminalShell(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Shell {
  return platform === 'win32' && !env.MSYSTEM ? 'powershell' : 'posix';
}

/** A literal string of PowerShell. The typographic single quotes end one as `'` does, so they are doubled as well. */
function psString(text: string): string {
  const literal = (part: string): string => `'${part.replaceAll(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
  if (!HIDDEN.test(text)) return literal(text);
  // No string of Windows PowerShell 5.1 has an escape for every character: each hidden one is added by its number.
  const hidden = (char: string): string => `[char]0x${char.codePointAt(0)!.toString(16)}`;
  const parts = text.split(new RegExp(`(${HIDDEN.source})`)).filter(Boolean).map((part) => (HIDDEN.test(part) ? hidden(part) : literal(part)));
  // It starts with a string, or `+` would add numbers.
  return `(${[...(HIDDEN.test(text[0]!) ? ["''"] : []), ...parts].join(' + ')})`;
}

/**
 * Whether PowerShell changes `arg` on the way to a program, unless the argument brings its own quotes: it drops an empty
 * one, leaves a double quote unescaped, and before version 7 lets a last backslash escape the quote it adds itself.
 */
function needsOwnQuotes(arg: string): boolean {
  return arg === '' || arg.includes('"') || (/\s/.test(arg) && arg.endsWith('\\'));
}

function isJson(text: string): boolean {
  if (!text.startsWith('{')) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The same JSON with no backslash before a quote, which PowerShell 7 counts another way than Windows PowerShell. */
function quoteSafeJson(arg: string): string {
  if (!isJson(arg)) return arg;
  return arg.replaceAll(/\\(.)(?=("?))/g, (escape, char: string, quote: string) => {
    if (char === '"') return String.raw`\u0022`;
    return char === '\\' && quote ? String.raw`\u005c` : escape;
  });
}

/**
 * One argument of a program, as PowerShell 5.1 and 7 both hand it on (with `$PSNativeCommandArgumentPassing` as 'Legacy',
 * see `formatCommand`). Its own quotes are read by the program: `""` inside them is one quote.
 */
function powershellArg(arg: string): string {
  // Only plain words go bare: a comma makes a list, `@` and `$` name variables, and `-a.b` is split in two.
  if (/^-{0,2}[A-Za-z0-9][A-Za-z0-9_-]*$/.test(arg)) return arg;
  if (!needsOwnQuotes(arg)) return psString(arg);
  const inner = quoteSafeJson(arg)
    .replaceAll(/(?<!\\)(\\*)"/g, '$1$1""')
    .replace(/(?<!\\)\\+$/, '$&$&');
  return psString(`"${inner}"`);
}

/**
 * Renders the command for display, to paste in `shell`. The system prompt that goes in a file is shown as a
 * placeholder, named by `promptLabel`; with `settingsLabel`, so is the inline `--settings` JSON.
 */
export function formatCommand(bin: string, args: string[], promptLabel?: string, settingsLabel?: string, shell: Shell = 'posix'): string {
  const quote = shell === 'posix' ? shellQuote : powershellArg;
  // In PowerShell a bare `<` stops the whole line from being read, with all that was pasted beside it.
  const placeholder = (label: string) => (shell === 'posix' ? `<${label}>` : psString(`<${label}>`));
  // rein's text is inline only beside a user's `--append-system-prompt-file`.
  const inline = args.includes('--append-system-prompt-file');
  let ownQuotes = false;
  const literal = (arg: string) => {
    ownQuotes ||= needsOwnQuotes(arg);
    return quote(arg);
  };
  const shownArg = (arg: string, i: number) => {
    const flag = args[i - 1];
    if (arg.startsWith(PROMPT_FILE_PREFIX) || (promptLabel && inline && flag === '--append-system-prompt')) return placeholder(promptLabel ?? 'system prompt');
    if (arg.startsWith(MCP_PRIVATE_PREFIX)) return literal(shownMcpConfig(arg));
    if (flag !== '--settings') return literal(arg);
    return settingsLabel ? placeholder(settingsLabel) : literal(shownSettings(arg));
  };
  const shown = args.map((arg, i) => shownArg(arg, i));
  const line = [quote(bin), ...shown].join(' ');
  if (shell === 'posix') return line;
  // A quoted name is only a string unless `&` calls it.
  const call = quote(bin) === bin ? line : `& ${line}`;
  // PowerShell 7 escapes quotes itself unless told not to; the block keeps the change from the rest of the session.
  return ownQuotes ? `& { $PSNativeCommandArgumentPassing = 'Legacy'; ${call} }` : call;
}

/** `line` run with these variables: for that command alone in a Unix shell, until it ends in PowerShell. */
export function withEnv(env: [string, string][], line: string, shell: Shell): string {
  if (env.length === 0) return line;
  if (shell === 'posix') return [...env.map(([key, value]) => `${key}=${shellQuote(value)}`), line].join(' ');
  // The person's own values come back after the line; assigning $null drops a variable they did not have.
  const keep = env.map(([key], i) => `$reinWas${i} = $env:${key}`);
  const set = env.map(([key, value]) => `$env:${key} = ${psString(value)}`);
  const restore = env.map(([key], i) => `$env:${key} = $reinWas${i}`).join('; ');
  return `${[...keep, ...set].join('; ')}; try { ${line} } finally { ${restore} }`;
}

/** `line` run in `cwd`, after which the shell is where it was; a folder that is gone runs nothing. */
export function inFolder(cwd: string, line: string, shell: Shell): string {
  if (shell === 'posix') return `(cd ${shellQuote(cwd)} && ${line})`;
  return `Push-Location -LiteralPath ${psString(cwd)} -ErrorAction Stop; try { ${line} } finally { Pop-Location }`;
}
