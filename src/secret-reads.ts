/**
 * Which `.env` files a tool call of a session would read or write over (ADR 0037). It reads a command as far as
 * accidents go: a program it does not know passes, and so does a name built in parts. Imports nothing.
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
 * What runs inside quotes is left in `run`.
 */
function tokens(command: string, escape: string, run: string[]): Token[] {
  const found: Token[] = [];
  let word: string | undefined;
  const add = (text: string): void => {
    word = (word ?? '') + text;
  };
  const end = (drop = false): void => {
    if (word !== undefined && !drop) found.push({ text: word });
    word = undefined;
  };
  // A line that goes on is one line.
  const line = command.replaceAll(`${escape}\n`, '');
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '"' || c === "'") {
      const inside = quoted(line, i, escape);
      add(inside.text);
      run.push(...inside.run);
      i = inside.closed;
    } else if (c === escape) add(line[++i] ?? '');
    // To the end of the line: an apostrophe in a comment opens no quote.
    else if (c === '#' && word === undefined) i = lastOfLine(line, i);
    else if (c === '\n' || '|;&()<>`'.includes(c)) {
      end(partOfMark(c, word));
      found.push({ operator: c.replace('\n', ';') });
    } else if (/\s/.test(c)) end();
    else add(c);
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
  for (let i = 0; i < list.length; i++) {
    const { text, operator } = list[i]!;
    if (text !== undefined) now.words.push(text);
    else if (operator === '<' || operator === '>') i = redirect(list, i, now);
    else {
      const otherwise = operator === '|' && list[i + 1]?.operator === '|';
      if (otherwise) i++;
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

const hits = (list: readonly string[]): Hit[] => list.filter(isEnvFile).map((word) => ({ word }));
const written = (list: readonly string[]): Hit[] => list.filter(isEnvFile).map((word) => ({ word, onto: true }));

/** `args` without what an option of `tar`, `zip` or `rsync` leaves out of the copy. */
function copied(args: readonly string[]): string[] {
  const left = new Set(['--exclude', '-x', '-exclude']);
  return args.filter((arg, i) => !arg.startsWith('--exclude') && !left.has(args[i - 1]?.toLowerCase() ?? ''));
}

function copies(program: string, args: readonly string[]): Hit[] {
  const list = copied(args);
  if (!DESTINATION_LAST.has(program)) return hits(list);
  const plain = list.filter((arg) => !arg.startsWith('-'));
  const keeps = list.some((arg) => arg === '--no-clobber' || /^-[a-zA-Z]*n/.test(arg));
  const forced = program !== 'ln' || list.some((arg) => arg === '--force' || /^-[a-zA-Z]*f/.test(arg));
  return [...hits(plain.slice(0, -1)), ...(plain.length < 2 || keeps || !forced ? [] : written(plain.slice(-1)))];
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
function gitHits(args: readonly string[]): Hit[] {
  let at = 0;
  while (args[at]?.startsWith('-')) at += args[at] === '-C' || args[at] === '-c' ? 2 : 1;
  const sub = args[at] ?? '';
  if (!GIT_SHOWS.has(sub)) return [];
  const rest = args.slice(at + 1);
  if (sub === 'grep') return hits(withoutPattern('grep', rest));
  const looksFor = /^(?:--grep|--author|-S|-G)/;
  return hits(rest.filter((arg, i) => !looksFor.test(arg) && !/^(?:--grep|--author|-S|-G)$/.test(rest[i - 1] ?? '')));
}

function segmentHits({ words: list, over, from }: Segment): Hit[] {
  const { program, args } = programOf(list);
  const found = [...hits(from), ...written(over)];
  if (program === 'eval') return [...found, ...commandHits(args.join(' '))];
  if (program === 'git') return [...found, ...gitHits(args)];
  if (COPIES.has(program)) return [...found, ...copies(program, args)];
  if (WRITES.has(program)) return [...found, ...(args.some((arg) => /^(?:-a|--append|-append)$/i.test(arg)) ? [] : written(args))];
  if (READS.has(program)) return [...found, ...hits(PATTERN_FIRST.test(program) ? withoutPattern(program, args) : args)];
  return [...found, ...inCode(program, args)];
}

/** Whether `before` asks if `word` is there, so that what follows `||` runs only when it is not. */
function asksFor(before: Segment | undefined, word: string): boolean {
  const [program, ...args] = before?.words ?? [];
  return (program === '[' || program === '[[' || program === 'test') && args.some((arg, i) => (arg === '-f' || arg === '-e' || arg === '-s') && args[i + 1] === word);
}

/** The files of passwords a command would read or write over. `shell`: PowerShell's backslash is part of a path. */
export function commandHits(command: string, shell = 'bash'): Hit[] {
  const run: string[] = [];
  const list = segments(tokens(withoutHeredocs(command), /^(?:pwsh|powershell)$/i.test(shell) ? '`' : BACKSLASH, run));
  const inside = run.flatMap((one) => commandHits(one, shell));
  return [...inside, ...list.flatMap((segment, i) => segmentHits(segment).filter((hit) => !(hit.onto && segment.otherwise && asksFor(list[i - 1], hit.word))))];
}
