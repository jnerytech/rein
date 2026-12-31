/**
 * How a hook or a plugin of the person's is named to them (ADR 0036): by the script or program it runs, never with an argument,
 * where a key can be, and by when it runs, never by the event's name. The list of `rein bring` finds a hook by another name,
 * `Event (matcher): program`, which `guards.ts` makes and which stays as saved lists have it.
 */
import { existsSync } from 'node:fs';
import { KEYS } from './fs-util.js';
import type { MenuTexts } from './menu-texts.js';

const hasKey = (word: string): boolean => KEYS.some((key) => key.test(word));

/** A word the list's name of a hook can hold: a program or a script, with no value set in it. Saved lists have it so. */
export const isSafeWord = (word: string): boolean => /^[\w@%+:,./~${}()\\ -]+$/.test(word) && !hasKey(word);

/** A word a person may be shown: with the letters of any language, as their folders have, and no address or user with a password. */
export const canShow = (word: string): boolean => /^[\p{L}\p{M}\p{N}_@%+:,./~${}()\\ -]+$/u.test(word) && !hasKey(word) && !word.includes('://') && !/^[^\\/:]*:[^\\/@]*@/.test(word);

/** A shell or a runner: what it runs says more than its own name. */
const SHELL = /^(?:sh|bash|zsh|dash)$/;
const POWERSHELL = /^(?:powershell|pwsh)$/;
const PACKAGE_RUNNER = /^(?:npx|bunx|uvx)$/;
const INTERPRETER = /^(?:node|bun|deno|py|python[\d.]*|ruby|perl|php)$/;

/** A command's words: quoted and unquoted parts that touch are one word, and `;`, `&` and `|` stand alone. */
const PARTS = [/"[^"]*"/, /'[^']*'/, /[^\s"';&|<>]+/].map(({ source }) => source).join('|');
const WORDS = new RegExp(`(?:${PARTS})+|[;&|]+`, 'g');
const wordsOf = (command: string): string[] => [...command.matchAll(WORDS)].map(([word]) => word.replaceAll(/"([^"]*)"|'([^']*)'/g, '$1$2'));
const SEPARATOR = /^[;&|]+$/;

const lastPart = (word: string): string => word.split(/[\\/]/).findLast((part) => part !== '') ?? word;
const isFile = (word: string | undefined): word is string => word !== undefined && /(?:[\\/])|(?:\.\w+$)/.test(word);
const SCRIPT_FILE = /\.(?:cmd|bat|exe|ps1|sh|js|mjs|cjs|ts|py|rb|pl|php)$/i;

/** How deep a command inside a command is followed. */
const DEEPEST = 3;

/** Words that come before the command that matters. */
const BEFORE = new Set(['call', 'exec', 'nohup', 'command']);
/** A command that only sets the ground for the next one. */
const SETS_UP = new Set(['cd', 'pushd', 'chcp', 'set', 'export']);
/** A shell's own words: what follows them names nothing. */
const KEYWORDS = new Set(['if', 'for', 'while', 'until', 'case', 'test', '[', '[[', '{', '(']);

/** The command of a text a shell is given: the first that does more than set the ground. */
function inText(text: string | undefined, depth: number): string | undefined {
  if (text === undefined) return undefined;
  // A path with blanks, given whole. Only a file that is there: any other text can be a command and its arguments.
  if (SCRIPT_FILE.test(text) && existsSync(text)) return text;
  return inWords(wordsOf(text), depth);
}

function inWords(words: readonly string[], depth: number): string | undefined {
  const segments: string[][] = [[]];
  for (const word of words) {
    if (SEPARATOR.test(word)) segments.push([]);
    else segments.at(-1)!.push(word);
  }
  const commands = segments.map((segment) => segment.slice(segment.findIndex((word) => !/^\w+=/.test(word) && !BEFORE.has(word.toLowerCase())))).filter((segment) => segment.length > 0);
  const found = commands.find(([first]) => !SETS_UP.has(first!.toLowerCase()));
  const first = found?.[0];
  if (first === undefined || KEYWORDS.has(first) || first.startsWith('$') && !/[\\/]/.test(first)) return undefined;
  return runs(found!, depth + 1);
}

/** What a shell or a runner is given to run; undefined where its words say nothing that can be named. */
type Given = (args: readonly string[], depth: number) => string | undefined;

/** Switches known to take no word of their own. */
const ALONE = new Set(
  '--yes --quiet --silent --login --offline --prefer-offline --no-install --no-warnings --enable-source-maps -noprofile -nop -nologo -nol -noninteractive -noni -noexit -sta -mta'.split(' '),
);
/** And those of one letter each. */
const LETTERS_ALONE = /^-[eilquvxy]+$/i;
const isAlone = (arg: string): boolean => ALONE.has(arg.toLowerCase()) || LETTERS_ALONE.test(arg);

/** What a switch means to a command: the answer, or how many words after it are its own. */
type Handled = (arg: string, at: number) => number | { found: string | undefined } | undefined;

/**
 * What `plain` makes of the first word of `args` that is no switch, after what `handled` takes. After a switch rein does not
 * know, the word can be its value, where a key can be: only a script's file is taken there.
 */
function firstPlain(args: readonly string[], handled: Handled, plain: (at: number) => string | undefined = (at) => args[at]): string | undefined {
  let isMaybeValue = false;
  for (let at = 0; at < args.length; at++) {
    const arg = args[at]!;
    const what = handled(arg, at);
    if (what === undefined && !arg.startsWith('-')) return !isMaybeValue || SCRIPT_FILE.test(arg) ? plain(at) : undefined;
    if (typeof what === 'object') return what.found;
    at += what ?? 0;
    isMaybeValue = what === undefined && !isAlone(arg) && !arg.includes('=');
  }
  return undefined;
}

const ofCmd: Given = (args, depth) => {
  const at = args.findIndex((arg) => /^\/[ck]$/i.test(arg));
  const rest = args.slice(at + 1);
  if (at < 0 || rest.length === 0) return undefined;
  return rest.length === 1 ? inText(rest[0], depth) : inWords(rest, depth);
};

const ofShell: Given = (args, depth) => {
  const found = firstPlain(args, (arg, at) => {
    if (/^-[a-z]*c$/.test(arg)) return { found: inText(args[at + 1], depth) };
    if (arg === '-s') return { found: undefined };
    return /^(?:-[a-z]*o|--rcfile|--init-file)$/.test(arg) ? 1 : undefined;
  });
  return isFile(found) ? found : undefined;
};

/** The switches of PowerShell that take a word of their own. */
const POWERSHELL_VALUES = /^[-/](?:ex|ep|executionpolicy|w|windowstyle|v|version|wd|workingdirectory|if|inputformat|of|outputformat|configurationname)$/i;

const ofPowerShell: Given = (args, depth) => firstPlain(args, (arg, at) => {
  if (/^[-/](?:f|file)$/i.test(arg)) return { found: args[at + 1] };
  if (/^[-/](?:c|command)$/i.test(arg)) return { found: args.length === at + 2 ? inText(args[at + 1], depth) : inWords(args.slice(at + 1), depth) };
  if (/^[-/](?:e|ec|en|enc|encodedcommand)$/i.test(arg)) return { found: undefined };
  return POWERSHELL_VALUES.test(arg) ? 1 : undefined;
}, (at) => inWords(args.slice(at), depth));

const ofPackageRunner: Given = (args, depth) => firstPlain(args, (arg, at) => {
  if (arg === '-c' || arg === '--call') return { found: inText(args[at + 1], depth) };
  return /^(?:-p|--package|--registry|--cache|--userconfig)$/.test(arg) ? 1 : undefined;
});

function ofInterpreter(kind: string): Given {
  return (args) => {
    const found = firstPlain(args, (arg, at) => {
      // Code given on the line has no name, and can hold anything.
      if (/^(?:-c|-e|-p|--eval|--print)$/.test(arg) || (kind === 'php' && arg === '-r')) return { found: undefined };
      if (arg === '-m') return { found: args[at + 1] };
      if (/^(?:-r|--require|--import|--loader|--env-file|-W|-X)$/.test(arg)) return 1;
      return arg === 'run' && (kind === 'deno' || kind === 'bun') ? 0 : undefined;
    });
    // `-m` names a module, which is no file.
    return isFile(found) || args.includes('-m') ? found : undefined;
  };
}

function given(kind: string): Given | undefined {
  if (kind === 'cmd') return ofCmd;
  if (SHELL.test(kind)) return ofShell;
  if (POWERSHELL.test(kind)) return ofPowerShell;
  if (PACKAGE_RUNNER.test(kind)) return ofPackageRunner;
  return INTERPRETER.test(kind) ? ofInterpreter(kind) : undefined;
}

/** `env` runs what follows its switches and variables. */
function ofEnv(args: readonly string[], depth: number): string | undefined {
  return firstPlain(args, (arg, at) => {
    if (arg === '-S') return { found: inWords([...wordsOf(args[at + 1] ?? ''), ...args.slice(at + 2)], depth) };
    if (/^(?:-u|-C|--unset|--chdir)$/.test(arg)) return 1;
    return /^\w+=/.test(arg) ? 0 : undefined;
  }, (at) => runs(args.slice(at), depth + 1));
}

/** The word that names what `words` runs: the script of a shell or a runner, else the program. */
function runs(words: readonly string[], depth: number): string | undefined {
  const [program, ...args] = words;
  if (program === undefined || depth > DEEPEST) return program;
  const kind = lastPart(program).toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');
  const found = kind === 'env' ? ofEnv(args, depth) : given(kind)?.(args, depth);
  // What cannot be shown leaves the program to name it.
  return found !== undefined && canShow(found) ? found : program;
}

/** The last part of a script or program; a package keeps its scope. */
export const shortWord = (word: string): string => (/^@\S+$/.test(word) ? word : lastPart(word));

/** A command hook's script or program as written, with no argument; 'command' where it cannot be shown. */
export function commandWord(command: string, args: unknown): string {
  // With `args`, `command` is the program alone, blanks and all. Without, `cmd /c ""x" y"` has an outer pair of quotes to take off.
  const words = Array.isArray(args) ? [command, ...args.map(String)] : wordsOf(command.replace(/(\/[ck]\s+)"(".*)"\s*$/i, '$1$2'));
  const found = runs(words, 0);
  return found !== undefined && canShow(found) ? found : 'command';
}

/** Why one would not work, naming the program that is not there: a hook can be shown by its script, which is. */
export const whyBroken = (t: MenuTexts, why: keyof MenuTexts['repoOnly']['guardWhy'], missing?: string): string =>
  missing === undefined ? t.repoOnly.guardWhy[why] : t.repoOnly.programMissing(missing);

/** `Event (matcher): runs #n`, as the list of `rein bring` finds a hook. */
const HOOK_NAME = /^([A-Z][A-Za-z]+)(?: \((.*)\))?: (.*?)(?: #\d+)?$/s;

export function hookParts(name: string): { event: string; matcher: string; runs: string } | undefined {
  const [, event, matcher = '', what] = HOOK_NAME.exec(name) ?? [];
  return event === undefined ? undefined : { event, matcher, runs: what! };
}

/** A thing of the person's by its name to them. `shown` is of a hook that is there; of one that is gone, the list's name tells. */
export function shownName(name: string, shown?: string): string {
  if (shown !== undefined) return shown;
  const parts = hookParts(name);
  return parts ? shortWord(parts.runs) : name;
}

/** What a list of things shows one by. */
interface Named {
  kind: string;
  name: string;
  shown?: string;
  why?: string;
  missing?: string;
}

export const shownAs = ({ kind, name, shown }: Named): string => (kind === 'hook' ? shownName(name, shown) : name);

/**
 * `things` as a list lines them: the hooks of one script or program are one line, unless `said` differs between them or one has
 * a trouble the others do not.
 */
export const asLines = <T extends Named>(things: readonly T[], said: (thing: T) => string = () => ''): [T, ...T[]][] =>
  [...Map.groupBy(things, (thing) => (thing.kind === 'hook' ? `hook\0${shownAs(thing)}\0${thing.why ?? ''}\0${thing.missing ?? ''}\0${said(thing)}` : `${thing.kind}\0${thing.name}`)).values()] as [T, ...T[]][];

/** When the hooks of `names` run, in few words: the one moment, or how many. '' for what is no hook. */
export function whenOf(t: MenuTexts, names: readonly string[]): string {
  const { when, moments } = t.bring.screen;
  const all = [...new Set(names.flatMap((name) => {
    const parts = hookParts(name);
    return parts ? [when(parts.event, parts.matcher)] : [];
  }))];
  return all.length > 1 ? moments(all.length) : (all[0] ?? '');
}

/**
 * The names of the list as a line says them: the hooks of one script or program together, with when they run. `shown` gives the
 * name of each that is there.
 */
export function namedGuards(t: MenuTexts, names: readonly string[], shown: ReadonlyMap<string, string> = new Map()): string[] {
  const groups = Map.groupBy(names, (name) => (hookParts(name) ? `hook ${shownName(name, shown.get(name))}` : name));
  return [...groups.values()].map((some) => {
    const [first] = some as [string, ...string[]];
    const when = whenOf(t, some);
    return when ? `${shownName(first, shown.get(first))} (${when})` : first;
  });
}
