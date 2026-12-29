/**
 * Which `.env` files a tool call of a session would read or write over (ADR 0037). It reads a command as far as
 * accidents go: a program it does not know passes, and so does a name built in parts. A pattern is handed on for the
 * hook to compare with the folder (secret-glob.ts). Imports nothing.
 */

/** A part of a name that says the file holds no secret. */
const NO_SECRET = /^(?:example|sample|template|dist|defaults|schema)$/i;
/** `.env`, or `.env` and more, at the end of a path, an option (`--file=.env`), `@.env` or `HEAD:.env`. */
const ENV_END = /(?:^|[/\\=@:])\.env((?:[.*?[][^/\\]*)?)$/i;

/** Whether `word` names a file that holds passwords: `.env` or `.env.<anything>`, not an example of one. */
export function isEnvFile(word: string): boolean {
  const found = ENV_END.exec(word);
  return found !== null && !found[1]!.split('.').some((part) => NO_SECRET.test(part));
}

export interface Hit {
  /** The word that names the file, as the command has it. */
  word: string;
  /** The command writes over the file without reading it: it matters only where the file has values. */
  onto?: true;
  /** The shell takes the word for a pattern: the folder says which files it names. */
  pattern?: true;
  /** Where a `cd` before it went, for a pattern. */
  from?: string;
  /** The pattern is a glob of the Grep tool, which ripgrep looks for at any depth. */
  glob?: true;
  /** One that matches any name, `.env` among others: `*`, `*.env`. */
  broad?: true;
}

/** Whether the last part of `pattern` could match a `.env`. Bash's `*` and `?` match no leading dot, PowerShell's do. */
export function couldName(pattern: string, powershell: boolean): boolean {
  const last = pattern.split(powershell ? /[/\\]/ : '/').at(-1)!;
  if (!powershell && !last.startsWith('.')) return false;
  const wild = last.search(/[*?[]/);
  const before = (wild < 0 ? last : last.slice(0, wild)).toLowerCase();
  return '.env'.startsWith(before) || before.startsWith('.env');
}

/** The most words one with braces may stand for, and the longest one that is taken apart. */
const MOST_BRACED = 64;
const LONGEST_BRACED = 1024;

/** The first `{a,b}` of `word`: where it opens and closes, and what stands between its commas. */
function firstBraces(word: string): { open: number; close: number; choices: string[] } | undefined {
  for (let open = word.indexOf('{'); open >= 0; open = word.indexOf('{', open + 1)) {
    const commas: number[] = [];
    for (let i = open + 1, depth = 0; i < word.length; i++) {
      if (word[i] === '{') depth++;
      else if (word[i] === ',' && depth === 0) commas.push(i);
      else if (word[i] === '}' && depth-- === 0) {
        if (commas.length === 0) break;
        const ends = [open, ...commas, i];
        return { open, close: i, choices: ends.slice(1).map((end, at) => word.slice(ends[at]! + 1, end)) };
      }
    }
  }
  return undefined;
}

/** The words that `word` stands for once bash opens its braces, in bash's order. */
function braced(word: string): string[] {
  if (word.length > LONGEST_BRACED) return [word];
  const done: string[] = [];
  // The next one to open is the last.
  const open = [word];
  while (open.length > 0 && done.length + open.length <= MOST_BRACED) {
    const one = open.pop()!;
    const found = firstBraces(one);
    if (!found) done.push(one);
    else open.push(...found.choices.map((choice) => one.slice(0, found.open) + choice + one.slice(found.close + 1)).reverse());
  }
  return [...done, ...open.reverse()];
}

/** The names the Grep tool's `glob` searches: each of its parts, braces opened, but those it leaves out (`!`). */
export function globParts(glob: string): string[] {
  // Claude Code takes the parts at blanks, and at the commas that stand in no braces.
  return glob
    .split(/\s+/)
    .flatMap((word) => (word.includes('{') ? [word] : word.split(',')))
    .flatMap((word) => braced(word))
    .filter((word) => word !== '' && !word.startsWith('!'));
}

/** How the words of one command are read. */
interface Reading {
  /** The words with a `*`, `?` or `[` that the shell acts on. */
  live: ReadonlySet<string>;
  powershell: boolean;
}

const BACKSLASH = '\u005C';

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

const READS = words(
  'cat tac nl less more head tail bat batcat sed awk gawk mawk grep egrep fgrep rg ag ugrep strings xxd od hexdump base64 base32 cut sort uniq diff comm paste fold rev tr dd jq yq column view vi vim nano emacs source . type get-content gc select-string sls',
);
/** Their first word that is no option is what to look for, not a file. */
const PATTERN_FIRST = /^(?:[efu]?grep|rg|ag|sed|[gm]?awk|jq|yq|select-string|sls)$/;
const COPIES = words('cp mv ln install rsync scp tar zip 7z curl wget copy move copy-item move-item cpi mi');
/** The last word of these is where the file goes, not one they read. */
const DESTINATION_LAST = words('cp mv ln install rsync scp copy move copy-item move-item cpi mi');
/** Programs that write over the files they are given, unless told to add to them. */
const WRITES = words('tee set-content out-file sc');
const WRAPPERS = words('sudo command builtin exec time nohup nice xargs env stdbuf timeout if elif while until do then else ! {');
/** Options of a search that take the next word, and of `jq` that take the next two. */
const TAKES_ONE = words('-A -B -C -m -g -t -T --context --max-count');
const TAKES_TWO = words('--arg --argjson --slurpfile --rawfile --argfile');
const GIT_SHOWS = words('show diff grep cat-file hash-object blame log');
const SHELLS = /^(?:sh|bash|zsh|dash|pwsh|powershell)$/;
/** The parameters of `Select-String`: an ambiguous start is taken for the first, so `path` stands before `pattern`. */
const SELECT_STRING = 'path pattern literalpath lp pspath exclude include context encoding inputobject culture allmatches casesensitive list noemphasis notmatch quiet raw simplematch'.split(' ');
const SWITCHES = words('allmatches casesensitive list noemphasis notmatch quiet raw simplematch');
const PATH_OF = words('path literalpath lp pspath');
const CHANGES_FOLDER = words('cd pushd chdir sl set-location push-location');
const RUNS_CODE = /^(?:node|bun|deno|python[\d.]*|ruby|perl|php|sh|bash|zsh|dash|pwsh|powershell)$/;
const CODE_FLAG = /^(?:-[a-z]*c|-e|-p|-pe|-ne|--eval|--print|-r|-command)$/i;
/** `.env` named in the text of a program. */
const NAMED_IN_CODE = /(?<![\w.-])\.env(?!\w)(?!\.(?:example|sample|template|dist|defaults|schema)\b)/i;

interface Segment {
  words: string[];
  /** The files `>` writes over. */
  over: string[];
  /** The files `<` reads. */
  from: string[];
  /** `||` stands before it. */
  otherwise: boolean;
}

interface Token {
  text?: string;
  operator?: string;
}

/**
 * The text between the quote at `from` and the one that closes it, where that one is, and what of a double-quoted text
 * a shell still runs: its `$(…)` and backticks, but not an escaped one.
 */
function quoted(command: string, from: number, escape: string): { text: string; closed: number; run: string[] } {
  const quote = command[from]!;
  let text = '';
  let live = '';
  let i = from + 1;
  for (; i < command.length && command[i] !== quote; i++) {
    const escaped = quote === '"' && command[i] === escape && i + 1 < command.length;
    if (escaped) i++;
    text += command[i]!;
    live += escaped ? ' ' : command[i]!;
  }
  const run = quote === '"' ? [...live.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)].map((found) => found[1] ?? found[2]!) : [];
  return { text, closed: i, run };
}

/** Where the line that holds `from` ends, before its line break. */
function lastOfLine(text: string, from: number): number {
  const at = text.indexOf('\n', from);
  return at < 0 ? text.length : at - 1;
}

/** Whether what was read is no word but a part of the mark `c`: the `$` of `$(`, the number of `2>`. */
const partOfMark = (c: string, word: string | undefined): boolean => (c === '(' && word === '$') || ((c === '>' || c === '<') && /^\d$/.test(word ?? ''));

/**
 * The words of `command`, quotes and comments taken out, and its operators one character at a time; a line break is `;`.
 * What runs inside quotes is left in `run`, and the words that are patterns in `live`: bash leaves a quoted `*` alone,
 * and PowerShell does not.
 */
function tokens(command: string, escape: string, run: string[], live: Set<string>): Token[] {
  const found: Token[] = [];
  let word: string | undefined;
  let pattern = false;
  const add = (text: string): void => {
    word = (word ?? '') + text;
  };
  const end = (drop = false): void => {
    if (word !== undefined && !drop) {
      // Bash opens braces before a program sees its arguments: `cp .env{,.bak}` is two of them.
      for (const one of pattern && escape === BACKSLASH ? braced(word) : [word]) {
        found.push({ text: one });
        if (pattern && /[*?[]/.test(one)) live.add(one);
      }
    }
    word = undefined;
    pattern = false;
  };
  // A line that goes on is one line.
  const line = command.replaceAll(`${escape}\n`, '');
  let next: number;
  for (let i = 0; i < line.length; i = next) {
    next = i + 1;
    const c = line[i]!;
    if (c === '"' || c === "'") {
      const inside = quoted(line, i, escape);
      add(inside.text);
      pattern ||= escape !== BACKSLASH && /[*?[]/.test(inside.text);
      run.push(...inside.run);
      next = inside.closed + 1;
    } else if (c === escape) {
      add(line[i + 1] ?? '');
      next = i + 2;
    }
    // To the end of the line: an apostrophe in a comment opens no quote.
    else if (c === '#' && word === undefined) next = lastOfLine(line, i) + 1;
    else if (c === '\n' || '|;&()<>`'.includes(c)) {
      end(partOfMark(c, word));
      found.push({ operator: c.replace('\n', ';') });
    } else if (/\s/.test(c)) end();
    else {
      add(c);
      pattern ||= '*?[{'.includes(c);
    }
  }
  end();
  return found;
}

/** Takes the redirection that begins at `from` into `into`, and answers where it ends. */
function redirect(list: readonly Token[], from: number, into: Segment): number {
  const reads = list[from]!.operator === '<';
  const more = reads ? ['<'] : ['>', '|', '&'];
  let last = from;
  while (more.includes(list[last + 1]?.operator ?? '')) last++;
  // `<<` is a text of the command itself, and `<<<` one of its words.
  const target = reads && last > from ? undefined : list[last + 1]?.text;
  if (target === undefined) return last;
  if (reads) into.from.push(target);
  // `>>` adds, and loses nothing.
  else if (list[from + 1]?.operator !== '>') into.over.push(target);
  return last + 1;
}

/** The commands of a line, one for each pipe or list, with their redirections apart. */
function segments(list: readonly Token[]): Segment[] {
  const found: Segment[] = [];
  let now: Segment = { words: [], over: [], from: [], otherwise: false };
  let next: number;
  for (let i = 0; i < list.length; i = next) {
    next = i + 1;
    const { text, operator } = list[i]!;
    if (text !== undefined) now.words.push(text);
    else if (operator === '<' || operator === '>') next = redirect(list, i, now) + 1;
    else {
      const otherwise = operator === '|' && list[i + 1]?.operator === '|';
      if (otherwise) next = i + 2;
      found.push(now);
      now = { words: [], over: [], from: [], otherwise };
    }
  }
  found.push(now);
  return found;
}

/** `command` without the text of each here-document that no shell reads; its `$(…)` still runs, and is kept. */
function withoutHeredocs(command: string): string {
  const kept: string[] = [];
  const waiting: { end: string; expands: boolean }[] = [];
  for (const line of command.split('\n')) {
    const [now] = waiting;
    if (now) {
      if (line.trim() === now.end) waiting.shift();
      else if (now.expands) kept.push(...[...line.matchAll(/\$\([^()]*\)|`[^`]*`/g)].map((found) => found[0]));
      continue;
    }
    kept.push(line);
    // A shell by its own name, not the end of `setup.sh`.
    if (line.trimStart().startsWith('#') || /(?<![\w.-])(?:sh|bash|zsh|dash|ssh|pwsh|powershell)(?![\w.-])/.test(line)) continue;
    for (const [, quote, end] of line.matchAll(/(?<!<)<<-?\s*(["']?)([A-Za-z_]\w*)\1/g)) waiting.push({ end: end!, expands: !quote });
  }
  return kept.join('\n');
}

/** The program a segment runs and its arguments, past assignments and wrappers such as `sudo` and `timeout 5`. */
function programOf(list: readonly string[]): { program: string; args: string[] } {
  let i = 0;
  while (i < list.length && (/^\w+=/.test(list[i]!) || WRAPPERS.has(list[i]!) || (i > 0 && WRAPPERS.has(list[i - 1]!) && /^[-\d]/.test(list[i]!)))) i++;
  const program = (list[i] ?? '').split(/[/\\]/).at(-1)!.toLowerCase() || (list[i] ?? '');
  return { program: program.replace(/\.exe$/, ''), args: list.slice(i + 1) };
}

/** What one word names: itself, or for a pattern what may match in a folder. */
function named(word: string, how: Reading): Hit[] {
  const { live, powershell } = how;
  // PowerShell's comma makes a list: each name of it is read.
  if (powershell && word.includes(',')) {
    const parts = word.split(',');
    return parts.flatMap((part) => named(part, live.has(word) ? { live: new Set(parts), powershell } : how));
  }
  if (live.has(word) && (isEnvFile(word) || couldName(word, powershell))) return [{ word, pattern: true }];
  return isEnvFile(word) ? [{ word }] : [];
}

const hits = (list: readonly string[], how: Reading): Hit[] => list.flatMap((word) => named(word, how));
const written = (list: readonly string[], how: Reading): Hit[] => hits(list, how).map((hit) => ({ ...hit, onto: true }));

/** `args` without what an option of `tar`, `zip` or `rsync` leaves out of the copy. */
function copied(args: readonly string[]): string[] {
  const left = new Set(['--exclude', '-x', '-exclude']);
  return args.filter((arg, i) => !arg.startsWith('--exclude') && !left.has(args[i - 1]?.toLowerCase() ?? ''));
}

function copies(program: string, args: readonly string[], how: Reading): Hit[] {
  const list = copied(args);
  if (!DESTINATION_LAST.has(program)) return hits(list, how);
  const plain = list.filter((arg) => !arg.startsWith('-'));
  const keeps = list.some((arg) => arg === '--no-clobber' || /^-[a-zA-Z]*n/.test(arg));
  const forced = program !== 'ln' || list.some((arg) => arg === '--force' || /^-[a-zA-Z]*f/.test(arg));
  return [...hits(plain.slice(0, -1), how), ...(plain.length < 2 || keeps || !forced ? [] : written(plain.slice(-1), how))];
}

/** A program given text to run: a shell's is read as a command, another's is searched for the name. */
function inCode(program: string, args: readonly string[]): Hit[] {
  const at = args.findIndex((arg) => CODE_FLAG.test(arg));
  const text = at < 0 || !RUNS_CODE.test(program) ? undefined : args[at + 1];
  if (text === undefined) return [];
  if (SHELLS.test(program)) return commandHits(text, program);
  const named = NAMED_IN_CODE.exec(text);
  return named ? [{ word: '.env' }] : [];
}

/** Where the word a search or a filter looks for is, so that it is not taken for a file; -1 when an option gives it. */
function patternAt(program: string, args: readonly string[]): number {
  const filter = program === 'jq' || program === 'yq';
  if (!filter && args.some((arg) => /^(?:-e|-f|--regexp|--file)/.test(arg))) return -1;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (TAKES_TWO.has(arg)) i += 2;
    else if (TAKES_ONE.has(arg)) i++;
    else if (!arg.startsWith('-') && !(program === 'yq' && /^(?:e|ea|eval|eval-all)$/.test(arg))) return i;
  }
  return -1;
}

const withoutPattern = (program: string, args: readonly string[]): string[] => {
  const pattern = patternAt(program, args);
  return args.filter((_, i) => i !== pattern);
};

/** The files a git command shows: not what `git grep` or `git log` looks for. */
function gitHits(args: readonly string[], how: Reading): Hit[] {
  let at = 0;
  while (args[at]?.startsWith('-')) at += args[at] === '-C' || args[at] === '-c' ? 2 : 1;
  const sub = args[at] ?? '';
  if (!GIT_SHOWS.has(sub)) return [];
  const rest = args.slice(at + 1);
  if (sub === 'grep') return hits(withoutPattern('grep', rest), how);
  const looksFor = /^(?:--grep|--author|-S|-G)/;
  const files = rest.filter((arg, i) => !looksFor.test(arg) && !/^(?:--grep|--author|-S|-G)$/.test(rest[i - 1] ?? ''));
  return hits(files, how);
}

/** `args` with a list PowerShell has written with blanks, `a, b`, as one word. */
function lists(args: readonly string[]): string[] {
  const found: string[] = [];
  for (const arg of args) {
    if (found.length > 0 && (found.at(-1)!.endsWith(',') || arg.startsWith(','))) found[found.length - 1] += arg;
    else found.push(arg);
  }
  return found;
}

/**
 * The files `Select-String` reads: what `-Path` or `-LiteralPath` names, and what stands by itself but the text it looks
 * for. A parameter may be written as short as its start, in any order, or as `-Name:value`.
 */
function selected(args: readonly string[]): string[] {
  const files: string[] = [];
  const loose: string[] = [];
  let told = false;
  for (let i = 0; i < args.length; i++) {
    const written = /^-([a-z]+)(?::(.*))?$/i.exec(args[i]!);
    const name = written ? SELECT_STRING.find((one) => one.startsWith(written[1]!.toLowerCase())) : undefined;
    if (!written) loose.push(args[i]!);
    else if (name !== undefined && !SWITCHES.has(name)) {
      // `-Name:value`, else the word that follows.
      const inline = written[2] ?? '';
      const value = inline === '' ? (args[++i] ?? '') : inline;
      if (name === 'pattern') told = true;
      else if (PATH_OF.has(name)) files.push(value);
    }
  }
  return [...files, ...(told ? loose : loose.slice(1))];
}

/** `args` without what a long option leaves out of a search, such as `--exclude=.env`. */
const searched = (args: readonly string[]): string[] => args.filter((arg, i) => !arg.startsWith('--exclude') && !/^--exclude(?:-dir)?$/.test(args[i - 1] ?? ''));

/** The arguments a search or a filter reads: not the text it looks for, and not what it leaves out. */
function read(program: string, args: readonly string[], { powershell }: Reading): readonly string[] {
  if (program === 'select-string' || program === 'sls') return selected(args);
  const list = searched(args);
  const files = PATTERN_FIRST.test(program) ? withoutPattern(program, list) : list;
  return powershell ? files.filter((arg) => !/^-exclude$/i.test(list[list.indexOf(arg) - 1] ?? '')) : files;
}

function segmentHits({ words: list, over, from }: Segment, how: Reading): Hit[] {
  const { program, args: given } = programOf(list);
  const args = how.powershell ? lists(given) : given;
  const found = [...hits(from, how), ...written(over, how)];
  if (program === 'eval') return [...found, ...commandHits(args.join(' '))];
  if (program === 'git') return [...found, ...gitHits(args, how)];
  if (COPIES.has(program)) return [...found, ...copies(program, args, how)];
  if (WRITES.has(program)) return [...found, ...(args.some((arg) => /^(?:-a|--append|-append)$/i.test(arg)) ? [] : written(args, how))];
  if (READS.has(program)) return [...found, ...hits(read(program, args, how), how)];
  return [...found, ...inCode(program, args)];
}

/** Whether `before` asks if `word` is there, so that what follows `||` runs only when it is not. */
function asksFor(before: Segment | undefined, word: string): boolean {
  const [program, ...args] = before?.words ?? [];
  return (program === '[' || program === '[[' || program === 'test') && args.some((arg, i) => (arg === '-f' || arg === '-e' || arg === '-s') && args[i + 1] === word);
}

/** Where the folder is after `segment`: only a `cd` to a written name is followed. */
function movedTo({ words: list }: Segment, before: string | undefined): string | undefined {
  const { program, args } = programOf(list);
  if (!CHANGES_FOLDER.has(program)) return before;
  const to = args.find((arg) => !arg.startsWith('-'));
  if (to === undefined) return before;
  return before === undefined || /^(?:[/~]|[a-z]:)/i.test(to) ? to : `${before}/${to}`;
}

/** The files of passwords a command would read or write over. `shell`: PowerShell's backslash is part of a path. */
export function commandHits(command: string, shell = 'bash'): Hit[] {
  const run: string[] = [];
  const live = new Set<string>();
  const powershell = /^(?:pwsh|powershell)$/i.test(shell);
  const list = segments(tokens(withoutHeredocs(command), powershell ? '`' : BACKSLASH, run, live));
  const found = run.flatMap((one) => commandHits(one, shell));
  let folder: string | undefined;
  for (const [i, segment] of list.entries()) {
    for (const hit of segmentHits(segment, { live, powershell })) {
      if (hit.onto && segment.otherwise && asksFor(list[i - 1], hit.word)) continue;
      found.push(hit.pattern && folder !== undefined ? { ...hit, from: folder } : hit);
    }
    folder = movedTo(segment, folder);
  }
  return found;
}
