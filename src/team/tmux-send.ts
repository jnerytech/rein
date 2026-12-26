/**
 * Typing a fixed text into a member's tmux session, to wake it when the quota window has reset (ADR 0013,
 * decision 6, "Waking a member"). The caller has checked that the member is idle and that the call comes from
 * the member's own process; the checks here are the ones the screen and the user's settings can answer, made
 * right before the keys are sent. When one cannot be answered, nothing is typed.
 */
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { claudeConfigDir } from '../claude-store.js';
import { safeRead, sleepSync } from '../fs-util.js';
import { execTmux, literalArg, paneTarget } from './tmux.js';

/** Why nothing was typed, or, with `unsent`, why what was typed may still be in the box. */
export type SendRefusal = 'text' | 'dead' | 'screen' | 'draft' | 'editor-mode' | 'unsent' | 'failed';

/** How long the screen may take to show what was typed, and to clear after Enter. */
const SEEN_WITHIN_MS = 3000;
const LOOK_EVERY_MS = 50;

/** Longest text typed: a fixed sentence, never a member's words. */
const MAX_TEXT = 300;
/** Settings files are read up to this size; a bigger one cannot be told apart from a hostile one: not read, no typing. */
const MAX_SETTINGS_BYTES = 1024 * 1024;
/** The global `.claude.json` also keeps a history of projects and can be large. */
const MAX_GLOBAL_CONFIG_BYTES = 16 * 1024 * 1024;

const RULE = /^─{10,}$/;
/** How the upper rule of a named session starts: dashes, a space, and no `↑`. */
const NAMED_RULE_START = /^─{2,} [^\s↑]/;
/** Claude Code's prompt mark; a space or a no-break space, then what is typed, follow it. */
const PROMPT = '❯';
/** The mode line Claude Code draws under the box while a vim editor mode is on. */
const VIM_LINE = /--\s*(INSERT|NORMAL|VISUAL|VISUAL LINE|REPLACE)\s*--/;

/**
 * Whether `line` is the upper rule of a named session (`--name`, `/rename`): Claude Code writes the name near its right
 * end. Not the rule of a long draft scrolled out of sight, which says how many lines are above (`↑ 31 more`). In two
 * steps, so neither pattern backtracks.
 */
function isNamedRule(line: string): boolean {
  const start = NAMED_RULE_START.exec(line);
  return start !== null && !line.includes('↑') && / ─+$/.test(line.slice(start[0].length));
}

/**
 * The lines of Claude Code's input box, from the last prompt line: it has a rule right above it, which may carry
 * the session's name, the other lines of the box are indented, a rule closes it, and no vim mode line is under the
 * box. Undefined for a screen with no such box, as with a dialog or a question in its place.
 */
function inputBox(screen: string): string[] | undefined {
  const lines = screen.split('\n').map((line) => line.trimEnd());
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i]!.startsWith(PROMPT)) {
    at = i;
    break;
  }
  if (at < 1 || !(RULE.test(lines[at - 1]!) || isNamedRule(lines[at - 1]!))) return undefined;
  let end = at + 1;
  while (end < lines.length && (lines[end] === '' || lines[end]!.startsWith(' '))) end++;
  if (end >= lines.length || !RULE.test(lines[end]!) || lines.slice(end + 1).some((line) => VIM_LINE.test(line))) return undefined;
  return [lines[at]!.slice(PROMPT.length).trimStart(), ...lines.slice(at + 1, end)];
}

/** Whether the input box has nothing in it: a draft, and a second line even when empty, both fail it. */
export function inputBoxEmpty(screen: string): boolean {
  const box = inputBox(screen);
  return box?.length === 1 && box[0] === '';
}

/** Whether the input box holds `text` and no more, however the box wraps it. */
function inputBoxHolds(screen: string, text: string): boolean {
  const bare = (s: string) => s.replaceAll(/\s/g, '');
  const box = inputBox(screen);
  return box !== undefined && bare(box.join('')) === bare(text);
}

/** Whether the screen comes to show what `sees` asks within `SEEN_WITHIN_MS`. */
function comesToShow(capture: () => string, sees: (screen: string) => boolean): boolean {
  for (let waited = 0; ; waited += LOOK_EVERY_MS) {
    if (sees(capture())) return true;
    if (waited >= SEEN_WITHIN_MS) return false;
    sleepSync(LOOK_EVERY_MS);
  }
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
  if (projectDir?.startsWith('/')) files.push(join(projectDir, '.claude', 'settings.json'), join(projectDir, '.claude', 'settings.local.json'));
  return files.some(vimIn);
}

/** The tmux arguments that type `text`, as it is. */
export function sendKeysArgs(name: string, text: string): string[] {
  return ['send-keys', '-t', paneTarget(name), '-l', '--', literalArg(text)];
}

/**
 * Types `text` and Enter into the session `name`, after the checks: a plain text, a live pane, an editor mode that
 * is not vim, and an input box on its screen that is empty, or holds this text from an earlier try. Enter goes on
 * its own, once the box shows the text: Claude Code takes one that arrives with a text this long for a line break of
 * a paste (seen in 2.1.358). `sent` only once the box is empty again. `projectDir` overrides the pane's folder in
 * tests.
 */
export function sendText(name: string, text: string, env: NodeJS.ProcessEnv = process.env, projectDir?: string): 'sent' | SendRefusal {
  if (text.length === 0 || text.length > MAX_TEXT || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return 'text';
  try {
    const target = paneTarget(name);
    const state = execTmux(['display-message', '-p', '-t', target, '#{pane_dead}\t#{pane_current_path}']).replace(/\n$/, '');
    const [dead = '1', path = ''] = state.split('\t');
    if (dead !== '0') return 'dead';
    if (editorModeIsVim(projectDir ?? path, env)) return 'editor-mode';
    const capture = () => execTmux(['capture-pane', '-p', '-t', target]);
    const screen = capture();
    if (!inputBoxHolds(screen, text)) {
      if (!inputBoxEmpty(screen)) return /(^|\n)❯/.test(screen) ? 'draft' : 'screen';
      execTmux(sendKeysArgs(name, text));
      // Without the text in the box, Enter could answer whatever took its place.
      if (!comesToShow(capture, (now) => inputBoxHolds(now, text))) return 'unsent';
    }
    execTmux(['send-keys', '-t', target, 'Enter']);
    return comesToShow(capture, inputBoxEmpty) ? 'sent' : 'unsent';
  } catch {
    return 'failed';
  }
}
