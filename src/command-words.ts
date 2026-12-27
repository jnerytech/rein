/** Which words of a text are one command the person may copy, so that the wrapping of terminal output never breaks it. */

import { COMMANDS } from './args.js';

/** The words that follow a program's name in a command rein tells the person to run. */
const OTHER_PROGRAMS: Readonly<Record<string, readonly string[]>> = {
  git: ['add', 'branch', 'checkout', 'clean', 'commit', 'config', 'diff', 'fetch', 'for-each-ref', 'init', 'log', 'merge', 'reset', 'restore', 'rm', 'stash', 'status', 'switch', 'worktree'],
  tmux: ['attach', 'kill-server', 'kill-session', 'ls', 'new-session'],
  npm: ['i', 'install', 'uninstall', 'update'],
  sudo: ['apt', 'apt-get', 'dnf', 'pacman'],
  claude: ['auth', 'mcp', 'update'],
  opencode: ['auth'],
};
const WORKTREE = ['add', 'list', 'lock', 'prune', 'remove', 'repair', 'unlock'];
/** Where one more word is part of the command: `git worktree list`, `sudo apt install`, `claude auth login`. */
const THIRD: Readonly<Record<string, readonly string[]>> = {
  'git worktree': WORKTREE,
  'sudo apt': ['install'],
  'sudo apt-get': ['install'],
  'sudo dnf': ['install'],
  'claude auth': ['login', 'logout', 'status'],
};
/** The flags whose next word is their value. */
const WITH_VALUE = new Set(
  ('--as --autocompact --effort --lang --limit --margins --max --max-model-calls --max-resumes --max-wait-hours --mode --model --name --only --persona ' +
    '--profile --quota --quota-margins --recruit-autocompact --recruit-effort --recruit-model --remove --run --save --specs --tier --url --worktrees -t -D').split(' '),
);
/** The commands whose argument may be any name, so one that ends a sentence is taken for it. */
const TAKES_NAME = new Set([
  'context link', 'context promote', 'opencode allow', 'opencode login', 'opencode logout', 'persona copy', 'persona new', 'profile add', 'profile edit',
  'profile key', 'profile remove', 'profile test', 'profile use', 'team add', 'team attach', 'team refresh', 'team remove', 'team tell',
]);
/** The words that are arguments of one command wherever they stand. */
const ARGUMENTS_OF: Readonly<Record<string, readonly string[]>> = { 'project store': ['default', 'external', 'repo'] };
/** Words that end a sentence after a command and are no name: "run rein team refresh again". */
const NOT_A_NAME = new Set(['agora', 'again', 'antes', 'aqui', 'depois', 'first', 'here', 'instead', 'later', 'lá', 'now', 'there', 'too']);
/** A word that is an argument wherever it stands: a path, a setting, a number, a session or a member, a package. */
const ARGUMENT = /[=/\\~]|^\.\w|^\d+$|-\d+$|^(lead|all|\.\.\.|…)$|^@/;

/** A word without the quote, backtick or parenthesis it opens with. */
const opening = (word: string): string => word.replace(/^["'`(]+/, '');

/** `text` without the run of `marks` it ends with. A loop: a pattern anchored at the end backtracks. */
export function without(text: string, marks: string): string {
  let end = text.length;
  while (end && marks.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/** A word without what closes a sentence, a quotation or a parenthesis. */
const closing = (word: string): string => without(word, `"'\`).,;:!?`);
/** Whether nothing of the command follows `word`. */
const ends = (word: string): boolean => closing(word) !== word;

/** `rein <command> [<subcommand>]`, or `rein --flag`. */
function reinWords(words: readonly string[], at: number): number {
  const [next = '', verb] = [words[at + 1], words[at + 2]];
  const sub = closing(next);
  if (sub.startsWith('-')) return 2;
  if (!Object.hasOwn(COMMANDS, sub) && sub !== 'help') return 0;
  if (ends(next) || verb === undefined) return 2;
  const known = sub === 'help' ? ['all'] : COMMANDS[sub]!;
  return known.includes(closing(verb)) ? 3 : 2;
}

/** How many words the program and its subcommand take at `at`: 0 when no command starts there. */
function headWords(words: readonly string[], at: number): number {
  const program = opening(words[at]!);
  const [next, third] = [words[at + 1], words[at + 2]];
  if (next === undefined || ends(words[at]!)) return 0;
  if (program === 'rein') return reinWords(words, at);
  const sub = closing(next);
  if (program === 'kill') return sub.startsWith('-') ? 2 : 0;
  if (program === 'chmod') return /^([ugoa]*[-+=][rwxst]+|\d{3,4})$/.test(sub) ? 2 : 0;
  if ((program === 'claude' || program === 'opencode') && sub.startsWith('--')) return 2;
  if (!Object.hasOwn(OTHER_PROGRAMS, program) || !OTHER_PROGRAMS[program]!.includes(sub)) return 0;
  return !ends(next) && third !== undefined && THIRD[`${program} ${sub}`]?.includes(closing(third)) ? 3 : 2;
}

/** The word after the placeholder or the quoted value that starts at `from`, else `from`. */
function afterGroup(words: readonly string[], from: number): number {
  const close = { '<': '>', "'": "'" }[words[from]![0]!];
  if (close === undefined) return from;
  for (let i = from; i < words.length; i++) {
    const word = words[i]!;
    if ((i > from || word.length > 1) && without(word, '.,;:)"`').endsWith(close)) return i + 1;
  }
  return from;
}

/** How many words the argument at `at` takes: 0 when `command` ends before it. `name`: a word that ends the sentence is one. */
function argumentWords(words: readonly string[], at: number, command: string, name: boolean): number {
  const word = words[at]!;
  const group = afterGroup(words, at);
  if (group > at) return group - at;
  if (word.startsWith('-')) return WITH_VALUE.has(word) && words[at + 1] !== undefined ? 2 : 1;
  const bare = closing(word);
  return ARGUMENT.test(bare) || ARGUMENTS_OF[command]?.includes(bare) || (name && ends(word) && !NOT_A_NAME.has(bare)) ? 1 : 0;
}

/**
 * How many words from `at` are one command; 0 when none starts there. It ends before an `[optional]` part: a line of
 * usage is read, not copied.
 */
export function commandWords(words: readonly string[], at: number): number {
  const head = headWords(words, at);
  if (!head) return 0;
  const program = opening(words[at]!);
  // The command and its subcommand, for one of rein's.
  const command = program === 'rein' ? `${closing(words[at + 1]!)} ${closing(words[at + head - 1]!)}` : '';
  const named = TAKES_NAME.has(command);
  // `sudo apt install` is told with its package.
  let end = at + head + (program === 'sudo' && head === 3 && !ends(words[at + 2]!) && words[at + 3] !== undefined ? 1 : 0);
  let positional = false;
  while (end < words.length && !ends(words[end - 1]!)) {
    const taken = argumentWords(words, end, command, named && !positional);
    if (!taken) break;
    positional ||= !words[end]!.startsWith('-');
    end += taken;
  }
  return end - at;
}
