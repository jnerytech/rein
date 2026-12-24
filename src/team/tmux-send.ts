/**
 * Typing a fixed text into a member's tmux session, to wake it when the quota window has reset (ADR 0013,
 * decision 6, "Waking a member"). The caller has checked that the member is idle and that the call comes from
 * the member's own process; the checks here are the ones the screen and the user's settings can answer, made
 * right before the keys are sent. When one cannot be answered, nothing is typed.
 */
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { claudeConfigDir } from '../claude-store.js';
import { safeRead } from '../fs-util.js';
import { execTmux, literalArg, paneTarget } from './tmux.js';

/** Why nothing was typed. */
export type SendRefusal = 'text' | 'dead' | 'screen' | 'draft' | 'editor-mode' | 'failed';

/** Longest text typed: a fixed sentence, never a member's words. */
const MAX_TEXT = 300;
/** Settings files are read up to this size; a bigger one cannot be told apart from a hostile one: not read, no typing. */
const MAX_SETTINGS_BYTES = 1024 * 1024;
/** The global `.claude.json` also keeps a history of projects and can be large. */
const MAX_GLOBAL_CONFIG_BYTES = 16 * 1024 * 1024;

const RULE = /^─{10,}$/;
/**
 * The upper rule of a named session (`--name`, `/rename`): Claude Code writes the name near its right end. Not the
 * rule of a long draft scrolled out of sight, which says how many lines are above (`↑ 31 more`).
 */
const NAMED_RULE = /^─{2,} [^\s↑][^↑]*? ─+$/;
/** Claude Code's prompt mark, then a space or a no-break space, then what is typed. */
const PROMPT = /^❯[\s\u00a0]*(.*)$/;
/** The mode line Claude Code draws under the box while a vim editor mode is on. */
const VIM_LINE = /--\s*(INSERT|NORMAL|VISUAL|VISUAL LINE|REPLACE)\s*--/;

/**
 * Whether the screen shows Claude Code's input box with nothing in it: the last prompt line is empty, with a
 * rule right above it, which may carry the session's name, and one right below, and no vim mode line under the box. A draft, a second line of text,
 * a dialog or a question in the place of the box all fail it.
 */
export function inputBoxEmpty(screen: string): boolean {
  const lines = screen.split('\n').map((line) => line.trimEnd());
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (PROMPT.test(lines[i]!)) {
    at = i;
    break;
  }
  if (at < 1 || at + 1 >= lines.length) return false;
  if (PROMPT.exec(lines[at]!)![1] !== '') return false;
  if (!(RULE.test(lines[at - 1]!) || NAMED_RULE.test(lines[at - 1]!)) || !RULE.test(lines[at + 1]!)) return false;
  return !lines.slice(at + 2).some((line) => VIM_LINE.test(line));
}

/** True when `settings.json` text sets `editorMode` to something but "normal"; unreadable text counts as vim. */
function vimIn(file: string): boolean {
  // A link is followed, as Claude Code does; one that leads nowhere is a missing file.
  let real: string;
  try {
    real = realpathSync(file);
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ENOENT';
  }
  const read = safeRead(real, file.endsWith('.claude.json') ? MAX_GLOBAL_CONFIG_BYTES : MAX_SETTINGS_BYTES);
  if ('unreadable' in read) return true;
  try {
    const data: unknown = JSON.parse(read.text);
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return true;
    const mode = (data as Record<string, unknown>).editorMode;
    return mode !== undefined && mode !== 'normal';
  } catch {
    return true;
  }
}

/**
 * Whether the user's `editorMode` may be vim: in the Claude Code folder's `settings.json` and in the project's
 * `.claude/settings.json` and `settings.local.json`. A file that is there and cannot be read or understood
 * counts as vim (letters typed into vim's normal mode are commands, not text).
 */
export function editorModeIsVim(projectDir: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  // `editorMode` lives in settings.json and, in newer versions, in the global config `.claude.json`.
  const files = [join(claudeConfigDir(env), 'settings.json'), join(claudeConfigDir(env), '.claude.json')];
  if (env.HOME) files.push(join(env.HOME, '.claude.json'));
  if (projectDir !== undefined && projectDir.startsWith('/')) files.push(join(projectDir, '.claude', 'settings.json'), join(projectDir, '.claude', 'settings.local.json'));
  return files.some(vimIn);
}

/** The tmux arguments that type `text` and press Enter, in one call (one command, `;`, the next). */
export function sendKeysArgs(name: string, text: string): string[] {
  const target = paneTarget(name);
  return ['send-keys', '-t', target, '-l', '--', literalArg(text), ';', 'send-keys', '-t', target, 'Enter'];
}

/**
 * Types `text` and Enter into the session `name`, after the checks: a plain text, a live pane, an empty
 * input box on its screen, and an editor mode that is not vim. `projectDir` overrides the pane's folder in tests.
 */
export function sendText(name: string, text: string, env: NodeJS.ProcessEnv = process.env, projectDir?: string): 'sent' | SendRefusal {
  if (text.length === 0 || text.length > MAX_TEXT || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return 'text';
  try {
    const target = paneTarget(name);
    const state = execTmux(['display-message', '-p', '-t', target, '#{pane_dead}\t#{pane_current_path}']).replace(/\n$/, '');
    const [dead = '1', path = ''] = state.split('\t');
    if (dead !== '0') return 'dead';
    if (editorModeIsVim(projectDir ?? path, env)) return 'editor-mode';
    const screen = execTmux(['capture-pane', '-p', '-t', target]);
    if (!inputBoxEmpty(screen)) return /(^|\n)❯/.test(screen) ? 'draft' : 'screen';
    execTmux(sendKeysArgs(name, text));
    return 'sent';
  } catch {
    return 'failed';
  }
}
